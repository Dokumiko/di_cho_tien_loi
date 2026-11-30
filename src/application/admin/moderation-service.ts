import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { CatalogLookup } from '../../contracts/catalog.js';
import type { Caller, Clock, Id, Page, PageQuery } from '../../contracts/common.js';
import type { ModerationTargetType } from '../../contracts/content-flag.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type {
  ModerationCaseDetail,
  ModerationCaseRecord,
  ModerationCaseView,
  ModerationDecisionCommand,
  ModerationListFilter,
  ModerationRepository,
  ModerationStandardRef,
  ModerationSuggestion,
  ModerationTargetHandler,
  ModerationTargetRef
} from '../../contracts/moderation.js';
import type { TxContext, TransactionManager } from '../../contracts/tx.js';

/**
 * ModerationService (control) for UC-14 / ST-41 (M01–M03, SQ-14d, DB-T18).
 *
 * Enforces:
 * - `requireAdmin` on every entry point (including GET list/detail) and inside TX.
 * - Allowlist-based `ModerationTargetHandler` lookup.
 * - Strict sequential guards (`active` / `applied` / `updated`): any `false` or version mismatch
 *   rolls back the entire TX (including target mutations) and leaves the case `PENDING`.
 * - `APPROVED` never mutates target or publishes private content to public library.
 * - `REJECTED` requires non-empty reason (<= 500 chars).
 */

const MAX_REASON_LENGTH = 500;
const SUGGESTION_LIMIT = 5;

function toTargetRef(record: ModerationCaseRecord): ModerationTargetRef {
  return {
    targetType: record.targetType,
    targetId: record.targetId,
    scopeId: record.scopeId,
    fallbackRawValue: record.rawValue
  };
}

export class ModerationService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly moderationRepo: ModerationRepository,
    private readonly handlers: ReadonlyMap<ModerationTargetType, ModerationTargetHandler>,
    private readonly catalogLookup: CatalogLookup,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  /** M01: GET /api/v1/admin/moderation-cases */
  async listCases(
    admin: Caller,
    filter: ModerationListFilter,
    page: PageQuery
  ): Promise<Page<ModerationCaseView>> {
    await this.accessGuard.requireAdmin(admin);

    if (filter.from && filter.to && Date.parse(filter.from) >= Date.parse(filter.to)) {
      throw AppError.validationFailed('Khoảng thời gian lọc không hợp lệ.', [
        {
          field: 'from',
          code: 'INVALID_RANGE',
          message: 'Thời điểm bắt đầu phải nhỏ hơn thời điểm kết thúc.'
        }
      ]);
    }

    return this.moderationRepo.listCases(filter, page);
  }

  /** M02: GET /api/v1/admin/moderation-cases/:caseId */
  async getCase(admin: Caller, caseId: Id): Promise<ModerationCaseDetail> {
    await this.accessGuard.requireAdmin(admin);

    const record = await this.moderationRepo.getCase(caseId);
    if (!record) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }

    return this.buildDetail(admin, record);
  }

  /** M03: POST /api/v1/admin/moderation-cases/:caseId/decision */
  async decide(
    admin: Caller,
    caseId: Id,
    cmd: ModerationDecisionCommand,
    correlationId: string
  ): Promise<ModerationCaseDetail> {
    this.validateDecisionCommand(cmd);

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);
      await this.moderationRepo.acquireCatalogLock(tx);

      const lockedCase = await this.moderationRepo.lockCase(tx, caseId);
      if (!lockedCase) {
        throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
      }

      if (lockedCase.status !== 'PENDING') {
        throw AppError.conflict(
          'CASE_ALREADY_PROCESSED',
          'Vụ kiểm duyệt này đã được xử lý trước đó.'
        );
      }

      if (lockedCase.version !== cmd.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Dữ liệu vụ kiểm duyệt đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      if (lockedCase.scopeId !== null) {
        await this.moderationRepo.lockScope(tx, lockedCase.scopeId);
      }

      const handler = this.handlers.get(lockedCase.targetType);
      if (!handler) {
        throw AppError.validationFailed('Loại đối tượng kiểm duyệt không nằm trong danh sách cho phép.');
      }

      const targetRef = toTargetRef(lockedCase);
      const targetValid = await handler.validateTarget(tx, targetRef, lockedCase.targetVersion);
      if (!targetValid) {
        throw AppError.conflict(
          'TARGET_CHANGED',
          'Đối tượng đã thay đổi. Vụ vẫn chờ xử lý.'
        );
      }

      let normalizedFoodId: Id | null = null;
      let normalizedUnitId: Id | null = null;
      let normalizedRuleId: Id | null = null;

      if (cmd.decision === 'STANDARDIZED') {
        const standard = cmd.standard!;
        const stdCheck = await this.catalogLookup.validateStandard(
          { kind: standard.type, id: standard.id, use: 'NEW' },
          tx
        );
        if (!stdCheck.valid) {
          throw AppError.validationFailed(
            'Đích chuẩn hóa không tồn tại hoặc đã ngừng sử dụng.',
            [
              {
                field: 'standard',
                code: stdCheck.reasonCode ?? 'INVALID_STANDARD',
                message: 'Đích chuẩn hóa phải đang ở trạng thái ACTIVE.'
              }
            ],
            'INVALID_STANDARD'
          );
        }

        const applied = await handler.applyStandardization(
          tx,
          targetRef,
          standard,
          lockedCase.targetVersion
        );
        if (!applied) {
          throw AppError.conflict(
            'TARGET_CHANGED',
            'Đối tượng đã thay đổi. Vụ vẫn chờ xử lý.'
          );
        }

        if (standard.type === 'FOOD') {
          normalizedFoodId = standard.id;
        } else if (standard.type === 'UNIT') {
          normalizedUnitId = standard.id;
        } else if (standard.type === 'DIETARY_RULE') {
          normalizedRuleId = standard.id;
        }
      }
      // APPROVED: do NOT mutate target, keep original scope/privacy, never publish to CURATED.
      // REJECTED: do NOT mutate target; store mandatory decision_reason.

      const processedAt = this.clock.nowInstant();
      const trimmedReason =
        typeof cmd.reason === 'string' && cmd.reason.trim().length > 0
          ? cmd.reason.trim()
          : null;

      const updated = await this.moderationRepo.updateDecision(
        tx,
        {
          caseId: lockedCase.caseId,
          status: cmd.decision,
          normalizedFoodId,
          normalizedUnitId,
          normalizedRuleId,
          decisionReason: trimmedReason,
          processedBy: admin.accountId,
          processedAt
        },
        cmd.expectedVersion
      );

      if (!updated) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Dữ liệu vụ kiểm duyệt đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      const nextVersion = lockedCase.version + 1;
      await this.auditPort.append(tx, {
        actorAccountId: admin.accountId,
        scopeId: null,
        action: 'MODERATION_CASE_DECIDED',
        targetType: 'MODERATION_CASE',
        targetId: lockedCase.caseId,
        targetVersion: nextVersion,
        correlationId,
        metadata: {
          decision: cmd.decision,
          caseTargetType: lockedCase.targetType,
          caseTargetId: lockedCase.targetId,
          standardType: cmd.standard?.type ?? null,
          standardId: cmd.standard?.id ?? null
        }
      });

      const refreshed = await this.moderationRepo.getCase(caseId, tx);
      if (!refreshed) {
        throw AppError.serviceUnavailable('SERVICE_UNAVAILABLE', 'Không đọc lại được vụ kiểm duyệt.');
      }

      const detail = await this.buildDetail(admin, refreshed, tx);
      return detail;
    });
  }

  private validateDecisionCommand(cmd: ModerationDecisionCommand): void {
    const errors: FieldError[] = [];

    if (!Number.isInteger(cmd.expectedVersion) || cmd.expectedVersion < 1) {
      errors.push({
        field: 'expectedVersion',
        code: 'INVALID_VERSION',
        message: 'expectedVersion phải là số nguyên >= 1.'
      });
    }

    if (
      cmd.decision !== 'APPROVED' &&
      cmd.decision !== 'STANDARDIZED' &&
      cmd.decision !== 'REJECTED'
    ) {
      errors.push({
        field: 'decision',
        code: 'INVALID_DECISION',
        message: 'Quyết định kiểm duyệt không hợp lệ.'
      });
    }

    if (errors.length > 0) {
      throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', errors);
    }

    if (cmd.reason !== undefined && cmd.reason !== null) {
      if (typeof cmd.reason !== 'string' || cmd.reason.trim().length > MAX_REASON_LENGTH) {
        throw AppError.validationFailed('Lý do kiểm duyệt tối đa 500 ký tự.', [
          {
            field: 'reason',
            code: 'MAX_LENGTH',
            message: `Lý do tối đa ${MAX_REASON_LENGTH} ký tự.`
          }
        ]);
      }
    }

    if (cmd.decision === 'STANDARDIZED') {
      if (!cmd.standard) {
        throw AppError.validationFailed(
          'Cần chọn đích chuẩn hóa khi quyết định STANDARDIZED.',
          [
            {
              field: 'standard',
              code: 'REQUIRED',
              message: 'Bắt buộc chọn đích chuẩn hóa.'
            }
          ],
          'STANDARD_REQUIRED'
        );
      }
      this.assertValidStandardRef(cmd.standard);
    } else if (cmd.decision === 'REJECTED') {
      if (cmd.standard !== undefined && cmd.standard !== null) {
        throw AppError.validationFailed('Không gửi standard khi từ chối vụ kiểm duyệt.', [
          {
            field: 'standard',
            code: 'NOT_ALLOWED',
            message: 'Trường standard chỉ dùng cho STANDARDIZED.'
          }
        ]);
      }
      const trimmedReason = typeof cmd.reason === 'string' ? cmd.reason.trim() : '';
      if (trimmedReason.length === 0) {
        throw AppError.validationFailed(
          'Cần nhập lý do khi từ chối vụ kiểm duyệt.',
          [
            {
              field: 'reason',
              code: 'REQUIRED',
              message: 'Lý do từ chối là bắt buộc.'
            }
          ],
          'REASON_REQUIRED'
        );
      }
    } else {
      // APPROVED
      if (cmd.standard !== undefined && cmd.standard !== null) {
        throw AppError.validationFailed('Không gửi standard khi duyệt giữ nguyên.', [
          {
            field: 'standard',
            code: 'NOT_ALLOWED',
            message: 'Trường standard chỉ dùng cho STANDARDIZED.'
          }
        ]);
      }
    }
  }

  private assertValidStandardRef(standard: ModerationStandardRef): void {
    if (
      standard.type !== 'FOOD' &&
      standard.type !== 'UNIT' &&
      standard.type !== 'DIETARY_RULE'
    ) {
      throw AppError.validationFailed('Loại đích chuẩn hóa không hợp lệ.', [
        {
          field: 'standard.type',
          code: 'INVALID',
          message: 'Loại đích chuẩn hóa phải là FOOD, UNIT hoặc DIETARY_RULE.'
        }
      ]);
    }
  }

  private async buildDetail(
    admin: Caller,
    record: ModerationCaseRecord,
    tx?: TxContext
  ): Promise<ModerationCaseDetail> {
    const handler = this.handlers.get(record.targetType);
    const safeSnippet = handler
      ? await handler.loadSnippet(admin, toTargetRef(record), tx)
      : { snippet: record.rawValue, currentTargetVersion: null, exists: false };

    const suggestions = await this.loadSuggestions(record, tx);

    return {
      caseId: record.caseId,
      targetType: record.targetType,
      targetVersion: record.targetVersion,
      rawValue: record.rawValue,
      status: record.status,
      submittedBy: record.submittedBy,
      submittedAt: record.submittedAt,
      version: record.version,
      snippet: safeSnippet.snippet,
      suggestions
    };
  }

  private async loadSuggestions(
    record: ModerationCaseRecord,
    tx?: TxContext
  ): Promise<readonly ModerationSuggestion[]> {
    const q = record.rawValue.trim();
    if (q.length === 0) {
      return [];
    }

    try {
      if (record.targetType === 'SHOPPING_ITEM' || record.targetType === 'INVENTORY_LOT') {
        const page = await this.catalogLookup.listActiveOptions(
          'FOOD',
          { q },
          { page: 1, pageSize: SUGGESTION_LIMIT },
          tx
        );
        return page.items.map((opt) => ({
          type: 'FOOD',
          id: opt.id,
          label: opt.label
        }));
      }

      if (record.targetType === 'USER_CONSTRAINT' || record.targetType === 'RECIPE_VERSION') {
        const page = await this.catalogLookup.listActiveOptions(
          'DIETARY_RULE',
          { q },
          { page: 1, pageSize: SUGGESTION_LIMIT },
          tx
        );
        return page.items.map((opt) => ({
          type: 'DIETARY_RULE',
          id: opt.id,
          label: opt.label
        }));
      }

      return [];
    } catch {
      return [];
    }
  }
}
