import crypto from 'node:crypto';
import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { CatalogLookup } from '../../contracts/catalog.js';
import type { Caller, Clock, Id, Page, ScopeAccess, Version } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { InventoryReadRepository } from '../../contracts/inventory.js';
import type {
  CreateMealPlanCommand,
  DatedNeed,
  MealDishRecord,
  MealDishView,
  MealPlanListQuery,
  MealPlanRecord,
  MealPlanRepository,
  MealPlanSummary,
  MealPlanView,
  MealSlotRecord,
  MealSlotView,
  ReplaceMealPlanCommand,
  RequirementsView
} from '../../contracts/meal.js';
import type { DishBatchResolveItem, DishRef, RecipeSourcePort, ResolvedDish } from '../../contracts/recipes.js';
import type { TransactionManager } from '../../contracts/tx.js';
import { evaluatePlanRequirements } from './plan-requirements.js';
import {
  compareMealSlots,
  computePlanShortageLines,
  indexExistingPlanDishes,
  isUnchangedDish,
  validatePlanFilterDateRange,
  validatePlanPeriod,
  validatePlanSlots,
  validatePlanStatusTransition
} from '../../domain/meal/meal-plan.js';
import { ExactDecimal, formatCanonicalDecimal } from '../../domain/shared/decimal.js';

/**
 * MealPlanningService (control) — UC-08 (ST-32, ST-33), SQ-08, D1–D6 (TKCT-BT-1.0, CD-04).
 *
 * Guarantees:
 * - Never writes inventory (`STOCK_CHANGE`) or reserves stock.
 * - Never creates a `RECIPE` row when attaching an `AI_CANDIDATE`.
 * - Acquires shared `catalog` lock before locking `MEAL_PLAN` (deadlock order: catalog -> plan).
 * - Preserves historical dish references (`HISTORY`) when unchanged on PUT replace;
 *   enforces `NEW_USE` validation for any new or modified dish.
 * - Rejects `CONFIRMED -> DRAFT` status regression (422 `INVALID_STATUS_TRANSITION`).
 * - Hiding a plan keeps all slots, dishes, shopping items, and generation history intact.
 */

function toDishRef(dish: {
  readonly recipeVersionId: Id | null;
  readonly candidateId: Id | null;
}): DishRef {
  if (dish.recipeVersionId !== null) {
    return { recipeVersionId: dish.recipeVersionId };
  }
  return { candidateId: dish.candidateId! };
}

function buildPlanView(
  plan: MealPlanRecord,
  resolvedByDishId: ReadonlyMap<Id, ResolvedDish>
): MealPlanView {
  const sortedSlots = [...plan.slots].sort(compareMealSlots);
  const slotViews: MealSlotView[] = sortedSlots.map((slot) => {
    const dishViews: MealDishView[] = slot.dishes.map((dish) => {
      const resolved = resolvedByDishId.get(dish.dishId);
      return {
        dishId: dish.dishId,
        title: resolved?.title ?? '',
        recipeVersionId: dish.recipeVersionId,
        candidateId: dish.candidateId,
        servings: formatCanonicalDecimal(new ExactDecimal(dish.servings)),
        usableForNew: resolved?.usableForNew ?? false
      };
    });
    return {
      mealDate: slot.mealDate,
      mealType: slot.mealType,
      dishes: dishViews
    };
  });

  return {
    planId: plan.planId,
    scopeId: plan.scopeId,
    planType: plan.planType,
    startDate: plan.startDate,
    endDate: plan.endDate,
    status: plan.status,
    version: plan.version,
    isHidden: plan.isHidden,
    slots: slotViews
  };
}

export class MealPlanningService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly mealPlanRepo: MealPlanRepository,
    private readonly recipeSourcePort: RecipeSourcePort,
    private readonly inventoryReadRepo: InventoryReadRepository,
    private readonly catalogLookup: CatalogLookup,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  /**
   * D1 `listMealPlans`: GET /api/v1/scopes/:scopeId/meal-plans
   */
  async listInScope(
    caller: Caller,
    scopeId: Id,
    query: MealPlanListQuery
  ): Promise<Page<MealPlanSummary>> {
    validatePlanFilterDateRange(query.startDate, query.endDate);
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    const result = await this.mealPlanRepo.listInScope(access, query);

    return {
      items: result.items,
      page: query.page.page,
      pageSize: query.page.pageSize,
      total: result.total,
      capturedAt: this.clock.nowInstant()
    };
  }

  /**
   * D3 `getMealPlan`: GET /api/v1/scopes/:scopeId/meal-plans/:planId
   */
  async get(caller: Caller, scopeId: Id, planId: Id): Promise<MealPlanView> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    const plan = await this.mealPlanRepo.load(access, planId);
    if (!plan || plan.isHidden) {
      throw AppError.notFound('Không tìm thấy kế hoạch bữa ăn hoặc bạn không còn quyền truy cập.');
    }

    const resolvedByDishId = await this.resolvePlanDishesHistory(access, plan);
    return buildPlanView(plan, resolvedByDishId);
  }

  /**
   * D2 `createMealPlan`: POST /api/v1/scopes/:scopeId/meal-plans
   */
  async create(
    caller: Caller,
    scopeId: Id,
    cmd: CreateMealPlanCommand,
    correlationId: string
  ): Promise<MealPlanView> {
    const period = validatePlanPeriod(cmd.planType, cmd.startDate, cmd.endDate);
    const normalizedSlots = validatePlanSlots(cmd.slots, period.startDate, period.endDate, false);

    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);

      // Lock order: catalog (shared) before plan write
      await this.mealPlanRepo.acquireCatalogSharedLock(tx);

      const planId = crypto.randomUUID();
      const batchItems: DishBatchResolveItem[] = [];
      for (const slot of normalizedSlots) {
        for (const dish of slot.dishes) {
          batchItems.push({
            source: toDishRef(dish),
            mode: 'NEW_USE',
            usage: {
              cookDate: slot.mealDate,
              servings: dish.servings
            }
          });
        }
      }
      const resolvedList = this.recipeSourcePort.resolveBatchForPlan
        ? await this.recipeSourcePort.resolveBatchForPlan(access, batchItems, tx)
        : await Promise.all(
            batchItems.map((b) =>
              this.recipeSourcePort.resolveForPlan(access, b.source, b.mode, tx, b.usage)
            )
          );

      const resolvedByDishId = new Map<Id, ResolvedDish>();
      const slotRecords: MealSlotRecord[] = [];
      let resolveCursor = 0;

      for (const slot of normalizedSlots) {
        const slotId = crypto.randomUUID();
        const dishRecords: MealDishRecord[] = [];

        for (const dish of slot.dishes) {
          const resolved = resolvedList[resolveCursor]!;
          resolveCursor += 1;

          const dishId = crypto.randomUUID();
          resolvedByDishId.set(dishId, resolved);
          dishRecords.push({
            dishId,
            slotId,
            recipeVersionId: dish.recipeVersionId,
            candidateId: dish.candidateId,
            servings: dish.servings
          });
        }

        slotRecords.push({
          slotId,
          planId,
          mealDate: slot.mealDate,
          mealType: slot.mealType,
          dishes: dishRecords
        });
      }

      const planRecord: MealPlanRecord = {
        planId,
        scopeId: access.scopeId,
        createdBy: caller.accountId,
        planType: cmd.planType,
        startDate: period.startDate,
        endDate: period.endDate,
        status: 'DRAFT',
        isHidden: false,
        version: 1,
        slots: slotRecords
      };

      const saved = await this.mealPlanRepo.create(tx, planRecord);

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: access.scopeId,
        action: 'MEAL_PLAN_CREATED',
        targetType: 'MEAL_PLAN',
        targetId: saved.planId,
        targetVersion: saved.version,
        metadata: {
          planType: saved.planType,
          startDate: saved.startDate,
          endDate: saved.endDate,
          status: saved.status,
          slotCount: saved.slots.length
        },
        correlationId
      });

      return buildPlanView(saved, resolvedByDishId);
    });
  }

  /**
   * D4 `replaceMealPlan`: PUT /api/v1/scopes/:scopeId/meal-plans/:planId
   */
  async replace(
    caller: Caller,
    scopeId: Id,
    planId: Id,
    cmd: ReplaceMealPlanCommand,
    correlationId: string
  ): Promise<MealPlanView> {
    if (!Number.isInteger(cmd.expectedVersion) || cmd.expectedVersion < 1) {
      throw AppError.validationFailed('expectedVersion phải là số nguyên dương >= 1.', [
        {
          field: 'expectedVersion',
          code: 'INVALID_VERSION',
          message: 'expectedVersion phải là số nguyên dương.'
        }
      ]);
    }

    const period = validatePlanPeriod(cmd.planType, cmd.startDate, cmd.endDate);
    const normalizedSlots = validatePlanSlots(cmd.slots, period.startDate, period.endDate, true);

    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);

      // Lock order: catalog (shared) -> plan (FOR UPDATE)
      await this.mealPlanRepo.acquireCatalogSharedLock(tx);

      const existing = await this.mealPlanRepo.lock(tx, access, planId);
      if (!existing || existing.isHidden) {
        throw AppError.notFound('Không tìm thấy kế hoạch bữa ăn hoặc bạn không còn quyền truy cập.');
      }

      if (existing.version !== cmd.expectedVersion) {
        throw AppError.conflict('VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.');
      }

      validatePlanStatusTransition(existing.status, cmd.status);

      const existingDishMap = indexExistingPlanDishes(existing.slots);

      // Validate that every provided dishId belongs to this plan
      for (let sIdx = 0; sIdx < normalizedSlots.length; sIdx += 1) {
        const slot = normalizedSlots[sIdx]!;
        for (let dIdx = 0; dIdx < slot.dishes.length; dIdx += 1) {
          const dish = slot.dishes[dIdx]!;
          if (dish.dishId !== null && !existingDishMap.has(dish.dishId)) {
            throw AppError.validationFailed(
              'Mã món ăn (dishId) không thuộc kế hoạch hiện tại.',
              [
                {
                  field: `slots[${sIdx}].dishes[${dIdx}].dishId`,
                  code: 'UNKNOWN_DISH_ID',
                  message: 'dishId chỉ được tham chiếu món cũ thuộc chính kế hoạch này.'
                }
              ]
            );
          }
        }
      }

      const batchItems: DishBatchResolveItem[] = [];
      for (const slot of normalizedSlots) {
        for (const dish of slot.dishes) {
          const ref = toDishRef(dish);
          const existingEntry = dish.dishId !== null ? existingDishMap.get(dish.dishId) : undefined;
          const unchanged = existingEntry !== undefined && isUnchangedDish(existingEntry, slot, dish);
          batchItems.push(
            unchanged
              ? { source: ref, mode: 'HISTORY' }
              : {
                  source: ref,
                  mode: 'NEW_USE',
                  usage: {
                    cookDate: slot.mealDate,
                    servings: dish.servings
                  }
                }
          );
        }
      }
      const resolvedList = this.recipeSourcePort.resolveBatchForPlan
        ? await this.recipeSourcePort.resolveBatchForPlan(access, batchItems, tx)
        : await Promise.all(
            batchItems.map((b) =>
              this.recipeSourcePort.resolveForPlan(access, b.source, b.mode, tx, b.usage)
            )
          );

      const resolvedByDishId = new Map<Id, ResolvedDish>();
      const slotRecords: MealSlotRecord[] = [];
      let resolveCursor = 0;

      for (const slot of normalizedSlots) {
        const slotId = crypto.randomUUID();
        const dishRecords: MealDishRecord[] = [];

        for (const dish of slot.dishes) {
          const resolved = resolvedList[resolveCursor]!;
          resolveCursor += 1;

          const dishId = dish.dishId ?? crypto.randomUUID();
          resolvedByDishId.set(dishId, resolved);
          dishRecords.push({
            dishId,
            slotId,
            recipeVersionId: dish.recipeVersionId,
            candidateId: dish.candidateId,
            servings: dish.servings
          });
        }

        slotRecords.push({
          slotId,
          planId: existing.planId,
          mealDate: slot.mealDate,
          mealType: slot.mealType,
          dishes: dishRecords
        });
      }

      const nextPlan: MealPlanRecord = {
        planId: existing.planId,
        scopeId: existing.scopeId,
        createdBy: existing.createdBy,
        planType: cmd.planType,
        startDate: period.startDate,
        endDate: period.endDate,
        status: cmd.status,
        isHidden: false,
        version: existing.version + 1,
        slots: slotRecords
      };

      const saved = await this.mealPlanRepo.replace(tx, nextPlan, cmd.expectedVersion);
      if (!saved) {
        throw AppError.conflict('VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.');
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: access.scopeId,
        action: 'MEAL_PLAN_REPLACED',
        targetType: 'MEAL_PLAN',
        targetId: saved.planId,
        targetVersion: saved.version,
        metadata: {
          planType: saved.planType,
          startDate: saved.startDate,
          endDate: saved.endDate,
          status: saved.status,
          slotCount: saved.slots.length
        },
        correlationId
      });

      return buildPlanView(saved, resolvedByDishId);
    });
  }

  /**
   * D5 `hideMealPlan`: DELETE /api/v1/scopes/:scopeId/meal-plans/:planId?expectedVersion=...
   */
  async hide(
    caller: Caller,
    scopeId: Id,
    planId: Id,
    expectedVersion: Version,
    correlationId: string
  ): Promise<void> {
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      throw AppError.validationFailed('expectedVersion phải là số nguyên dương >= 1.', [
        {
          field: 'expectedVersion',
          code: 'INVALID_VERSION',
          message: 'expectedVersion phải là số nguyên dương.'
        }
      ]);
    }

    await this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const existing = await this.mealPlanRepo.lock(tx, access, planId);
      if (!existing || existing.isHidden) {
        throw AppError.notFound('Không tìm thấy kế hoạch bữa ăn hoặc bạn không còn quyền truy cập.');
      }

      if (existing.version !== expectedVersion) {
        throw AppError.conflict('VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.');
      }

      const newVersion = await this.mealPlanRepo.hide(tx, access, planId, expectedVersion);
      if (newVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.');
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: access.scopeId,
        action: 'MEAL_PLAN_HIDDEN',
        targetType: 'MEAL_PLAN',
        targetId: planId,
        targetVersion: newVersion,
        metadata: {
          status: existing.status
        },
        correlationId
      });
    });
  }

  /**
   * D6 `getPlanRequirements`: GET /api/v1/scopes/:scopeId/meal-plans/:planId/requirements
   */
  async getRequirements(
    caller: Caller,
    scopeId: Id,
    planId: Id
  ): Promise<RequirementsView> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    const plan = await this.mealPlanRepo.load(access, planId);
    if (!plan || plan.isHidden) {
      throw AppError.notFound('Không tìm thấy kế hoạch bữa ăn hoặc bạn không còn quyền truy cập.');
    }

    const snapshot = await this.inventoryReadRepo.snapshot(access);
    const { datedNeeds } = await evaluatePlanRequirements({
      plan,
      access,
      recipeSourcePort: this.recipeSourcePort,
      catalogLookup: this.catalogLookup
    });

    const lines = computePlanShortageLines(datedNeeds, snapshot.lots, snapshot.businessDate);

    return {
      planId: plan.planId,
      planVersion: plan.version,
      inventoryVersion: snapshot.inventoryVersion,
      asOf: snapshot.capturedAt,
      businessDate: snapshot.businessDate,
      lines,
      warnings: []
    };
  }

  private async resolvePlanDishesHistory(
    access: ScopeAccess,
    plan: MealPlanRecord
  ): Promise<Map<Id, ResolvedDish>> {
    const flatDishes: Array<{ dishId: Id; item: DishBatchResolveItem }> = [];
    for (const slot of plan.slots) {
      for (const dish of slot.dishes) {
        flatDishes.push({
          dishId: dish.dishId,
          item: { source: toDishRef(dish), mode: 'HISTORY' }
        });
      }
    }

    const resolvedList = this.recipeSourcePort.resolveBatchForPlan
      ? await this.recipeSourcePort.resolveBatchForPlan(
          access,
          flatDishes.map((d) => d.item)
        )
      : await Promise.all(
          flatDishes.map((d) => this.recipeSourcePort.resolveForPlan(access, d.item.source, 'HISTORY'))
        );

    const resolvedByDishId = new Map<Id, ResolvedDish>();
    for (let i = 0; i < flatDishes.length; i += 1) {
      resolvedByDishId.set(flatDishes[i]!.dishId, resolvedList[i]!);
    }
    return resolvedByDishId;
  }
}
