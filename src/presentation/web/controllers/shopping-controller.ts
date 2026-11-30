import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { BusinessDate, Id } from '../../../contracts/common.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type {
  AddItemInput,
  AssignItemInput,
  ChangeScopeInput,
  CreateListInput,
  EditItemInput,
  EditListInput,
  FoodInput,
  HideItemInput,
  HideListInput,
  ItemFilter,
  ListFilter,
  ListStatus,
  PeriodType,
  PreviewScopeChangeInput,
  PurchaseCommand,
  PurchaseState
} from '../../../contracts/shopping.js';
import type { ShoppingService } from '../../../application/shopping/shopping-service.js';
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
 * ShoppingController (boundary) for UC-05 S00–S10 (TKCT-BT-1.0, CD-02, API_Backend §5.2):
 * - S01: GET    /api/v1/scopes/:scopeId/shopping-lists
 * - S02: GET    /api/v1/scopes/:scopeId/shopping-lists/:listId
 * - S03: POST   /api/v1/scopes/:scopeId/shopping-lists
 * - S04: PATCH  /api/v1/scopes/:scopeId/shopping-lists/:listId
 * - S05: POST   /api/v1/scopes/:scopeId/shopping-lists/:listId/hide
 * - S06: POST   /api/v1/scopes/:scopeId/shopping-lists/:listId/items
 * - S07: PATCH  /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId
 * - S08: POST   /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId/hide
 * - S00: POST   /api/v1/scopes/:scopeId/shopping-lists/:listId/scope-preview  [BT-R03]
 * - S09: POST   /api/v1/scopes/:scopeId/shopping-lists/:listId/scope
 * - S10: PUT    /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId/assignee
 */

const LIST_LISTS_QUERY_KEYS = new Set([
  'periodType',
  'status',
  'fromDate',
  'toDate',
  'page',
  'pageSize'
]);
const GET_LIST_QUERY_KEYS = new Set(['categoryId', 'assignedTo', 'purchaseState']);

const FOOD_INPUT_FIELDS = new Set([
  'foodId',
  'enteredName',
  'categoryOverrideId',
  'quantity',
  'conversionId'
]);
const CREATE_LIST_FIELDS = new Set(['name', 'periodType', 'startDate', 'endDate', 'items']);
const EDIT_LIST_FIELDS = new Set([
  'expectedListVersion',
  'name',
  'periodType',
  'startDate',
  'endDate'
]);
const HIDE_LIST_FIELDS = new Set(['expectedListVersion', 'confirmed']);
const ADD_ITEM_FIELDS = new Set([
  'expectedListVersion',
  'foodId',
  'enteredName',
  'categoryOverrideId',
  'quantity',
  'conversionId'
]);
const EDIT_ITEM_FIELDS = new Set([
  'expectedListVersion',
  'expectedItemVersion',
  'foodId',
  'enteredName',
  'categoryOverrideId',
  'quantity',
  'conversionId'
]);
const HIDE_ITEM_FIELDS = new Set(['expectedListVersion', 'expectedItemVersion', 'confirmed']);
const PREVIEW_SCOPE_FIELDS = new Set(['targetScopeId']);
const CHANGE_SCOPE_FIELDS = new Set([
  'expectedListVersion',
  'targetScopeId',
  'confirmDetachPlanSources'
]);
const ASSIGN_ITEM_FIELDS = new Set([
  'expectedListVersion',
  'expectedItemVersion',
  'assigneeId'
]);
const PURCHASE_COMMAND_FIELDS = new Set([
  'expectedListVersion',
  'itemId',
  'expectedItemVersion',
  'actualQuantity',
  'conversionId',
  'expiryDate',
  'storageLocation',
  'confirmExcess',
  'confirmed'
]);

const VALID_PERIOD_TYPES = new Set<PeriodType>(['DAY', 'WEEK']);
const VALID_LIST_STATUSES = new Set<ListStatus>(['DRAFT', 'SHOPPING', 'COMPLETED']);
const VALID_PURCHASE_STATES = new Set<PurchaseState>(['UNPURCHASED', 'PURCHASED']);

function parsePeriodTypeField(value: unknown, field = 'periodType'): PeriodType {
  if (typeof value !== 'string' || !VALID_PERIOD_TYPES.has(value as PeriodType)) {
    throw AppError.validationFailed('Loại kỳ danh sách phải là DAY hoặc WEEK.', [
      {
        field,
        code: 'INVALID_ENUM',
        message: 'Loại kỳ phải là DAY hoặc WEEK.'
      }
    ]);
  }
  return value as PeriodType;
}

function parseFoodInput(raw: unknown, prefix = ''): FoodInput {
  if (!isPlainObject(raw)) {
    throw AppError.malformedRequest('Dữ liệu mặt hàng phải là JSON object hợp lệ.', [
      {
        field: prefix ? prefix.slice(0, -1) : 'item',
        code: 'INVALID_TYPE',
        message: 'Mặt hàng phải là JSON object.'
      }
    ]);
  }
  if (prefix) {
    assertAllowedKeys(raw, FOOD_INPUT_FIELDS, prefix);
  }
  const foodId = parseNullableUuidField(raw.foodId, `${prefix}foodId`);
  const enteredName = parseRequiredStringField(raw.enteredName, `${prefix}enteredName`);
  const categoryOverrideId = parseNullableUuidField(
    raw.categoryOverrideId,
    `${prefix}categoryOverrideId`
  );
  const quantity = parseRequiredStringField(raw.quantity, `${prefix}quantity`);
  const conversionId = parseRequiredUuidField(raw.conversionId, `${prefix}conversionId`);

  return {
    foodId,
    enteredName,
    categoryOverrideId,
    quantity,
    conversionId
  };
}

function parseListFilterQuery(query: Readonly<Record<string, unknown>>): ListFilter {
  assertAllowedKeys(query, LIST_LISTS_QUERY_KEYS);
  const rawPeriod = extractSingleStringQuery(query, 'periodType');
  const rawStatus = extractSingleStringQuery(query, 'status');
  const fromDate = extractSingleStringQuery(query, 'fromDate');
  const toDate = extractSingleStringQuery(query, 'toDate');

  let periodType: PeriodType | undefined;
  if (rawPeriod !== undefined) {
    if (!VALID_PERIOD_TYPES.has(rawPeriod as PeriodType)) {
      throw AppError.validationFailed('Tham số periodType không hợp lệ.', [
        { field: 'periodType', code: 'INVALID_ENUM', message: 'periodType phải là DAY hoặc WEEK.' }
      ]);
    }
    periodType = rawPeriod as PeriodType;
  }

  let status: ListStatus | undefined;
  if (rawStatus !== undefined) {
    if (!VALID_LIST_STATUSES.has(rawStatus as ListStatus)) {
      throw AppError.validationFailed('Tham số status không hợp lệ.', [
        {
          field: 'status',
          code: 'INVALID_ENUM',
          message: 'status phải là DRAFT, SHOPPING hoặc COMPLETED.'
        }
      ]);
    }
    status = rawStatus as ListStatus;
  }

  return {
    periodType,
    status,
    fromDate: fromDate as BusinessDate | undefined,
    toDate: toDate as BusinessDate | undefined
  };
}

function parseItemFilterQuery(query: Readonly<Record<string, unknown>>): ItemFilter {
  assertAllowedKeys(query, GET_LIST_QUERY_KEYS);
  const rawCategoryId = extractSingleStringQuery(query, 'categoryId');
  const rawAssignedTo = extractSingleStringQuery(query, 'assignedTo');
  const rawPurchaseState = extractSingleStringQuery(query, 'purchaseState');

  let categoryId: Id | undefined;
  if (rawCategoryId !== undefined) {
    categoryId = parseRequiredUuidField(rawCategoryId, 'categoryId');
  }

  let assignedTo: Id | undefined;
  if (rawAssignedTo !== undefined) {
    assignedTo = parseRequiredUuidField(rawAssignedTo, 'assignedTo');
  }

  let purchaseState: PurchaseState | undefined;
  if (rawPurchaseState !== undefined) {
    if (!VALID_PURCHASE_STATES.has(rawPurchaseState as PurchaseState)) {
      throw AppError.validationFailed('Tham số purchaseState không hợp lệ.', [
        {
          field: 'purchaseState',
          code: 'INVALID_ENUM',
          message: 'purchaseState phải là UNPURCHASED hoặc PURCHASED.'
        }
      ]);
    }
    purchaseState = rawPurchaseState as PurchaseState;
  }

  return { categoryId, assignedTo, purchaseState };
}

function parseCreateListBody(body: unknown): CreateListInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, CREATE_LIST_FIELDS);

  const name = parseRequiredStringField(body.name, 'name');
  const periodType = parsePeriodTypeField(body.periodType);
  const startDate = parseRequiredStringField(body.startDate, 'startDate') as BusinessDate;
  const endDate = parseRequiredStringField(body.endDate, 'endDate') as BusinessDate;

  if (!Array.isArray(body.items)) {
    throw AppError.validationFailed('Danh sách mặt hàng phải là mảng hợp lệ.', [
      { field: 'items', code: 'INVALID_TYPE', message: 'Trường items phải là mảng.' }
    ]);
  }
  const items = body.items.map((item, idx) => parseFoodInput(item, `items[${idx}].`));

  return { name, periodType, startDate, endDate, items };
}

function parseEditListBody(body: unknown): EditListInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, EDIT_LIST_FIELDS);
  return {
    expectedListVersion: parsePositiveIntField(body.expectedListVersion, 'expectedListVersion'),
    name: parseRequiredStringField(body.name, 'name'),
    periodType: parsePeriodTypeField(body.periodType),
    startDate: parseRequiredStringField(body.startDate, 'startDate') as BusinessDate,
    endDate: parseRequiredStringField(body.endDate, 'endDate') as BusinessDate
  };
}

function parseHideListBody(body: unknown): HideListInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, HIDE_LIST_FIELDS);
  if (typeof body.confirmed !== 'boolean') {
    throw AppError.validationFailed('Trường confirmed phải là boolean.', [
      { field: 'confirmed', code: 'INVALID_TYPE', message: 'confirmed phải là true/false.' }
    ]);
  }
  return {
    expectedListVersion: parsePositiveIntField(body.expectedListVersion, 'expectedListVersion'),
    confirmed: body.confirmed
  };
}

function parseAddItemBody(body: unknown): AddItemInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, ADD_ITEM_FIELDS);
  const expectedListVersion = parsePositiveIntField(
    body.expectedListVersion,
    'expectedListVersion'
  );
  const food = parseFoodInput(body);
  return { expectedListVersion, ...food };
}

function parseEditItemBody(body: unknown): EditItemInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, EDIT_ITEM_FIELDS);
  const expectedListVersion = parsePositiveIntField(
    body.expectedListVersion,
    'expectedListVersion'
  );
  const expectedItemVersion = parsePositiveIntField(
    body.expectedItemVersion,
    'expectedItemVersion'
  );
  const food = parseFoodInput(body);
  return { expectedListVersion, expectedItemVersion, ...food };
}

function parseHideItemBody(body: unknown): HideItemInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, HIDE_ITEM_FIELDS);
  if (typeof body.confirmed !== 'boolean') {
    throw AppError.validationFailed('Trường confirmed phải là boolean.', [
      { field: 'confirmed', code: 'INVALID_TYPE', message: 'confirmed phải là true/false.' }
    ]);
  }
  return {
    expectedListVersion: parsePositiveIntField(body.expectedListVersion, 'expectedListVersion'),
    expectedItemVersion: parsePositiveIntField(body.expectedItemVersion, 'expectedItemVersion'),
    confirmed: body.confirmed
  };
}

function parsePreviewScopeBody(body: unknown): PreviewScopeChangeInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, PREVIEW_SCOPE_FIELDS);
  return {
    targetScopeId: parseRequiredUuidField(body.targetScopeId, 'targetScopeId')
  };
}

function parseChangeScopeBody(body: unknown): ChangeScopeInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, CHANGE_SCOPE_FIELDS);
  let confirmDetachPlanSources = false;
  if (body.confirmDetachPlanSources !== undefined) {
    if (typeof body.confirmDetachPlanSources !== 'boolean') {
      throw AppError.validationFailed('Trường confirmDetachPlanSources phải là boolean.', [
        {
          field: 'confirmDetachPlanSources',
          code: 'INVALID_TYPE',
          message: 'confirmDetachPlanSources phải là true/false.'
        }
      ]);
    }
    confirmDetachPlanSources = body.confirmDetachPlanSources;
  }
  return {
    expectedListVersion: parsePositiveIntField(body.expectedListVersion, 'expectedListVersion'),
    targetScopeId: parseRequiredUuidField(body.targetScopeId, 'targetScopeId'),
    confirmDetachPlanSources
  };
}

function parseAssignItemBody(body: unknown): AssignItemInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, ASSIGN_ITEM_FIELDS);
  if (body.assigneeId === undefined) {
    throw AppError.validationFailed('Trường assigneeId là bắt buộc (UUID hoặc null).', [
      { field: 'assigneeId', code: 'REQUIRED', message: 'assigneeId phải là UUID hoặc null.' }
    ]);
  }
  return {
    expectedListVersion: parsePositiveIntField(body.expectedListVersion, 'expectedListVersion'),
    expectedItemVersion: parsePositiveIntField(body.expectedItemVersion, 'expectedItemVersion'),
    assigneeId: parseNullableUuidField(body.assigneeId, 'assigneeId')
  };
}

function parsePurchaseCommandBody(body: unknown): PurchaseCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  assertAllowedKeys(body, PURCHASE_COMMAND_FIELDS);

  let confirmExcess = false;
  if (body.confirmExcess !== undefined) {
    if (typeof body.confirmExcess !== 'boolean') {
      throw AppError.validationFailed('Trường confirmExcess phải là boolean.', [
        {
          field: 'confirmExcess',
          code: 'INVALID_TYPE',
          message: 'confirmExcess phải là true/false.'
        }
      ]);
    }
    confirmExcess = body.confirmExcess;
  }

  if (typeof body.confirmed !== 'boolean') {
    throw AppError.validationFailed('Trường confirmed phải là boolean.', [
      { field: 'confirmed', code: 'INVALID_TYPE', message: 'confirmed phải là true/false.' }
    ]);
  }

  return {
    expectedListVersion: parsePositiveIntField(body.expectedListVersion, 'expectedListVersion'),
    itemId: parseRequiredUuidField(body.itemId, 'itemId'),
    expectedItemVersion: parsePositiveIntField(body.expectedItemVersion, 'expectedItemVersion'),
    actualQuantity: parseRequiredStringField(body.actualQuantity, 'actualQuantity'),
    conversionId: parseRequiredUuidField(body.conversionId, 'conversionId'),
    expiryDate: parseRequiredStringField(body.expiryDate, 'expiryDate') as BusinessDate,
    storageLocation: parseRequiredStringField(body.storageLocation, 'storageLocation'),
    confirmExcess,
    confirmed: body.confirmed
  };
}

export class ShoppingController {
  constructor(private readonly shoppingService: ShoppingService) {}

  // S01: GET /api/v1/scopes/:scopeId/shopping-lists
  listLists = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const query = req.query as Readonly<Record<string, unknown>>;
      const filter = parseListFilterQuery(query);
      const page = parsePageQuery(query);
      const result = await this.shoppingService.listLists(caller, scopeId, filter, page);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S02: GET /api/v1/scopes/:scopeId/shopping-lists/:listId
  getList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const filter = parseItemFilterQuery(req.query as Readonly<Record<string, unknown>>);
      const result = await this.shoppingService.getList(caller, scopeId, listId, filter);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S03: POST /api/v1/scopes/:scopeId/shopping-lists
  createList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const input = parseCreateListBody(req.body);
      const result = await this.shoppingService.createList(
        caller,
        scopeId,
        input,
        getCorrelationId(req)
      );
      res.location(`/api/v1/scopes/${scopeId}/shopping-lists/${result.listId}`).status(201).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S04: PATCH /api/v1/scopes/:scopeId/shopping-lists/:listId
  updateList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const input = parseEditListBody(req.body);
      const result = await this.shoppingService.updateList(
        caller,
        scopeId,
        listId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S05: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/hide
  hideList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const input = parseHideListBody(req.body);
      const result = await this.shoppingService.hideList(
        caller,
        scopeId,
        listId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S06: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/items
  addItem = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const input = parseAddItemBody(req.body);
      const result = await this.shoppingService.addItem(
        caller,
        scopeId,
        listId,
        input,
        getCorrelationId(req)
      );
      res.location(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}`).status(201).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S07: PATCH /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId
  updateItem = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const itemId = extractSingleParam(req.params.itemId, 'itemId');
      const input = parseEditItemBody(req.body);
      const result = await this.shoppingService.updateItem(
        caller,
        scopeId,
        listId,
        itemId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S08: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId/hide
  hideItem = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const itemId = extractSingleParam(req.params.itemId, 'itemId');
      const input = parseHideItemBody(req.body);
      const result = await this.shoppingService.hideItem(
        caller,
        scopeId,
        listId,
        itemId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S00 [BT-R03]: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/scope-preview
  previewListScopeChange = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const input = parsePreviewScopeBody(req.body);
      const result = await this.shoppingService.previewListScopeChange(
        caller,
        scopeId,
        listId,
        input
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S09: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/scope
  changeListScope = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const input = parseChangeScopeBody(req.body);
      const result = await this.shoppingService.changeListScope(
        caller,
        scopeId,
        listId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S10: PUT /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId/assignee
  assignItem = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const itemId = extractSingleParam(req.params.itemId, 'itemId');
      const input = parseAssignItemBody(req.body);
      const result = await this.shoppingService.assignItem(
        caller,
        scopeId,
        listId,
        itemId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // S11: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/purchases
  confirmPurchase = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const caller = requireCaller(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const listId = extractSingleParam(req.params.listId, 'listId');
      const idempotencyKey = validateIdempotencyKey(req.header('Idempotency-Key'));
      const cmd = parsePurchaseCommandBody(req.body);
      const result = await this.shoppingService.confirmPurchase(
        caller,
        scopeId,
        listId,
        cmd,
        idempotencyKey,
        getCorrelationId(req)
      );
      if (result.replayed) {
        res.setHeader('Idempotency-Replayed', 'true');
        res.status(200).json(result.receipt);
      } else {
        res.setHeader(
          'Location',
          `/api/v1/scopes/${scopeId}/stock-changes/${result.receipt.changeId}`
        );
        res.status(201).json(result.receipt);
      }
    } catch (error) {
      next(error);
    }
  };
}

export function createShoppingRouter(
  controller: ShoppingController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(accessGuard, sessionCookieName);

  // S01
  router.get('/scopes/:scopeId/shopping-lists', requireAuth, controller.listLists);
  // S03
  router.post('/scopes/:scopeId/shopping-lists', requireAuth, controller.createList);
  // S02
  router.get('/scopes/:scopeId/shopping-lists/:listId', requireAuth, controller.getList);
  // S04
  router.patch('/scopes/:scopeId/shopping-lists/:listId', requireAuth, controller.updateList);
  // S05
  router.post('/scopes/:scopeId/shopping-lists/:listId/hide', requireAuth, controller.hideList);
  // S00 [BT-R03]
  router.post(
    '/scopes/:scopeId/shopping-lists/:listId/scope-preview',
    requireAuth,
    controller.previewListScopeChange
  );
  // S09
  router.post(
    '/scopes/:scopeId/shopping-lists/:listId/scope',
    requireAuth,
    controller.changeListScope
  );
  // S06
  router.post('/scopes/:scopeId/shopping-lists/:listId/items', requireAuth, controller.addItem);
  // S07
  router.patch(
    '/scopes/:scopeId/shopping-lists/:listId/items/:itemId',
    requireAuth,
    controller.updateItem
  );
  // S08
  router.post(
    '/scopes/:scopeId/shopping-lists/:listId/items/:itemId/hide',
    requireAuth,
    controller.hideItem
  );
  // S10
  router.put(
    '/scopes/:scopeId/shopping-lists/:listId/items/:itemId/assignee',
    requireAuth,
    controller.assignItem
  );
  // S11
  router.post(
    '/scopes/:scopeId/shopping-lists/:listId/purchases',
    requireAuth,
    controller.confirmPurchase
  );

  return router;
}
