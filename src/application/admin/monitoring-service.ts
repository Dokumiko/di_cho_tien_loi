import type { IAccessGuard } from '../../contracts/access.js';
import type { AiStats, AiUsageReader } from '../../contracts/ai-recipes.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Caller, Clock, Id, PageQuery } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type {
  AlertActionCommand,
  AlertDetail,
  AlertStatus,
  MonitoringFilter,
  MonitoringRepository,
  MonitoringSnapshot
} from '../../contracts/monitoring.js';
import type { ReminderRunReader, RunStats } from '../../contracts/reminders.js';
import type { TransactionManager } from '../../contracts/tx.js';
import { MetricAggregator } from '../../domain/admin/metric-aggregator.js';

/**
 * MonitoringService (control) for UC-16 / ST-42 (O01–O03, SQ-16a, SQ-16b, DB-T19).
 *
 * Enforces:
 * - `requireAdmin` on every entry point (including GET dashboard/detail) and inside TX.
 * - Period filter `from < to` and span `<= 31 days` (422 otherwise).
 * - Source isolation: each source (OPERATION_SAMPLE, AI, REMINDER, ALERTS) degrades independently
 *   to `MISSING` with `null` values (never fake `0`); total failure across all sources returns 503.
 * - O02 strictly read-only (never changes alert status or version).
 * - O03 separates note-only (`newStatus: null`, keeps status, increments `version_no + 1`),
 *   `ACKNOWLEDGED` (from `OPEN`), and `RESOLVED` (from `OPEN` or `ACKNOWLEDGED`, requires
 *   `verificationEvidence` without secrets/tokens); status + action + audit commit atomically.
 */

const MAX_PERIOD_MS = 31 * 24 * 60 * 60 * 1000;
const MAX_NOTE_LENGTH = 2000;
const MAX_EVIDENCE_LENGTH = 2000;

const SECRET_LIKE_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._-]{8,}/i,
  /\bdctl_sid\s*=/i,
  /\b(?:password|passwd|api_key|apikey|secret|token)\s*[:=]\s*\S+/i,
  /\bsk-[A-Za-z0-9]{16,}/
];

function containsSecretPattern(text: string): boolean {
  return SECRET_LIKE_PATTERNS.some((pattern) => pattern.test(text));
}

export class MonitoringService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly monitoringRepo: MonitoringRepository,
    private readonly aiUsageReader: AiUsageReader,
    private readonly reminderRunReader: ReminderRunReader,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  /** O01: GET /api/v1/admin/monitoring/dashboard */
  async getDashboard(
    admin: Caller,
    filter: MonitoringFilter,
    page: PageQuery
  ): Promise<MonitoringSnapshot> {
    await this.accessGuard.requireAdmin(admin);
    this.validatePeriod(filter.from, filter.to);

    const [samplesResult, aiStats, reminderStats, alertsPage] = await Promise.all([
      this.monitoringRepo.readSamples(filter.from, filter.to).catch(() => ({
        status: 'MISSING' as const,
        samples: [],
        lastCollectedAt: null
      })),
      this.aiUsageReader.fallbackStats(filter.from, filter.to).catch(
        (): AiStats => ({
          status: 'MISSING',
          requests: null,
          fallbackRequests: null,
          rate: null,
          lastCollectedAt: null
        })
      ),
      this.reminderRunReader.readRuns(filter.from, filter.to, page).catch(
        (): RunStats => ({
          status: 'MISSING',
          lastCollectedAt: null,
          runs: null,
          pendingTaskCount: null
        })
      ),
      this.monitoringRepo.findAlerts(filter, page).catch(() => null)
    ]);

    const allSourcesUnavailable =
      samplesResult.status === 'MISSING' &&
      aiStats.status === 'MISSING' &&
      reminderStats.status === 'MISSING' &&
      alertsPage === null;

    if (allSourcesUnavailable) {
      throw AppError.serviceUnavailable(
        'MONITORING_UNAVAILABLE',
        'Không thể truy cập các nguồn dữ liệu giám sát hệ thống.'
      );
    }

    const metrics = MetricAggregator.aggregate(samplesResult);

    return {
      generatedAt: this.clock.nowInstant(),
      metrics,
      ai: aiStats,
      reminder: reminderStats,
      alerts: alertsPage
    };
  }

  /** O02: GET /api/v1/admin/monitoring/alerts/:alertId */
  async getAlertDetail(admin: Caller, alertId: Id): Promise<AlertDetail> {
    await this.accessGuard.requireAdmin(admin);

    const detail = await this.monitoringRepo.getAlertDetail(alertId);
    if (!detail) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }
    return detail;
  }

  /** O03: POST /api/v1/admin/monitoring/alerts/:alertId/actions */
  async recordAction(
    admin: Caller,
    alertId: Id,
    cmd: AlertActionCommand,
    correlationId: string
  ): Promise<AlertDetail> {
    const normalized = this.validateActionCommand(cmd);

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);

      const lockedAlert = await this.monitoringRepo.lockAlert(tx, alertId);
      if (!lockedAlert) {
        throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
      }

      if (lockedAlert.version !== normalized.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Cảnh báo đã thay đổi. Tải lại trước khi ghi nhận.'
        );
      }

      const nextStatus = this.resolveNextStatus(lockedAlert.status, normalized.newStatus);

      const updated = await this.monitoringRepo.updateStatus(
        tx,
        alertId,
        nextStatus,
        normalized.expectedVersion
      );
      if (!updated) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Cảnh báo đã thay đổi. Tải lại trước khi ghi nhận.'
        );
      }

      const createdAt = this.clock.nowInstant();
      const actionId = await this.monitoringRepo.insertAction(tx, {
        alertId,
        actorId: admin.accountId,
        note: normalized.note,
        verificationEvidence: normalized.verificationEvidence,
        createdAt
      });

      const nextVersion = lockedAlert.version + 1;
      await this.auditPort.append(tx, {
        actorAccountId: admin.accountId,
        scopeId: null,
        action: 'SYSTEM_ALERT_ACTION_RECORDED',
        targetType: 'SYSTEM_ALERT',
        targetId: alertId,
        targetVersion: nextVersion,
        correlationId,
        metadata: {
          actionId,
          previousStatus: lockedAlert.status,
          nextStatus,
          noteOnly: normalized.newStatus === null,
          hasEvidence: normalized.verificationEvidence !== null
        }
      });

      const detail = await this.monitoringRepo.getAlertDetail(alertId, tx);
      if (!detail) {
        throw AppError.serviceUnavailable('SERVICE_UNAVAILABLE', 'Không đọc lại được chi tiết cảnh báo.');
      }

      return detail;
    });
  }

  private validatePeriod(from: string, to: string): void {
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);

    if (Number.isNaN(fromMs) || Number.isNaN(toMs) || fromMs >= toMs) {
      throw AppError.validationFailed('Khoảng thời gian giám sát không hợp lệ.', [
        {
          field: 'from',
          code: 'INVALID',
          message: 'Thời điểm bắt đầu phải nhỏ hơn thời điểm kết thúc.'
        }
      ]);
    }

    if (toMs - fromMs > MAX_PERIOD_MS) {
      throw AppError.validationFailed('Khoảng thời gian giám sát tối đa 31 ngày.', [
        {
          field: 'to',
          code: 'MAX_RANGE_EXCEEDED',
          message: 'Kỳ lọc giám sát không được vượt quá 31 ngày.'
        }
      ]);
    }
  }

  private validateActionCommand(cmd: AlertActionCommand): {
    readonly expectedVersion: number;
    readonly note: string;
    readonly newStatus: 'ACKNOWLEDGED' | 'RESOLVED' | null;
    readonly verificationEvidence: string | null;
  } {
    const errors: FieldError[] = [];

    if (!Number.isInteger(cmd.expectedVersion) || cmd.expectedVersion < 1) {
      errors.push({
        field: 'expectedVersion',
        code: 'INVALID_VERSION',
        message: 'expectedVersion phải là số nguyên >= 1.'
      });
    }

    const note = typeof cmd.note === 'string' ? cmd.note.trim() : '';
    if (note.length === 0 || note.length > MAX_NOTE_LENGTH) {
      errors.push({
        field: 'note',
        code: note.length === 0 ? 'REQUIRED' : 'MAX_LENGTH',
        message: `Ghi chú phải từ 1 đến ${MAX_NOTE_LENGTH} ký tự.`
      });
    }

    if (
      cmd.newStatus !== null &&
      cmd.newStatus !== 'ACKNOWLEDGED' &&
      cmd.newStatus !== 'RESOLVED'
    ) {
      errors.push({
        field: 'newStatus',
        code: 'INVALID_STATUS',
        message: 'newStatus chỉ chấp nhận null, ACKNOWLEDGED hoặc RESOLVED.'
      });
    }

    if (errors.length > 0) {
      throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', errors);
    }

    const rawEvidence =
      typeof cmd.verificationEvidence === 'string' ? cmd.verificationEvidence.trim() : '';
    const verificationEvidence = rawEvidence.length > 0 ? rawEvidence : null;

    if (verificationEvidence !== null && verificationEvidence.length > MAX_EVIDENCE_LENGTH) {
      throw AppError.validationFailed('Bằng chứng xác minh tối đa 2000 ký tự.', [
        {
          field: 'verificationEvidence',
          code: 'MAX_LENGTH',
          message: `Bằng chứng tối đa ${MAX_EVIDENCE_LENGTH} ký tự.`
        }
      ]);
    }

    if (verificationEvidence !== null && containsSecretPattern(verificationEvidence)) {
      throw AppError.validationFailed('Không nhập token, mật khẩu hoặc secret làm bằng chứng.', [
        {
          field: 'verificationEvidence',
          code: 'SENSITIVE_DATA_FORBIDDEN',
          message: 'Bằng chứng không được chứa token hoặc thông tin nhạy cảm.'
        }
      ]);
    }

    if (cmd.newStatus === 'RESOLVED' && verificationEvidence === null) {
      throw AppError.validationFailed(
        'Nhập bằng chứng kiểm tra trước khi đánh dấu đã giải quyết.',
        [
          {
            field: 'verificationEvidence',
            code: 'REQUIRED',
            message: 'Bắt buộc khi giải quyết cảnh báo.'
          }
        ],
        'EVIDENCE_REQUIRED'
      );
    }

    return {
      expectedVersion: cmd.expectedVersion,
      note,
      newStatus: cmd.newStatus,
      verificationEvidence
    };
  }

  private resolveNextStatus(
    currentStatus: AlertStatus,
    requested: 'ACKNOWLEDGED' | 'RESOLVED' | null
  ): AlertStatus {
    // Note-only keeps current status (including OPEN, ACKNOWLEDGED, RESOLVED) while incrementing version
    if (requested === null) {
      return currentStatus;
    }

    if (requested === 'ACKNOWLEDGED') {
      if (currentStatus !== 'OPEN') {
        throw AppError.validationFailed(
          'Chỉ có thể xác nhận (ACKNOWLEDGED) cảnh báo đang ở trạng thái OPEN.',
          [
            {
              field: 'newStatus',
              code: 'INVALID_STATUS_TRANSITION',
              message: `Không thể chuyển từ ${currentStatus} sang ACKNOWLEDGED.`
            }
          ],
          'INVALID_STATUS_TRANSITION'
        );
      }
      return 'ACKNOWLEDGED';
    }

    // requested === 'RESOLVED'
    if (currentStatus === 'RESOLVED') {
      throw AppError.validationFailed(
        'Cảnh báo đã ở trạng thái RESOLVED. Dùng newStatus: null để thêm ghi chú bổ sung.',
        [
          {
            field: 'newStatus',
            code: 'INVALID_STATUS_TRANSITION',
            message: 'Cảnh báo đã được giải quyết trước đó.'
          }
        ],
        'INVALID_STATUS_TRANSITION'
      );
    }

    return 'RESOLVED';
  }
}
