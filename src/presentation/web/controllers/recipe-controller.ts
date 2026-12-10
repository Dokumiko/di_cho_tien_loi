import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { AdditionalRuleInput, SuggestCommand } from '../../../contracts/ai-recipes.js';
import type { BusinessDate, DecimalString, Id } from '../../../contracts/common.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type { ConstraintStrength } from '../../../contracts/profile.js';
import type {
  CollectionKind,
  CollectionQuery,
  RecipeDetailQuery,
  RecipeSearchQuery,
  SaveCandidateCommand,
  SetFavoriteCommand,
  SetPopularCommand
} from '../../../contracts/recipes.js';
import type { AIRecipeFacade } from '../../../application/recipes/ai-recipe-facade.js';
import type { RecipeCollectionService } from '../../../application/recipes/recipe-collection-service.js';
import type { RecipeService } from '../../../application/recipes/recipe-service.js';
import { isUuid } from '../../../domain/shared/identifiers.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery, parseUuidParam } from '../middleware/pagination.js';
import {
  assertAllowedBodyKeys,
  assertAllowedQueryKeys,
  assertJsonContentType,
  extractSingleStringQuery,
  extractSingleUuidParam as extractSingleParam,
  isPlainObject
} from './request-validators.js';

/**
 * RecipeController (boundary) for UC-10 & UC-11 (TKCT-BT-1.0, CD-03, API_Backend §5.3):
 * - R1: GET /api/v1/scopes/:scopeId/recipes
 * - R2: GET /api/v1/scopes/:scopeId/recipes/:recipeId
 * - R3: POST /api/v1/scopes/:scopeId/recipes/suggestions ([BT-R02])
 */

const MAX_FOOD_IDS = 100;

const SEARCH_RECIPES_QUERY_KEYS = new Set([
  'q',
  'foodIds',
  'useInventory',
  'servings',
  'cookDate',
  'page',
  'pageSize'
]);

const GET_RECIPE_QUERY_KEYS = new Set(['servings', 'cookDate']);
const EMPTY_QUERY_KEYS = new Set<string>();

const SUGGEST_BODY_KEYS = new Set([
  'dinerIds',
  'servings',
  'cookDate',
  'prioritizeExpiry',
  'allowMissingIngredients',
  'preferFoodIds',
  'excludeFoodIds',
  'additionalRules'
]);

const ADDITIONAL_RULE_KEYS = new Set(['ruleId', 'strength']);
const SAVE_CANDIDATE_BODY_KEYS = new Set(['candidateId', 'confirmed']);
const LIST_COLLECTION_QUERY_KEYS = new Set(['kind', 'recipeId', 'page', 'pageSize']);
const SET_FLAG_BODY_KEYS = new Set(['marked', 'expectedVersion']);

function parseFoodIdsCsv(raw: string | undefined): Id[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const parts = trimmed.split(',').map((p) => p.trim());
  if (parts.length > MAX_FOOD_IDS) {
    throw AppError.malformedRequest(`Danh sách foodIds vượt quá giới hạn tối đa ${MAX_FOOD_IDS}.`, [
      {
        field: 'foodIds',
        code: 'TOO_MANY_ITEMS',
        message: `Chỉ cho phép tối đa ${MAX_FOOD_IDS} mã thực phẩm.`
      }
    ]);
  }

  const errors: FieldError[] = [];
  const validIds: Id[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const token = parts[i]!;
    if (!isUuid(token)) {
      errors.push({
        field: `foodIds[${i}]`,
        code: 'INVALID_UUID',
        message: 'Mã thực phẩm phải là UUID hợp lệ.'
      });
    } else {
      validIds.push(token);
    }
  }

  if (errors.length > 0) {
    throw AppError.malformedRequest('Tham số foodIds chứa UUID không hợp lệ.', errors);
  }

  return validIds;
}

function parseBooleanQuery(raw: string | undefined, fieldName: string): boolean | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === 'true') {
    return true;
  }
  if (raw === 'false') {
    return false;
  }
  throw AppError.malformedRequest(`Tham số "${fieldName}" phải là true hoặc false.`, [
    {
      field: fieldName,
      code: 'INVALID_BOOLEAN',
      message: `Giá trị của "${fieldName}" phải là "true" hoặc "false".`
    }
  ]);
}

function parseOptionalStringArray(
  raw: unknown,
  fieldName: string,
  errors: FieldError[]
): Id[] | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    errors.push({
      field: fieldName,
      code: 'INVALID_TYPE',
      message: `Trường "${fieldName}" phải là một mảng chuỗi UUID.`
    });
    return undefined;
  }
  const result: Id[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (typeof item !== 'string' || item.trim().length === 0) {
      errors.push({
        field: `${fieldName}[${i}]`,
        code: 'INVALID_TYPE',
        message: `Phần tử "${fieldName}[${i}]" phải là chuỗi không rỗng.`
      });
    } else {
      result.push(item.trim());
    }
  }
  return result;
}

function parseSuggestCommandBody(body: unknown): SuggestCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Thân yêu cầu gợi ý món ăn phải là đối tượng JSON.');
  }
  assertAllowedBodyKeys(body, SUGGEST_BODY_KEYS);

  const errors: FieldError[] = [];

  if (!Array.isArray(body.dinerIds)) {
    errors.push({
      field: 'dinerIds',
      code: 'REQUIRED_ARRAY',
      message: 'Trường "dinerIds" bắt buộc và phải là mảng UUID.'
    });
  }

  const dinerIds: Id[] = [];
  if (Array.isArray(body.dinerIds)) {
    for (let i = 0; i < body.dinerIds.length; i += 1) {
      const item = body.dinerIds[i];
      if (typeof item !== 'string' || item.trim().length === 0) {
        errors.push({
          field: `dinerIds[${i}]`,
          code: 'INVALID_TYPE',
          message: 'Mã người ăn phải là chuỗi UUID không rỗng.'
        });
      } else {
        dinerIds.push(item.trim());
      }
    }
  }

  if (typeof body.servings !== 'string' || body.servings.trim().length === 0) {
    errors.push({
      field: 'servings',
      code: 'REQUIRED_DECIMAL_STRING',
      message: 'Trường "servings" bắt buộc và phải là chuỗi số thập phân.'
    });
  }

  let cookDate: BusinessDate | undefined;
  if (body.cookDate !== undefined) {
    if (typeof body.cookDate !== 'string' || body.cookDate.trim().length === 0) {
      errors.push({
        field: 'cookDate',
        code: 'INVALID_TYPE',
        message: 'Trường "cookDate" phải là chuỗi ngày YYYY-MM-DD không rỗng.'
      });
    } else {
      cookDate = body.cookDate.trim();
    }
  }

  let prioritizeExpiry: boolean | undefined;
  if (body.prioritizeExpiry !== undefined) {
    if (typeof body.prioritizeExpiry !== 'boolean') {
      errors.push({
        field: 'prioritizeExpiry',
        code: 'INVALID_BOOLEAN',
        message: 'Trường "prioritizeExpiry" phải là kiểu boolean.'
      });
    } else {
      prioritizeExpiry = body.prioritizeExpiry;
    }
  }

  let allowMissingIngredients: boolean | undefined;
  if (body.allowMissingIngredients !== undefined) {
    if (typeof body.allowMissingIngredients !== 'boolean') {
      errors.push({
        field: 'allowMissingIngredients',
        code: 'INVALID_BOOLEAN',
        message: 'Trường "allowMissingIngredients" phải là kiểu boolean.'
      });
    } else {
      allowMissingIngredients = body.allowMissingIngredients;
    }
  }

  const preferFoodIds = parseOptionalStringArray(body.preferFoodIds, 'preferFoodIds', errors);
  const excludeFoodIds = parseOptionalStringArray(body.excludeFoodIds, 'excludeFoodIds', errors);

  let additionalRules: AdditionalRuleInput[] | undefined;
  if (body.additionalRules !== undefined) {
    if (!Array.isArray(body.additionalRules)) {
      errors.push({
        field: 'additionalRules',
        code: 'INVALID_TYPE',
        message: 'Trường "additionalRules" phải là mảng.'
      });
    } else {
      additionalRules = [];
      for (let i = 0; i < body.additionalRules.length; i += 1) {
        const entry = body.additionalRules[i];
        if (!isPlainObject(entry)) {
          errors.push({
            field: `additionalRules[${i}]`,
            code: 'INVALID_OBJECT',
            message: 'Mỗi quy tắc bổ sung phải là một đối tượng.'
          });
          continue;
        }
        assertAllowedBodyKeys(entry, ADDITIONAL_RULE_KEYS, `additionalRules[${i}]`);
        if (typeof entry.ruleId !== 'string' || entry.ruleId.trim().length === 0) {
          errors.push({
            field: `additionalRules[${i}].ruleId`,
            code: 'INVALID_TYPE',
            message: 'Trường "ruleId" bắt buộc là chuỗi UUID.'
          });
          continue;
        }
        if (typeof entry.strength !== 'string' || entry.strength.trim().length === 0) {
          errors.push({
            field: `additionalRules[${i}].strength`,
            code: 'INVALID_TYPE',
            message: 'Trường "strength" bắt buộc là HARD hoặc SOFT.'
          });
          continue;
        }
        additionalRules.push({
          ruleId: entry.ruleId.trim(),
          strength: entry.strength.trim() as ConstraintStrength
        });
      }
    }
  }

  if (errors.length > 0) {
    throw AppError.malformedRequest('Thân yêu cầu gợi ý món ăn không đúng định dạng.', errors);
  }

  return {
    dinerIds,
    servings: (body.servings as string).trim(),
    ...(cookDate !== undefined ? { cookDate } : {}),
    ...(prioritizeExpiry !== undefined ? { prioritizeExpiry } : {}),
    ...(allowMissingIngredients !== undefined ? { allowMissingIngredients } : {}),
    ...(preferFoodIds !== undefined ? { preferFoodIds } : {}),
    ...(excludeFoodIds !== undefined ? { excludeFoodIds } : {}),
    ...(additionalRules !== undefined ? { additionalRules } : {})
  };
}

export class RecipeController {
  constructor(
    private readonly recipeService: RecipeService,
    private readonly aiRecipeFacade?: AIRecipeFacade,
    private readonly collectionService?: RecipeCollectionService
  ) {}

  searchRecipes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, SEARCH_RECIPES_QUERY_KEYS);

      const page = parsePageQuery(rawQuery);
      const q = extractSingleStringQuery(rawQuery, 'q');
      const foodIds = parseFoodIdsCsv(extractSingleStringQuery(rawQuery, 'foodIds'));
      const useInventory = parseBooleanQuery(
        extractSingleStringQuery(rawQuery, 'useInventory'),
        'useInventory'
      );
      const servingsRaw = extractSingleStringQuery(rawQuery, 'servings');
      const cookDateRaw = extractSingleStringQuery(rawQuery, 'cookDate');

      const searchQuery: RecipeSearchQuery = {
        q: q !== undefined && q.trim().length > 0 ? q.trim() : undefined,
        foodIds,
        useInventory,
        servings:
          servingsRaw !== undefined && servingsRaw.trim().length > 0
            ? (servingsRaw.trim() as DecimalString)
            : undefined,
        cookDate:
          cookDateRaw !== undefined && cookDateRaw.trim().length > 0
            ? (cookDateRaw.trim() as BusinessDate)
            : undefined,
        page
      };

      const result = await this.recipeService.search(caller, scopeId, searchQuery);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  getRecipe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const recipeId = extractSingleParam(req.params.recipeId, 'recipeId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, GET_RECIPE_QUERY_KEYS);

      const servingsRaw = extractSingleStringQuery(rawQuery, 'servings');
      const cookDateRaw = extractSingleStringQuery(rawQuery, 'cookDate');

      const detailQuery: RecipeDetailQuery = {
        servings:
          servingsRaw !== undefined && servingsRaw.trim().length > 0
            ? (servingsRaw.trim() as DecimalString)
            : undefined,
        cookDate:
          cookDateRaw !== undefined && cookDateRaw.trim().length > 0
            ? (cookDateRaw.trim() as BusinessDate)
            : undefined
      };

      const result = await this.recipeService.getDetail(caller, scopeId, recipeId, detailQuery);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  suggestRecipes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      if (!this.aiRecipeFacade) {
        throw AppError.serviceUnavailable(
          'SERVICE_UNAVAILABLE',
          'Dịch vụ gợi ý món ăn hiện chưa sẵn sàng.'
        );
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const command = parseSuggestCommandBody(req.body);
      const correlationId = getCorrelationId(req);
      const result = await this.aiRecipeFacade.suggestRecipes(
        caller,
        scopeId,
        command,
        correlationId,
        () => {
          res.locals['operationSampleRecorded'] = true;
        }
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  saveCandidate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      if (!this.collectionService) {
        throw AppError.serviceUnavailable(
          'SERVICE_UNAVAILABLE',
          'Dịch vụ bộ sưu tập công thức hiện chưa sẵn sàng.'
        );
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const command = parseSaveCandidateBody(req.body);
      const correlationId = getCorrelationId(req);
      const result = await this.collectionService.saveCandidate(
        caller,
        scopeId,
        command,
        correlationId
      );
      if (result.created) {
        res.location(`/api/v1/scopes/${result.saved.scopeId}/recipes/${result.saved.recipeId}`);
      }
      res.status(result.created ? 201 : 200).json(result.saved);
    } catch (err) {
      next(err);
    }
  };

  listRecipeCollection = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      if (!this.collectionService) {
        throw AppError.serviceUnavailable(
          'SERVICE_UNAVAILABLE',
          'Dịch vụ bộ sưu tập công thức hiện chưa sẵn sàng.'
        );
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, LIST_COLLECTION_QUERY_KEYS);

      const kindRaw = extractSingleStringQuery(rawQuery, 'kind');
      if (kindRaw !== 'FAVORITE' && kindRaw !== 'POPULAR') {
        throw AppError.malformedRequest('Tham số "kind" phải là FAVORITE hoặc POPULAR.', [
          {
            field: 'kind',
            code: 'INVALID_ENUM',
            message: 'Giá trị của "kind" phải là "FAVORITE" hoặc "POPULAR".'
          }
        ]);
      }

      const recipeIdRaw = extractSingleStringQuery(rawQuery, 'recipeId');
      let recipeId: Id | undefined;
      if (recipeIdRaw !== undefined && recipeIdRaw.trim().length > 0) {
        recipeId = parseUuidParam(recipeIdRaw.trim(), 'recipeId');
      }

      const page = parsePageQuery(rawQuery);
      const query: CollectionQuery = {
        kind: kindRaw as CollectionKind,
        recipeId,
        page
      };

      const result = await this.collectionService.listCollection(caller, scopeId, query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  setRecipeFavorite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      if (!this.collectionService) {
        throw AppError.serviceUnavailable(
          'SERVICE_UNAVAILABLE',
          'Dịch vụ bộ sưu tập công thức hiện chưa sẵn sàng.'
        );
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const recipeId = extractSingleParam(req.params.recipeId, 'recipeId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const command = parseSetFavoriteBody(req.body);
      const correlationId = getCorrelationId(req);
      const result = await this.collectionService.setFavorite(
        caller,
        scopeId,
        recipeId,
        command,
        correlationId
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  setRecipePopular = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      if (!this.collectionService) {
        throw AppError.serviceUnavailable(
          'SERVICE_UNAVAILABLE',
          'Dịch vụ bộ sưu tập công thức hiện chưa sẵn sàng.'
        );
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const recipeId = extractSingleParam(req.params.recipeId, 'recipeId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const command = parseSetPopularBody(req.body);
      const correlationId = getCorrelationId(req);
      const result = await this.collectionService.setPopular(
        caller,
        scopeId,
        recipeId,
        command,
        correlationId
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };
}

function parseSaveCandidateBody(body: unknown): SaveCandidateCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Thân yêu cầu lưu ứng viên AI phải là đối tượng JSON.');
  }
  assertAllowedBodyKeys(body, SAVE_CANDIDATE_BODY_KEYS);

  const errors: FieldError[] = [];
  if (typeof body.candidateId !== 'string' || body.candidateId.trim().length === 0) {
    errors.push({
      field: 'candidateId',
      code: 'REQUIRED_UUID',
      message: 'Trường "candidateId" bắt buộc là chuỗi UUID.'
    });
  }
  if (typeof body.confirmed !== 'boolean') {
    errors.push({
      field: 'confirmed',
      code: 'INVALID_BOOLEAN',
      message: 'Trường "confirmed" bắt buộc là kiểu boolean.'
    });
  }
  if (errors.length > 0) {
    throw AppError.malformedRequest('Thân yêu cầu lưu ứng viên AI không đúng định dạng.', errors);
  }
  return {
    candidateId: (body.candidateId as string).trim(),
    confirmed: body.confirmed as boolean
  };
}

function parseSetFavoriteBody(body: unknown): SetFavoriteCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Thân yêu cầu cập nhật yêu thích phải là đối tượng JSON.');
  }
  assertAllowedBodyKeys(body, SET_FLAG_BODY_KEYS);

  const errors: FieldError[] = [];
  if (typeof body.marked !== 'boolean') {
    errors.push({
      field: 'marked',
      code: 'INVALID_BOOLEAN',
      message: 'Trường "marked" bắt buộc là kiểu boolean.'
    });
  }
  if (
    typeof body.expectedVersion !== 'number' ||
    !Number.isInteger(body.expectedVersion) ||
    body.expectedVersion < 1
  ) {
    errors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'Trường "expectedVersion" phải là số nguyên >= 1.'
    });
  }
  if (errors.length > 0) {
    throw AppError.malformedRequest('Thân yêu cầu cập nhật yêu thích không hợp lệ.', errors);
  }
  return {
    marked: body.marked as boolean,
    expectedVersion: body.expectedVersion as number
  };
}

function parseSetPopularBody(body: unknown): SetPopularCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Thân yêu cầu cập nhật cờ phổ biến phải là đối tượng JSON.');
  }
  assertAllowedBodyKeys(body, SET_FLAG_BODY_KEYS);

  const errors: FieldError[] = [];
  if (typeof body.marked !== 'boolean') {
    errors.push({
      field: 'marked',
      code: 'INVALID_BOOLEAN',
      message: 'Trường "marked" bắt buộc là kiểu boolean.'
    });
  }
  const ev = body.expectedVersion;
  if (
    ev !== null &&
    (typeof ev !== 'number' || !Number.isInteger(ev) || ev < 1)
  ) {
    errors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'Trường "expectedVersion" phải là null hoặc số nguyên >= 1.'
    });
  }
  if (errors.length > 0) {
    throw AppError.malformedRequest('Thân yêu cầu cập nhật cờ phổ biến không hợp lệ.', errors);
  }
  return {
    marked: body.marked as boolean,
    expectedVersion: ev as number | null
  };
}

export function createRecipeRouter(
  controller: RecipeController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/scopes/:scopeId/recipes', requireAuth, controller.searchRecipes);
  router.get('/scopes/:scopeId/recipes/collection', requireAuth, controller.listRecipeCollection);
  router.post('/scopes/:scopeId/recipes/suggestions', requireAuth, controller.suggestRecipes);
  router.post('/scopes/:scopeId/recipes/saved-candidates', requireAuth, controller.saveCandidate);
  router.get('/scopes/:scopeId/recipes/:recipeId', requireAuth, controller.getRecipe);
  router.put('/scopes/:scopeId/recipes/:recipeId/favorite', requireAuth, controller.setRecipeFavorite);
  router.put('/scopes/:scopeId/recipes/:recipeId/popular', requireAuth, controller.setRecipePopular);

  return router;
}
