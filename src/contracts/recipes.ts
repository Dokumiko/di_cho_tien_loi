import type {
  AdditionalRuleInput,
  AiContext,
  AiSuggestionSourceKind,
  CandidateValidationStatus,
  RawCandidate,
  RawCandidateRuleTag
} from './ai-recipes.js';
import type { FoodRuleAssessment } from './catalog.js';
import type {
  BusinessDate,
  Caller,
  DecimalString,
  Id,
  Instant,
  Page,
  PageQuery,
  ScopeAccess,
  Version
} from './common.js';
import type { TxContext } from './tx.js';

/**
 * Recipe search, detail, collection & H4 port contracts
 * (TKCT-BT-1.0, CD-03, H2, H4, API_Backend §5.3, [BT-R02]).
 * Covers UC-10 (R1-R2), UC-12 (R4-R7), H4 RecipeSourcePort & RecipeLibraryWritePort.
 */

export type RecipeOrigin = 'CURATED' | 'PERSONAL' | 'AI_SAVED';
export type RecipeStatus = 'ACTIVE' | 'INACTIVE';
export type RecipeSourceKind = 'CURATED' | 'PERSONAL';
export type IngredientAvailability = 'ENOUGH' | 'INSUFFICIENT' | 'UNKNOWN';
export type InventoryCheckStatus = 'COMPLETED' | 'FAILED';

export interface IngredientCheck {
  readonly foodId: Id;
  readonly standardUnitId: Id;
  readonly foodName: string;
  readonly unitLabel: string;
  readonly requiredQuantity: DecimalString | null;
  readonly availableQuantity: DecimalString | null;
  readonly missingQuantity: DecimalString | null;
  readonly availability: IngredientAvailability;
}

export interface RecipeSummary {
  readonly recipeId: Id;
  readonly recipeVersionId: Id;
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly status: RecipeStatus;
  readonly sourceKind: RecipeSourceKind;
  readonly coverageRatio: DecimalString | null;
  readonly canCookNow: boolean | null;
  readonly ingredients: readonly IngredientCheck[];
}

export interface RecipeSearchView extends Omit<Page<RecipeSummary>, 'capturedAt'> {
  readonly capturedAt: Instant | null;
  readonly inventoryCheckStatus: InventoryCheckStatus;
  readonly inventoryVersion: Version | null;
  readonly warnings: readonly string[];
}

export interface RecipeView extends RecipeSummary {
  readonly servings: DecimalString;
  readonly steps: readonly string[];
  readonly cookDate: BusinessDate;
  readonly inventoryCheckStatus: InventoryCheckStatus;
  readonly inventoryVersion: Version | null;
  readonly capturedAt: Instant | null;
  readonly warnings: readonly string[];
}

export interface RecipeSearchQuery {
  readonly q?: string;
  readonly foodIds?: readonly Id[];
  readonly useInventory?: boolean;
  readonly servings?: DecimalString;
  readonly cookDate?: BusinessDate;
  readonly page: PageQuery;
}

export interface RecipeDetailQuery {
  readonly servings?: DecimalString;
  readonly cookDate?: BusinessDate;
}

export interface RecipeIngredientRecord {
  readonly ingredientNo: number;
  readonly foodId: Id;
  readonly foodName: string;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  readonly standardUnitId: Id;
  readonly unitLabel: string;
  readonly conversionFactor?: DecimalString;
}

export interface RecipeStepRecord {
  readonly stepNo: number;
  readonly instruction: string;
}

export interface RecipeRecord {
  readonly recipeId: Id;
  readonly recipeVersionId: Id;
  readonly revisionNo: number;
  readonly ownerScopeId: Id | null;
  readonly origin: RecipeOrigin;
  readonly status: RecipeStatus;
  readonly version: Version;
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly safetyReviewed: boolean;
  readonly createdAt: Instant;
  readonly ingredients: readonly RecipeIngredientRecord[];
  readonly steps: readonly RecipeStepRecord[];
}

export interface RecipeRepoSearchFilter {
  readonly q?: string;
  readonly foodIds?: readonly Id[];
}

// ============================================================================
// H4 RecipeSourcePort contracts (TV3 -> TV4 / UC-08, UC-09, UC-12)
// ============================================================================

export type DishRef =
  | { readonly recipeVersionId: Id; readonly candidateId?: null }
  | { readonly recipeVersionId?: null; readonly candidateId: Id };

export type DishResolveMode = 'NEW_USE' | 'EXISTING_FOR_GENERATION' | 'HISTORY';

export interface DishUse {
  readonly cookDate: BusinessDate;
  readonly servings: DecimalString;
}

export type ResolvedDishSourceKind = 'CURATED' | 'PERSONAL' | 'AI' | 'FALLBACK';

export interface ResolvedDishIngredient {
  readonly foodId: Id;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  readonly standardUnitId?: Id;
  readonly foodName?: string;
  readonly unitLabel?: string;
}

export interface EligibilityStamp {
  readonly kind: 'DINER' | 'RULE' | 'RECIPE';
  readonly id: Id;
  readonly version: Version;
  readonly grantVersion?: Version | null;
  readonly membershipVersion?: Version | null;
}

export interface ResolvedDish {
  readonly source: DishRef;
  readonly sourceKind: ResolvedDishSourceKind;
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly ingredients: readonly ResolvedDishIngredient[];
  readonly steps: readonly string[];
  readonly recipeId?: Id;
  readonly recipeVersion?: Version;
  readonly revisionNo?: number;
  readonly usableForNew: boolean;
  readonly eligibilityStamps: readonly EligibilityStamp[];
}

export interface DishBatchResolveItem {
  readonly source: DishRef;
  readonly mode: DishResolveMode;
  readonly usage?: DishUse;
}

export interface RecipeSourcePort {
  resolveForPlan(
    access: ScopeAccess,
    source: DishRef,
    mode: DishResolveMode,
    tx?: TxContext,
    usage?: DishUse
  ): Promise<ResolvedDish>;

  resolveBatchForPlan?(
    access: ScopeAccess,
    items: readonly DishBatchResolveItem[],
    tx?: TxContext
  ): Promise<readonly ResolvedDish[]>;
}

/**
 * Persistence projections returned by `RecipeRepository.findReference` (H4).
 */
export interface RecipeVersionRefRecord {
  readonly kind: 'RECIPE_VERSION';
  readonly recipeId: Id;
  readonly recipeVersionId: Id;
  readonly revisionNo: number;
  readonly latestRevisionNo: number;
  readonly ownerScopeId: Id | null;
  readonly origin: RecipeOrigin;
  readonly status: RecipeStatus;
  readonly version: Version;
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly safetyReviewed: boolean;
  readonly createdAt: Instant;
  readonly ingredients: readonly RecipeIngredientRecord[];
  readonly steps: readonly RecipeStepRecord[];
  readonly rules: readonly RawCandidateRuleTag[];
}

export interface StoredCandidateIngredientRecord {
  readonly ingredientNo: number;
  readonly rawName: string;
  readonly foodId: Id | null;
  readonly foodName: string | null;
  readonly quantity: DecimalString | null;
  readonly conversionId: Id | null;
  readonly fromUnitCode: string | null;
  readonly standardUnitId: Id | null;
  readonly unitLabel: string | null;
}

export interface AiCandidateRefRecord {
  readonly kind: 'AI_CANDIDATE';
  readonly candidateId: Id;
  readonly requestId: Id;
  readonly requestedBy: Id;
  readonly scopeId: Id;
  readonly requestServings: DecimalString;
  readonly requestCookDate: BusinessDate | null;
  readonly prioritizeExpiry: boolean;
  readonly sourceKind: AiSuggestionSourceKind;
  readonly fallbackRecipeVersionId: Id | null;
  readonly fallbackRecipeStatus: RecipeStatus | null;
  readonly fallbackRevisionNo: number | null;
  readonly fallbackLatestRevisionNo: number | null;
  readonly fallbackRecipeRules: readonly RawCandidateRuleTag[];
  readonly title: string;
  readonly baseServings: DecimalString | null;
  readonly instructions: readonly string[] | null;
  readonly validationStatus: CandidateValidationStatus;
  readonly dinerIds: readonly Id[];
  readonly additionalRules: readonly AdditionalRuleInput[];
  readonly excludedFoodIds: readonly Id[];
  readonly ingredients: readonly StoredCandidateIngredientRecord[];
}

export type RecipeRef = RecipeVersionRefRecord | AiCandidateRefRecord;

// ============================================================================
// H4 RecipeLibraryWritePort contracts (TV3 -> TV5 / UC-14 C11-C14)
// ============================================================================

export interface RecipeHeader {
  readonly recipeId: Id;
  readonly origin: RecipeOrigin;
  readonly ownerScopeId: Id | null;
  readonly status: RecipeStatus;
  readonly version: Version;
  readonly currentRevisionId: Id;
  readonly currentRevisionNo: number;
  readonly title: string;
}

export interface ValidatedRecipeIngredient {
  readonly foodId: Id;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
}

export interface ValidatedRecipeStep {
  readonly stepNo: number;
  readonly instruction: string;
}

export interface ValidatedRecipeRuleTag {
  readonly ruleId: Id;
  readonly assessment: FoodRuleAssessment;
  readonly evidenceNote?: string | null;
}

export interface ValidatedRecipe {
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly ingredients: readonly ValidatedRecipeIngredient[];
  readonly steps: readonly ValidatedRecipeStep[];
  readonly ruleTags: readonly ValidatedRecipeRuleTag[];
  readonly safetyReviewed?: boolean;
}

export interface RecipeLibrarySummary {
  readonly recipeId: Id;
  readonly title: string;
  readonly currentRevisionId: Id;
  readonly revisionNo: number;
  readonly status: RecipeStatus;
  readonly version: Version;
}

export interface RecipeVersionView {
  readonly recipeId: Id;
  readonly title: string;
  readonly currentRevisionId: Id;
  readonly revisionNo: number;
  readonly status: RecipeStatus;
  readonly version: Version;
  readonly createdAt: Instant;
  readonly baseServings: DecimalString;
  readonly ingredients: readonly ValidatedRecipeIngredient[];
  readonly steps: readonly ValidatedRecipeStep[];
  readonly ruleTags: readonly ValidatedRecipeRuleTag[];
}

export interface RecipeLibraryWritePort {
  lockRecipe(tx: TxContext, admin: Caller, recipeId: Id): Promise<RecipeHeader>;
  insertRevision(
    tx: TxContext,
    admin: Caller,
    recipeId: Id | null,
    expectedVersion: Version | null,
    validated: ValidatedRecipe,
    lockedHeader?: RecipeHeader
  ): Promise<RecipeVersionView>;
  deactivate(
    tx: TxContext,
    admin: Caller,
    recipeId: Id,
    expectedVersion: Version,
    lockedHeader?: RecipeHeader
  ): Promise<RecipeLibrarySummary>;
  deleteUnreferenced(
    tx: TxContext,
    admin: Caller,
    recipeId: Id,
    expectedVersion: Version
  ): Promise<void>;
}

// ============================================================================
// UC-12 Collection DTOs & Repository contracts (R4-R7, SQ-12, DB-T14)
// ============================================================================

export type CollectionKind = 'FAVORITE' | 'POPULAR';

export interface SaveCandidateCommand {
  readonly candidateId: Id;
  readonly confirmed: boolean;
}

export interface SavedRecipe {
  readonly recipeId: Id;
  readonly recipeVersionId: Id;
  readonly scopeId: Id;
  readonly title: string;
}

export interface SaveCandidateResult {
  readonly saved: SavedRecipe;
  readonly created: boolean;
}

export interface CollectionQuery {
  readonly kind: CollectionKind;
  readonly recipeId?: Id;
  readonly page: PageQuery;
}

export interface CollectionItem {
  readonly recipeId: Id;
  readonly recipeVersionId: Id;
  readonly title: string;
  readonly status: RecipeStatus;
  readonly marked: boolean;
  readonly version: Version | null;
}

export interface SetFavoriteCommand {
  readonly marked: boolean;
  readonly expectedVersion: Version;
}

export interface SetPopularCommand {
  readonly marked: boolean;
  readonly expectedVersion: Version | null;
}

export interface FlagView {
  readonly recipeId: Id;
  readonly marked: boolean;
  readonly version: Version | null;
}

export interface InsertPersonalRecipeInput {
  readonly candidateId: Id;
  readonly ownerScopeId: Id;
  readonly createdBy: Id;
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly ingredients: readonly ResolvedDishIngredient[];
  readonly steps: readonly string[];
  readonly createdAt: Instant;
}

export interface RecipeVisibilityRecord {
  readonly recipeId: Id;
  readonly recipeVersionId: Id;
  readonly ownerScopeId: Id | null;
  readonly origin: RecipeOrigin;
  readonly status: RecipeStatus;
  readonly title: string;
}

export interface PopularMarkRecord {
  readonly scopeId: Id;
  readonly recipeId: Id;
  readonly isMarked: boolean;
  readonly version: Version;
}

export interface CollectionRepository {
  findPersonalScopeId(accountId: Id, tx?: TxContext): Promise<Id | null>;

  lockAccountAndProfile(
    tx: TxContext,
    accountId: Id
  ): Promise<{ readonly accountId: Id; readonly profileVersion: Version } | null>;

  lockScope(tx: TxContext, scopeId: Id): Promise<boolean>;

  getProfileVersion(accountId: Id, tx?: TxContext): Promise<Version | null>;

  isFavorite(accountId: Id, recipeId: Id, tx?: TxContext): Promise<boolean>;

  setFavorite(
    tx: TxContext,
    accountId: Id,
    recipeId: Id,
    desired: boolean,
    at: Instant
  ): Promise<{ readonly changed: boolean; readonly profileVersion: Version }>;

  findPopularMark(
    scopeId: Id,
    recipeId: Id,
    tx?: TxContext,
    forUpdate?: boolean
  ): Promise<PopularMarkRecord | null>;

  setPopular(
    tx: TxContext,
    scopeId: Id,
    recipeId: Id,
    markedBy: Id,
    desired: boolean,
    expectedVersion: Version | null
  ): Promise<{ readonly changed: boolean; readonly flag: FlagView }>;

  listFavorites(
    accountId: Id,
    personalScopeId: Id,
    page: PageQuery,
    tx?: TxContext
  ): Promise<{ readonly items: CollectionItem[]; readonly total: number }>;

  listPopular(
    scopeId: Id,
    page: PageQuery,
    tx?: TxContext
  ): Promise<{ readonly items: CollectionItem[]; readonly total: number }>;
}

export interface RecipeRepository {
  searchInScope(
    access: ScopeAccess,
    filter: RecipeRepoSearchFilter,
    tx?: TxContext
  ): Promise<readonly RecipeRecord[]>;

  findActiveByIdInScope(
    access: ScopeAccess,
    recipeId: Id,
    tx?: TxContext
  ): Promise<RecipeRecord | null>;

  findFallback(
    access: ScopeAccess,
    context: AiContext,
    tx: TxContext
  ): Promise<readonly RawCandidate[]>;

  findReference(
    access: ScopeAccess,
    source: DishRef,
    tx?: TxContext
  ): Promise<RecipeRef | null>;

  findReferences?(
    access: ScopeAccess,
    sources: readonly DishRef[],
    tx?: TxContext
  ): Promise<ReadonlyMap<string, RecipeRef>>;

  findSavedByCandidate(
    ownerScopeId: Id,
    candidateId: Id,
    tx?: TxContext
  ): Promise<SavedRecipe | null>;

  insertPersonalRecipe(
    tx: TxContext,
    input: InsertPersonalRecipeInput
  ): Promise<SavedRecipe>;

  findVisibleRecipe(
    recipeId: Id,
    allowedOwnerScopeId: Id | null,
    tx?: TxContext
  ): Promise<RecipeVisibilityRecord | null>;

  acquireCatalogSharedLock(tx: TxContext): Promise<void>;
}
