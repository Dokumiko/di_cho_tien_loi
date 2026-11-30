import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { Clock } from '../../../contracts/common.js';
import { AppError } from '../../../contracts/errors.js';
import {
  ALERT_SEVERITIES,
  type AlertActionCommand,
  type AlertSeverity,
  type MonitoringFilter
} from '../../../contracts/monitoring.js';
import type { MonitoringService } from '../../../application/admin/monitoring-service.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery } from '../middleware/pagination.js';
import {
  assertAllowedBodyKeys,
  assertAllowedQueryKeys,
  assertJsonContentType,
  extractSingleStringQuery,
  extractSingleUuidParam,
  isPlainObject,
  requireCaller
} from './request-validators.js';

/**
 * MonitoringController (boundary) for UC-16 / ST-42 (TKCT-BT-1.0, CD-05, API_Backend §5.5):
 * - O01: GET  /api/v1/admin/monitoring/dashboard
 * - O02: GET  /api/v1/admin/monitoring/alerts/:alertId
 * - O03: POST /api/v1/admin/monitoring/alerts/:alertId/actions
 */

const VALID_SEVERITIES = new Set<string>(ALERT_SEVERITIES);
const DASHBOARD_ALLOWED_QUERY_KEYS = new Set([
  'from',
  'to',
  'severity',
  'subsystem',
  'page',
  'pageSize'
]);
const EMPTY_QUERY_KEYS = new Set<string>();
const ACTION_ALLOWED_FIELDS = new Set([
  'expectedVersion',
  'note',
  'newStatus',
  'verificationEvidence'
]);

const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
const ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function parseIsoTimestamp(raw: string, field: string): string {
  const trimmed = raw.trim();
  if (!ISO_TIMESTAMP_REGEX.test(trimmed) || Number.isNaN(Date.parse(trimmed))) {
    throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', [
      { field, code: 'INVALID', message: 'Kiểm tra lại giá trị trong yêu cầu.' }
    ]);
  }
  return new Date(trimmed).toISOString();
}

function parseActionBody(raw: unknown): AlertActionCommand {
  if (!isPlainObject(raw)) {
    throw AppError.malformedRequest('Dữ liệu hành động cảnh báo phải là đối tượng JSON.');
  }

  assertAllowedBodyKeys(raw, ACTION_ALLOWED_FIELDS);

  const expectedVersion = raw.expectedVersion;
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isInteger(expectedVersion) ||
    expectedVersion < 1
  ) {
    throw AppError.validationFailed('Phiên bản cảnh báo không hợp lệ.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_VERSION',
        message: 'expectedVersion phải là số nguyên >= 1.'
      }
    ]);
  }

  if (typeof raw.note !== 'string') {
    throw AppError.validationFailed('Ghi chú hành động là bắt buộc.', [
      { field: 'note', code: 'REQUIRED', message: 'Ghi chú phải là chuỗi không rỗng.' }
    ]);
  }

  let newStatus: 'ACKNOWLEDGED' | 'RESOLVED' | null;
  if (raw.newStatus === null || raw.newStatus === undefined) {
    newStatus = null;
  } else if (raw.newStatus === 'ACKNOWLEDGED' || raw.newStatus === 'RESOLVED') {
    newStatus = raw.newStatus;
  } else {
    throw AppError.validationFailed('Trạng thái đích cảnh báo không hợp lệ.', [
      {
        field: 'newStatus',
        code: 'INVALID_STATUS',
        message: 'newStatus chỉ chấp nhận null, ACKNOWLEDGED hoặc RESOLVED.'
      }
    ]);
  }

  let verificationEvidence: string | null | undefined;
  if (raw.verificationEvidence === undefined || raw.verificationEvidence === null) {
    verificationEvidence = raw.verificationEvidence;
  } else if (typeof raw.verificationEvidence === 'string') {
    verificationEvidence = raw.verificationEvidence;
  } else {
    throw AppError.malformedRequest('Trường verificationEvidence phải là chuỗi.', [
      {
        field: 'verificationEvidence',
        code: 'INVALID_TYPE',
        message: 'verificationEvidence phải là chuỗi.'
      }
    ]);
  }

  return {
    expectedVersion,
    note: raw.note,
    newStatus,
    verificationEvidence
  };
}

export class MonitoringController {
  constructor(
    private readonly monitoringService: MonitoringService,
    private readonly clock: Clock
  ) {}

  /** O01: GET /api/v1/admin/monitoring/dashboard */
  getMonitoringDashboard = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const query = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(query, DASHBOARD_ALLOWED_QUERY_KEYS);

      const rawFrom = extractSingleStringQuery(query, 'from');
      const rawTo = extractSingleStringQuery(query, 'to');

      let from: string;
      let to: string;
      if (rawFrom === undefined && rawTo === undefined) {
        const now = this.clock.now();
        to = now.toISOString();
        from = new Date(now.getTime() - DEFAULT_WINDOW_MS).toISOString();
      } else if (rawFrom !== undefined && rawTo !== undefined) {
        from = parseIsoTimestamp(rawFrom, 'from');
        to = parseIsoTimestamp(rawTo, 'to');
      } else {
        const missingField = rawFrom === undefined ? 'from' : 'to';
        throw AppError.validationFailed('Cần truyền đủ cả hai mốc thời gian from và to.', [
          {
            field: missingField,
            code: 'REQUIRED',
            message: `Thiếu tham số "${missingField}".`
          }
        ]);
      }

      const rawSeverity = extractSingleStringQuery(query, 'severity');
      let severity: AlertSeverity | undefined;
      if (rawSeverity !== undefined && rawSeverity.trim() !== '') {
        const normalized = rawSeverity.trim().toUpperCase();
        if (!VALID_SEVERITIES.has(normalized)) {
          throw AppError.validationFailed('Mức độ cảnh báo không hợp lệ.', [
            { field: 'severity', code: 'INVALID', message: 'severity không hợp lệ.' }
          ]);
        }
        severity = normalized as AlertSeverity;
      }

      const rawSubsystem = extractSingleStringQuery(query, 'subsystem');
      let subsystem: string | undefined;
      if (rawSubsystem !== undefined && rawSubsystem.trim() !== '') {
        const trimmed = rawSubsystem.trim();
        if (trimmed.length > 64) {
          throw AppError.validationFailed('Tên phân hệ tối đa 64 ký tự.', [
            { field: 'subsystem', code: 'MAX_LENGTH', message: 'subsystem tối đa 64 ký tự.' }
          ]);
        }
        subsystem = trimmed;
      }

      const page = parsePageQuery(query);
      const filter: MonitoringFilter = {
        from,
        to,
        ...(severity ? { severity } : {}),
        ...(subsystem ? { subsystem } : {})
      };

      const result = await this.monitoringService.getDashboard(caller, filter, page);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** O02: GET /api/v1/admin/monitoring/alerts/:alertId */
  getMonitoringAlert = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      const alertId = extractSingleUuidParam(req.params.alertId, 'alertId');

      const result = await this.monitoringService.getAlertDetail(caller, alertId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** O03: POST /api/v1/admin/monitoring/alerts/:alertId/actions */
  recordAlertAction = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      const caller = requireCaller(req);
      const alertId = extractSingleUuidParam(req.params.alertId, 'alertId');
      const cmd = parseActionBody(req.body);
      const correlationId = getCorrelationId(req);

      const result = await this.monitoringService.recordAction(caller, alertId, cmd, correlationId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}

export function createMonitoringRouter(
  controller: MonitoringController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const authMiddleware = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/admin/monitoring/dashboard', authMiddleware, controller.getMonitoringDashboard);
  router.get('/admin/monitoring/alerts/:alertId', authMiddleware, controller.getMonitoringAlert);
  router.post(
    '/admin/monitoring/alerts/:alertId/actions',
    authMiddleware,
    controller.recordAlertAction
  );

  return router;
}
