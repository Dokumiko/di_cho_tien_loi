import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { CatalogStatus, FoodRuleAssessment } from '../../../contracts/catalog.js';
import {
  CATALOG_TYPE_SLUGS,
  type CatalogCreateInput,
  type CatalogDeactivateInput,
  type CatalogPreviewInput,
  type CatalogTypeSlug,
  type CatalogUpdateInput,
  type FoodRuleAssessmentInput
} from '../../../contracts/catalog-admin.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type { CatalogAdminService } from '../../../application/admin/catalog-admin-service.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery, parseUuidParam } from '../middleware/pagination.js';
import {
  assertAllowedQueryKeys,
  assertJsonContentType,
  checkUnknownFields,
  extractSingleStringQuery,
  extractSingleUuidParam,
  isPlainObject
} from './request-validators.js';

/**
 * CatalogController (boundary) for UC-14 / ST-39 (TKCT-BT-1.0, CD-05, API_Backend §5.5):
 * - C01: GET    /api/v1/admin/catalog/:type
 * - C02: GET    /api/v1/admin/catalog/:type/:id
 * - C03: POST   /api/v1/admin/catalog/:type/preview
 * - C04: POST   /api/v1/admin/catalog/:type
 * - C05: PUT    /api/v1/admin/catalog/:type/:id
 * - C06: POST   /api/v1/admin/catalog/:type/:id/deactivate
 * - C07: DELETE /api/v1/admin/catalog/:type/:id
 */

const VALID_TYPE_SLUGS = new Set<string>(CATALOG_TYPE_SLUGS);
const VALID_STATUS_VALUES = new Set<CatalogStatus>(['ACTIVE', 'INACTIVE']);

const LIST_ALLOWED_QUERY_KEYS = new Set([
  'q',
  'status',
  'categoryId',
  'dimensionCode',
  'page',
  'pageSize'
]);
const EMPTY_QUERY_KEYS = new Set<string>();
const DELETE_ALLOWED_QUERY_KEYS = new Set(['expectedVersion']);

const CATEGORY_FIELDS = new Set(['code', 'name', 'storageGuide']);
const FOOD_FIELDS = new Set([
  'code',
  'name',
  'categoryId',
  'storageGuide',
  'safetyReviewed',
  'ruleAssessments'
]);
const UNIT_FIELDS = new Set(['code', 'name', 'dimensionCode']);
const CONVERSION_CREATE_FIELDS = new Set(['fromUnitId', 'toUnitId', 'factor']);
const CONVERSION_UPDATE_FIELDS = new Set(['fromUnitId', 'toUnitId', 'factor', 'expectedVersion']);
const DIETARY_RULE_FIELDS = new Set([
  'code',
  'name',
  'ruleKind',
  'allergenFoodId',
  'allergenCategoryId',
  'evaluatorKey'
]);
const DEACTIVATE_FIELDS = new Set(['expectedVersion', 'reason']);

function parseTypeSlug(raw: string | string[] | undefined): CatalogTypeSlug {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !VALID_TYPE_SLUGS.has(value)) {
    throw AppError.notFound('Không tìm thấy loại danh mục yêu cầu.');
  }
  return value as CatalogTypeSlug;
}

function parseOptionalNullableString(
  value: unknown,
  field: string,
  errors: FieldError[]
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') {
    errors.push({ field, code: 'INVALID_TYPE', message: `Trường "${field}" phải là chuỗi hoặc null.` });
    return undefined;
  }
  return value;
}

function parseOptionalNullableUuid(
  value: unknown,
  field: string,
  errors: FieldError[]
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') {
    errors.push({ field, code: 'INVALID_TYPE', message: `Trường "${field}" phải là UUID hoặc null.` });
    return undefined;
  }
  try {
    return parseUuidParam(value, field);
  } catch (err) {
    if (err instanceof AppError && err.fieldErrors) {
      errors.push(...err.fieldErrors);
    } else {
      errors.push({ field, code: 'INVALID_UUID', message: `Trường "${field}" phải là UUID hợp lệ.` });
    }
    return undefined;
  }
}

function parseFoodRuleAssessments(
  raw: unknown,
  errors: FieldError[]
): FoodRuleAssessmentInput[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push({
      field: 'ruleAssessments',
      code: 'INVALID_TYPE',
      message: 'ruleAssessments phải là mảng.'
    });
    return undefined;
  }

  const parsed: FoodRuleAssessmentInput[] = [];
  const itemAllowed = new Set(['ruleId', 'assessment', 'evidenceNote']);
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isPlainObject(entry)) {
      errors.push({
        field: `ruleAssessments[${i}]`,
        code: 'INVALID_TYPE',
        message: 'Mỗi phần tử trong ruleAssessments phải là object.'
      });
      continue;
    }
    for (const key of Object.keys(entry)) {
      if (!itemAllowed.has(key)) {
        errors.push({
          field: `ruleAssessments[${i}].${key}`,
          code: 'UNKNOWN_FIELD',
          message: `Trường "${key}" không được phép.`
        });
      }
    }
    let ruleId = '';
    if (typeof entry.ruleId !== 'string') {
      errors.push({
        field: `ruleAssessments[${i}].ruleId`,
        code: 'INVALID_TYPE',
        message: 'ruleId phải là UUID.'
      });
    } else {
      try {
        ruleId = parseUuidParam(entry.ruleId, `ruleAssessments[${i}].ruleId`);
      } catch {
        errors.push({
          field: `ruleAssessments[${i}].ruleId`,
          code: 'INVALID_UUID',
          message: 'ruleId phải là UUID hợp lệ.'
        });
      }
    }

    if (typeof entry.assessment !== 'string') {
      errors.push({
        field: `ruleAssessments[${i}].assessment`,
        code: 'INVALID_TYPE',
        message: 'assessment phải là chuỗi.'
      });
    }

    const evidenceNote = parseOptionalNullableString(
      entry.evidenceNote,
      `ruleAssessments[${i}].evidenceNote`,
      errors
    );

    if (ruleId && typeof entry.assessment === 'string') {
      parsed.push({
        ruleId,
        assessment: entry.assessment as FoodRuleAssessment,
        ...(evidenceNote !== undefined ? { evidenceNote } : {})
      });
    }
  }
  return parsed;
}

function allowedFieldsForType(
  type: CatalogTypeSlug,
  mode: 'create' | 'update' | 'preview'
): Set<string> {
  let base: Set<string>;
  if (type === 'category') base = new Set(CATEGORY_FIELDS);
  else if (type === 'food') base = new Set(FOOD_FIELDS);
  else if (type === 'unit') base = new Set(UNIT_FIELDS);
  else if (type === 'conversion') {
    base = new Set(mode === 'create' ? CONVERSION_CREATE_FIELDS : CONVERSION_UPDATE_FIELDS);
  } else {
    base = new Set(DIETARY_RULE_FIELDS);
  }

  if (mode === 'update') {
    base.add('expectedVersion');
  } else if (mode === 'preview') {
    base.add('targetId');
    base.add('expectedVersion');
  }
  return base;
}

function parseCatalogWriteBody(
  type: CatalogTypeSlug,
  body: unknown,
  mode: 'create' | 'update' | 'preview'
): Record<string, unknown> {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, allowedFieldsForType(type, mode));

  if (mode === 'update') {
    if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
      fieldErrors.push({
        field: 'expectedVersion',
        code: 'INVALID_TYPE',
        message: 'expectedVersion là bắt buộc và phải là số.'
      });
    }
  } else if (mode === 'preview') {
    if (body.targetId !== undefined && body.targetId !== null) {
      parseOptionalNullableUuid(body.targetId, 'targetId', fieldErrors);
    }
    if (
      body.expectedVersion !== undefined &&
      body.expectedVersion !== null &&
      (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion))
    ) {
      fieldErrors.push({
        field: 'expectedVersion',
        code: 'INVALID_TYPE',
        message: 'expectedVersion phải là số hoặc null.'
      });
    }
  }

  if (type === 'category') {
    if (typeof body.code !== 'string') {
      fieldErrors.push({ field: 'code', code: 'INVALID_TYPE', message: 'code phải là chuỗi.' });
    }
    if (typeof body.name !== 'string') {
      fieldErrors.push({ field: 'name', code: 'INVALID_TYPE', message: 'name phải là chuỗi.' });
    }
    parseOptionalNullableString(body.storageGuide, 'storageGuide', fieldErrors);
  } else if (type === 'food') {
    if (typeof body.code !== 'string') {
      fieldErrors.push({ field: 'code', code: 'INVALID_TYPE', message: 'code phải là chuỗi.' });
    }
    if (typeof body.name !== 'string') {
      fieldErrors.push({ field: 'name', code: 'INVALID_TYPE', message: 'name phải là chuỗi.' });
    }
    if (typeof body.categoryId !== 'string') {
      fieldErrors.push({
        field: 'categoryId',
        code: 'INVALID_TYPE',
        message: 'categoryId phải là UUID.'
      });
    } else {
      parseOptionalNullableUuid(body.categoryId, 'categoryId', fieldErrors);
    }
    parseOptionalNullableString(body.storageGuide, 'storageGuide', fieldErrors);
    if (typeof body.safetyReviewed !== 'boolean') {
      fieldErrors.push({
        field: 'safetyReviewed',
        code: 'INVALID_TYPE',
        message: 'safetyReviewed phải là boolean.'
      });
    }
    parseFoodRuleAssessments(body.ruleAssessments, fieldErrors);
  } else if (type === 'unit') {
    if (typeof body.code !== 'string') {
      fieldErrors.push({ field: 'code', code: 'INVALID_TYPE', message: 'code phải là chuỗi.' });
    }
    if (typeof body.name !== 'string') {
      fieldErrors.push({ field: 'name', code: 'INVALID_TYPE', message: 'name phải là chuỗi.' });
    }
    if (typeof body.dimensionCode !== 'string') {
      fieldErrors.push({
        field: 'dimensionCode',
        code: 'INVALID_TYPE',
        message: 'dimensionCode phải là chuỗi.'
      });
    }
  } else if (type === 'conversion') {
    const hasTarget = mode === 'update' || (mode === 'preview' && Boolean(body.targetId));
    if (!hasTarget) {
      if (typeof body.fromUnitId !== 'string') {
        fieldErrors.push({
          field: 'fromUnitId',
          code: 'INVALID_TYPE',
          message: 'fromUnitId là bắt buộc và phải là UUID.'
        });
      } else {
        parseOptionalNullableUuid(body.fromUnitId, 'fromUnitId', fieldErrors);
      }
      if (typeof body.toUnitId !== 'string') {
        fieldErrors.push({
          field: 'toUnitId',
          code: 'INVALID_TYPE',
          message: 'toUnitId là bắt buộc và phải là UUID.'
        });
      } else {
        parseOptionalNullableUuid(body.toUnitId, 'toUnitId', fieldErrors);
      }
    } else {
      if (body.fromUnitId !== undefined) {
        parseOptionalNullableUuid(body.fromUnitId, 'fromUnitId', fieldErrors);
      }
      if (body.toUnitId !== undefined) {
        parseOptionalNullableUuid(body.toUnitId, 'toUnitId', fieldErrors);
      }
    }
    if (typeof body.factor !== 'string') {
      fieldErrors.push({
        field: 'factor',
        code: 'INVALID_TYPE',
        message: 'factor phải là chuỗi decimal.'
      });
    }
  } else {
    // dietary-rule
    if (typeof body.code !== 'string') {
      fieldErrors.push({ field: 'code', code: 'INVALID_TYPE', message: 'code phải là chuỗi.' });
    }
    if (typeof body.name !== 'string') {
      fieldErrors.push({ field: 'name', code: 'INVALID_TYPE', message: 'name phải là chuỗi.' });
    }
    if (typeof body.ruleKind !== 'string') {
      fieldErrors.push({
        field: 'ruleKind',
        code: 'INVALID_TYPE',
        message: 'ruleKind phải là chuỗi.'
      });
    }
    parseOptionalNullableUuid(body.allergenFoodId, 'allergenFoodId', fieldErrors);
    parseOptionalNullableUuid(body.allergenCategoryId, 'allergenCategoryId', fieldErrors);
    parseOptionalNullableString(body.evaluatorKey, 'evaluatorKey', fieldErrors);
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return body;
}

function parseDeactivateBody(body: unknown): CatalogDeactivateInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }
  const fieldErrors = checkUnknownFields(body, DEACTIVATE_FIELDS);
  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion là bắt buộc và phải là số.'
    });
  }
  if (typeof body.reason !== 'string') {
    fieldErrors.push({
      field: 'reason',
      code: 'INVALID_TYPE',
      message: 'reason là bắt buộc và phải là chuỗi.'
    });
  }
  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }
  return {
    expectedVersion: body.expectedVersion as number,
    reason: body.reason as string
  };
}

function parseExpectedVersionQuery(query: Readonly<Record<string, unknown>>): number {
  const raw = extractSingleStringQuery(query, 'expectedVersion');
  if (!raw || !/^\d+$/.test(raw)) {
    throw AppError.malformedRequest('Tham số expectedVersion không hợp lệ.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_TYPE',
        message: 'expectedVersion là bắt buộc và phải là số nguyên dương.'
      }
    ]);
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw AppError.malformedRequest('Tham số expectedVersion không hợp lệ.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_TYPE',
        message: 'expectedVersion phải là số nguyên dương.'
      }
    ]);
  }
  return parsed;
}

export class CatalogController {
  constructor(private readonly service: CatalogAdminService) {}

  // C01: GET /api/v1/admin/catalog/:type
  listCatalog = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const type = parseTypeSlug(req.params.type);
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, LIST_ALLOWED_QUERY_KEYS);

      const page = parsePageQuery(rawQuery);
      const qRaw = extractSingleStringQuery(rawQuery, 'q');
      const statusRaw = extractSingleStringQuery(rawQuery, 'status');
      const categoryIdRaw = extractSingleStringQuery(rawQuery, 'categoryId');
      const dimensionCodeRaw = extractSingleStringQuery(rawQuery, 'dimensionCode');

      let status: CatalogStatus | undefined;
      if (statusRaw !== undefined && statusRaw.trim() !== '') {
        if (!VALID_STATUS_VALUES.has(statusRaw as CatalogStatus)) {
          throw AppError.validationFailed('Trạng thái lọc không hợp lệ.', [
            { field: 'status', code: 'INVALID', message: 'status phải là ACTIVE hoặc INACTIVE.' }
          ]);
        }
        status = statusRaw as CatalogStatus;
      }

      const categoryId =
        categoryIdRaw !== undefined && categoryIdRaw.trim() !== ''
          ? parseUuidParam(categoryIdRaw, 'categoryId')
          : undefined;

      const result = await this.service.listRecords(caller, type, {
        q: qRaw?.trim() || undefined,
        status,
        categoryId,
        dimensionCode: dimensionCodeRaw?.trim() || undefined,
        page
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // C02: GET /api/v1/admin/catalog/:type/:id
  getCatalogRecord = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const type = parseTypeSlug(req.params.type);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      const id = extractSingleUuidParam(req.params.id, 'id');

      const record = await this.service.getRecord(caller, type, id);
      res.status(200).json(record);
    } catch (error) {
      next(error);
    }
  };

  // C03: POST /api/v1/admin/catalog/:type/preview
  previewCatalogChange = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const type = parseTypeSlug(req.params.type);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const parsed = parseCatalogWriteBody(type, req.body, 'preview');
      const input: CatalogPreviewInput = {
        targetId: (parsed.targetId as string | null | undefined) ?? null,
        expectedVersion: (parsed.expectedVersion as number | null | undefined) ?? null,
        payload: parsed
      };

      const result = await this.service.previewChange(caller, type, input);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // C04: POST /api/v1/admin/catalog/:type
  createCatalogRecord = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const type = parseTypeSlug(req.params.type);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const parsed = parseCatalogWriteBody(type, req.body, 'create');
      const created = await this.service.createRecord(
        caller,
        type,
        parsed as unknown as CatalogCreateInput,
        getCorrelationId(req)
      );
      res.location(`/api/v1/admin/catalog/${type}/${created.ref.id}`).status(201).json(created);
    } catch (error) {
      next(error);
    }
  };

  // C05: PUT /api/v1/admin/catalog/:type/:id
  updateCatalogRecord = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const type = parseTypeSlug(req.params.type);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);
      const id = extractSingleUuidParam(req.params.id, 'id');

      const parsed = parseCatalogWriteBody(type, req.body, 'update');
      const updated = await this.service.updateRecord(
        caller,
        type,
        id,
        parsed as unknown as CatalogUpdateInput,
        getCorrelationId(req)
      );
      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  };

  // C06: POST /api/v1/admin/catalog/:type/:id/deactivate
  deactivateCatalogRecord = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const type = parseTypeSlug(req.params.type);
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);
      const id = extractSingleUuidParam(req.params.id, 'id');

      const input = parseDeactivateBody(req.body);
      const result = await this.service.deactivate(
        caller,
        type,
        id,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // C07: DELETE /api/v1/admin/catalog/:type/:id
  deleteCatalogRecord = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const type = parseTypeSlug(req.params.type);
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, DELETE_ALLOWED_QUERY_KEYS);
      const id = extractSingleUuidParam(req.params.id, 'id');
      const expectedVersion = parseExpectedVersionQuery(rawQuery);

      await this.service.deleteUnreferenced(
        caller,
        type,
        id,
        expectedVersion,
        getCorrelationId(req)
      );
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}

export function createCatalogRouter(
  controller: CatalogController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/admin/catalog/:type', requireAuth, controller.listCatalog);
  router.post('/admin/catalog/:type/preview', requireAuth, controller.previewCatalogChange);
  router.get('/admin/catalog/:type/:id', requireAuth, controller.getCatalogRecord);
  router.post('/admin/catalog/:type', requireAuth, controller.createCatalogRecord);
  router.put('/admin/catalog/:type/:id', requireAuth, controller.updateCatalogRecord);
  router.post(
    '/admin/catalog/:type/:id/deactivate',
    requireAuth,
    controller.deactivateCatalogRecord
  );
  router.delete('/admin/catalog/:type/:id', requireAuth, controller.deleteCatalogRecord);

  return router;
}
