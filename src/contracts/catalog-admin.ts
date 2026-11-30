import type {
  CatalogStatus,
  DietaryRuleKind,
  FoodRuleAssessment
} from './catalog.js';
import type {
  DecimalString,
  Id,
  Instant,
  PageQuery,
  Version
} from './common.js';
import type {
  RecipeLibrarySummary,
  RecipeStatus,
  RecipeVersionView,
  ValidatedRecipeIngredient,
  ValidatedRecipeRuleTag,
  ValidatedRecipeStep
} from './recipes.js';
import type { TxContext } from './tx.js';

/**
 * Admin Catalog & Recipe Library contracts (TKCT-BT-1.0, CD-05, H2, H4, API_Backend §5.5).
 * Covers UC-14 (C01-C14), ST-39, ST-40, DB-T10, DB-T18.
 */

export type CatalogTypeSlug = 'category' | 'food' | 'unit' | 'conversion' | 'dietary-rule';
export type CatalogRefType = 'CATEGORY' | 'FOOD' | 'UNIT' | 'CONVERSION' | 'DIETARY_RULE';

export const CATALOG_TYPE_SLUGS: readonly CatalogTypeSlug[] = [
  'category',
  'food',
  'unit',
  'conversion',
  'dietary-rule'
];

export const EVALUATOR_KEY_ALLOWLIST = [
  'ALLERGEN_FOOD',
  'ALLERGEN_CATEGORY',
  'DIET_FOOD_RULE',
  'TASTE_FOOD_RULE'
] as const;

export function mapSlugToRefType(slug: CatalogTypeSlug): CatalogRefType {
  switch (slug) {
    case 'category':
      return 'CATEGORY';
    case 'food':
      return 'FOOD';
    case 'unit':
      return 'UNIT';
    case 'conversion':
      return 'CONVERSION';
    case 'dietary-rule':
      return 'DIETARY_RULE';
  }
}

export interface CatalogRecordRef {
  readonly type: CatalogRefType;
  readonly id: Id;
}

export interface FoodRuleAssessmentInput {
  readonly ruleId: Id;
  readonly assessment: FoodRuleAssessment;
  readonly evidenceNote?: string | null;
}

export interface FoodRuleAssessmentView {
  readonly ruleId: Id;
  readonly assessment: FoodRuleAssessment;
  readonly evidenceNote: string | null;
  readonly version: Version;
}

export interface CatalogRecordBase {
  readonly ref: CatalogRecordRef;
  readonly code: string;
  readonly name: string;
  readonly status: CatalogStatus;
  readonly version: Version;
  readonly referenceCount: number;
}

export interface CatalogCategoryDetail extends CatalogRecordBase {
  readonly ref: { readonly type: 'CATEGORY'; readonly id: Id };
  readonly storageGuide: string | null;
}

export interface CatalogFoodDetail extends CatalogRecordBase {
  readonly ref: { readonly type: 'FOOD'; readonly id: Id };
  readonly categoryId: Id;
  readonly storageGuide: string | null;
  readonly safetyReviewed: boolean;
  readonly ruleAssessments: readonly FoodRuleAssessmentView[];
}

export interface CatalogUnitDetail extends CatalogRecordBase {
  readonly ref: { readonly type: 'UNIT'; readonly id: Id };
  readonly dimensionCode: string;
}

export interface CatalogConversionDetail extends CatalogRecordBase {
  readonly ref: { readonly type: 'CONVERSION'; readonly id: Id };
  readonly fromUnitId: Id;
  readonly toUnitId: Id;
  readonly factor: DecimalString;
  readonly revisionNo: number;
}

export interface CatalogDietaryRuleDetail extends CatalogRecordBase {
  readonly ref: { readonly type: 'DIETARY_RULE'; readonly id: Id };
  readonly ruleKind: DietaryRuleKind;
  readonly allergenFoodId: Id | null;
  readonly allergenCategoryId: Id | null;
  readonly evaluatorKey: string | null;
}

export type CatalogRecordDetail =
  | CatalogCategoryDetail
  | CatalogFoodDetail
  | CatalogUnitDetail
  | CatalogConversionDetail
  | CatalogDietaryRuleDetail;

export interface CatalogListFilter {
  readonly q?: string;
  readonly status?: CatalogStatus;
  readonly categoryId?: Id;
  readonly dimensionCode?: string;
  readonly page: PageQuery;
}

export interface CategoryWriteInput {
  readonly code: string;
  readonly name: string;
  readonly storageGuide?: string | null;
}

export interface FoodWriteInput {
  readonly code: string;
  readonly name: string;
  readonly categoryId: Id;
  readonly storageGuide?: string | null;
  readonly safetyReviewed: boolean;
  readonly ruleAssessments?: readonly FoodRuleAssessmentInput[];
}

export interface UnitWriteInput {
  readonly code: string;
  readonly name: string;
  readonly dimensionCode: string;
}

export interface ConversionCreateInput {
  readonly fromUnitId: Id;
  readonly toUnitId: Id;
  readonly factor: DecimalString;
}

export interface ConversionUpdateInput {
  readonly factor: DecimalString;
  readonly expectedVersion: Version;
  readonly fromUnitId?: Id;
  readonly toUnitId?: Id;
}

export interface DietaryRuleWriteInput {
  readonly code: string;
  readonly name: string;
  readonly ruleKind: DietaryRuleKind;
  readonly allergenFoodId?: Id | null;
  readonly allergenCategoryId?: Id | null;
  readonly evaluatorKey?: string | null;
}

export type CatalogCreateInput =
  | CategoryWriteInput
  | FoodWriteInput
  | UnitWriteInput
  | ConversionCreateInput
  | DietaryRuleWriteInput;

export type CatalogUpdateInput =
  | (CategoryWriteInput & { readonly expectedVersion: Version })
  | (FoodWriteInput & { readonly expectedVersion: Version })
  | (UnitWriteInput & { readonly expectedVersion: Version })
  | ConversionUpdateInput
  | (DietaryRuleWriteInput & { readonly expectedVersion: Version });

export interface CatalogPreviewInput {
  readonly targetId?: Id | null;
  readonly expectedVersion?: Version | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface CatalogPreviewResult {
  readonly referenceCount: number;
  readonly newRevision: boolean;
  readonly canDelete: boolean;
  readonly warnings: readonly string[];
}

export interface CatalogDeactivateInput {
  readonly expectedVersion: Version;
  readonly reason: string;
}

export interface ReferenceCheckResult {
  readonly referenceCount: number;
  readonly openModerationCaseCount: number;
}

export interface CatalogUnitRepository {
  acquireWriteLock(tx: TxContext): Promise<void>;

  listRecords(
    type: CatalogTypeSlug,
    filter: CatalogListFilter,
    tx?: TxContext
  ): Promise<{ readonly items: CatalogRecordDetail[]; readonly total: number }>;

  getRecord(
    type: CatalogTypeSlug,
    id: Id,
    tx?: TxContext,
    forUpdate?: boolean
  ): Promise<CatalogRecordDetail | null>;

  countReferences(
    type: CatalogTypeSlug,
    id: Id,
    tx?: TxContext
  ): Promise<ReferenceCheckResult>;

  findActiveDietaryRuleIds(ruleIds: readonly Id[], tx?: TxContext): Promise<ReadonlySet<Id>>;

  countConversionPairReferences(
    fromUnitId: Id,
    toUnitId: Id,
    tx?: TxContext
  ): Promise<ReferenceCheckResult>;

  findEnabledConversionByPair(
    fromUnitId: Id,
    toUnitId: Id,
    tx?: TxContext,
    forUpdate?: boolean
  ): Promise<CatalogConversionDetail | null>;

  createCategory(tx: TxContext, input: CategoryWriteInput): Promise<CatalogCategoryDetail>;

  updateCategory(
    tx: TxContext,
    id: Id,
    expectedVersion: Version,
    input: CategoryWriteInput
  ): Promise<CatalogCategoryDetail | null>;

  createFood(tx: TxContext, input: FoodWriteInput): Promise<CatalogFoodDetail>;

  updateFood(
    tx: TxContext,
    id: Id,
    expectedVersion: Version,
    input: FoodWriteInput
  ): Promise<CatalogFoodDetail | null>;

  createUnit(tx: TxContext, input: UnitWriteInput): Promise<CatalogUnitDetail>;

  updateUnit(
    tx: TxContext,
    id: Id,
    expectedVersion: Version,
    input: UnitWriteInput
  ): Promise<CatalogUnitDetail | null>;

  createConversion(
    tx: TxContext,
    input: ConversionCreateInput,
    createdAt: Instant
  ): Promise<CatalogConversionDetail>;

  createConversionRevision(
    tx: TxContext,
    currentId: Id,
    expectedVersion: Version,
    factor: DecimalString,
    createdAt: Instant
  ): Promise<CatalogConversionDetail | null>;

  createDietaryRule(
    tx: TxContext,
    input: DietaryRuleWriteInput
  ): Promise<CatalogDietaryRuleDetail>;

  updateDietaryRule(
    tx: TxContext,
    id: Id,
    expectedVersion: Version,
    input: DietaryRuleWriteInput
  ): Promise<CatalogDietaryRuleDetail | null>;

  deactivateRecord(
    tx: TxContext,
    type: CatalogTypeSlug,
    id: Id,
    expectedVersion: Version
  ): Promise<{ readonly record: CatalogRecordDetail; readonly changed: boolean } | null>;

  deleteRecord(
    tx: TxContext,
    type: CatalogTypeSlug,
    id: Id,
    expectedVersion: Version
  ): Promise<boolean>;
}

// ============================================================================
// Recipe Library Admin contracts (C08-C14, ST-40, SQ-14c)
// ============================================================================

export interface RecipeLibraryListFilter {
  readonly q?: string;
  readonly status?: RecipeStatus;
  readonly page: PageQuery;
}

export interface RecipeLibraryRevisionItem {
  readonly recipeVersionId: Id;
  readonly revisionNo: number;
  readonly createdAt: Instant;
}

export interface RecipeLibraryDetail extends RecipeVersionView {
  readonly referenceCount: number;
  readonly revisions: readonly RecipeLibraryRevisionItem[];
}

export interface RecipeDraftCommand {
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly ingredients: readonly ValidatedRecipeIngredient[];
  readonly steps: readonly ValidatedRecipeStep[];
  readonly ruleTags: readonly ValidatedRecipeRuleTag[];
}

export interface RecipeLibraryPreviewCommand extends RecipeDraftCommand {
  readonly targetId?: Id | null;
  readonly expectedVersion?: Version | null;
}

export interface RecipeLibraryPublishRevisionCommand extends RecipeDraftCommand {
  readonly expectedVersion: Version;
}

export interface NormalizedPreviewIngredient {
  readonly foodId: Id;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  readonly standardUnitId: Id;
}

export interface RecipeLibraryPreviewResult {
  readonly valid: true;
  readonly normalizedIngredients: readonly NormalizedPreviewIngredient[];
  readonly warnings: readonly string[];
}

export interface RecipeLibraryDeactivateInput {
  readonly expectedVersion: Version;
  readonly reason: string;
}

export interface RecipeLibraryReadRepository {
  listCuratedRecipes(
    filter: RecipeLibraryListFilter,
    tx?: TxContext
  ): Promise<{ readonly items: RecipeLibrarySummary[]; readonly total: number }>;

  getCuratedRecipeDetail(
    recipeId: Id,
    revisionId?: Id | null,
    tx?: TxContext
  ): Promise<RecipeLibraryDetail | null>;
}
