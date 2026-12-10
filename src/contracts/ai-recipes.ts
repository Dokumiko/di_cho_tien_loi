import type { FoodRuleAssessment } from './catalog.js';
import type {
  BusinessDate,
  DecimalString,
  Id,
  Instant,
  ScopeAccess,
  Version
} from './common.js';
import type { InventorySnapshot, LotView } from './inventory.js';
import type { ConstraintBundle, ConstraintStrength } from './profile.js';
import type { IngredientCheck } from './recipes.js';
import type { TxContext } from './tx.js';

/**
 * Contracts for UC-11 AI Recipe Suggestions, Post-Validation, Context Refresh,
 * Providers, [BT-R02] Persistence & H4 AiUsageReader (TKCT-BT-1.0, CD-03, SQ-11, H1/H2/H4, R3).
 */

export type AiSuggestionSourceKind = 'AI' | 'FALLBACK';
export type SuggestionResultCode = 'OK' | 'EMPTY_INVENTORY' | 'NO_MATCH';
export type CandidateValidationStatus = 'UNVERIFIED' | 'ACCEPTED' | 'REJECTED';

export interface AdditionalRuleInput {
  readonly ruleId: Id;
  readonly strength: ConstraintStrength;
}

export interface SuggestCommand {
  readonly dinerIds: readonly Id[];
  readonly servings: DecimalString;
  readonly cookDate?: BusinessDate;
  readonly prioritizeExpiry?: boolean;
  /**
   * false (default): "nấu với đồ có sẵn" — the LLM may only use foods in stock.
   * true: "gợi ý thực đơn" — the LLM may add a few catalog foods that must be bought;
   * the post-check still computes available/missing from real stock, so nothing is fabricated.
   */
  readonly allowMissingIngredients?: boolean;
  readonly preferFoodIds?: readonly Id[];
  readonly excludeFoodIds?: readonly Id[];
  readonly additionalRules?: readonly AdditionalRuleInput[];
}

export interface SuggestedCandidateView {
  readonly candidateId: Id;
  readonly sourceKind: AiSuggestionSourceKind;
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly servings: DecimalString;
  readonly steps: readonly string[];
  readonly ingredients: readonly IngredientCheck[];
  readonly reason: string | null;
  readonly checkedAt: Instant;
}

export interface SuggestionView {
  readonly requestId: Id | null;
  readonly sourceKind: AiSuggestionSourceKind | null;
  readonly usedFallback: boolean;
  readonly resultCode: SuggestionResultCode;
  readonly inventoryVersion: Version;
  readonly capturedAt: Instant;
  readonly cookDate: BusinessDate;
  readonly candidates: readonly SuggestedCandidateView[];
  readonly warnings: readonly string[];
}

/**
 * Anonymized payload sent to external/mock AI provider (SQ-11).
 * Strictly contains zero account/scope/diner/lot/catalog UUIDs, names of people,
 * raw constraints, notes, or secrets.
 */
export interface ProviderIngredientSummary {
  readonly catalogName: string;
  readonly availableQuantity: DecimalString;
  readonly unitCode: string;
}

export interface ProviderPayload {
  readonly servings: DecimalString;
  readonly ingredients: readonly ProviderIngredientSummary[];
  readonly hardRuleCodes: readonly string[];
  readonly softRuleCodes: readonly string[];
  readonly preferFoodNames: readonly string[];
  readonly excludeFoodNames: readonly string[];
  readonly prioritizeExpiry: boolean;
  readonly allowMissingIngredients?: boolean;
  /** Active catalog food names not in stock (only when allowMissingIngredients). */
  readonly purchasableFoodNames?: readonly string[];
}

export interface RawCandidateIngredient {
  readonly name: string;
  readonly quantity: DecimalString;
  readonly unitCode: string;
  /** Present only for internal CURATED library fallback candidates. */
  readonly foodId?: Id;
  /** Present only for internal CURATED library fallback candidates. */
  readonly conversionId?: Id;
  readonly standardUnitId?: Id;
  readonly unitLabel?: string;
}

export interface RawCandidateRuleTag {
  readonly ruleId: Id;
  readonly assessment: FoodRuleAssessment;
}

export interface RawCandidate {
  readonly sourceKind: AiSuggestionSourceKind;
  readonly fallbackRecipeVersionId: Id | null;
  readonly title: string;
  readonly baseServings: DecimalString;
  readonly ingredients: readonly RawCandidateIngredient[];
  readonly steps: readonly string[];
  readonly recipeRules?: readonly RawCandidateRuleTag[];
}

export type ProviderFailureStatus = 'TIMEOUT' | 'UNAVAILABLE' | 'INVALID_RESPONSE';

export type ProviderResult =
  | {
      readonly status: 'OK';
      readonly candidates: readonly RawCandidate[];
    }
  | {
      readonly status: ProviderFailureStatus;
      readonly errorCode: string;
    };

export interface AIRecipeProvider {
  suggest(payload: ProviderPayload, deadlineMs: number): Promise<ProviderResult>;
}

/**
 * Internal verified context built before provider call and refreshed inside post-check TX (SQ-11).
 */
export interface AiContext {
  readonly access: ScopeAccess;
  readonly dinerIds: readonly Id[];
  readonly servings: DecimalString;
  readonly cookDate: BusinessDate;
  readonly prioritizeExpiry: boolean;
  readonly preferFoodIds: readonly Id[];
  readonly excludeFoodIds: readonly Id[];
  readonly additionalRules: readonly AdditionalRuleInput[];
  readonly constraintBundle: ConstraintBundle;
  readonly effectiveHardRules: readonly Id[];
  readonly effectiveSoftRules: readonly Id[];
  readonly snapshot: InventorySnapshot;
  readonly usableLots: readonly LotView[];
  readonly availableFoodIds: readonly Id[];
  readonly isEmptyInventory: boolean;
  readonly providerPayload: ProviderPayload;
}

export type CandidateRejectionReasonCode =
  | 'INVALID_STRUCTURE'
  | 'UNTRUSTED_CONTENT'
  | 'UNMAPPED_INGREDIENT'
  | 'INVALID_QUANTITY_OR_UNIT'
  | 'EXCLUDED_FOOD'
  | 'HARD_ALLERGEN_VIOLATION'
  | 'HARD_RULE_VIOLATION'
  | 'MISSING_SAFETY_EVIDENCE'
  | 'UNVERIFIABLE_HARD_RULE';

export interface ValidatedCandidateIngredientRecord {
  readonly ingredientNo: number;
  readonly rawName: string;
  readonly foodId: Id | null;
  readonly quantity: DecimalString | null;
  readonly conversionId: Id | null;
  readonly availableStandardQty: DecimalString | null;
  readonly missingStandardQty: DecimalString | null;
}

export interface ValidatedCandidate {
  readonly candidateId: Id;
  readonly sourceKind: AiSuggestionSourceKind;
  readonly fallbackRecipeVersionId: Id | null;
  readonly title: string;
  readonly baseServings: DecimalString | null;
  readonly servings: DecimalString;
  readonly instructions: readonly string[] | null;
  readonly validationStatus: 'ACCEPTED' | 'REJECTED';
  readonly rejectionCodes: readonly CandidateRejectionReasonCode[];
  readonly safeReason: string | null;
  readonly checkedAt: Instant;
  readonly groupedIngredients: readonly IngredientCheck[];
  readonly persistedIngredients: readonly ValidatedCandidateIngredientRecord[];
  readonly usesExpiringLots: boolean;
  readonly minExpiringDate: BusinessDate | null;
  readonly softPreferenceScore: number;
  readonly canCookNow: boolean;
  readonly coverageRatio: DecimalString | null;
}

export interface ValidationBatch {
  readonly candidates: readonly ValidatedCandidate[];
  readonly accepted: readonly ValidatedCandidate[];
  readonly rejected: readonly ValidatedCandidate[];
  readonly checkedAt: Instant;
}

/**
 * Persistence contract for the 6 AI tables (`[BT-R02]`, CSDL §5.5, SQ-11).
 * Never persists raw prompts, raw provider responses, or unredacted personal constraints.
 */
export interface StartAiRequestInput {
  readonly requestedBy: Id;
  readonly scopeId: Id;
  readonly servings: DecimalString;
  readonly cookDate: BusinessDate;
  readonly prioritizeExpiry: boolean;
  readonly startedAt: Instant;
  readonly inventoryVersion: Version;
  readonly correlationId: string;
  readonly diners: ConstraintBundle['stamps'];
  readonly additionalRules: readonly AdditionalRuleInput[];
  readonly excludedFoodIds: readonly Id[];
}

export interface FinishAiRequestInput {
  readonly requestId: Id;
  readonly completedAt: Instant;
  readonly context: AiContext;
  readonly candidates: readonly ValidatedCandidate[];
  readonly accepted: readonly ValidatedCandidate[];
  readonly usedFallback: boolean;
  readonly resultCode: SuggestionResultCode;
  readonly errorCode: string | null;
  readonly warnings: readonly string[];
}

export interface AiRequestRepository {
  start(input: StartAiRequestInput): Promise<Id>;

  acquirePostCheckLocks(
    tx: TxContext,
    scopeId: Id,
    accountIds: readonly Id[]
  ): Promise<void>;

  finish(tx: TxContext, input: FinishAiRequestInput): Promise<SuggestionView>;

  fail(
    requestId: Id,
    errorCode: string,
    usedFallback: boolean,
    completedAt: Instant
  ): Promise<void>;
}

/**
 * H4 AiUsageReader contract for operational monitoring (TV3 -> TV5, O01).
 * `EMPTY` and `MISSING` both keep `rate = null` (never fake `0`).
 */
export type AiMetricsStatus = 'AVAILABLE' | 'EMPTY' | 'MISSING';

export interface AiStats {
  readonly status: AiMetricsStatus;
  readonly requests: number | null;
  readonly fallbackRequests: number | null;
  readonly rate: DecimalString | null;
  readonly lastCollectedAt: Instant | null;
}

export interface AiUsageReader {
  fallbackStats(from: Instant, to: Instant): Promise<AiStats>;
}
