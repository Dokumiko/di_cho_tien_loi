import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { BusinessDate, Id } from '../../../contracts/common.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type {
  CorrectionCommand,
  DiscardCommand,
  DiscardReason,
  EditLotCommand,
  LotAllocation,
  LotFilter,
  LotState,
  ManualLotCommand,
  UseCommand,
  UseNeedCommand,
  UseNeedItem
} from '../../../contracts/inventory.js';
import type { InventoryService } from '../../../application/inventory/inventory-service.js';
import { MAX_STORAGE_LOCATION_LENGTH } from '../../../domain/inventory/lot.js';
import {
  MAX_ITEMS_PER_INVENTORY_REQUEST,
  validateDiscardReason
} from '../../../domain/inventory/stock-change.js';
import { validateIdempotencyKey } from '../../../domain/shared/canonical-hash.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery } from '../middleware/pagination.js';
import {
  assertAllowedKeys,
  assertJsonContentType,
  extractSingleStringQuery,
  extractSingleUuidParam as extractSingleParam,
  isPlainObject,
  parseNullableUuidField,
  parsePositiveIntField,
  parseRequiredStringField,
  parseRequiredUuidField,
  requireCaller
} from './request-validators.js';

/**
 * InventoryController (boundary) for UC-07 T-15 & T-16 (TKCT-BT-1.0, CD-02, API_Backend §5.2):
 * - I01: GET   /api/v1/scopes/:scopeId/lots
 * - I02: GET   /api/v1/scopes/:scopeId/lots/:lotId
 * - I03: GET   /api/v1/scopes/:scopeId/lots/:lotId/storage-guide
 * - I04: POST  /api/v1/scopes/:scopeId/lots
 * - I05: PATCH /api/v1/scopes/:scopeId/lots/:lotId
 * - I06: POST  /api/v1/scopes/:scopeId/use-preview
 * - I07: POST  /api/v1/scopes/:scopeId/uses
 * - I08: POST  /api/v1/scopes/:scopeId/discards
 * - I09: POST  /api/v1/scopes/:scopeId/corrections
 * - I10: GET   /api/v1/scopes/:scopeId/stock-changes/:changeId
 * - I11: GET   /api/v1/scopes/:scopeId/lots/:lotId/changes
 */

const LIST_LOTS_QUERY_KEYS = new Set([
  'q',
  'categoryId',
  'location',
  'state',
  'expiryFrom',
  'expiryTo',
  'page',
  'pageSize'
]);
const LIST_LOT_CHANGES_QUERY_KEYS = new Set(['page', 'pageSize']);

const ADD_LOT_FIELDS = new Set([
  'foodId',
  'enteredName',
  'categoryOverrideId',
  'quantity',
  'conversionId',
  'expiryDate',
  'storageLocation',
  'confirmExpired',
  'reasonNote'
]);
const EDIT_LOT_FIELDS = new Set([
  'expectedVersion',
  'expiryDate',
  'storageLocation',
  'confirmExpired',
  'reasonNote'
]);
const USE_NEED_BODY_FIELDS = new Set(['needs']);
const USE_NEED_ITEM_FIELDS = new Set(['foodId', 'quantity', 'conversionId']);
const ALLOCATION_ITEM_FIELDS = new Set(['lotId', 'expectedLotVersion', 'quantity']);
const USE_COMMAND_FIELDS = new Set(['allocations', 'expectedInventoryVersion', 'confirmed']);
const DISCARD_COMMAND_FIELDS = new Set(['allocations', 'reason', 'reasonNote', 'confirmed']);
const CORRECTION_COMMAND_FIELDS = new Set([
  'lotId',
  'expectedVersion',
  'targetBalance',
  'reasonNote',
  'confirmed'
]);

const VALID_LOT_STATES = new Set<LotState>([
  'VALID',
  'EXPIRING',
  'EXPIRED',
  'USED_UP',
  'DISCARDED'
]);

function parseNullableStringField(value: unknown, field: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw AppError.validationFailed(`Trường "${field}" phải là chuỗi hoặc null.`, [
      {
        field,
        code: 'INVALID_TYPE',
        message: `Trường "${field}" phải là chuỗi hoặc null.`
      }
    ]);
  }
  return value;
}

function parseOptionalBooleanField(value: unknown, field: string): boolean {
  if (value === undefined) {
    return false;
  }
  if (typeof value !== 'boolean') {
    throw AppError.validationFailed(`Trường "${field}" phải là boolean.`, [
      {
        field,
        code: 'INVALID_TYPE',
        message: `Trường "${field}" phải là true hoặc false.`
      }
    ]);
  }
  return value;
}

function parseLotFilterQuery(query: Readonly<Record<string, unknown>>): LotFilter {
  assertAllowedKeys(query, LIST_LOTS_QUERY_KEYS);
  const q = extractSingleStringQuery(query, 'q');
  const rawCategoryId = extractSingleStringQuery(query, 'categoryId');
  const location = extractSingleStringQuery(query, 'location');
  const rawState = extractSingleStringQuery(query, 'state');
  const expiryFrom = extractSingleStringQuery(query, 'expiryFrom');
  const expiryTo = extractSingleStringQuery(query, 'expiryTo');

  let categoryId: Id | undefined;
  if (rawCategoryId !== undefined) {
    categoryId = parseRequiredUuidField(rawCategoryId, 'categoryId');
  }

  if (location !== undefined && location.length > MAX_STORAGE_LOCATION_LENGTH) {
    throw AppError.validationFailed('Tham số location vượt quá 200 ký tự.', [
      {
        field: 'location',
        code: 'INVALID_LENGTH',
        message: `Tham số location tối đa ${MAX_STORAGE_LOCATION_LENGTH} ký tự.`
      }
    ]);
  }

  let state: LotState | undefined;
  if (rawState !== undefined) {
    if (!VALID_LOT_STATES.has(rawState as LotState)) {
      throw AppError.validationFailed('Tham số state không hợp lệ.', [
        {
          field: 'state',
          code: 'INVALID_ENUM',
          message: 'state phải là VALID, EXPIRING, EXPIRED, USED_UP hoặc DISCARDED.'
        }
      ]);
    }
    state = rawState as LotState;
  }

  return {
    q,
    categoryId,
    location,
    state,
    expiryFrom: expiryFrom as BusinessDate | undefined,
    expiryTo: expiryTo as BusinessDate | undefined
  };
}

function parseManualLotBody(body: unknown): ManualLotCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, ADD_LOT_FIELDS);

  if (body.foodId === null || body.foodId === undefined) {
    throw AppError.validationFailed('Nhập lô thủ công bắt buộc chọn thực phẩm chuẩn ACTIVE.', [
      {
        field: 'foodId',
        code: 'REQUIRED',
        message: 'Trường foodId là bắt buộc khi nhập lô thủ công.'
      }
    ]);
  }

  const foodId = parseRequiredUuidField(body.foodId, 'foodId');
  const enteredName = parseRequiredStringField(body.enteredName, 'enteredName');
  const categoryOverrideId = parseNullableUuidField(
    body.categoryOverrideId,
    'categoryOverrideId'
  );
  const quantity = parseRequiredStringField(body.quantity, 'quantity');
  const conversionId = parseRequiredUuidField(body.conversionId, 'conversionId');
  const expiryDate = parseRequiredStringField(body.expiryDate, 'expiryDate') as BusinessDate;
  const storageLocation = parseRequiredStringField(body.storageLocation, 'storageLocation');
  const confirmExpired = parseOptionalBooleanField(body.confirmExpired, 'confirmExpired');
  const reasonNote = parseNullableStringField(body.reasonNote, 'reasonNote');

  return {
    foodId,
    enteredName,
    categoryOverrideId,
    quantity,
    conversionId,
    expiryDate,
    storageLocation,
    confirmExpired,
    reasonNote
  };
}

function parseEditLotBody(body: unknown): EditLotCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, EDIT_LOT_FIELDS);

  const expectedVersion = parsePositiveIntField(body.expectedVersion, 'expectedVersion');
  const expiryDate = parseRequiredStringField(body.expiryDate, 'expiryDate') as BusinessDate;
  const storageLocation = parseRequiredStringField(body.storageLocation, 'storageLocation');
  const confirmExpired = parseOptionalBooleanField(body.confirmExpired, 'confirmExpired');
  const reasonNote = parseNullableStringField(body.reasonNote, 'reasonNote');

  return {
    expectedVersion,
    expiryDate,
    storageLocation,
    confirmExpired,
    reasonNote
  };
}

function parseRequiredBooleanField(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw AppError.validationFailed(`Trường "${field}" phải là boolean.`, [
      {
        field,
        code: 'INVALID_TYPE',
        message: `Trường "${field}" phải là true hoặc false.`
      }
    ]);
  }
  return value;
}

function parseOptionalNullablePositiveIntField(value: unknown, field: string): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  return parsePositiveIntField(value, field);
}

function parseUseNeedBody(body: unknown): UseNeedCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, USE_NEED_BODY_FIELDS);

  if (!Array.isArray(body.needs)) {
    throw AppError.validationFailed('Trường "needs" phải là danh sách nhu cầu.', [
      {
        field: 'needs',
        code: 'INVALID_TYPE',
        message: 'needs phải là mảng gồm 1..100 mục.'
      }
    ]);
  }
  if (body.needs.length < 1 || body.needs.length > MAX_ITEMS_PER_INVENTORY_REQUEST) {
    throw AppError.validationFailed(
      `Danh sách nhu cầu phải có từ 1 đến ${MAX_ITEMS_PER_INVENTORY_REQUEST} mục.`,
      [
        {
          field: 'needs',
          code: 'INVALID_LENGTH',
          message: `Số lượng nhu cầu phải nằm trong khoảng 1..${MAX_ITEMS_PER_INVENTORY_REQUEST}.`
        }
      ]
    );
  }

  const needs: UseNeedItem[] = [];
  for (let i = 0; i < body.needs.length; i += 1) {
    const rawItem = body.needs[i];
    if (!isPlainObject(rawItem)) {
      throw AppError.malformedRequest(`Phần tử needs[${i}] phải là JSON object.`);
    }
    assertAllowedKeys(rawItem, USE_NEED_ITEM_FIELDS);
    const foodId = parseRequiredUuidField(rawItem.foodId, `needs[${i}].foodId`);
    const quantity = parseRequiredStringField(rawItem.quantity, `needs[${i}].quantity`);
    const conversionId = parseRequiredUuidField(rawItem.conversionId, `needs[${i}].conversionId`);
    needs.push({ foodId, quantity, conversionId });
  }

  return { needs };
}

function parseAllocationsArray(raw: unknown): LotAllocation[] {
  if (!Array.isArray(raw)) {
    throw AppError.validationFailed('Trường "allocations" phải là mảng phân bổ lô.', [
      {
        field: 'allocations',
        code: 'INVALID_TYPE',
        message: 'allocations phải là mảng gồm 1..100 phân bổ.'
      }
    ]);
  }
  if (raw.length < 1 || raw.length > MAX_ITEMS_PER_INVENTORY_REQUEST) {
    throw AppError.validationFailed(
      `Danh sách phân bổ phải chứa từ 1 đến ${MAX_ITEMS_PER_INVENTORY_REQUEST} lô.`,
      [
        {
          field: 'allocations',
          code: 'INVALID_LENGTH',
          message: `Số lượng lô phân bổ phải nằm trong khoảng 1..${MAX_ITEMS_PER_INVENTORY_REQUEST}.`
        }
      ]
    );
  }

  const allocations: LotAllocation[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isPlainObject(entry)) {
      throw AppError.malformedRequest(`Phần tử allocations[${i}] phải là JSON object.`);
    }
    assertAllowedKeys(entry, ALLOCATION_ITEM_FIELDS);
    const lotId = parseRequiredUuidField(entry.lotId, `allocations[${i}].lotId`);
    const expectedLotVersion = parsePositiveIntField(
      entry.expectedLotVersion,
      `allocations[${i}].expectedLotVersion`
    );
    const quantity = parseRequiredStringField(entry.quantity, `allocations[${i}].quantity`);
    allocations.push({ lotId, expectedLotVersion, quantity });
  }

  return allocations;
}

function parseUseCommandBody(body: unknown): UseCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, USE_COMMAND_FIELDS);

  const allocations = parseAllocationsArray(body.allocations);
  const expectedInventoryVersion = parseOptionalNullablePositiveIntField(
    body.expectedInventoryVersion,
    'expectedInventoryVersion'
  );
  const confirmed = parseRequiredBooleanField(body.confirmed, 'confirmed');

  return {
    allocations,
    expectedInventoryVersion,
    confirmed
  };
}

function parseDiscardCommandBody(body: unknown): DiscardCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, DISCARD_COMMAND_FIELDS);

  const allocations = parseAllocationsArray(body.allocations);
  const reason: DiscardReason = validateDiscardReason(body.reason);
  const reasonNote = parseRequiredStringField(body.reasonNote, 'reasonNote');
  const confirmed = parseRequiredBooleanField(body.confirmed, 'confirmed');

  return {
    allocations,
    reason,
    reasonNote,
    confirmed
  };
}

function parseCorrectionCommandBody(body: unknown): CorrectionCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, CORRECTION_COMMAND_FIELDS);

  const lotId = parseRequiredUuidField(body.lotId, 'lotId');
  const expectedVersion = parsePositiveIntField(body.expectedVersion, 'expectedVersion');
  const targetBalance = parseRequiredStringField(body.targetBalance, 'targetBalance');
  const reasonNote = parseRequiredStringField(body.reasonNote, 'reasonNote');
  const confirmed = parseRequiredBooleanField(body.confirmed, 'confirmed');

  return {
    lotId,
    expectedVersion,
    targetBalance,
    reasonNote,
    confirmed
  };
}

export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  // I01: GET /api/v1/scopes/:scopeId/lots
  listLots = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const query = req.query as Record<string, unknown>;
      const filter = parseLotFilterQuery(query);
      const page = parsePageQuery(query);
      const result = await this.inventoryService.listLots(caller, scopeId, filter, page);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // I02: GET /api/v1/scopes/:scopeId/lots/:lotId
  getLot = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const lotId = extractSingleParam(req.params.lotId, 'lotId');
      const result = await this.inventoryService.getLot(caller, scopeId, lotId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // I03: GET /api/v1/scopes/:scopeId/lots/:lotId/storage-guide
  getStorageGuide = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const lotId = extractSingleParam(req.params.lotId, 'lotId');
      const result = await this.inventoryService.getStorageGuide(caller, scopeId, lotId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // I04: POST /api/v1/scopes/:scopeId/lots
  addLot = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawKey = req.header('Idempotency-Key');
      validateIdempotencyKey(rawKey);
      const cmd = parseManualLotBody(req.body);
      const correlationId = getCorrelationId(req);
      const { receipt, replayed } = await this.inventoryService.addLot(
        caller,
        scopeId,
        cmd,
        rawKey,
        correlationId
      );
      if (replayed) {
        res.setHeader('Idempotency-Replayed', 'true');
        res.status(200).json(receipt);
        return;
      }
      const createdLotId = receipt.lines[0]?.lotId;
      if (createdLotId) {
        res.location(`/api/v1/scopes/${scopeId}/lots/${createdLotId}`);
      }
      res.status(201).json(receipt);
    } catch (error) {
      next(error);
    }
  };

  // I05: PATCH /api/v1/scopes/:scopeId/lots/:lotId
  editLot = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const lotId = extractSingleParam(req.params.lotId, 'lotId');
      const cmd = parseEditLotBody(req.body);
      const correlationId = getCorrelationId(req);
      const result = await this.inventoryService.editLot(
        caller,
        scopeId,
        lotId,
        cmd,
        correlationId
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // I06: POST /api/v1/scopes/:scopeId/use-preview
  previewUse = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const cmd = parseUseNeedBody(req.body);
      const result = await this.inventoryService.previewUse(caller, scopeId, cmd);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // I07: POST /api/v1/scopes/:scopeId/uses
  confirmUse = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawKey = req.header('Idempotency-Key');
      validateIdempotencyKey(rawKey);
      const cmd = parseUseCommandBody(req.body);
      const correlationId = getCorrelationId(req);
      const { receipt, replayed } = await this.inventoryService.confirmUse(
        caller,
        scopeId,
        cmd,
        rawKey,
        correlationId
      );
      if (replayed) {
        res.setHeader('Idempotency-Replayed', 'true');
        res.status(200).json(receipt);
        return;
      }
      res.setHeader('Location', `/api/v1/scopes/${scopeId}/stock-changes/${receipt.changeId}`);
      res.status(201).json(receipt);
    } catch (error) {
      next(error);
    }
  };

  // I08: POST /api/v1/scopes/:scopeId/discards
  discard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawKey = req.header('Idempotency-Key');
      validateIdempotencyKey(rawKey);
      const cmd = parseDiscardCommandBody(req.body);
      const correlationId = getCorrelationId(req);
      const { receipt, replayed } = await this.inventoryService.discard(
        caller,
        scopeId,
        cmd,
        rawKey,
        correlationId
      );
      if (replayed) {
        res.setHeader('Idempotency-Replayed', 'true');
        res.status(200).json(receipt);
        return;
      }
      res.setHeader('Location', `/api/v1/scopes/${scopeId}/stock-changes/${receipt.changeId}`);
      res.status(201).json(receipt);
    } catch (error) {
      next(error);
    }
  };

  // I09: POST /api/v1/scopes/:scopeId/corrections
  correct = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawKey = req.header('Idempotency-Key');
      validateIdempotencyKey(rawKey);
      const cmd = parseCorrectionCommandBody(req.body);
      const correlationId = getCorrelationId(req);
      const { receipt, replayed } = await this.inventoryService.correct(
        caller,
        scopeId,
        cmd,
        rawKey,
        correlationId
      );
      if (replayed) {
        res.setHeader('Idempotency-Replayed', 'true');
        res.status(200).json(receipt);
        return;
      }
      res.setHeader('Location', `/api/v1/scopes/${scopeId}/stock-changes/${receipt.changeId}`);
      res.status(201).json(receipt);
    } catch (error) {
      next(error);
    }
  };

  // I10: GET /api/v1/scopes/:scopeId/stock-changes/:changeId
  getChange = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const changeId = extractSingleParam(req.params.changeId, 'changeId');
      const result = await this.inventoryService.getChange(caller, scopeId, changeId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // I11: GET /api/v1/scopes/:scopeId/lots/:lotId/changes
  listLotChanges = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const lotId = extractSingleParam(req.params.lotId, 'lotId');
      const query = req.query as Record<string, unknown>;
      assertAllowedKeys(query, LIST_LOT_CHANGES_QUERY_KEYS);
      const page = parsePageQuery(query);
      const result = await this.inventoryService.listLotChanges(caller, scopeId, lotId, page);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}

export function createInventoryRouter(
  controller: InventoryController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/scopes/:scopeId/lots', requireAuth, controller.listLots);
  router.post('/scopes/:scopeId/lots', requireAuth, controller.addLot);
  router.get('/scopes/:scopeId/lots/:lotId', requireAuth, controller.getLot);
  router.patch('/scopes/:scopeId/lots/:lotId', requireAuth, controller.editLot);
  router.get(
    '/scopes/:scopeId/lots/:lotId/storage-guide',
    requireAuth,
    controller.getStorageGuide
  );
  router.get('/scopes/:scopeId/lots/:lotId/changes', requireAuth, controller.listLotChanges);
  router.post('/scopes/:scopeId/use-preview', requireAuth, controller.previewUse);
  router.post('/scopes/:scopeId/uses', requireAuth, controller.confirmUse);
  router.post('/scopes/:scopeId/discards', requireAuth, controller.discard);
  router.post('/scopes/:scopeId/corrections', requireAuth, controller.correct);
  router.get('/scopes/:scopeId/stock-changes/:changeId', requireAuth, controller.getChange);

  return router;
}
