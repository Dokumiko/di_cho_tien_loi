import type { RawCandidate } from '../../contracts/ai-recipes.js';
import type { Clock, ScopeAccess } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  AiCandidateRefRecord,
  DishBatchResolveItem,
  DishRef,
  DishResolveMode,
  DishUse,
  EligibilityStamp,
  RecipeRepository,
  RecipeSourcePort,
  RecipeVersionRefRecord,
  ResolvedDish,
  ResolvedDishIngredient
} from '../../contracts/recipes.js';
import type { TxContext } from '../../contracts/tx.js';
import type { RecipeValidationService } from '../../domain/recipes/recipe-validation-service.js';
import { assertValidBusinessDate } from '../../domain/shared/clock.js';
import { formatCanonicalDecimal, parseDecimalInput, roundHalfUp6 } from '../../domain/shared/decimal.js';
import type { AIRecipeContextService } from './ai-recipe-context-service.js';

/**
 * RecipeSourceReader — H4 `RecipeSourcePort` implementation (TKCT-BT-1.0, CD-03, H4, [BT-R02]).
 *
 * Read-only port used by MealPlanningService (UC-08), MissingGenerationService (UC-09),
 * and RecipeCollectionService.saveCandidate (UC-12 R4).
 *
 * Guarantees:
 * - Never creates a `RECIPE` row when attaching a candidate to a meal plan.
 * - Never leaks private (`PERSONAL`/`AI_SAVED`) recipes across scopes (404).
 * - Acquires shared `catalog` lock in `tx` during `NEW_USE` / `EXISTING_FOR_GENERATION`.
 * - Re-validates AI/FALLBACK candidates against live diner grants/profiles (`IProfileConstraintReader`),
 *   stored `AI_REQUEST_RULE` & `AI_REQUEST_EXCLUDED_FOOD`, current catalog, and `RecipeValidationService`.
 * - Unattached candidate in `NEW_USE` is restricted to `request.requestedBy === access.accountId` (404).
 */

const RECIPE_UNAVAILABLE_MESSAGE = 'Không thể dùng công thức này ở thời điểm hiện tại.';

function assertValidDishRef(source: DishRef): void {
  const hasRecipeVersion =
    typeof source.recipeVersionId === 'string' && source.recipeVersionId.trim().length > 0;
  const hasCandidate =
    typeof source.candidateId === 'string' && source.candidateId.trim().length > 0;

  if (hasRecipeVersion === hasCandidate) {
    throw AppError.validationFailed(
      'Nguồn món ăn phải chỉ định đúng một trong recipeVersionId hoặc candidateId.',
      [
        {
          field: 'source',
          code: 'INVALID_DISH_REF',
          message: 'Chỉ được truyền đúng một trong recipeVersionId hoặc candidateId.'
        }
      ]
    );
  }
}

export class RecipeSourceReader implements RecipeSourcePort {
  constructor(
    private readonly recipeRepo: RecipeRepository,
    private readonly aiContextService: AIRecipeContextService,
    private readonly validationService: RecipeValidationService,
    private readonly clock: Clock
  ) {}

  async resolveForPlan(
    access: ScopeAccess,
    source: DishRef,
    mode: DishResolveMode,
    tx?: TxContext,
    usage?: DishUse
  ): Promise<ResolvedDish> {
    assertValidDishRef(source);

    if (tx && (mode === 'NEW_USE' || mode === 'EXISTING_FOR_GENERATION')) {
      await this.recipeRepo.acquireCatalogSharedLock(tx);
    }

    const ref = await this.recipeRepo.findReference(access, source, tx);
    if (!ref) {
      throw AppError.notFound('Không tìm thấy công thức hoặc bạn không còn quyền truy cập.');
    }

    if (ref.kind === 'RECIPE_VERSION') {
      return this.resolveRecipeVersion(access, ref, mode);
    }

    return this.resolveAiCandidate(access, ref, mode, tx, usage);
  }

  async resolveBatchForPlan(
    access: ScopeAccess,
    items: readonly DishBatchResolveItem[],
    tx?: TxContext
  ): Promise<readonly ResolvedDish[]> {
    if (items.length === 0) {
      return [];
    }

    for (const item of items) {
      assertValidDishRef(item.source);
    }

    const needsLock =
      tx !== undefined &&
      items.some((item) => item.mode === 'NEW_USE' || item.mode === 'EXISTING_FOR_GENERATION');
    if (needsLock && tx) {
      await this.recipeRepo.acquireCatalogSharedLock(tx);
    }

    if (!this.recipeRepo.findReferences) {
      const results: ResolvedDish[] = [];
      for (const item of items) {
        results.push(await this.resolveForPlan(access, item.source, item.mode, tx, item.usage));
      }
      return results;
    }

    const refsByKey = await this.recipeRepo.findReferences(
      access,
      items.map((i) => i.source),
      tx
    );

    const resolvedCache = new Map<string, ResolvedDish>();
    const results: ResolvedDish[] = [];

    for (const item of items) {
      const refKey = item.source.recipeVersionId
        ? `RV:${item.source.recipeVersionId}`
        : `CAND:${item.source.candidateId}`;
      const ref = refsByKey.get(refKey);
      if (!ref) {
        throw AppError.notFound('Không tìm thấy công thức hoặc bạn không còn quyền truy cập.');
      }

      if (ref.kind === 'RECIPE_VERSION') {
        const cacheKey = `${refKey}|${item.mode}`;
        let resolved = resolvedCache.get(cacheKey);
        if (!resolved) {
          resolved = this.resolveRecipeVersion(access, ref, item.mode);
          resolvedCache.set(cacheKey, resolved);
        }
        results.push(resolved);
      } else {
        const cacheKey =
          item.mode === 'HISTORY'
            ? `${refKey}|HISTORY`
            : `${refKey}|${item.mode}|${item.usage?.cookDate ?? ''}|${item.usage?.servings ?? ''}`;
        let resolved = resolvedCache.get(cacheKey);
        if (!resolved) {
          resolved = await this.resolveAiCandidate(access, ref, item.mode, tx, item.usage);
          resolvedCache.set(cacheKey, resolved);
        }
        results.push(resolved);
      }
    }

    return results;
  }

  private resolveRecipeVersion(
    access: ScopeAccess,
    ref: RecipeVersionRefRecord,
    mode: DishResolveMode
  ): ResolvedDish {
    // Visibility guard: CURATED is visible to all user scopes; PERSONAL/AI_SAVED only to its own owner_scope_id
    if (ref.origin !== 'CURATED') {
      if (ref.ownerScopeId !== access.scopeId) {
        throw AppError.notFound('Không tìm thấy công thức hoặc bạn không còn quyền truy cập.');
      }
    }

    const isLatest = ref.revisionNo === ref.latestRevisionNo;
    const usableForNew = ref.status === 'ACTIVE' && isLatest;

    if (mode === 'NEW_USE' && !usableForNew) {
      throw AppError.validationFailed(RECIPE_UNAVAILABLE_MESSAGE, undefined, 'RECIPE_UNAVAILABLE');
    }

    const ingredients: ResolvedDishIngredient[] = ref.ingredients.map((ing) => ({
      foodId: ing.foodId,
      quantity: ing.quantity,
      conversionId: ing.conversionId,
      standardUnitId: ing.standardUnitId,
      foodName: ing.foodName,
      unitLabel: ing.unitLabel
    }));

    const eligibilityStamps: EligibilityStamp[] = [
      {
        kind: 'RECIPE',
        id: ref.recipeId,
        version: ref.version
      }
    ];

    return {
      source: { recipeVersionId: ref.recipeVersionId },
      sourceKind: ref.origin === 'CURATED' ? 'CURATED' : 'PERSONAL',
      title: ref.title,
      baseServings: ref.baseServings,
      ingredients,
      steps: ref.steps.map((s) => s.instruction),
      recipeId: ref.recipeId,
      recipeVersion: ref.version,
      revisionNo: ref.revisionNo,
      usableForNew,
      eligibilityStamps
    };
  }

  private async resolveAiCandidate(
    access: ScopeAccess,
    ref: AiCandidateRefRecord,
    mode: DishResolveMode,
    tx?: TxContext,
    usage?: DishUse
  ): Promise<ResolvedDish> {
    // Scope isolation: candidate must belong to the same scope as the AI_REQUEST
    if (ref.scopeId !== access.scopeId) {
      throw AppError.notFound('Không tìm thấy ứng viên hoặc bạn không còn quyền truy cập.');
    }

    // Unattached candidate in NEW_USE can ONLY be used by the caller who requested it (H4)
    if (mode === 'NEW_USE') {
      if (!access.accountId || ref.requestedBy !== access.accountId) {
        throw AppError.notFound('Không tìm thấy ứng viên hoặc bạn không còn quyền truy cập.');
      }
    }

    // Candidate must have passed validation and have intact persisted ingredients & instructions
    if (
      ref.validationStatus !== 'ACCEPTED' ||
      ref.baseServings === null ||
      ref.instructions === null ||
      ref.instructions.length === 0 ||
      ref.ingredients.length === 0
    ) {
      throw AppError.validationFailed(RECIPE_UNAVAILABLE_MESSAGE, undefined, 'RECIPE_UNAVAILABLE');
    }

    const mappedIngredients: ResolvedDishIngredient[] = [];
    for (const ing of ref.ingredients) {
      if (ing.foodId === null || ing.quantity === null || ing.conversionId === null) {
        throw AppError.validationFailed(RECIPE_UNAVAILABLE_MESSAGE, undefined, 'RECIPE_UNAVAILABLE');
      }
      mappedIngredients.push({
        foodId: ing.foodId,
        quantity: ing.quantity,
        conversionId: ing.conversionId,
        standardUnitId: ing.standardUnitId ?? undefined,
        foodName: ing.foodName ?? ing.rawName,
        unitLabel: ing.unitLabel ?? undefined
      });
    }

    // HISTORY mode: read-only display of already-attached dish without re-validating constraints
    if (mode === 'HISTORY') {
      const fallbackActiveAndLatest =
        ref.sourceKind !== 'FALLBACK' ||
        (ref.fallbackRecipeStatus === 'ACTIVE' &&
          ref.fallbackRevisionNo !== null &&
          ref.fallbackRevisionNo === ref.fallbackLatestRevisionNo);

      return {
        source: { candidateId: ref.candidateId },
        sourceKind: ref.sourceKind,
        title: ref.title,
        baseServings: ref.baseServings,
        ingredients: mappedIngredients,
        steps: [...ref.instructions],
        usableForNew: fallbackActiveAndLatest,
        eligibilityStamps: []
      };
    }

    // Fallback source status/revision check (H4):
    // - NEW_USE: fallback recipe MUST still be ACTIVE and at its latest revision
    // - EXISTING_FOR_GENERATION: fallback recipe MUST still be ACTIVE
    if (ref.sourceKind === 'FALLBACK') {
      const isFallbackActive = ref.fallbackRecipeStatus === 'ACTIVE';
      const isFallbackLatest =
        ref.fallbackRevisionNo !== null &&
        ref.fallbackRevisionNo === ref.fallbackLatestRevisionNo;
      if (!isFallbackActive || (mode === 'NEW_USE' && !isFallbackLatest)) {
        throw AppError.validationFailed(
          RECIPE_UNAVAILABLE_MESSAGE,
          undefined,
          'RECIPE_UNAVAILABLE'
        );
      }
    }

    // Determine effective cookDate & servings:
    // - If `usage` provided (plan / shortage generation), validate and use it.
    // - Otherwise (e.g. R4 saveCandidate), use the original AI_REQUEST cookDate & servings.
    let cookDate = ref.requestCookDate ?? this.clock.todayBusinessDate();
    let servings = ref.requestServings;
    if (usage) {
      cookDate = assertValidBusinessDate(usage.cookDate, 'cookDate');
      const parsedServings = parseDecimalInput(usage.servings, 'servings', {
        allowZero: false,
        allowNegative: false
      });
      servings = formatCanonicalDecimal(
        roundHalfUp6(parsedServings, {
          fieldName: 'servings',
          allowZero: false,
          allowNegative: false
        })
      );
    }

    if (ref.dinerIds.length === 0) {
      throw AppError.validationFailed(RECIPE_UNAVAILABLE_MESSAGE, undefined, 'RECIPE_UNAVAILABLE');
    }

    // Re-build live context: checks live diner grants/profiles (`IProfileConstraintReader`),
    // `AI_REQUEST_RULE`, `AI_REQUEST_EXCLUDED_FOOD`, and current inventory snapshot.
    // Throws 422 DINER_CONSTRAINTS_UNAVAILABLE if any diner lost consent or profile unconfirmed.
    const recheckContext = await this.aiContextService.buildCandidateRecheckContext(
      access,
      {
        dinerIds: ref.dinerIds,
        servings,
        cookDate,
        prioritizeExpiry: ref.prioritizeExpiry,
        additionalRules: ref.additionalRules,
        excludeFoodIds: ref.excludedFoodIds
      },
      tx
    );

    const rawForRecheck: RawCandidate = {
      sourceKind: ref.sourceKind,
      fallbackRecipeVersionId: ref.fallbackRecipeVersionId,
      title: ref.title,
      baseServings: ref.baseServings,
      ingredients: ref.ingredients.map((ing) => ({
        name: ing.foodName ?? ing.rawName,
        quantity: ing.quantity!,
        unitCode: ing.fromUnitCode ?? ing.unitLabel ?? 'unit',
        foodId: ing.foodId!,
        conversionId: ing.conversionId!,
        standardUnitId: ing.standardUnitId ?? undefined,
        unitLabel: ing.unitLabel ?? undefined
      })),
      steps: [...ref.instructions],
      recipeRules: ref.sourceKind === 'FALLBACK' ? ref.fallbackRecipeRules : undefined
    };

    const batch = await this.validationService.validateCandidates(
      [rawForRecheck],
      recheckContext,
      tx
    );

    if (batch.accepted.length !== 1) {
      throw AppError.validationFailed(RECIPE_UNAVAILABLE_MESSAGE, undefined, 'RECIPE_UNAVAILABLE');
    }

    const eligibilityStamps: EligibilityStamp[] = [
      ...recheckContext.constraintBundle.stamps.map((s) => ({
        kind: 'DINER' as const,
        id: s.accountId,
        version: s.profileVersion,
        grantVersion: s.grantVersion,
        membershipVersion: s.membershipVersion
      })),
      ...recheckContext.constraintBundle.ruleVersions.map((r) => ({
        kind: 'RULE' as const,
        id: r.ruleId,
        version: r.version
      }))
    ];

    return {
      source: { candidateId: ref.candidateId },
      sourceKind: ref.sourceKind,
      title: ref.title,
      baseServings: ref.baseServings,
      ingredients: mappedIngredients,
      steps: [...ref.instructions],
      usableForNew: true,
      eligibilityStamps
    };
  }
}
