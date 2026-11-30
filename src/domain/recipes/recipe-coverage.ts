import { Decimal } from 'decimal.js';
import type { BusinessDate, DecimalString, Id } from '../../contracts/common.js';
import type { FefoNeed, LotView } from '../../contracts/inventory.js';
import type {
  IngredientCheck,
  RecipeOrigin,
  RecipeSourceKind
} from '../../contracts/recipes.js';
import type { FefoAllocator } from '../inventory/fefo-allocator.js';
import {
  ExactDecimal,
  type ExactDecimalValue,
  formatCanonicalDecimal,
  MAX_INPUT_FRACTION_DIGITS,
  parseDecimalInput,
  STORAGE_SCALE
} from '../shared/decimal.js';

/**
 * Pure domain logic for UC-10 recipe scaling, ingredient grouping, FEFO inventory comparison,
 * coverage ratio computation and deterministic ranking (TKCT-BT-1.0, SQ-10, H2).
 *
 * Rules:
 * - Scaling uses exact `ExactDecimal` (`rawStandardQty * effectiveServings / baseServings`).
 * - Ingredients are grouped by `(foodId, standardUnitId)` — never summing across incompatible units (e.g. g vs ml).
 * - Each recipe is evaluated against an independent FEFO allocation on the snapshot lots for `cookDate`.
 * - `coverageRatio = (1 / N) * sum_i(min(available_i, required_i) / required_i)`.
 * - `canCookNow = true` iff all grouped ingredients are `ENOUGH` (and `N > 0`).
 * - When inventory is unavailable (`lots = null`), availability is `UNKNOWN`, available/missing/coverageRatio/canCookNow are `null` (never fake `0`).
 * - Ranking when inventory check completed: `canCookNow DESC`, `coverageRatio DESC`, `recipeId ASC`.
 */

export interface StandardizedRecipeIngredient {
  readonly foodId: Id;
  readonly standardUnitId: Id;
  readonly foodName: string;
  readonly unitLabel: string;
  /** Standard quantity at `baseServings`, or `null` if conversion is unavailable. */
  readonly baseStandardQuantity: DecimalString | null;
}

export interface GroupedRecipeNeed {
  readonly foodId: Id;
  readonly standardUnitId: Id;
  readonly foodName: string;
  readonly unitLabel: string;
  readonly requiredQuantity: ExactDecimalValue | null;
}

export interface RecipeCoverageEvaluation {
  readonly effectiveServings: DecimalString;
  readonly ingredients: readonly IngredientCheck[];
  readonly coverageRatio: DecimalString | null;
  readonly coverageRatioValue: ExactDecimalValue | null;
  readonly canCookNow: boolean | null;
  readonly hasUnconvertibleIngredient: boolean;
}

export function mapOriginToSourceKind(origin: RecipeOrigin): RecipeSourceKind {
  return origin === 'CURATED' ? 'CURATED' : 'PERSONAL';
}

function formatDisplayDecimal(value: ExactDecimalValue): DecimalString {
  return formatCanonicalDecimal(value.toDecimalPlaces(STORAGE_SCALE, Decimal.ROUND_HALF_UP));
}

function formatNeedDecimalForFefo(value: ExactDecimalValue): DecimalString {
  return formatCanonicalDecimal(
    value.toDecimalPlaces(MAX_INPUT_FRACTION_DIGITS, Decimal.ROUND_HALF_UP)
  );
}

/**
 * Scales recipe ingredients from `baseServings` to `targetServings` and groups by `(foodId, standardUnitId)`.
 * Never sums across different `standardUnitId` dimensions.
 */
export function scaleAndGroupIngredients(
  ingredients: readonly StandardizedRecipeIngredient[],
  baseServingsRaw: DecimalString,
  targetServingsRaw?: DecimalString
): {
  readonly effectiveServings: DecimalString;
  readonly groups: readonly GroupedRecipeNeed[];
  readonly hasUnconvertible: boolean;
} {
  const baseServings = parseDecimalInput(baseServingsRaw, 'baseServings', {
    allowZero: false,
    allowNegative: false
  });
  const effectiveServingsDec =
    targetServingsRaw !== undefined
      ? parseDecimalInput(targetServingsRaw, 'servings', {
          allowZero: false,
          allowNegative: false
        })
      : baseServings;

  const groupsMap = new Map<string, {
    foodId: Id;
    standardUnitId: Id;
    foodName: string;
    unitLabel: string;
    requiredQuantity: ExactDecimalValue | null;
  }>();
  const orderedKeys: string[] = [];
  let hasUnconvertible = false;

  for (const ing of ingredients) {
    const key = `${ing.foodId}::${ing.standardUnitId}`;
    let scaled: ExactDecimalValue | null = null;
    if (ing.baseStandardQuantity !== null) {
      const baseQty = new ExactDecimal(ing.baseStandardQuantity);
      scaled = baseQty.mul(effectiveServingsDec).div(baseServings);
    } else {
      hasUnconvertible = true;
    }

    const existing = groupsMap.get(key);
    if (existing) {
      if (existing.requiredQuantity === null || scaled === null) {
        existing.requiredQuantity = null;
      } else {
        existing.requiredQuantity = existing.requiredQuantity.plus(scaled);
      }
    } else {
      groupsMap.set(key, {
        foodId: ing.foodId,
        standardUnitId: ing.standardUnitId,
        foodName: ing.foodName,
        unitLabel: ing.unitLabel,
        requiredQuantity: scaled
      });
      orderedKeys.push(key);
    }
  }

  return {
    effectiveServings: formatCanonicalDecimal(effectiveServingsDec),
    groups: orderedKeys.map((k) => groupsMap.get(k)!),
    hasUnconvertible
  };
}

export interface GroupedNeedCoverageInput {
  readonly foodId: Id;
  readonly standardUnitId: Id;
  readonly foodName: string;
  readonly unitLabel: string;
  readonly requiredQuantity: ExactDecimalValue;
}

export interface GroupedNeedCoverageResult {
  readonly ingredients: readonly IngredientCheck[];
  readonly exactAvailableByKey: ReadonlyMap<string, ExactDecimalValue>;
  readonly detailedAllocations: ReturnType<FefoAllocator['allocate']>['detailedAllocations'];
  readonly coverageRatio: DecimalString;
  readonly coverageRatioValue: ExactDecimalValue;
  readonly canCookNow: boolean;
}

/**
 * Pure FEFO coverage evaluator shared between curated/saved recipe search (UC-10)
 * and AI candidate validation (UC-11) (B1-11).
 */
export function evaluateGroupedNeedsCoverage(params: {
  readonly groups: readonly GroupedNeedCoverageInput[];
  readonly lots: readonly LotView[];
  readonly cookDate: BusinessDate;
  readonly fefoAllocator: FefoAllocator;
}): GroupedNeedCoverageResult {
  const fefoNeeds: FefoNeed[] = [];
  for (const g of params.groups) {
    if (g.requiredQuantity.gt(0)) {
      fefoNeeds.push({
        foodId: g.foodId,
        standardUnitId: g.standardUnitId,
        standardQuantity: formatNeedDecimalForFefo(g.requiredQuantity)
      });
    }
  }

  const allocationResult = params.fefoAllocator.allocate(fefoNeeds, params.lots, params.cookDate);
  const exactShortageByKey = new Map<string, ExactDecimalValue>();
  for (const s of allocationResult.exactShortages) {
    exactShortageByKey.set(`${s.foodId}::${s.unitId}`, new ExactDecimal(s.quantity));
  }

  const exactAvailableByKey = new Map<string, ExactDecimalValue>();
  const checks: IngredientCheck[] = [];
  let sumRatios = new ExactDecimal(0);
  let allEnough = params.groups.length > 0;

  for (const g of params.groups) {
    const key = `${g.foodId}::${g.standardUnitId}`;
    const exactMissing = exactShortageByKey.get(key) ?? new ExactDecimal(0);
    let exactAvailable = g.requiredQuantity.minus(exactMissing);
    if (exactAvailable.lt(0)) {
      exactAvailable = new ExactDecimal(0);
    }
    if (exactAvailable.gt(g.requiredQuantity)) {
      exactAvailable = g.requiredQuantity;
    }
    exactAvailableByKey.set(key, exactAvailable);

    const isEnough = exactMissing.lte(0);
    if (!isEnough) {
      allEnough = false;
    }

    const ratio = g.requiredQuantity.gt(0)
      ? Decimal.min(exactAvailable, g.requiredQuantity).div(g.requiredQuantity)
      : new ExactDecimal(1);
    sumRatios = sumRatios.plus(ratio);

    checks.push({
      foodId: g.foodId,
      standardUnitId: g.standardUnitId,
      foodName: g.foodName,
      unitLabel: g.unitLabel,
      requiredQuantity: formatDisplayDecimal(g.requiredQuantity),
      availableQuantity: formatDisplayDecimal(exactAvailable),
      missingQuantity: formatDisplayDecimal(exactMissing),
      availability: isEnough ? 'ENOUGH' : 'INSUFFICIENT'
    });
  }

  const coverageRatioValue =
    params.groups.length > 0 ? sumRatios.div(params.groups.length) : new ExactDecimal(0);
  return {
    ingredients: checks,
    exactAvailableByKey,
    detailedAllocations: allocationResult.detailedAllocations,
    coverageRatio: formatDisplayDecimal(coverageRatioValue),
    coverageRatioValue,
    canCookNow: allEnough
  };
}

/**
 * Evaluates a single recipe's ingredient availability and coverage ratio against an inventory snapshot.
 * Pass `lots = null` when inventory source is unavailable (produces UNKNOWN / null without fake 0).
 */
export function evaluateRecipeCoverage(params: {
  readonly ingredients: readonly StandardizedRecipeIngredient[];
  readonly baseServings: DecimalString;
  readonly targetServings?: DecimalString;
  readonly lots: readonly LotView[] | null;
  readonly cookDate: BusinessDate;
  readonly fefoAllocator: FefoAllocator;
}): RecipeCoverageEvaluation {
  const { effectiveServings, groups, hasUnconvertible } = scaleAndGroupIngredients(
    params.ingredients,
    params.baseServings,
    params.targetServings
  );

  // Inventory unavailable: all ingredients UNKNOWN, no fake 0.
  if (params.lots === null) {
    const unknownIngredients: IngredientCheck[] = groups.map((g) => ({
      foodId: g.foodId,
      standardUnitId: g.standardUnitId,
      foodName: g.foodName,
      unitLabel: g.unitLabel,
      requiredQuantity: g.requiredQuantity !== null ? formatDisplayDecimal(g.requiredQuantity) : null,
      availableQuantity: null,
      missingQuantity: null,
      availability: 'UNKNOWN'
    }));

    return {
      effectiveServings,
      ingredients: unknownIngredients,
      coverageRatio: null,
      coverageRatioValue: null,
      canCookNow: null,
      hasUnconvertibleIngredient: hasUnconvertible
    };
  }

  // Build FEFO needs for convertible groups only.
  const fefoNeeds: FefoNeed[] = [];
  for (const g of groups) {
    if (g.requiredQuantity !== null && g.requiredQuantity.gt(0)) {
      fefoNeeds.push({
        foodId: g.foodId,
        standardUnitId: g.standardUnitId,
        standardQuantity: formatNeedDecimalForFefo(g.requiredQuantity)
      });
    }
  }

  const allocationResult = params.fefoAllocator.allocate(fefoNeeds, params.lots, params.cookDate);

  const exactShortageByKey = new Map<string, ExactDecimalValue>();
  for (const s of allocationResult.exactShortages) {
    exactShortageByKey.set(`${s.foodId}::${s.unitId}`, new ExactDecimal(s.quantity));
  }

  const checks: IngredientCheck[] = [];
  let sumRatios = new ExactDecimal(0);
  let allEnough = groups.length > 0;
  let allDeterminable = groups.length > 0;

  for (const g of groups) {
    if (g.requiredQuantity === null) {
      allEnough = false;
      allDeterminable = false;
      checks.push({
        foodId: g.foodId,
        standardUnitId: g.standardUnitId,
        foodName: g.foodName,
        unitLabel: g.unitLabel,
        requiredQuantity: null,
        availableQuantity: null,
        missingQuantity: null,
        availability: 'UNKNOWN'
      });
      continue;
    }

    const key = `${g.foodId}::${g.standardUnitId}`;
    const exactMissing = exactShortageByKey.get(key) ?? new ExactDecimal(0);
    let exactAvailable = g.requiredQuantity.minus(exactMissing);
    if (exactAvailable.lt(0)) {
      exactAvailable = new ExactDecimal(0);
    }
    if (exactAvailable.gt(g.requiredQuantity)) {
      exactAvailable = g.requiredQuantity;
    }

    const isEnough = exactMissing.lte(0);
    if (!isEnough) {
      allEnough = false;
    }

    const ratio = g.requiredQuantity.gt(0)
      ? Decimal.min(exactAvailable, g.requiredQuantity).div(g.requiredQuantity)
      : new ExactDecimal(1);
    sumRatios = sumRatios.plus(ratio);

    checks.push({
      foodId: g.foodId,
      standardUnitId: g.standardUnitId,
      foodName: g.foodName,
      unitLabel: g.unitLabel,
      requiredQuantity: formatDisplayDecimal(g.requiredQuantity),
      availableQuantity: formatDisplayDecimal(exactAvailable),
      missingQuantity: formatDisplayDecimal(exactMissing),
      availability: isEnough ? 'ENOUGH' : 'INSUFFICIENT'
    });
  }

  if (!allDeterminable) {
    return {
      effectiveServings,
      ingredients: checks,
      coverageRatio: null,
      coverageRatioValue: null,
      canCookNow: null,
      hasUnconvertibleIngredient: hasUnconvertible
    };
  }

  const avgCoverage = sumRatios.div(groups.length);
  return {
    effectiveServings,
    ingredients: checks,
    coverageRatio: formatDisplayDecimal(avgCoverage),
    coverageRatioValue: avgCoverage,
    canCookNow: allEnough,
    hasUnconvertibleIngredient: hasUnconvertible
  };
}

export interface RankableRecipeEntry {
  readonly recipeId: Id;
  readonly canCookNow: boolean | null;
  readonly coverageRatioValue: ExactDecimalValue | null;
}

/**
 * Deterministic SQ-10 ranking:
 * 1. `canCookNow = true` before `false` (and non-null before null)
 * 2. `coverageRatioValue` descending
 * 3. `recipeId` ascending
 */
export function compareRankedRecipes(a: RankableRecipeEntry, b: RankableRecipeEntry): number {
  const aCook = a.canCookNow === true ? 1 : a.canCookNow === false ? 0 : -1;
  const bCook = b.canCookNow === true ? 1 : b.canCookNow === false ? 0 : -1;
  if (aCook !== bCook) {
    return bCook - aCook;
  }

  if (a.coverageRatioValue !== null && b.coverageRatioValue !== null) {
    const ratioCmp = b.coverageRatioValue.comparedTo(a.coverageRatioValue);
    if (ratioCmp !== 0) {
      return ratioCmp;
    }
  } else if (a.coverageRatioValue !== null) {
    return -1;
  } else if (b.coverageRatioValue !== null) {
    return 1;
  }

  return a.recipeId < b.recipeId ? -1 : a.recipeId > b.recipeId ? 1 : 0;
}
