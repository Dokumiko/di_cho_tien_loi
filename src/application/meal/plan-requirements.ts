import type { CatalogLookup } from '../../contracts/catalog.js';
import type { Id, ScopeAccess } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { DatedNeed, MealPlanRecord } from '../../contracts/meal.js';
import type {
  DishBatchResolveItem,
  DishRef,
  EligibilityStamp,
  RecipeSourcePort,
  ResolvedDish
} from '../../contracts/recipes.js';
import type { TxContext } from '../../contracts/tx.js';
import { ConversionPolicy } from '../../domain/catalog/conversion-policy.js';
import { compareMealSlots } from '../../domain/meal/meal-plan.js';
import type { PlanSourceFingerprintRef } from '../../domain/meal/shortage-calculator.js';
import { ExactDecimal, formatCanonicalDecimal } from '../../domain/shared/decimal.js';

const UNCONVERTIBLE_INGREDIENT_MESSAGE = 'Có nguyên liệu chưa quy đổi được.';

export interface EvaluatedPlanRequirements {
  readonly datedNeeds: readonly DatedNeed[];
  readonly refs: readonly PlanSourceFingerprintRef[];
  readonly eligibilityStamps: readonly EligibilityStamp[];
}

function toDishRef(dish: {
  readonly recipeVersionId: Id | null;
  readonly candidateId: Id | null;
}): DishRef {
  return dish.recipeVersionId !== null
    ? { recipeVersionId: dish.recipeVersionId }
    : { candidateId: dish.candidateId! };
}

/**
 * Shared batch evaluator for meal plan ingredient requirements used by both
 * D6 (`MealPlanningService.getRequirements`) and E1/E2 (`MissingGenerationService`) (B1-10, B3-04).
 * Resolves all dish sources and unit conversions in batch instead of N+1 loops.
 */
export async function evaluatePlanRequirements(params: {
  readonly plan: MealPlanRecord;
  readonly access: ScopeAccess;
  readonly recipeSourcePort: RecipeSourcePort;
  readonly catalogLookup: CatalogLookup;
  readonly tx?: TxContext;
}): Promise<EvaluatedPlanRequirements> {
  const { plan, access, recipeSourcePort, catalogLookup, tx } = params;
  const sortedSlots = [...plan.slots].sort(compareMealSlots);

  const flatDishes: Array<{
    readonly slotIndex: number;
    readonly dishIndex: number;
    readonly slot: MealPlanRecord['slots'][number];
    readonly dish: MealPlanRecord['slots'][number]['dishes'][number];
    readonly item: DishBatchResolveItem;
  }> = [];

  for (let sIdx = 0; sIdx < sortedSlots.length; sIdx += 1) {
    const slot = sortedSlots[sIdx]!;
    const sortedDishes = [...slot.dishes].sort((a, b) =>
      a.dishId < b.dishId ? -1 : a.dishId > b.dishId ? 1 : 0
    );
    for (let dIdx = 0; dIdx < sortedDishes.length; dIdx += 1) {
      const dish = sortedDishes[dIdx]!;
      flatDishes.push({
        slotIndex: sIdx,
        dishIndex: dIdx,
        slot,
        dish,
        item: {
          source: toDishRef(dish),
          mode: 'EXISTING_FOR_GENERATION',
          usage: {
            cookDate: slot.mealDate,
            servings: dish.servings
          }
        }
      });
    }
  }

  let resolvedDishes: readonly ResolvedDish[];
  if (recipeSourcePort.resolveBatchForPlan) {
    resolvedDishes = await recipeSourcePort.resolveBatchForPlan(
      access,
      flatDishes.map((d) => d.item),
      tx
    );
  } else {
    const list: ResolvedDish[] = [];
    for (const entry of flatDishes) {
      list.push(
        await recipeSourcePort.resolveForPlan(
          access,
          entry.item.source,
          entry.item.mode,
          tx,
          entry.item.usage
        )
      );
    }
    resolvedDishes = list;
  }

  // Batch-load all unique conversion IDs referenced across the entire plan (1 SQL query)
  const conversionIds = new Set<Id>();
  for (const resolved of resolvedDishes) {
    for (const ing of resolved.ingredients) {
      conversionIds.add(ing.conversionId);
    }
  }
  const conversionMap =
    conversionIds.size > 0 && catalogLookup.getConversionsByIds
      ? await catalogLookup.getConversionsByIds([...conversionIds], tx)
      : null;

  const datedNeeds: DatedNeed[] = [];
  const refs: PlanSourceFingerprintRef[] = [];
  const eligibilityStamps: EligibilityStamp[] = [];

  for (let idx = 0; idx < flatDishes.length; idx += 1) {
    const { slotIndex, dishIndex, slot, dish } = flatDishes[idx]!;
    const resolved = resolvedDishes[idx]!;

    refs.push({
      dishId: dish.dishId,
      recipeVersionId: dish.recipeVersionId,
      candidateId: dish.candidateId,
      recipeVersion: resolved.recipeVersion ?? null,
      revisionNo: resolved.revisionNo ?? null
    });
    eligibilityStamps.push(...resolved.eligibilityStamps);

    const baseServings = new ExactDecimal(resolved.baseServings);
    const dishServings = new ExactDecimal(dish.servings);
    const scale = dishServings.div(baseServings);

    for (let iIdx = 0; iIdx < resolved.ingredients.length; iIdx += 1) {
      const ing = resolved.ingredients[iIdx]!;
      let baseStd;
      try {
        if (conversionMap !== null) {
          const conv = conversionMap.get(ing.conversionId);
          if (!conv) {
            throw AppError.validationFailed(
              UNCONVERTIBLE_INGREDIENT_MESSAGE,
              undefined,
              'UNCONVERTIBLE_INGREDIENT'
            );
          }
          baseStd = ConversionPolicy.convertQuantityToStandard(ing.quantity, conv, 'HISTORICAL');
        } else {
          baseStd = await catalogLookup.toStandardQuantity(
            ing.foodId,
            ing.quantity,
            ing.conversionId,
            'HISTORICAL',
            tx
          );
        }
      } catch (err) {
        if (err instanceof AppError && err.code === 'CONVERSION_UNAVAILABLE') {
          throw AppError.validationFailed(
            UNCONVERTIBLE_INGREDIENT_MESSAGE,
            undefined,
            'UNCONVERTIBLE_INGREDIENT'
          );
        }
        throw err;
      }

      const scaledStdQty = new ExactDecimal(baseStd.value).mul(scale);
      datedNeeds.push({
        needDate: slot.mealDate,
        mealType: slot.mealType,
        slotIndex,
        dishIndex,
        ingredientIndex: iIdx,
        foodId: ing.foodId,
        standardUnitId: baseStd.standardUnitId,
        standardQuantity: formatCanonicalDecimal(scaledStdQty)
      });
    }
  }

  return { datedNeeds, refs, eligibilityStamps };
}
