import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { FoodRuleAssessment } from '../../../contracts/catalog.js';
import type {
  RecipeDraftCommand,
  RecipeLibraryDeactivateInput,
  RecipeLibraryPreviewCommand,
  RecipeLibraryPublishRevisionCommand
} from '../../../contracts/catalog-admin.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type {
  RecipeStatus,
  ValidatedRecipeIngredient,
  ValidatedRecipeRuleTag,
  ValidatedRecipeStep
} from '../../../contracts/recipes.js';
import type { RecipeLibraryService } from '../../../application/admin/recipe-library-service.js';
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
 * RecipeLibraryController (boundary) for UC-14 / ST-40 (TKCT-BT-1.0, CD-05, API_Backend §5.5):
 * - C08: GET    /api/v1/admin/recipes
 * - C09: GET    /api/v1/admin/recipes/:recipeId
 * - C10: POST   /api/v1/admin/recipes/preview
 * - C11: POST   /api/v1/admin/recipes
 * - C12: POST   /api/v1/admin/recipes/:recipeId/revisions
 * - C13: POST   /api/v1/admin/recipes/:recipeId/deactivate
 * - C14: DELETE /api/v1/admin/recipes/:recipeId
 */

const VALID_RECIPE_STATUS = new Set<RecipeStatus>(['ACTIVE', 'INACTIVE']);

const LIST_ALLOWED_QUERY_KEYS = new Set(['q', 'status', 'page', 'pageSize']);
const DETAIL_ALLOWED_QUERY_KEYS = new Set(['revisionId']);
const EMPTY_QUERY_KEYS = new Set<string>();
const DELETE_ALLOWED_QUERY_KEYS = new Set(['expectedVersion']);

const DRAFT_FIELDS = new Set(['title', 'baseServings', 'ingredients', 'steps', 'ruleTags']);
const PREVIEW_FIELDS = new Set([...DRAFT_FIELDS, 'targetId', 'expectedVersion']);
const REVISION_FIELDS = new Set([...DRAFT_FIELDS, 'expectedVersion']);
const DEACTIVATE_FIELDS = new Set(['expectedVersion', 'reason']);

function parseDraftBody(
  body: unknown,
  mode: 'create' | 'preview' | 'revision'
): RecipeDraftCommand & { targetId?: string | null; expectedVersion?: number | null } {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const allowed =
    mode === 'create' ? DRAFT_FIELDS : mode === 'preview' ? PREVIEW_FIELDS : REVISION_FIELDS;
  const fieldErrors = checkUnknownFields(body, allowed);

  if (typeof body.title !== 'string') {
    fieldErrors.push({ field: 'title', code: 'INVALID_TYPE', message: 'title phải là chuỗi.' });
  }
  if (typeof body.baseServings !== 'string') {
    fieldErrors.push({
      field: 'baseServings',
      code: 'INVALID_TYPE',
      message: 'baseServings phải là chuỗi decimal.'
    });
  }

  const ingredients: ValidatedRecipeIngredient[] = [];
  if (!Array.isArray(body.ingredients)) {
    fieldErrors.push({
      field: 'ingredients',
      code: 'INVALID_TYPE',
      message: 'ingredients phải là mảng.'
    });
  } else {
    const ingAllowed = new Set(['foodId', 'quantity', 'conversionId']);
    for (let i = 0; i < body.ingredients.length; i += 1) {
      const item = body.ingredients[i];
      if (!isPlainObject(item)) {
        fieldErrors.push({
          field: `ingredients[${i}]`,
          code: 'INVALID_TYPE',
          message: 'Mỗi nguyên liệu phải là object.'
        });
        continue;
      }
      for (const k of Object.keys(item)) {
        if (!ingAllowed.has(k)) {
          fieldErrors.push({
            field: `ingredients[${i}].${k}`,
            code: 'UNKNOWN_FIELD',
            message: `Trường "${k}" không được phép.`
          });
        }
      }
      let foodId = '';
      if (typeof item.foodId !== 'string') {
        fieldErrors.push({
          field: `ingredients[${i}].foodId`,
          code: 'INVALID_TYPE',
          message: 'foodId phải là UUID.'
        });
      } else {
        try {
          foodId = parseUuidParam(item.foodId, `ingredients[${i}].foodId`);
        } catch {
          fieldErrors.push({
            field: `ingredients[${i}].foodId`,
            code: 'INVALID_UUID',
            message: 'foodId phải là UUID hợp lệ.'
          });
        }
      }
      let conversionId = '';
      if (typeof item.conversionId !== 'string') {
        fieldErrors.push({
          field: `ingredients[${i}].conversionId`,
          code: 'INVALID_TYPE',
          message: 'conversionId phải là UUID.'
        });
      } else {
        try {
          conversionId = parseUuidParam(item.conversionId, `ingredients[${i}].conversionId`);
        } catch {
          fieldErrors.push({
            field: `ingredients[${i}].conversionId`,
            code: 'INVALID_UUID',
            message: 'conversionId phải là UUID hợp lệ.'
          });
        }
      }
      if (typeof item.quantity !== 'string') {
        fieldErrors.push({
          field: `ingredients[${i}].quantity`,
          code: 'INVALID_TYPE',
          message: 'quantity phải là chuỗi decimal.'
        });
      }
      if (foodId && conversionId && typeof item.quantity === 'string') {
        ingredients.push({ foodId, quantity: item.quantity, conversionId });
      }
    }
  }

  const steps: ValidatedRecipeStep[] = [];
  if (!Array.isArray(body.steps)) {
    fieldErrors.push({ field: 'steps', code: 'INVALID_TYPE', message: 'steps phải là mảng.' });
  } else {
    const stepAllowed = new Set(['stepNo', 'instruction']);
    for (let i = 0; i < body.steps.length; i += 1) {
      const step = body.steps[i];
      if (!isPlainObject(step)) {
        fieldErrors.push({
          field: `steps[${i}]`,
          code: 'INVALID_TYPE',
          message: 'Mỗi bước phải là object.'
        });
        continue;
      }
      for (const k of Object.keys(step)) {
        if (!stepAllowed.has(k)) {
          fieldErrors.push({
            field: `steps[${i}].${k}`,
            code: 'UNKNOWN_FIELD',
            message: `Trường "${k}" không được phép.`
          });
        }
      }
      if (typeof step.stepNo !== 'number' || !Number.isFinite(step.stepNo)) {
        fieldErrors.push({
          field: `steps[${i}].stepNo`,
          code: 'INVALID_TYPE',
          message: 'stepNo phải là số.'
        });
      }
      if (typeof step.instruction !== 'string') {
        fieldErrors.push({
          field: `steps[${i}].instruction`,
          code: 'INVALID_TYPE',
          message: 'instruction phải là chuỗi.'
        });
      }
      if (typeof step.stepNo === 'number' && typeof step.instruction === 'string') {
        steps.push({ stepNo: step.stepNo, instruction: step.instruction });
      }
    }
  }

  const ruleTags: ValidatedRecipeRuleTag[] = [];
  if (body.ruleTags !== undefined) {
    if (!Array.isArray(body.ruleTags)) {
      fieldErrors.push({
        field: 'ruleTags',
        code: 'INVALID_TYPE',
        message: 'ruleTags phải là mảng.'
      });
    } else {
      const tagAllowed = new Set(['ruleId', 'assessment', 'evidenceNote']);
      for (let i = 0; i < body.ruleTags.length; i += 1) {
        const tag = body.ruleTags[i];
        if (!isPlainObject(tag)) {
          fieldErrors.push({
            field: `ruleTags[${i}]`,
            code: 'INVALID_TYPE',
            message: 'Mỗi thẻ quy tắc phải là object.'
          });
          continue;
        }
        for (const k of Object.keys(tag)) {
          if (!tagAllowed.has(k)) {
            fieldErrors.push({
              field: `ruleTags[${i}].${k}`,
              code: 'UNKNOWN_FIELD',
              message: `Trường "${k}" không được phép.`
            });
          }
        }
        let ruleId = '';
        if (typeof tag.ruleId !== 'string') {
          fieldErrors.push({
            field: `ruleTags[${i}].ruleId`,
            code: 'INVALID_TYPE',
            message: 'ruleId phải là UUID.'
          });
        } else {
          try {
            ruleId = parseUuidParam(tag.ruleId, `ruleTags[${i}].ruleId`);
          } catch {
            fieldErrors.push({
              field: `ruleTags[${i}].ruleId`,
              code: 'INVALID_UUID',
              message: 'ruleId phải là UUID hợp lệ.'
            });
          }
        }
        if (typeof tag.assessment !== 'string') {
          fieldErrors.push({
            field: `ruleTags[${i}].assessment`,
            code: 'INVALID_TYPE',
            message: 'assessment phải là chuỗi.'
          });
        }
        if (
          tag.evidenceNote !== undefined &&
          tag.evidenceNote !== null &&
          typeof tag.evidenceNote !== 'string'
        ) {
          fieldErrors.push({
            field: `ruleTags[${i}].evidenceNote`,
            code: 'INVALID_TYPE',
            message: 'evidenceNote phải là chuỗi hoặc null.'
          });
        }
        if (ruleId && typeof tag.assessment === 'string') {
          ruleTags.push({
            ruleId,
            assessment: tag.assessment as FoodRuleAssessment,
            ...(tag.evidenceNote !== undefined
              ? { evidenceNote: tag.evidenceNote as string | null }
              : {})
          });
        }
      }
    }
  }

  let targetId: string | null | undefined;
  let expectedVersion: number | null | undefined;

  if (mode === 'preview') {
    if (body.targetId !== undefined && body.targetId !== null) {
      if (typeof body.targetId !== 'string') {
        fieldErrors.push({
          field: 'targetId',
          code: 'INVALID_TYPE',
          message: 'targetId phải là UUID hoặc null.'
        });
      } else {
        try {
          targetId = parseUuidParam(body.targetId, 'targetId');
        } catch {
          fieldErrors.push({
            field: 'targetId',
            code: 'INVALID_UUID',
            message: 'targetId phải là UUID hợp lệ.'
          });
        }
      }
    }
    if (body.expectedVersion !== undefined && body.expectedVersion !== null) {
      if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
        fieldErrors.push({
          field: 'expectedVersion',
          code: 'INVALID_TYPE',
          message: 'expectedVersion phải là số hoặc null.'
        });
      } else {
        expectedVersion = body.expectedVersion;
      }
    }
  } else if (mode === 'revision') {
    if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
      fieldErrors.push({
        field: 'expectedVersion',
        code: 'INVALID_TYPE',
        message: 'expectedVersion là bắt buộc và phải là số.'
      });
    } else {
      expectedVersion = body.expectedVersion;
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    title: body.title as string,
    baseServings: body.baseServings as string,
    ingredients,
    steps,
    ruleTags,
    ...(targetId !== undefined ? { targetId } : {}),
    ...(expectedVersion !== undefined ? { expectedVersion } : {})
  };
}

function parseDeactivateBody(body: unknown): RecipeLibraryDeactivateInput {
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

export class RecipeLibraryController {
  constructor(private readonly service: RecipeLibraryService) {}

  // C08: GET /api/v1/admin/recipes
  listLibraryRecipes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, LIST_ALLOWED_QUERY_KEYS);
      const page = parsePageQuery(rawQuery);
      const qRaw = extractSingleStringQuery(rawQuery, 'q');
      const statusRaw = extractSingleStringQuery(rawQuery, 'status');

      let status: RecipeStatus | undefined;
      if (statusRaw !== undefined && statusRaw.trim() !== '') {
        if (!VALID_RECIPE_STATUS.has(statusRaw as RecipeStatus)) {
          throw AppError.validationFailed('Trạng thái lọc không hợp lệ.', [
            { field: 'status', code: 'INVALID', message: 'status phải là ACTIVE hoặc INACTIVE.' }
          ]);
        }
        status = statusRaw as RecipeStatus;
      }

      const result = await this.service.listRecipes(caller, {
        q: qRaw?.trim() || undefined,
        status,
        page
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // C09: GET /api/v1/admin/recipes/:recipeId
  getLibraryRecipe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, DETAIL_ALLOWED_QUERY_KEYS);
      const recipeId = extractSingleUuidParam(req.params.recipeId, 'recipeId');
      const revisionIdRaw = extractSingleStringQuery(rawQuery, 'revisionId');
      const revisionId =
        revisionIdRaw !== undefined && revisionIdRaw.trim() !== ''
          ? parseUuidParam(revisionIdRaw, 'revisionId')
          : null;

      const detail = await this.service.getRecipe(caller, recipeId, revisionId);
      res.status(200).json(detail);
    } catch (error) {
      next(error);
    }
  };

  // C10: POST /api/v1/admin/recipes/preview
  previewLibraryRecipe = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const cmd = parseDraftBody(req.body, 'preview') as RecipeLibraryPreviewCommand;
      const result = await this.service.previewRecipe(caller, cmd);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  // C11: POST /api/v1/admin/recipes
  publishLibraryRecipe = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const cmd = parseDraftBody(req.body, 'create');
      const created = await this.service.publishRevision(
        caller,
        null,
        null,
        cmd,
        getCorrelationId(req)
      );
      res.location(`/api/v1/admin/recipes/${created.recipeId}`).status(201).json(created);
    } catch (error) {
      next(error);
    }
  };

  // C12: POST /api/v1/admin/recipes/:recipeId/revisions
  publishLibraryRevision = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);
      const recipeId = extractSingleUuidParam(req.params.recipeId, 'recipeId');

      const cmd = parseDraftBody(req.body, 'revision') as RecipeLibraryPublishRevisionCommand;
      const published = await this.service.publishRevision(
        caller,
        recipeId,
        cmd.expectedVersion,
        cmd,
        getCorrelationId(req)
      );
      res.location(`/api/v1/admin/recipes/${published.recipeId}`).status(201).json(published);
    } catch (error) {
      next(error);
    }
  };

  // C13: POST /api/v1/admin/recipes/:recipeId/deactivate
  deactivateLibraryRecipe = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);
      const recipeId = extractSingleUuidParam(req.params.recipeId, 'recipeId');

      const input = parseDeactivateBody(req.body);
      const summary = await this.service.deactivateRecipe(
        caller,
        recipeId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(summary);
    } catch (error) {
      next(error);
    }
  };

  // C14: DELETE /api/v1/admin/recipes/:recipeId
  deleteLibraryRecipe = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) throw AppError.unauthenticated();

      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, DELETE_ALLOWED_QUERY_KEYS);
      const recipeId = extractSingleUuidParam(req.params.recipeId, 'recipeId');
      const expectedVersion = parseExpectedVersionQuery(rawQuery);

      await this.service.deleteUnreferenced(
        caller,
        recipeId,
        expectedVersion,
        getCorrelationId(req)
      );
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}

export function createRecipeLibraryRouter(
  controller: RecipeLibraryController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/admin/recipes', requireAuth, controller.listLibraryRecipes);
  router.post('/admin/recipes/preview', requireAuth, controller.previewLibraryRecipe);
  router.get('/admin/recipes/:recipeId', requireAuth, controller.getLibraryRecipe);
  router.post('/admin/recipes', requireAuth, controller.publishLibraryRecipe);
  router.post('/admin/recipes/:recipeId/revisions', requireAuth, controller.publishLibraryRevision);
  router.post(
    '/admin/recipes/:recipeId/deactivate',
    requireAuth,
    controller.deactivateLibraryRecipe
  );
  router.delete('/admin/recipes/:recipeId', requireAuth, controller.deleteLibraryRecipe);

  return router;
}
