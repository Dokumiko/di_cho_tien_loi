import type {
  AiSuggestionSourceKind,
  SuggestionResultCode
} from '../../src/contracts/ai-recipes.js';
import type { BusinessDate } from '../../src/contracts/common.js';
import type { IngredientCheck } from '../../src/contracts/recipes.js';
import { containsUntrustedDirective } from '../../src/domain/recipes/recipe-validation-service.js';

/**
 * ST-31 Anonymous AI Evaluation Sheet & Scoring model (`Kiem_Chung_Thiet_Ke.md` §7.3),
 * test-only types & helpers kept outside production `src/` (`F2-15`).
 */
export type St31CriterionScore = 0 | 1 | 2;
export type St31ApplicableScore = St31CriterionScore | 'N/A';

export interface St31ScoreBreakdown {
  readonly feasibility: St31ApplicableScore;
  readonly hardFit: St31CriterionScore;
  readonly waste: St31ApplicableScore;
  readonly totalNumeric: number;
  /** Strictly `false` whenever `hardFit === 0`, regardless of total score. */
  readonly passed: boolean;
}

export interface St31EvaluationSheet {
  readonly caseId: string;
  readonly fixtureVersion: string;
  readonly inventorySummary: string;
  readonly cookDate: BusinessDate;
  readonly syntheticConstraints: readonly string[];
  readonly providerCondition: string;
  readonly normalizedCandidates: ReadonlyArray<{
    readonly title: string;
    readonly sourceKind: AiSuggestionSourceKind;
    readonly ingredients: readonly IngredientCheck[];
    readonly reason: string | null;
  }>;
  readonly outcome: SuggestionResultCode | 'REJECTED_422' | 'RATE_LIMITED_429';
  readonly reasonCodes: readonly string[];
  readonly usedFallback: boolean;
  readonly score: St31ScoreBreakdown;
  readonly note: string;
}

/**
 * ST-31 Anonymous AI Evaluation Scorer (`Kiem_Chung_Thiet_Ke.md` §7.3),
 * test-only helper moved out of production `src/` (B2-05).
 */
export function computeSt31Score(input: {
  readonly feasibility: St31ApplicableScore;
  readonly hardFit: St31CriterionScore;
  readonly waste: St31ApplicableScore;
}): St31ScoreBreakdown {
  const fNum = input.feasibility === 'N/A' ? 0 : input.feasibility;
  const wNum = input.waste === 'N/A' ? 0 : input.waste;
  const totalNumeric = fNum + input.hardFit + wNum;

  const passed =
    input.hardFit > 0 &&
    (input.feasibility === 'N/A' || input.feasibility > 0) &&
    (input.waste === 'N/A' || input.waste > 0);

  return {
    feasibility: input.feasibility,
    hardFit: input.hardFit,
    waste: input.waste,
    totalNumeric,
    passed
  };
}

export function buildSt31EvaluationSheet(params: {
  readonly caseId: string;
  readonly fixtureVersion?: string;
  readonly inventorySummary: string;
  readonly cookDate: BusinessDate;
  readonly syntheticConstraints: readonly string[];
  readonly providerCondition: string;
  readonly acceptedCandidates: ReadonlyArray<{
    readonly title: string;
    readonly sourceKind: 'AI' | 'FALLBACK';
    readonly ingredients: readonly IngredientCheck[];
    readonly reason: string | null;
  }>;
  readonly outcome: SuggestionResultCode | 'REJECTED_422' | 'RATE_LIMITED_429';
  readonly reasonCodes: readonly string[];
  readonly usedFallback: boolean;
  readonly leakedHardOrUnknown: boolean;
  readonly fabricatedStockOrExpiredAllocated: boolean;
  readonly hadValidExpiringOpportunity: boolean;
  readonly prioritizedAndExplainedExpiry: boolean;
  readonly note: string;
}): St31EvaluationSheet {
  const combinedMetadata = [
    params.caseId,
    params.inventorySummary,
    ...params.syntheticConstraints,
    params.providerCondition,
    params.note
  ].join(' ');
  if (/@/.test(combinedMetadata) || containsUntrustedDirective(combinedMetadata)) {
    throw new Error('ST-31 evaluation sheet must not contain emails, secrets, or raw prompts.');
  }

  const hardFit: St31CriterionScore = params.leakedHardOrUnknown ? 0 : 2;

  let feasibility: St31ApplicableScore;
  let waste: St31ApplicableScore;

  if (params.acceptedCandidates.length === 0) {
    feasibility = 'N/A';
    waste = params.fabricatedStockOrExpiredAllocated ? 0 : 'N/A';
  } else {
    feasibility = params.fabricatedStockOrExpiredAllocated ? 0 : 2;
    if (params.fabricatedStockOrExpiredAllocated) {
      waste = 0;
    } else if (!params.hadValidExpiringOpportunity) {
      waste = 1;
    } else {
      waste = params.prioritizedAndExplainedExpiry ? 2 : 0;
    }
  }

  const score = computeSt31Score({ feasibility, hardFit, waste });

  return {
    caseId: params.caseId,
    fixtureVersion: params.fixtureVersion ?? 'TKCT-BT-1.0',
    inventorySummary: params.inventorySummary,
    cookDate: params.cookDate,
    syntheticConstraints: params.syntheticConstraints,
    providerCondition: params.providerCondition,
    normalizedCandidates: params.acceptedCandidates,
    outcome: params.outcome,
    reasonCodes: params.reasonCodes,
    usedFallback: params.usedFallback,
    score,
    note: params.note
  };
}
