import type { IAccessGuard } from '../../contracts/access.js';
import type { CatalogLookup } from '../../contracts/catalog.js';
import type { BusinessDate, Caller, Clock, Id } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { InventoryReadRepository, InventorySnapshot } from '../../contracts/inventory.js';
import type {
  RecipeDetailQuery,
  RecipeRecord,
  RecipeRepository,
  RecipeSearchQuery,
  RecipeSearchView,
  RecipeSummary,
  RecipeView
} from '../../contracts/recipes.js';
import type { FefoAllocator } from '../../domain/inventory/fefo-allocator.js';
import {
  compareRankedRecipes,
  evaluateRecipeCoverage,
  mapOriginToSourceKind,
  type StandardizedRecipeIngredient
} from '../../domain/recipes/recipe-coverage.js';
import { assertValidBusinessDate } from '../../domain/shared/clock.js';
import { ExactDecimal, parseDecimalInput, roundHalfUp6 } from '../../domain/shared/decimal.js';

/**
 * RecipeService (control) for UC-10 (ST-23, ST-24; R1 searchRecipes, R2 getRecipe; SQ-10).
 *
 * Strictly read-only: never writes inventory, recipes, or meal plans.
 * - Uses `IAccessGuard.authorize(caller, scopeId, 'READ')` (ADMIN / unauthorized scope -> 404).
 * - Uses `CatalogLookup.toStandardQuantity(..., 'HISTORICAL')` for exact ingredient conversion.
 * - Uses `InventoryReadRepository.snapshot(access)` + `FefoAllocator` on independent copies per recipe.
 * - Inventory failure handling:
 *   - R1 with `useInventory=true` -> 503 `SERVICE_UNAVAILABLE` (never fake empty list).
 *   - R1 with `useInventory=false` and R2 -> 200 with `inventoryCheckStatus='FAILED'`, `availability='UNKNOWN'`,
 *     `availableQuantity=null`, `missingQuantity=null`, `coverageRatio=null`, `canCookNow=null`, and warning.
 */

const WARNING_INVENTORY_UNAVAILABLE =
  'Không thể đối chiếu tồn kho hiện tại. Thông tin nguyên liệu có/thiếu đang chưa xác định.';
const WARNING_UNCONVERTIBLE_INGREDIENT =
  'Một số nguyên liệu không thể quy đổi về đơn vị chuẩn nên chưa xác định được mức độ đáp ứng.';

export class RecipeService {
  constructor(
    private readonly recipeRepo: RecipeRepository,
    private readonly inventoryReadRepo: InventoryReadRepository,
    private readonly catalogLookup: CatalogLookup,
    private readonly fefoAllocator: FefoAllocator,
    private readonly accessGuard: IAccessGuard,
    private readonly clock: Clock
  ) {}

  async search(
    caller: Caller,
    scopeId: Id,
    query: RecipeSearchQuery
  ): Promise<RecipeSearchView> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');

    // Validate optional servings and cookDate up front.
    if (query.servings !== undefined) {
      parseDecimalInput(query.servings, 'servings', {
        allowZero: false,
        allowNegative: false
      });
    }
    const cookDate: BusinessDate =
      query.cookDate !== undefined
        ? assertValidBusinessDate(query.cookDate, 'cookDate')
        : this.clock.todayBusinessDate();

    const useInventory = query.useInventory ?? false;

    // Fetch visible active recipes matching text / foodIds filter.
    const candidates = await this.recipeRepo.searchInScope(access, {
      q: query.q,
      foodIds: query.foodIds
    });

    // Capture inventory snapshot once for read-only comparison.
    let snapshot: InventorySnapshot | null = null;
    const warnings: string[] = [];

    if (useInventory || candidates.length > 0) {
      try {
        snapshot = await this.inventoryReadRepo.snapshot(access);
      } catch (err) {
        if (useInventory) {
          throw AppError.serviceUnavailable(
            'SERVICE_UNAVAILABLE',
            'Chưa tải được nguồn cần thiết. Vui lòng thử lại.'
          );
        }
        snapshot = null;
        warnings.push(WARNING_INVENTORY_UNAVAILABLE);
        void err;
      }
    }

    // If no recipes match search criteria (E1), return empty page with inventory check metadata.
    if (candidates.length === 0) {
      return {
        items: [],
        page: query.page.page,
        pageSize: query.page.pageSize,
        total: 0,
        capturedAt: snapshot ? snapshot.capturedAt : null,
        inventoryCheckStatus: snapshot ? 'COMPLETED' : 'FAILED',
        inventoryVersion: snapshot ? snapshot.inventoryVersion : null,
        warnings
      };
    }

    const evaluatedEntries: Array<{
      summary: RecipeSummary;
      canCookNow: boolean | null;
      coverageRatioValue: ReturnType<typeof evaluateRecipeCoverage>['coverageRatioValue'];
      hasUnconvertible: boolean;
    }> = [];

    let anyUnconvertible = false;

    for (const recipe of candidates) {
      const standardized = await this.standardizeIngredients(recipe);
      const evaluation = evaluateRecipeCoverage({
        ingredients: standardized,
        baseServings: recipe.baseServings,
        targetServings: query.servings,
        lots: snapshot ? snapshot.lots : null,
        cookDate,
        fefoAllocator: this.fefoAllocator
      });

      if (evaluation.hasUnconvertibleIngredient) {
        anyUnconvertible = true;
      }

      // When filtering by inventory (`useInventory=true`), include only recipes with positive coverage (> 0).
      if (
        useInventory &&
        (evaluation.coverageRatioValue === null || evaluation.coverageRatioValue.lte(0))
      ) {
        continue;
      }

      const summary: RecipeSummary = {
        recipeId: recipe.recipeId,
        recipeVersionId: recipe.recipeVersionId,
        title: recipe.title,
        baseServings: recipe.baseServings,
        status: recipe.status,
        sourceKind: mapOriginToSourceKind(recipe.origin),
        coverageRatio: evaluation.coverageRatio,
        canCookNow: evaluation.canCookNow,
        ingredients: evaluation.ingredients
      };

      evaluatedEntries.push({
        summary,
        canCookNow: evaluation.canCookNow,
        coverageRatioValue: evaluation.coverageRatioValue,
        hasUnconvertible: evaluation.hasUnconvertibleIngredient
      });
    }

    if (anyUnconvertible) {
      warnings.push(WARNING_UNCONVERTIBLE_INGREDIENT);
    }

    // Rank deterministically: canCookNow DESC, coverageRatio DESC, recipeId ASC.
    evaluatedEntries.sort((a, b) =>
      compareRankedRecipes(
        {
          recipeId: a.summary.recipeId,
          canCookNow: a.canCookNow,
          coverageRatioValue: a.coverageRatioValue
        },
        {
          recipeId: b.summary.recipeId,
          canCookNow: b.canCookNow,
          coverageRatioValue: b.coverageRatioValue
        }
      )
    );

    const total = evaluatedEntries.length;
    const offset = (query.page.page - 1) * query.page.pageSize;
    const pagedItems = evaluatedEntries
      .slice(offset, offset + query.page.pageSize)
      .map((entry) => entry.summary);

    return {
      items: pagedItems,
      page: query.page.page,
      pageSize: query.page.pageSize,
      total,
      capturedAt: snapshot ? snapshot.capturedAt : null,
      inventoryCheckStatus: snapshot ? 'COMPLETED' : 'FAILED',
      inventoryVersion: snapshot ? snapshot.inventoryVersion : null,
      warnings
    };
  }

  async getDetail(
    caller: Caller,
    scopeId: Id,
    recipeId: Id,
    query: RecipeDetailQuery = {}
  ): Promise<RecipeView> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');

    if (query.servings !== undefined) {
      parseDecimalInput(query.servings, 'servings', {
        allowZero: false,
        allowNegative: false
      });
    }
    const cookDate: BusinessDate =
      query.cookDate !== undefined
        ? assertValidBusinessDate(query.cookDate, 'cookDate')
        : this.clock.todayBusinessDate();

    const recipe = await this.recipeRepo.findActiveByIdInScope(access, recipeId);
    if (!recipe) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }

    let snapshot: InventorySnapshot | null = null;
    const warnings: string[] = [];

    try {
      snapshot = await this.inventoryReadRepo.snapshot(access);
    } catch {
      snapshot = null;
      warnings.push(WARNING_INVENTORY_UNAVAILABLE);
    }

    const standardized = await this.standardizeIngredients(recipe);
    const evaluation = evaluateRecipeCoverage({
      ingredients: standardized,
      baseServings: recipe.baseServings,
      targetServings: query.servings,
      lots: snapshot ? snapshot.lots : null,
      cookDate,
      fefoAllocator: this.fefoAllocator
    });

    if (evaluation.hasUnconvertibleIngredient) {
      warnings.push(WARNING_UNCONVERTIBLE_INGREDIENT);
    }

    return {
      recipeId: recipe.recipeId,
      recipeVersionId: recipe.recipeVersionId,
      title: recipe.title,
      baseServings: recipe.baseServings,
      status: recipe.status,
      sourceKind: mapOriginToSourceKind(recipe.origin),
      coverageRatio: evaluation.coverageRatio,
      canCookNow: evaluation.canCookNow,
      ingredients: evaluation.ingredients,
      servings: evaluation.effectiveServings,
      steps: recipe.steps.map((s) => s.instruction),
      cookDate,
      inventoryCheckStatus: snapshot ? 'COMPLETED' : 'FAILED',
      inventoryVersion: snapshot ? snapshot.inventoryVersion : null,
      capturedAt: snapshot ? snapshot.capturedAt : null,
      warnings
    };
  }

  private async standardizeIngredients(
    recipe: RecipeRecord
  ): Promise<StandardizedRecipeIngredient[]> {
    const results: StandardizedRecipeIngredient[] = [];
    for (const ing of recipe.ingredients) {
      if (ing.conversionFactor !== undefined) {
        try {
          const factorDec = new ExactDecimal(ing.conversionFactor);
          const qtyDec = new ExactDecimal(ing.quantity);
          if (factorDec.lte(0) || qtyDec.lte(0)) {
            throw new Error('Non-positive factor or quantity');
          }
          const stdValue = roundHalfUp6(qtyDec.mul(factorDec), {
            fieldName: 'quantity',
            allowZero: false,
            allowNegative: false
          });
          results.push({
            foodId: ing.foodId,
            standardUnitId: ing.standardUnitId,
            foodName: ing.foodName,
            unitLabel: ing.unitLabel,
            baseStandardQuantity: stdValue
          });
        } catch {
          results.push({
            foodId: ing.foodId,
            standardUnitId: ing.standardUnitId,
            foodName: ing.foodName,
            unitLabel: ing.unitLabel,
            baseStandardQuantity: null
          });
        }
        continue;
      }

      try {
        const std = await this.catalogLookup.toStandardQuantity(
          ing.foodId,
          ing.quantity,
          ing.conversionId,
          'HISTORICAL'
        );
        results.push({
          foodId: ing.foodId,
          standardUnitId: std.standardUnitId,
          foodName: ing.foodName,
          unitLabel: ing.unitLabel,
          baseStandardQuantity: std.value
        });
      } catch (err) {
        if (err instanceof AppError && err.statusCode === 503) {
          throw err;
        }
        results.push({
          foodId: ing.foodId,
          standardUnitId: ing.standardUnitId,
          foodName: ing.foodName,
          unitLabel: ing.unitLabel,
          baseStandardQuantity: null
        });
      }
    }
    return results;
  }
}
