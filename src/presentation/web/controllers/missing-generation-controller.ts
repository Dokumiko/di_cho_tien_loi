import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { BusinessDate, Id, Version } from '../../../contracts/common.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type {
  ConfirmMissingGenerationCommand,
  ShortageSnapshot
} from '../../../contracts/meal.js';
import type {
  PeriodType,
  SourceListVersion,
  TargetSelection
} from '../../../contracts/shopping.js';
import type { MissingGenerationService } from '../../../application/meal/missing-generation-service.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import {
  assertAllowedBodyKeys,
  assertAllowedQueryKeys,
  assertJsonContentType,
  extractSingleUuidParam as extractSingleParam,
  isPlainObject
} from './request-validators.js';

/**
 * MissingGenerationController (boundary) — UC-09 (TKCT-BT-1.0, CD-04, API_Backend §5.4):
 * - E1: POST /api/v1/scopes/:scopeId/meal-plans/:planId/missing-preview
 * - E2: POST /api/v1/scopes/:scopeId/meal-plans/:planId/missing-generations
 */

const EMPTY_QUERY_KEYS = new Set<string>();
const TARGET_MERGE_KEYS = new Set(['mode', 'targetListId']);
const TARGET_NEW_KEYS = new Set(['mode', 'newList']);
const NEW_LIST_KEYS = new Set(['name', 'periodType', 'startDate', 'endDate']);
const CONFIRM_BODY_KEYS = new Set(['target', 'snapshot', 'previewFingerprint', 'confirmed']);
const SNAPSHOT_KEYS = new Set([
  'planVersion',
  'inventoryVersion',
  'businessDate',
  'targetListVersion',
  'sourceListVersions'
]);
const SOURCE_LIST_VERSION_KEYS = new Set(['listId', 'version']);

function parseTargetSelectionBody(raw: unknown, prefix = ''): TargetSelection {
  if (!isPlainObject(raw)) {
    throw AppError.malformedRequest('Đích danh sách phải là đối tượng JSON.', [
      {
        field: prefix || 'target',
        code: 'INVALID_TYPE',
        message: 'TargetSelection phải là đối tượng JSON.'
      }
    ]);
  }

  const modeField = prefix ? `${prefix}.mode` : 'mode';
  if (raw.mode === 'MERGE') {
    assertAllowedBodyKeys(raw, TARGET_MERGE_KEYS, prefix);
    if (typeof raw.targetListId !== 'string') {
      throw AppError.malformedRequest('Thiếu hoặc sai kiểu targetListId cho chế độ MERGE.', [
        {
          field: prefix ? `${prefix}.targetListId` : 'targetListId',
          code: 'REQUIRED',
          message: 'targetListId phải là chuỗi UUID hợp lệ.'
        }
      ]);
    }
    return {
      mode: 'MERGE',
      targetListId: raw.targetListId
    };
  }

  if (raw.mode === 'NEW') {
    assertAllowedBodyKeys(raw, TARGET_NEW_KEYS, prefix);
    const newListPrefix = prefix ? `${prefix}.newList` : 'newList';
    if (!isPlainObject(raw.newList)) {
      throw AppError.malformedRequest('Thiếu hoặc sai kiểu newList cho chế độ NEW.', [
        {
          field: newListPrefix,
          code: 'REQUIRED',
          message: 'newList phải là đối tượng JSON chứa name, periodType, startDate, endDate.'
        }
      ]);
    }
    assertAllowedBodyKeys(raw.newList, NEW_LIST_KEYS, newListPrefix);

    if (
      typeof raw.newList.name !== 'string' ||
      typeof raw.newList.periodType !== 'string' ||
      typeof raw.newList.startDate !== 'string' ||
      typeof raw.newList.endDate !== 'string'
    ) {
      throw AppError.malformedRequest(
        'name, periodType, startDate và endDate của newList bắt buộc là chuỗi.',
        [
          {
            field: newListPrefix,
            code: 'REQUIRED',
            message: 'Thiếu hoặc sai kiểu trường trong newList.'
          }
        ]
      );
    }

    return {
      mode: 'NEW',
      newList: {
        name: raw.newList.name,
        periodType: raw.newList.periodType as PeriodType,
        startDate: raw.newList.startDate as BusinessDate,
        endDate: raw.newList.endDate as BusinessDate
      }
    };
  }

  throw AppError.validationFailed('Chế độ đích danh sách phải là NEW hoặc MERGE.', [
    {
      field: modeField,
      code: 'INVALID_ENUM',
      message: 'mode phải là NEW hoặc MERGE.'
    }
  ]);
}

function parseSnapshotBody(raw: unknown): ShortageSnapshot {
  if (!isPlainObject(raw)) {
    throw AppError.malformedRequest('Trường snapshot bắt buộc phải là đối tượng JSON.', [
      {
        field: 'snapshot',
        code: 'REQUIRED',
        message: 'snapshot là bắt buộc.'
      }
    ]);
  }
  assertAllowedBodyKeys(raw, SNAPSHOT_KEYS, 'snapshot');

  if (
    typeof raw.planVersion !== 'number' ||
    !Number.isInteger(raw.planVersion) ||
    typeof raw.inventoryVersion !== 'number' ||
    !Number.isInteger(raw.inventoryVersion) ||
    typeof raw.businessDate !== 'string'
  ) {
    throw AppError.malformedRequest(
      'snapshot phải có planVersion, inventoryVersion (số nguyên) và businessDate (chuỗi).',
      [
        {
          field: 'snapshot',
          code: 'INVALID_TYPE',
          message: 'Thiếu hoặc sai kiểu dữ liệu trong snapshot.'
        }
      ]
    );
  }

  if (
    raw.targetListVersion !== null &&
    (typeof raw.targetListVersion !== 'number' || !Number.isInteger(raw.targetListVersion))
  ) {
    throw AppError.malformedRequest('snapshot.targetListVersion phải là số nguyên hoặc null.', [
      {
        field: 'snapshot.targetListVersion',
        code: 'INVALID_TYPE',
        message: 'targetListVersion phải là số nguyên hoặc null.'
      }
    ]);
  }

  if (!Array.isArray(raw.sourceListVersions)) {
    throw AppError.malformedRequest('snapshot.sourceListVersions phải là mảng.', [
      {
        field: 'snapshot.sourceListVersions',
        code: 'REQUIRED_ARRAY',
        message: 'sourceListVersions phải là mảng.'
      }
    ]);
  }

  const sourceListVersions: SourceListVersion[] = [];
  for (let i = 0; i < raw.sourceListVersions.length; i += 1) {
    const item = raw.sourceListVersions[i];
    const itemPrefix = `snapshot.sourceListVersions[${i}]`;
    if (!isPlainObject(item)) {
      throw AppError.malformedRequest(`Phần tử ${itemPrefix} phải là đối tượng JSON.`, [
        {
          field: itemPrefix,
          code: 'INVALID_TYPE',
          message: 'Mỗi phần tử sourceListVersions phải là đối tượng JSON.'
        }
      ]);
    }
    assertAllowedBodyKeys(item, SOURCE_LIST_VERSION_KEYS, itemPrefix);
    if (
      typeof item.listId !== 'string' ||
      typeof item.version !== 'number' ||
      !Number.isInteger(item.version)
    ) {
      throw AppError.malformedRequest(`${itemPrefix} yêu cầu listId (chuỗi) và version (số nguyên).`, [
        {
          field: itemPrefix,
          code: 'INVALID_TYPE',
          message: 'listId phải là chuỗi và version phải là số nguyên.'
        }
      ]);
    }
    sourceListVersions.push({
      listId: item.listId,
      version: item.version as Version
    });
  }

  return {
    planVersion: raw.planVersion as Version,
    inventoryVersion: raw.inventoryVersion as Version,
    businessDate: raw.businessDate as BusinessDate,
    targetListVersion: raw.targetListVersion as Version | null,
    sourceListVersions
  };
}

function parseConfirmBody(body: unknown): ConfirmMissingGenerationCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Thân yêu cầu xác nhận sinh danh sách phải là đối tượng JSON.');
  }
  assertAllowedBodyKeys(body, CONFIRM_BODY_KEYS);

  const target = parseTargetSelectionBody(body.target, 'target');
  const snapshot = parseSnapshotBody(body.snapshot);

  if (typeof body.previewFingerprint !== 'string') {
    throw AppError.malformedRequest('previewFingerprint bắt buộc phải là chuỗi.', [
      {
        field: 'previewFingerprint',
        code: 'REQUIRED',
        message: 'previewFingerprint là bắt buộc.'
      }
    ]);
  }

  if (typeof body.confirmed !== 'boolean') {
    throw AppError.malformedRequest('confirmed bắt buộc phải là kiểu boolean.', [
      {
        field: 'confirmed',
        code: 'INVALID_TYPE',
        message: 'confirmed phải là boolean.'
      }
    ]);
  }

  return {
    target,
    snapshot,
    previewFingerprint: body.previewFingerprint,
    confirmed: body.confirmed
  };
}

export class MissingGenerationController {
  constructor(private readonly missingGenerationService: MissingGenerationService) {}

  /**
   * E1 `previewMissingGeneration`: POST /api/v1/scopes/:scopeId/meal-plans/:planId/missing-preview
   */
  previewMissingGeneration = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const planId = extractSingleParam(req.params.planId, 'planId');
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const target = parseTargetSelectionBody(req.body);
      const preview = await this.missingGenerationService.preview(caller, scopeId, planId, target);
      res.status(200).json(preview);
    } catch (err) {
      next(err);
    }
  };

  /**
   * E2 `confirmMissingGeneration`: POST /api/v1/scopes/:scopeId/meal-plans/:planId/missing-generations
   */
  confirmMissingGeneration = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const planId = extractSingleParam(req.params.planId, 'planId');
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const rawKey = req.header('Idempotency-Key');
      const cmd = parseConfirmBody(req.body);

      const result = await this.missingGenerationService.confirm(
        caller,
        scopeId,
        planId,
        cmd,
        rawKey ?? '',
        getCorrelationId(req)
      );

      if (result.replayed) {
        res.setHeader('Idempotency-Replayed', 'true');
        res.status(200).json(result.receipt);
        return;
      }

      const statusCode = result.receipt.resultCode === 'UPDATED' ? 201 : 200;
      if (statusCode === 201 && result.receipt.listId) {
        res.location(`/api/v1/scopes/${scopeId}/shopping-lists/${result.receipt.listId}`);
      }
      res.status(statusCode).json(result.receipt);
    } catch (err) {
      next(err);
    }
  };
}

export function createMissingGenerationRouter(
  controller: MissingGenerationController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const auth = createAuthMiddleware(accessGuard, sessionCookieName);

  router.post(
    '/scopes/:scopeId/meal-plans/:planId/missing-preview',
    auth,
    controller.previewMissingGeneration
  );
  router.post(
    '/scopes/:scopeId/meal-plans/:planId/missing-generations',
    auth,
    controller.confirmMissingGeneration
  );

  return router;
}
