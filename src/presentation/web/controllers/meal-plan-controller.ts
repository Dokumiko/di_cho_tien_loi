import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { BusinessDate, DecimalString, Id, Version } from '../../../contracts/common.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type {
  CreateMealPlanCommand,
  MealDishWriteInput,
  MealPlanListQuery,
  MealSlotWriteInput,
  MealType,
  PlanStatus,
  PlanType,
  ReplaceMealPlanCommand
} from '../../../contracts/meal.js';
import type { MealPlanningService } from '../../../application/meal/meal-planning-service.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery } from '../middleware/pagination.js';
import {
  assertAllowedBodyKeys,
  assertAllowedQueryKeys,
  assertJsonContentType,
  extractSingleStringQuery,
  extractSingleUuidParam as extractSingleParam,
  isPlainObject
} from './request-validators.js';

/**
 * MealPlanController (boundary) — UC-08 (TKCT-BT-1.0, CD-04, API_Backend §5.4):
 * - D1: GET    /api/v1/scopes/:scopeId/meal-plans
 * - D2: POST   /api/v1/scopes/:scopeId/meal-plans
 * - D3: GET    /api/v1/scopes/:scopeId/meal-plans/:planId
 * - D4: PUT    /api/v1/scopes/:scopeId/meal-plans/:planId
 * - D5: DELETE /api/v1/scopes/:scopeId/meal-plans/:planId?expectedVersion=...
 * - D6: GET    /api/v1/scopes/:scopeId/meal-plans/:planId/requirements
 */

const LIST_QUERY_KEYS = new Set(['startDate', 'endDate', 'status', 'page', 'pageSize']);
const EMPTY_QUERY_KEYS = new Set<string>();
const HIDE_QUERY_KEYS = new Set(['expectedVersion']);

const CREATE_BODY_KEYS = new Set(['planType', 'startDate', 'endDate', 'slots']);
const REPLACE_BODY_KEYS = new Set([
  'planType',
  'startDate',
  'endDate',
  'slots',
  'status',
  'expectedVersion'
]);
const SLOT_KEYS = new Set(['mealDate', 'mealType', 'dishes']);
const CREATE_DISH_KEYS = new Set(['recipeVersionId', 'candidateId', 'servings']);
const REPLACE_DISH_KEYS = new Set(['dishId', 'recipeVersionId', 'candidateId', 'servings']);

function parseExpectedVersionQuery(raw: string | undefined): Version {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) {
    throw AppError.malformedRequest('Tham số truy vấn "expectedVersion" bắt buộc và phải là số nguyên dương.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_VERSION',
        message: 'expectedVersion phải là số nguyên dương >= 1.'
      }
    ]);
  }
  const parsed = Number(raw.trim());
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw AppError.malformedRequest('Tham số truy vấn "expectedVersion" phải >= 1.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_VERSION',
        message: 'expectedVersion phải là số nguyên dương >= 1.'
      }
    ]);
  }
  return parsed;
}

function parseSlotsBody(rawSlots: unknown, allowDishId: boolean): MealSlotWriteInput[] {
  if (!Array.isArray(rawSlots)) {
    throw AppError.malformedRequest('Trường "slots" bắt buộc và phải là mảng.', [
      {
        field: 'slots',
        code: 'REQUIRED_ARRAY',
        message: 'slots phải là mảng các bữa ăn.'
      }
    ]);
  }

  const dishKeys = allowDishId ? REPLACE_DISH_KEYS : CREATE_DISH_KEYS;
  const slots: MealSlotWriteInput[] = [];

  for (let sIdx = 0; sIdx < rawSlots.length; sIdx += 1) {
    const rawSlot = rawSlots[sIdx];
    const slotPrefix = `slots[${sIdx}]`;
    if (!isPlainObject(rawSlot)) {
      throw AppError.malformedRequest(`Phần tử ${slotPrefix} phải là đối tượng JSON.`, [
        {
          field: slotPrefix,
          code: 'INVALID_TYPE',
          message: 'Mỗi bữa ăn phải là đối tượng JSON.'
        }
      ]);
    }
    assertAllowedBodyKeys(rawSlot, SLOT_KEYS, slotPrefix);

    if (typeof rawSlot.mealDate !== 'string' || typeof rawSlot.mealType !== 'string') {
      throw AppError.malformedRequest(`Thiếu mealDate hoặc mealType tại ${slotPrefix}.`, [
        {
          field: slotPrefix,
          code: 'REQUIRED',
          message: 'mealDate và mealType là bắt buộc và phải là chuỗi.'
        }
      ]);
    }

    if (!Array.isArray(rawSlot.dishes)) {
      throw AppError.malformedRequest(`Trường ${slotPrefix}.dishes phải là mảng.`, [
        {
          field: `${slotPrefix}.dishes`,
          code: 'REQUIRED_ARRAY',
          message: 'dishes phải là mảng món ăn.'
        }
      ]);
    }

    const dishes: MealDishWriteInput[] = [];
    for (let dIdx = 0; dIdx < rawSlot.dishes.length; dIdx += 1) {
      const rawDish = rawSlot.dishes[dIdx];
      const dishPrefix = `${slotPrefix}.dishes[${dIdx}]`;
      if (!isPlainObject(rawDish)) {
        throw AppError.malformedRequest(`Phần tử ${dishPrefix} phải là đối tượng JSON.`, [
          {
            field: dishPrefix,
            code: 'INVALID_TYPE',
            message: 'Mỗi món ăn phải là đối tượng JSON.'
          }
        ]);
      }
      assertAllowedBodyKeys(rawDish, dishKeys, dishPrefix);

      if (typeof rawDish.servings !== 'string') {
        throw AppError.malformedRequest(`Trường ${dishPrefix}.servings phải là chuỗi decimal.`, [
          {
            field: `${dishPrefix}.servings`,
            code: 'INVALID_TYPE',
            message: 'servings phải là chuỗi decimal.'
          }
        ]);
      }

      if (
        rawDish.recipeVersionId !== undefined &&
        rawDish.recipeVersionId !== null &&
        typeof rawDish.recipeVersionId !== 'string'
      ) {
        throw AppError.malformedRequest(`Trường ${dishPrefix}.recipeVersionId không hợp lệ.`, [
          {
            field: `${dishPrefix}.recipeVersionId`,
            code: 'INVALID_TYPE',
            message: 'recipeVersionId phải là chuỗi UUID hoặc null.'
          }
        ]);
      }

      if (
        rawDish.candidateId !== undefined &&
        rawDish.candidateId !== null &&
        typeof rawDish.candidateId !== 'string'
      ) {
        throw AppError.malformedRequest(`Trường ${dishPrefix}.candidateId không hợp lệ.`, [
          {
            field: `${dishPrefix}.candidateId`,
            code: 'INVALID_TYPE',
            message: 'candidateId phải là chuỗi UUID hoặc null.'
          }
        ]);
      }

      if (
        allowDishId &&
        rawDish.dishId !== undefined &&
        rawDish.dishId !== null &&
        typeof rawDish.dishId !== 'string'
      ) {
        throw AppError.malformedRequest(`Trường ${dishPrefix}.dishId không hợp lệ.`, [
          {
            field: `${dishPrefix}.dishId`,
            code: 'INVALID_TYPE',
            message: 'dishId phải là chuỗi UUID hoặc null.'
          }
        ]);
      }

      dishes.push({
        dishId: allowDishId ? ((rawDish.dishId as Id | null | undefined) ?? null) : undefined,
        recipeVersionId: (rawDish.recipeVersionId as Id | null | undefined) ?? null,
        candidateId: (rawDish.candidateId as Id | null | undefined) ?? null,
        servings: rawDish.servings as DecimalString
      });
    }

    slots.push({
      mealDate: rawSlot.mealDate as BusinessDate,
      mealType: rawSlot.mealType as MealType,
      dishes
    });
  }

  return slots;
}

function parseCreateBody(body: unknown): CreateMealPlanCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Thân yêu cầu tạo kế hoạch phải là đối tượng JSON.');
  }
  assertAllowedBodyKeys(body, CREATE_BODY_KEYS);

  if (
    typeof body.planType !== 'string' ||
    typeof body.startDate !== 'string' ||
    typeof body.endDate !== 'string'
  ) {
    throw AppError.malformedRequest('planType, startDate và endDate bắt buộc là chuỗi.', [
      {
        field: 'planType',
        code: 'REQUIRED',
        message: 'planType, startDate và endDate là bắt buộc.'
      }
    ]);
  }

  const slots = parseSlotsBody(body.slots, false);

  return {
    planType: body.planType as PlanType,
    startDate: body.startDate as BusinessDate,
    endDate: body.endDate as BusinessDate,
    slots
  };
}

function parseReplaceBody(body: unknown): ReplaceMealPlanCommand {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Thân yêu cầu cập nhật kế hoạch phải là đối tượng JSON.');
  }
  assertAllowedBodyKeys(body, REPLACE_BODY_KEYS);

  if (
    typeof body.planType !== 'string' ||
    typeof body.startDate !== 'string' ||
    typeof body.endDate !== 'string' ||
    typeof body.status !== 'string' ||
    typeof body.expectedVersion !== 'number' ||
    !Number.isInteger(body.expectedVersion)
  ) {
    throw AppError.malformedRequest(
      'planType, startDate, endDate, status và expectedVersion là bắt buộc.',
      [
        {
          field: 'expectedVersion',
          code: 'REQUIRED',
          message: 'Thiếu hoặc sai kiểu cho planType, startDate, endDate, status hoặc expectedVersion.'
        }
      ]
    );
  }

  const slots = parseSlotsBody(body.slots, true);

  return {
    planType: body.planType as PlanType,
    startDate: body.startDate as BusinessDate,
    endDate: body.endDate as BusinessDate,
    status: body.status as PlanStatus,
    expectedVersion: body.expectedVersion as Version,
    slots
  };
}

export class MealPlanController {
  constructor(private readonly mealPlanningService: MealPlanningService) {}

  /**
   * D1 `listMealPlans`: GET /api/v1/scopes/:scopeId/meal-plans
   */
  listMealPlans = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, LIST_QUERY_KEYS);

      const page = parsePageQuery(rawQuery);
      const startDate = extractSingleStringQuery(rawQuery, 'startDate')?.trim();
      const endDate = extractSingleStringQuery(rawQuery, 'endDate')?.trim();
      const rawStatus = extractSingleStringQuery(rawQuery, 'status')?.trim();

      let status: PlanStatus | undefined;
      if (rawStatus !== undefined && rawStatus.length > 0) {
        if (rawStatus !== 'DRAFT' && rawStatus !== 'CONFIRMED') {
          throw AppError.validationFailed('Tham số status phải là DRAFT hoặc CONFIRMED.', [
            {
              field: 'status',
              code: 'INVALID_ENUM',
              message: 'status phải là DRAFT hoặc CONFIRMED.'
            }
          ]);
        }
        status = rawStatus;
      }

      const query: MealPlanListQuery = {
        startDate: startDate && startDate.length > 0 ? startDate : undefined,
        endDate: endDate && endDate.length > 0 ? endDate : undefined,
        status,
        page
      };

      const result = await this.mealPlanningService.listInScope(caller, scopeId, query);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  /**
   * D3 `getMealPlan`: GET /api/v1/scopes/:scopeId/meal-plans/:planId
   */
  getMealPlan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const planId = extractSingleParam(req.params.planId, 'planId');
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);

      const result = await this.mealPlanningService.get(caller, scopeId, planId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  /**
   * D2 `createMealPlan`: POST /api/v1/scopes/:scopeId/meal-plans
   */
  createMealPlan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const cmd = parseCreateBody(req.body);
      const result = await this.mealPlanningService.create(
        caller,
        scopeId,
        cmd,
        getCorrelationId(req)
      );
      res.location(`/api/v1/scopes/${scopeId}/meal-plans/${result.planId}`).status(201).json(result);
    } catch (err) {
      next(err);
    }
  };

  /**
   * D4 `replaceMealPlan`: PUT /api/v1/scopes/:scopeId/meal-plans/:planId
   */
  replaceMealPlan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const planId = extractSingleParam(req.params.planId, 'planId');
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);
      assertJsonContentType(req);

      const cmd = parseReplaceBody(req.body);
      const result = await this.mealPlanningService.replace(
        caller,
        scopeId,
        planId,
        cmd,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };

  /**
   * D5 `hideMealPlan`: DELETE /api/v1/scopes/:scopeId/meal-plans/:planId?expectedVersion=...
   */
  hideMealPlan = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const planId = extractSingleParam(req.params.planId, 'planId');
      const rawQuery = req.query as Record<string, unknown>;
      assertAllowedQueryKeys(rawQuery, HIDE_QUERY_KEYS);

      const expectedVersion = parseExpectedVersionQuery(
        extractSingleStringQuery(rawQuery, 'expectedVersion')
      );

      await this.mealPlanningService.hide(
        caller,
        scopeId,
        planId,
        expectedVersion,
        getCorrelationId(req)
      );
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  /**
   * D6 `getPlanRequirements`: GET /api/v1/scopes/:scopeId/meal-plans/:planId/requirements
   */
  getPlanRequirements = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const planId = extractSingleParam(req.params.planId, 'planId');
      assertAllowedQueryKeys(req.query as Record<string, unknown>, EMPTY_QUERY_KEYS);

      const result = await this.mealPlanningService.getRequirements(caller, scopeId, planId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };
}

export function createMealPlanRouter(
  controller: MealPlanController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const auth = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/scopes/:scopeId/meal-plans', auth, controller.listMealPlans);
  router.post('/scopes/:scopeId/meal-plans', auth, controller.createMealPlan);
  router.get('/scopes/:scopeId/meal-plans/:planId', auth, controller.getMealPlan);
  router.put('/scopes/:scopeId/meal-plans/:planId', auth, controller.replaceMealPlan);
  router.delete('/scopes/:scopeId/meal-plans/:planId', auth, controller.hideMealPlan);
  router.get('/scopes/:scopeId/meal-plans/:planId/requirements', auth, controller.getPlanRequirements);

  return router;
}
