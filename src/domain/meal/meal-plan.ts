import type { BusinessDate, DecimalString, Id } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type { LotView } from '../../contracts/inventory.js';
import type {
  DatedNeed,
  MealDishRecord,
  MealSlotRecord,
  MealSlotWriteInput,
  MealType,
  PlanStatus,
  PlanType,
  ShortageLine
} from '../../contracts/meal.js';
import { assertValidBusinessDate } from '../shared/clock.js';
import {
  validateDayOrWeekPeriod,
  validateOptionalDateRange
} from '../shared/date-range.js';
import {
  ExactDecimal,
  formatCanonicalDecimal,
  parseDecimalInput,
  roundHalfUp6
} from '../shared/decimal.js';
import { isUuid } from '../shared/identifiers.js';
import { ShortageCalculator } from './shortage-calculator.js';

/**
 * Pure domain rules for MealPlan, MealSlot, MealDish, and dated requirement projection
 * (TKCT-BT-1.0, CD-04, H2, CSDL §5.4 & §6.2, UC-08, ST-32/33).
 */

export const MAX_PLAN_SLOTS = 28;
export const MAX_PLAN_DISHES = 100;

export const MEAL_TYPE_ORDER: Readonly<Record<MealType, number>> = {
  BREAKFAST: 0,
  LUNCH: 1,
  DINNER: 2,
  SNACK: 3
};

const VALID_PLAN_STATUSES = new Set<string>(['DRAFT', 'CONFIRMED']);
const VALID_MEAL_TYPES = new Set<string>(['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK']);

export function isPlanStatus(value: unknown): value is PlanStatus {
  return typeof value === 'string' && VALID_PLAN_STATUSES.has(value);
}

export function isMealType(value: unknown): value is MealType {
  return typeof value === 'string' && VALID_MEAL_TYPES.has(value);
}

export function compareMealSlots(
  a: { readonly mealDate: BusinessDate; readonly mealType: MealType },
  b: { readonly mealDate: BusinessDate; readonly mealType: MealType }
): number {
  if (a.mealDate !== b.mealDate) {
    return a.mealDate < b.mealDate ? -1 : 1;
  }
  return MEAL_TYPE_ORDER[a.mealType] - MEAL_TYPE_ORDER[b.mealType];
}

export function validatePlanPeriod(
  planType: PlanType,
  startDate: BusinessDate,
  endDate: BusinessDate
): { readonly startDate: BusinessDate; readonly endDate: BusinessDate; readonly spanDays: number } {
  return validateDayOrWeekPeriod(planType, startDate, endDate, {
    subject: 'Kế hoạch',
    typeField: 'planType',
    invalidTypeMessage: 'Loại kỳ kế hoạch không hợp lệ.',
    invalidTypeDetail: 'planType phải là DAY hoặc WEEK.',
    endBeforeStartDetail: 'endDate phải lớn hơn hoặc bằng startDate.'
  });
}

export function validatePlanFilterDateRange(
  startDate?: BusinessDate,
  endDate?: BusinessDate
): void {
  validateOptionalDateRange(startDate, endDate, 'startDate', 'endDate');
}

export function validatePlanStatusTransition(current: PlanStatus, next: PlanStatus): void {
  if (!isPlanStatus(next)) {
    throw AppError.validationFailed('Trạng thái kế hoạch không hợp lệ.', [
      {
        field: 'status',
        code: 'INVALID_ENUM',
        message: 'status phải là DRAFT hoặc CONFIRMED.'
      }
    ]);
  }

  if (current === 'CONFIRMED' && next === 'DRAFT') {
    throw AppError.validationFailed(
      'Không thể chuyển kế hoạch đã xác nhận (CONFIRMED) ngược lại trạng thái nháp (DRAFT).',
      [
        {
          field: 'status',
          code: 'INVALID_STATUS_TRANSITION',
          message: 'Kế hoạch CONFIRMED không được lùi về DRAFT.'
        }
      ],
      'INVALID_STATUS_TRANSITION'
    );
  }
}

export interface NormalizedDishWrite {
  readonly dishId: Id | null;
  readonly recipeVersionId: Id | null;
  readonly candidateId: Id | null;
  readonly servings: DecimalString;
}

export interface NormalizedSlotWrite {
  readonly mealDate: BusinessDate;
  readonly mealType: MealType;
  readonly dishes: readonly NormalizedDishWrite[];
}

export function validatePlanSlots(
  slots: readonly MealSlotWriteInput[],
  startDate: BusinessDate,
  endDate: BusinessDate,
  allowDishId: boolean
): NormalizedSlotWrite[] {
  if (!Array.isArray(slots) || slots.length === 0) {
    throw AppError.validationFailed('Kế hoạch phải có ít nhất một bữa có món.', [
      {
        field: 'slots',
        code: 'REQUIRED_NON_EMPTY',
        message: 'Cần ít nhất một bữa có món trong kế hoạch.'
      }
    ]);
  }

  if (slots.length > MAX_PLAN_SLOTS) {
    throw AppError.validationFailed(`Số bữa vượt quá giới hạn tối đa ${MAX_PLAN_SLOTS}.`, [
      {
        field: 'slots',
        code: 'TOO_MANY_ITEMS',
        message: `Kế hoạch chỉ cho phép tối đa ${MAX_PLAN_SLOTS} bữa.`
      }
    ]);
  }

  const errors: FieldError[] = [];
  const seenSlotKeys = new Set<string>();
  const seenDishIds = new Set<Id>();
  const normalizedSlots: NormalizedSlotWrite[] = [];
  let totalDishes = 0;

  for (let sIdx = 0; sIdx < slots.length; sIdx += 1) {
    const slot = slots[sIdx]!;
    const slotPrefix = `slots[${sIdx}]`;

    let validDate: BusinessDate | null = null;
    try {
      validDate = assertValidBusinessDate(slot.mealDate, `${slotPrefix}.mealDate`);
      if (validDate < startDate || validDate > endDate) {
        errors.push({
          field: `${slotPrefix}.mealDate`,
          code: 'DATE_OUT_OF_RANGE',
          message: `Ngày bữa ăn phải nằm trong khoảng từ ${startDate} đến ${endDate}.`
        });
      }
    } catch {
      errors.push({
        field: `${slotPrefix}.mealDate`,
        code: 'INVALID_DATE',
        message: 'mealDate phải theo định dạng YYYY-MM-DD hợp lệ.'
      });
    }

    if (!isMealType(slot.mealType)) {
      errors.push({
        field: `${slotPrefix}.mealType`,
        code: 'INVALID_ENUM',
        message: 'mealType phải là BREAKFAST, LUNCH, DINNER hoặc SNACK.'
      });
    }

    if (validDate !== null && isMealType(slot.mealType)) {
      const slotKey = `${validDate}::${slot.mealType}`;
      if (seenSlotKeys.has(slotKey)) {
        errors.push({
          field: slotPrefix,
          code: 'DUPLICATE_SLOT',
          message: `Bữa ${slot.mealType} ngày ${validDate} bị trùng lặp trong kế hoạch.`
        });
      } else {
        seenSlotKeys.add(slotKey);
      }
    }

    if (!Array.isArray(slot.dishes) || slot.dishes.length === 0) {
      errors.push({
        field: `${slotPrefix}.dishes`,
        code: 'REQUIRED_NON_EMPTY',
        message: 'Mỗi bữa ăn trong kế hoạch phải có ít nhất một món.'
      });
      continue;
    }

    const normalizedDishes: NormalizedDishWrite[] = [];
    for (let dIdx = 0; dIdx < slot.dishes.length; dIdx += 1) {
      totalDishes += 1;
      const dish = slot.dishes[dIdx]!;
      const dishPrefix = `${slotPrefix}.dishes[${dIdx}]`;

      let dishId: Id | null = null;
      if (dish.dishId !== undefined && dish.dishId !== null) {
        if (!allowDishId) {
          errors.push({
            field: `${dishPrefix}.dishId`,
            code: 'FORBIDDEN_FIELD',
            message: 'Không được truyền dishId khi tạo mới kế hoạch.'
          });
        } else if (!isUuid(dish.dishId)) {
          errors.push({
            field: `${dishPrefix}.dishId`,
            code: 'INVALID_UUID',
            message: 'dishId phải là UUID hợp lệ.'
          });
        } else {
          const cleanId = dish.dishId.trim();
          if (seenDishIds.has(cleanId)) {
            errors.push({
              field: `${dishPrefix}.dishId`,
              code: 'DUPLICATE_DISH_ID',
              message: 'dishId bị trùng lặp trong kế hoạch.'
            });
          } else {
            seenDishIds.add(cleanId);
            dishId = cleanId;
          }
        }
      }

      const rawRecipeVersionId =
        typeof dish.recipeVersionId === 'string' && dish.recipeVersionId.trim().length > 0
          ? dish.recipeVersionId.trim()
          : null;
      const rawCandidateId =
        typeof dish.candidateId === 'string' && dish.candidateId.trim().length > 0
          ? dish.candidateId.trim()
          : null;

      if ((rawRecipeVersionId === null) === (rawCandidateId === null)) {
        errors.push({
          field: dishPrefix,
          code: 'INVALID_DISH_SOURCE',
          message: 'Mỗi món phải chỉ định đúng một trong recipeVersionId hoặc candidateId.'
        });
      } else {
        if (rawRecipeVersionId !== null && !isUuid(rawRecipeVersionId)) {
          errors.push({
            field: `${dishPrefix}.recipeVersionId`,
            code: 'INVALID_UUID',
            message: 'recipeVersionId phải là UUID hợp lệ.'
          });
        }
        if (rawCandidateId !== null && !isUuid(rawCandidateId)) {
          errors.push({
            field: `${dishPrefix}.candidateId`,
            code: 'INVALID_UUID',
            message: 'candidateId phải là UUID hợp lệ.'
          });
        }
      }

      let normalizedServings: DecimalString = '1';
      try {
        const parsed = parseDecimalInput(dish.servings, `${dishPrefix}.servings`, {
          allowZero: false,
          allowNegative: false
        });
        const rounded = roundHalfUp6(parsed, {
          fieldName: `${dishPrefix}.servings`,
          allowZero: false,
          allowNegative: false
        });
        normalizedServings = formatCanonicalDecimal(rounded);
      } catch (err) {
        if (err instanceof AppError && err.fieldErrors && err.fieldErrors.length > 0) {
          errors.push(...err.fieldErrors);
        } else {
          errors.push({
            field: `${dishPrefix}.servings`,
            code: 'INVALID',
            message: 'Khẩu phần phải là số thập phân dương hợp lệ.'
          });
        }
      }

      normalizedDishes.push({
        dishId,
        recipeVersionId: rawRecipeVersionId,
        candidateId: rawCandidateId,
        servings: normalizedServings
      });
    }

    if (validDate !== null && isMealType(slot.mealType)) {
      normalizedSlots.push({
        mealDate: validDate,
        mealType: slot.mealType,
        dishes: normalizedDishes
      });
    }
  }

  if (totalDishes > MAX_PLAN_DISHES) {
    errors.push({
      field: 'slots',
      code: 'TOO_MANY_ITEMS',
      message: `Tổng số món trong kế hoạch không được vượt quá ${MAX_PLAN_DISHES}.`
    });
  }

  if (errors.length > 0) {
    throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu kế hoạch bữa ăn.', errors);
  }

  normalizedSlots.sort(compareMealSlots);
  return normalizedSlots;
}

export interface ExistingDishEntry {
  readonly mealDate: BusinessDate;
  readonly mealType: MealType;
  readonly dish: MealDishRecord;
}

/**
 * Indexes existing plan dishes by dishId for PUT replace comparison (H4).
 */
export function indexExistingPlanDishes(
  slots: readonly MealSlotRecord[]
): Map<Id, ExistingDishEntry> {
  const map = new Map<Id, ExistingDishEntry>();
  for (const slot of slots) {
    for (const dish of slot.dishes) {
      map.set(dish.dishId, {
        mealDate: slot.mealDate,
        mealType: slot.mealType,
        dish
      });
    }
  }
  return map;
}

/**
 * H4 unchanged-dish rule:
 * Only keep a historical dish reference without `NEW_USE` re-validation when
 * `dishId`, `(mealDate, mealType)`, source `(recipeVersionId, candidateId)`,
 * and `servings` are all identical.
 */
export function isUnchangedDish(
  existing: ExistingDishEntry,
  slot: { readonly mealDate: BusinessDate; readonly mealType: MealType },
  incoming: NormalizedDishWrite
): boolean {
  if (incoming.dishId === null || existing.dish.dishId !== incoming.dishId) {
    return false;
  }
  if (existing.mealDate !== slot.mealDate || existing.mealType !== slot.mealType) {
    return false;
  }
  if (
    existing.dish.recipeVersionId !== incoming.recipeVersionId ||
    existing.dish.candidateId !== incoming.candidateId
  ) {
    return false;
  }
  return new ExactDecimal(existing.dish.servings).eq(new ExactDecimal(incoming.servings));
}

const sharedShortageCalculator = new ShortageCalculator();

/**
 * Pure multi-day FEFO requirement & shortage calculation (TKCT-BT-1.0, H2, CSDL §6.2).
 * Delegates directly to `ShortageCalculator.calculate` so UC-08 (D6) and UC-09 (E1–E2)
 * share a single deterministic calculation engine.
 */
export function computePlanShortageLines(
  datedNeeds: readonly DatedNeed[],
  lots: readonly LotView[],
  businessDate?: BusinessDate
): ShortageLine[] {
  return sharedShortageCalculator.calculate(datedNeeds, {
    lots,
    ...(businessDate !== undefined ? { businessDate } : {})
  });
}
