import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { ModerationTargetType } from '../../../contracts/content-flag.js';
import { AppError } from '../../../contracts/errors.js';
import {
  MODERATION_CASE_STATUSES,
  MODERATION_DECISION_TYPES,
  MODERATION_STANDARD_TYPES,
  MODERATION_TARGET_TYPES,
  type ModerationCaseStatus,
  type ModerationDecisionCommand,
  type ModerationDecisionType,
  type ModerationListFilter,
  type ModerationStandardRef,
  type ModerationStandardType
} from '../../../contracts/moderation.js';
import type { ModerationService } from '../../../application/admin/moderation-service.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery, parseUuidParam } from '../middleware/pagination.js';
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
 * ModerationController (boundary) for UC-14 / ST-41 (TKCT-BT-1.0, CD-05, API_Backend §5.5):
 * - M01: GET  /api/v1/admin/moderation-cases
 * - M02: GET  /api/v1/admin/moderation-cases/:caseId
 * - M03: POST /api/v1/admin/moderation-cases/:caseId/decision
 */

const VALID_STATUSES = new Set<string>(MODERATION_CASE_STATUSES);
const VALID_TARGET_TYPES = new Set<string>(MODERATION_TARGET_TYPES);
const VALID_DECISIONS = new Set<string>(MODERATION_DECISION_TYPES);
const VALID_STANDARD_TYPES = new Set<string>(MODERATION_STANDARD_TYPES);

const LIST_ALLOWED_QUERY_KEYS = new Set(['status', 'targetType', 'from', 'to', 'page', 'pageSize']);
const EMPTY_QUERY_KEYS = new Set<string>();
const DECISION_ALLOWED_FIELDS = new Set(['expectedVersion', 'decision', 'standard', 'reason']);
const STANDARD_ALLOWED_FIELDS = new Set(['type', 'id']);

const ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function parseOptionalIsoInstant(value: string | undefined, field: string): string | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const trimmed = value.trim();
  if (!ISO_TIMESTAMP_REGEX.test(trimmed) || Number.isNaN(Date.parse(trimmed))) {
    throw AppError.validationFailed('Mốc thời gian không hợp lệ.', [
      { field, code: 'INVALID_TIMESTAMP', message: `Trường "${field}" phải là ISO-8601 timestamp.` }
    ]);
  }
  return new Date(trimmed).toISOString();
}

function parseDecisionBody(raw: unknown): ModerationDecisionCommand {
  if (!isPlainObject(raw)) {
    throw AppError.malformedRequest('Dữ liệu quyết định kiểm duyệt phải là đối tượng JSON.');
  }

  assertAllowedBodyKeys(raw, DECISION_ALLOWED_FIELDS);

  const expectedVersion = raw.expectedVersion;
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isInteger(expectedVersion) ||
    expectedVersion < 1
  ) {
    throw AppError.validationFailed('Phiên bản vụ kiểm duyệt không hợp lệ.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_VERSION',
        message: 'expectedVersion phải là số nguyên >= 1.'
      }
    ]);
  }

  const decision = raw.decision;
  if (typeof decision !== 'string' || !VALID_DECISIONS.has(decision)) {
    throw AppError.validationFailed('Quyết định kiểm duyệt không hợp lệ.', [
      {
        field: 'decision',
        code: 'INVALID_DECISION',
        message: 'decision phải là APPROVED, STANDARDIZED hoặc REJECTED.'
      }
    ]);
  }

  let standard: ModerationStandardRef | null | undefined;
  if (raw.standard === undefined || raw.standard === null) {
    standard = raw.standard;
  } else {
    if (!isPlainObject(raw.standard)) {
      throw AppError.malformedRequest('Trường standard phải là đối tượng JSON.', [
        { field: 'standard', code: 'INVALID_TYPE', message: 'standard phải là đối tượng.' }
      ]);
    }
    assertAllowedBodyKeys(raw.standard, STANDARD_ALLOWED_FIELDS, 'standard');
    if (typeof raw.standard.type !== 'string' || !VALID_STANDARD_TYPES.has(raw.standard.type)) {
      throw AppError.validationFailed('Loại đích chuẩn hóa không hợp lệ.', [
        {
          field: 'standard.type',
          code: 'INVALID',
          message: 'standard.type phải là FOOD, UNIT hoặc DIETARY_RULE.'
        }
      ]);
    }
    if (typeof raw.standard.id !== 'string') {
      throw AppError.validationFailed('Mã đích chuẩn hóa không hợp lệ.', [
        { field: 'standard.id', code: 'INVALID_UUID', message: 'standard.id phải là UUID hợp lệ.' }
      ]);
    }
    const id = parseUuidParam(raw.standard.id, 'standard.id');
    standard = {
      type: raw.standard.type as ModerationStandardType,
      id
    };
  }

  let reason: string | null | undefined;
  if (raw.reason === undefined || raw.reason === null) {
    reason = raw.reason;
  } else if (typeof raw.reason === 'string') {
    reason = raw.reason;
  } else {
    throw AppError.malformedRequest('Trường reason phải là chuỗi.', [
      { field: 'reason', code: 'INVALID_TYPE', message: 'reason phải là chuỗi.' }
    ]);
  }

  return {
    expectedVersion,
    decision: decision as ModerationDecisionType,
    standard,
    reason
  };
}

export class ModerationController {
  constructor(private readonly moderationService: ModerationService) {}

  /** M01: GET /api/v1/admin/moderation-cases */
  listModerationCases = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const query = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(query, LIST_ALLOWED_QUERY_KEYS);

      const rawStatus = extractSingleStringQuery(query, 'status');
      let status: ModerationCaseStatus = 'PENDING';
      if (rawStatus !== undefined && rawStatus.trim() !== '') {
        const normalized = rawStatus.trim().toUpperCase();
        if (!VALID_STATUSES.has(normalized)) {
          throw AppError.validationFailed('Trạng thái vụ kiểm duyệt không hợp lệ.', [
            { field: 'status', code: 'INVALID', message: 'Trạng thái không hợp lệ.' }
          ]);
        }
        status = normalized as ModerationCaseStatus;
      }

      const rawTargetType = extractSingleStringQuery(query, 'targetType');
      let targetType: ModerationTargetType | undefined;
      if (rawTargetType !== undefined && rawTargetType.trim() !== '') {
        const normalized = rawTargetType.trim().toUpperCase();
        if (!VALID_TARGET_TYPES.has(normalized)) {
          throw AppError.validationFailed('Loại đối tượng kiểm duyệt không hợp lệ.', [
            { field: 'targetType', code: 'INVALID', message: 'targetType không hợp lệ.' }
          ]);
        }
        targetType = normalized as ModerationTargetType;
      }

      const from = parseOptionalIsoInstant(extractSingleStringQuery(query, 'from'), 'from');
      const to = parseOptionalIsoInstant(extractSingleStringQuery(query, 'to'), 'to');
      const page = parsePageQuery(query);

      const filter: ModerationListFilter = {
        status,
        ...(targetType ? { targetType } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {})
      };

      const result = await this.moderationService.listCases(caller, filter, page);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** M02: GET /api/v1/admin/moderation-cases/:caseId */
  getModerationCase = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      const caseId = extractSingleUuidParam(req.params.caseId, 'caseId');

      const result = await this.moderationService.getCase(caller, caseId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** M03: POST /api/v1/admin/moderation-cases/:caseId/decision */
  decideModerationCase = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      assertJsonContentType(req);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      const caller = requireCaller(req);
      const caseId = extractSingleUuidParam(req.params.caseId, 'caseId');
      const cmd = parseDecisionBody(req.body);
      const correlationId = getCorrelationId(req);

      const result = await this.moderationService.decide(caller, caseId, cmd, correlationId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}

export function createModerationRouter(
  controller: ModerationController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const authMiddleware = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/admin/moderation-cases', authMiddleware, controller.listModerationCases);
  router.get('/admin/moderation-cases/:caseId', authMiddleware, controller.getModerationCase);
  router.post(
    '/admin/moderation-cases/:caseId/decision',
    authMiddleware,
    controller.decideModerationCase
  );

  return router;
}
