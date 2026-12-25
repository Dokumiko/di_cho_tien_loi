import type {
  DecimalString,
  Id,
  Page,
  PageQuery,
  Version
} from './common.js';
import type { FieldError } from './errors.js';
import type { TxContext } from './tx.js';

/**
 * H2 CatalogLookup port and read-only catalog DTOs (TKCT-BT-1.0, H2 & K01 [BT-R03]).
 * Consumers in identity/shopping/inventory/recipes/meal depend only on this contract.
 */

export type CatalogStatus = 'ACTIVE' | 'INACTIVE';
export type DietaryRuleKind = 'ALLERGEN' | 'DIET' | 'TASTE';
export type FoodRuleAssessment = 'CONTAINS' | 'COMPATIBLE' | 'INCOMPATIBLE';
export type RuleEvidenceVerdict = FoodRuleAssessment | 'UNKNOWN';
export type ConversionUseMode = 'NEW' | 'HISTORICAL';
export type CatalogOptionKind = 'FOOD' | 'CATEGORY' | 'CONVERSION' | 'DIETARY_RULE';
export type CatalogEntityKind = 'FOOD' | 'CATEGORY' | 'UNIT' | 'CONVERSION' | 'DIETARY_RULE';
export type StorageGuideSource = 'FOOD' | 'CATEGORY' | 'GENERAL' | 'NONE';

export interface CatalogOption {
  readonly id: Id;
  readonly label: string;
  readonly categoryId?: Id;
  readonly fromUnitId?: Id;
  readonly standardUnitId?: Id;
  readonly dimensionCode?: string;
  readonly ruleKind?: DietaryRuleKind;
  /** Đơn vị do chính phạm vi đang xem tự tạo (xoá được). */
  readonly isCustom?: boolean;
}

export interface CatalogOptionFilter {
  readonly q?: string;
  readonly foodId?: Id;
  readonly categoryId?: Id;
  /** Kèm đơn vị tự tạo của phạm vi này; bỏ trống thì chỉ có đơn vị hệ thống. */
  readonly scopeId?: Id;
}

export interface StandardQuantity {
  readonly value: DecimalString;
  readonly standardUnitId: Id;
  readonly fromUnitId: Id;
  readonly conversionId: Id;
  readonly revisionNo: Version;
  readonly dimensionCode: string;
}

export interface FoodNormalizeInput {
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryOverrideId?: Id | null;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  /** Phạm vi đang ghi: từ chối đơn vị tự tạo của phạm vi khác. */
  readonly scopeId?: Id;
}

export interface NormalizedFoodInput {
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly canonicalName: string;
  readonly categoryId: Id;
  readonly standardQuantity: StandardQuantity;
  readonly isFreeText: boolean;
  readonly needsModerationFlag: boolean;
}

export interface StorageGuide {
  readonly text: string | null;
  readonly source: StorageGuideSource;
  readonly referenceOnly: true;
}

export interface RecipeDraftIngredientInput {
  readonly foodId: Id;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
}

export interface RecipeDraftInput {
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly ingredients: readonly RecipeDraftIngredientInput[];
  readonly steps: readonly string[];
  readonly ruleIds?: readonly Id[];
}

export interface NormalizedRecipeDraftIngredient {
  readonly foodId: Id;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  readonly standardQuantity: StandardQuantity;
}

export interface RecipeValidationResult {
  readonly valid: boolean;
  readonly errors: readonly FieldError[];
  readonly normalizedIngredients: readonly NormalizedRecipeDraftIngredient[];
}

export interface RuleEvidenceEntry {
  readonly foodId: Id;
  readonly ruleId: Id;
  readonly verdict: RuleEvidenceVerdict;
  readonly foodVersion: Version | null;
  readonly ruleVersion: Version | null;
  readonly evidenceVersion: Version | null;
}

export interface RuleVersionInfo {
  readonly ruleId: Id;
  readonly version: Version;
  readonly status: CatalogStatus;
  readonly ruleKind: DietaryRuleKind;
  readonly hasEvaluator: boolean;
}

export interface RuleEvidence {
  readonly entries: readonly RuleEvidenceEntry[];
  readonly ruleVersions: readonly RuleVersionInfo[];
  readonly missingFoodIds: readonly Id[];
  readonly missingRuleIds: readonly Id[];
}

export interface StandardCatalogRef {
  readonly kind: CatalogEntityKind;
  readonly id: Id;
  readonly use?: ConversionUseMode;
}

export interface StandardValidationResult {
  readonly valid: boolean;
  readonly status?: CatalogStatus;
  readonly enabled?: boolean;
  readonly version?: Version;
  readonly reasonCode?: string;
}

export interface CatalogFoodInfo {
  readonly foodId: Id;
  readonly categoryId: Id;
  readonly code: string;
  readonly name: string;
  readonly status: CatalogStatus;
  readonly safetyReviewed: boolean;
  readonly version: Version;
}

export interface CatalogUnitInfo {
  readonly unitId: Id;
  readonly code: string;
  readonly name: string;
  readonly dimensionCode: string;
  readonly status: CatalogStatus;
  readonly version: Version;
}

export interface CatalogDietaryRuleInfo {
  readonly ruleId: Id;
  readonly code: string;
  readonly name: string;
  readonly ruleKind: DietaryRuleKind;
  readonly status: CatalogStatus;
  readonly version: Version;
  readonly hasEvaluator: boolean;
}

export interface RawAiCatalogIngredientRef {
  readonly name: string;
  readonly unitCode: string;
}

export interface CatalogConversionUnitInfo {
  readonly unitId: Id;
  readonly code: string;
  readonly name: string;
  readonly dimensionCode: string;
  readonly status: CatalogStatus;
}

export interface CatalogConversionInfo {
  readonly conversionId: Id;
  readonly revisionNo: Version;
  readonly factor: DecimalString;
  readonly enabled: boolean;
  readonly fromUnit: CatalogConversionUnitInfo;
  readonly toUnit: CatalogConversionUnitInfo;
}

export interface ResolvedAiCatalogIngredient {
  readonly foodId: Id | null;
  readonly foodName: string | null;
  readonly conversionId: Id | null;
  readonly standardUnitId: Id | null;
  readonly unitLabel: string | null;
  readonly factor?: DecimalString | null;
}

export interface ActiveIdentityConversion {
  readonly conversionId: Id;
  readonly standardUnitId: Id;
  readonly revisionNo: Version;
}

export interface CatalogLookup {
  toStandardQuantity(
    foodId: Id | null,
    quantity: DecimalString,
    conversionId: Id,
    use: ConversionUseMode,
    tx?: TxContext,
    scopeId?: Id
  ): Promise<StandardQuantity>;

  getConversionsByIds(
    conversionIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, CatalogConversionInfo>>;

  findActiveIdentityConversions(
    standardUnitIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, ActiveIdentityConversion>>;

  normalize(input: FoodNormalizeInput, tx?: TxContext): Promise<NormalizedFoodInput>;

  storageGuide(
    foodId: Id | null,
    categoryId: Id | null,
    tx?: TxContext
  ): Promise<StorageGuide>;

  listActiveOptions(
    kind: CatalogOptionKind,
    filter: CatalogOptionFilter,
    page: PageQuery,
    tx?: TxContext
  ): Promise<Page<CatalogOption>>;

  validateRecipeDraft(
    draft: RecipeDraftInput,
    tx?: TxContext
  ): Promise<RecipeValidationResult>;

  checkRuleEvidence(
    foodIds: readonly Id[],
    ruleIds: readonly Id[],
    tx?: TxContext
  ): Promise<RuleEvidence>;

  validateStandard(
    ref: StandardCatalogRef,
    tx?: TxContext
  ): Promise<StandardValidationResult>;

  getFoodsByIds(
    foodIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, CatalogFoodInfo>>;

  getUnitsByIds(
    unitIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, CatalogUnitInfo>>;

  getDietaryRulesByIds(
    ruleIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, CatalogDietaryRuleInfo>>;

  resolveAiIngredients(
    items: readonly RawAiCatalogIngredientRef[],
    tx?: TxContext
  ): Promise<readonly ResolvedAiCatalogIngredient[]>;
}
