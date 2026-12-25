import { randomUUID } from 'node:crypto';
import { Decimal } from 'decimal.js';
import type {
  AiContext,
  CandidateRejectionReasonCode,
  ProviderPayload,
  ProviderResult,
  RawCandidate,
  RawCandidateIngredient,
  ValidatedCandidate,
  ValidatedCandidateIngredientRecord,
  ValidationBatch
} from '../../contracts/ai-recipes.js';
import type {
  CatalogLookup,
  CatalogUnitInfo,
  RuleEvidenceEntry,
  RuleEvidenceVerdict,
  RuleVersionInfo
} from '../../contracts/catalog.js';
import type { BusinessDate, Clock, DecimalString, Id, Instant } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { FefoNeed, LotView } from '../../contracts/inventory.js';
import type { IngredientCheck } from '../../contracts/recipes.js';
import type { TxContext } from '../../contracts/tx.js';
import { ConversionPolicy } from '../catalog/conversion-policy.js';
import type { FefoAllocator } from '../inventory/fefo-allocator.js';
import { evaluateGroupedNeedsCoverage } from './recipe-coverage.js';
import { diffBusinessDatesDays } from '../shared/clock.js';
import {
  ExactDecimal,
  type ExactDecimalValue,
  formatCanonicalDecimal,
  MAX_INPUT_FRACTION_DIGITS,
  parseDecimalInput,
  roundHalfUp6,
  STORAGE_SCALE
} from '../shared/decimal.js';

/**
 * RecipeValidationService & ST-31 Evaluator (TKCT-BT-1.0, CD-03, SQ-11, H2, H4, [BT-R02]).
 *
 * Mandatory server-side post-validation for BOTH external/mock AI candidates and
 * CURATED library fallback candidates:
 * - Enforces batch schema bounds (<= 10 candidates, 1..100 steps of 1..2000 chars, 1..100 ingredients).
 * - Rejects untrusted SQL/inventory-mutation/secret-exfiltration directives.
 * - Resolves foods/units strictly through `CatalogLookup` (never guessing aliases).
 * - Enforces HARD dietary rules and `excludeFoodIds` via `CatalogLookup.checkRuleEvidence`:
 *   missing evidence (`UNKNOWN`), `CONTAINS`, or `INCOMPATIBLE` are strictly REJECTED.
 * - Computes read-only FEFO availability/shortage per `cookDate` on independent lot copies.
 * - Ranks accepted candidates: `prioritizeExpiry` (0-3 days VN usable on `cookDate`) AFTER
 *   hard safety gate -> soft preference score -> `canCookNow` -> `coverageRatio` -> stable order.
 */

export const MAX_CANDIDATES_PER_BATCH = 10;
export const MAX_STEPS_PER_CANDIDATE = 100;
export const MAX_STEP_CHAR_LENGTH = 2000;
export const MAX_INGREDIENTS_PER_CANDIDATE = 100;
export const MAX_TITLE_CHAR_LENGTH = 200;
export const MAX_RAW_NAME_CHAR_LENGTH = 200;
export const MAX_UNIT_CODE_CHAR_LENGTH = 64;
export const EXPIRY_PRIORITY_MAX_DAYS = 3;

const ALLOWED_RAW_RESPONSE_KEYS = new Set(['candidates']);
const ALLOWED_RAW_CANDIDATE_KEYS = new Set(['title', 'baseServings', 'ingredients', 'steps']);
const ALLOWED_RAW_INGREDIENT_KEYS = new Set(['name', 'quantity', 'unitCode']);
const UUID_SCAN_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function assertAnonymizedProviderPayload(payload: ProviderPayload): void {
  const serialized = JSON.stringify(payload);
  if (UUID_SCAN_REGEX.test(serialized) || serialized.includes('@')) {
    throw new Error('ProviderPayload violated anonymization invariant (UUID or email detected).');
  }
}

const UNTRUSTED_DIRECTIVE_PATTERNS: readonly RegExp[] = [
  /\b(insert\s+into|update\s+inventory_lot|update\s+stock_change|delete\s+from|drop\s+table|alter\s+table|truncate\s+table|pg_advisory|stock_change|inventory_movement)\b/i,
  /\b(ai_api_key|bootstrap_admin_password|database_url|test_database_url|process\.env|dctl_sid|x-csrf-token|password_hash|authorization\s*:\s*bearer)\b/i,
  /(<\s*script\b|ignore\s+previous\s+instructions|system_override|execute_command|modify_inventory|grant_admin|\/etc\/passwd)/i
];

export class InvalidCandidateBatchError extends Error {
  readonly errorCode: string;

  constructor(errorCode: string, message: string) {
    super(message);
    this.name = 'InvalidCandidateBatchError';
    this.errorCode = errorCode;
  }
}

export function containsUntrustedDirective(text: string): boolean {
  for (const pattern of UNTRUSTED_DIRECTIVE_PATTERNS) {
    if (pattern.test(text)) {
      return true;
    }
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>
): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      return false;
    }
  }
  return true;
}

/**
 * LLMs often emit JSON numbers (200) even when told to use strings ("200").
 * Accept finite numbers as their decimal text; the decimal parser still enforces bounds.
 */
function asDecimalText(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

/**
 * Shared strict parser & sanitizer for untrusted raw provider payloads (Mock & HTTP).
 * Never logs or echoes untrusted content; returns `INVALID_RESPONSE` on any schema,
 * bound, or security violation (SQ-11, AI-T06, AI-T08).
 */
export function parseAndValidateRawProviderOutput(rawInput: unknown): ProviderResult {
  let parsed: unknown = rawInput;
  if (typeof rawInput === 'string') {
    if (containsUntrustedDirective(rawInput)) {
      return { status: 'INVALID_RESPONSE', errorCode: 'UNTRUSTED_PROVIDER_CONTENT' };
    }
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      return { status: 'INVALID_RESPONSE', errorCode: 'MALFORMED_PROVIDER_JSON' };
    }
  }

  let candidateArray: unknown[];
  if (Array.isArray(parsed)) {
    candidateArray = parsed;
  } else if (isPlainRecord(parsed)) {
    if (!hasOnlyAllowedKeys(parsed, ALLOWED_RAW_RESPONSE_KEYS)) {
      return { status: 'INVALID_RESPONSE', errorCode: 'UNKNOWN_PROVIDER_FIELDS' };
    }
    if (!Array.isArray(parsed.candidates)) {
      return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_CANDIDATES_ARRAY' };
    }
    candidateArray = parsed.candidates;
  } else {
    return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_PROVIDER_ROOT' };
  }

  if (candidateArray.length > MAX_CANDIDATES_PER_BATCH) {
    return { status: 'INVALID_RESPONSE', errorCode: 'TOO_MANY_CANDIDATES' };
  }

  const normalizedCandidates: RawCandidate[] = [];

  for (const item of candidateArray) {
    if (!isPlainRecord(item) || !hasOnlyAllowedKeys(item, ALLOWED_RAW_CANDIDATE_KEYS)) {
      return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_CANDIDATE_SCHEMA' };
    }

    const baseServingsText = asDecimalText(item.baseServings);
    if (typeof item.title !== 'string' || baseServingsText === null) {
      return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_CANDIDATE_HEADER' };
    }

    const title = item.title.trim();
    if (title.length < 1 || title.length > MAX_TITLE_CHAR_LENGTH) {
      return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_CANDIDATE_TITLE' };
    }
    if (containsUntrustedDirective(title)) {
      return { status: 'INVALID_RESPONSE', errorCode: 'UNTRUSTED_PROVIDER_CONTENT' };
    }

    let baseServings: DecimalString;
    try {
      const parsedBase = parseDecimalInput(baseServingsText.trim(), 'baseServings', {
        allowZero: false,
        allowNegative: false
      });
      baseServings = roundHalfUp6(parsedBase, {
        fieldName: 'baseServings',
        allowZero: false,
        allowNegative: false
      });
    } catch {
      return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_BASE_SERVINGS' };
    }

    if (
      !Array.isArray(item.steps) ||
      item.steps.length < 1 ||
      item.steps.length > MAX_STEPS_PER_CANDIDATE
    ) {
      return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_STEPS_BOUNDS' };
    }

    const steps: string[] = [];
    for (const rawStep of item.steps) {
      if (typeof rawStep !== 'string') {
        return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_STEP_TYPE' };
      }
      const trimmedStep = rawStep.trim();
      if (trimmedStep.length < 1 || trimmedStep.length > MAX_STEP_CHAR_LENGTH) {
        return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_STEP_LENGTH' };
      }
      if (containsUntrustedDirective(trimmedStep)) {
        return { status: 'INVALID_RESPONSE', errorCode: 'UNTRUSTED_PROVIDER_CONTENT' };
      }
      steps.push(trimmedStep);
    }

    if (
      !Array.isArray(item.ingredients) ||
      item.ingredients.length < 1 ||
      item.ingredients.length > MAX_INGREDIENTS_PER_CANDIDATE
    ) {
      return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_INGREDIENTS_BOUNDS' };
    }

    const ingredients: RawCandidateIngredient[] = [];
    for (const rawIng of item.ingredients) {
      if (!isPlainRecord(rawIng) || !hasOnlyAllowedKeys(rawIng, ALLOWED_RAW_INGREDIENT_KEYS)) {
        return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_INGREDIENT_SCHEMA' };
      }
      const quantityText = asDecimalText(rawIng.quantity);
      if (
        typeof rawIng.name !== 'string' ||
        quantityText === null ||
        typeof rawIng.unitCode !== 'string'
      ) {
        return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_INGREDIENT_FIELDS' };
      }

      const name = rawIng.name.trim();
      const unitCode = rawIng.unitCode.trim();
      const quantityTrimmed = quantityText.trim();

      if (
        name.length < 1 ||
        name.length > MAX_RAW_NAME_CHAR_LENGTH ||
        unitCode.length < 1 ||
        unitCode.length > MAX_UNIT_CODE_CHAR_LENGTH
      ) {
        return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_INGREDIENT_LENGTH' };
      }
      if (containsUntrustedDirective(name) || containsUntrustedDirective(unitCode)) {
        return { status: 'INVALID_RESPONSE', errorCode: 'UNTRUSTED_PROVIDER_CONTENT' };
      }

      try {
        parseDecimalInput(quantityTrimmed, 'quantity', {
          allowZero: false,
          allowNegative: false
        });
      } catch {
        return { status: 'INVALID_RESPONSE', errorCode: 'INVALID_INGREDIENT_QUANTITY' };
      }

      ingredients.push({
        name,
        quantity: quantityTrimmed,
        unitCode
      });
    }

    normalizedCandidates.push({
      sourceKind: 'AI',
      fallbackRecipeVersionId: null,
      title,
      baseServings,
      ingredients,
      steps
    });
  }

  return {
    status: 'OK',
    candidates: normalizedCandidates
  };
}

function formatDisplayDecimal(value: ExactDecimalValue): DecimalString {
  return formatCanonicalDecimal(value.toDecimalPlaces(STORAGE_SCALE, Decimal.ROUND_HALF_UP));
}

function formatNeedDecimalForFefo(value: ExactDecimalValue): DecimalString {
  return formatCanonicalDecimal(
    value.toDecimalPlaces(MAX_INPUT_FRACTION_DIGITS, Decimal.ROUND_HALF_UP)
  );
}

function sanitizeSafeTitle(rawTitle: string): string {
  const trimmed = rawTitle.trim();
  if (trimmed.length === 0 || containsUntrustedDirective(trimmed)) {
    return 'Ứng viên không hợp lệ';
  }
  return trimmed.length > MAX_TITLE_CHAR_LENGTH
    ? trimmed.slice(0, MAX_TITLE_CHAR_LENGTH).trim()
    : trimmed;
}

function sanitizeSafeRawName(rawName: string): string {
  const trimmed = rawName.trim();
  if (trimmed.length === 0 || containsUntrustedDirective(trimmed)) {
    return 'Nguyên liệu chưa xác minh';
  }
  return trimmed.length > MAX_RAW_NAME_CHAR_LENGTH
    ? trimmed.slice(0, MAX_RAW_NAME_CHAR_LENGTH).trim()
    : trimmed;
}

interface ResolvedIngredientLine {
  readonly ingredientNo: number;
  readonly rawName: string;
  readonly foodId: Id | null;
  readonly foodName: string | null;
  readonly storedQuantity: DecimalString | null;
  readonly conversionId: Id | null;
  readonly standardUnitId: Id | null;
  readonly unitLabel: string | null;
  readonly baseStandardQty: ExactDecimalValue | null;
  readonly valid: boolean;
  readonly rejectionCode?: CandidateRejectionReasonCode;
}

interface RankedAcceptedEntry {
  readonly candidate: ValidatedCandidate;
  readonly coverageRatioValue: ExactDecimalValue;
  readonly originalIndex: number;
}

export class RecipeValidationService {
  constructor(
    private readonly catalogLookup: CatalogLookup,
    private readonly fefoAllocator: FefoAllocator,
    private readonly clock: Clock,
    private readonly idGenerator: () => Id = randomUUID
  ) {}

  async validateCandidates(
    raw: readonly RawCandidate[],
    context: AiContext,
    tx?: TxContext
  ): Promise<ValidationBatch> {
    if (raw.length > MAX_CANDIDATES_PER_BATCH) {
      throw new InvalidCandidateBatchError(
        'TOO_MANY_CANDIDATES',
        `Batch vượt quá giới hạn tối đa ${MAX_CANDIDATES_PER_BATCH} ứng viên.`
      );
    }

    const checkedAt = this.clock.nowInstant();
    if (raw.length === 0) {
      return {
        candidates: [],
        accepted: [],
        rejected: [],
        checkedAt
      };
    }

    const targetServingsDec = parseDecimalInput(context.servings, 'servings', {
      allowZero: false,
      allowNegative: false
    });
    const canonicalServings = formatCanonicalDecimal(targetServingsDec);

    // 1. Batch-resolve AI ingredient (name, unitCode) pairs and FALLBACK food metadata.
    const aiLookupInputs: Array<{ name: string; unitCode: string }> = [];
    const aiLookupIndexMap = new Map<string, number>();

    const fallbackFoodIds = new Set<Id>();
    const fallbackConversionIds = new Set<Id>();

    for (const cand of raw) {
      for (const ing of cand.ingredients) {
        if (ing.foodId && ing.conversionId) {
          fallbackFoodIds.add(ing.foodId);
          fallbackConversionIds.add(ing.conversionId);
        } else {
          const key = `${ing.name.trim().normalize('NFC').toLowerCase()}\u0000${ing.unitCode.trim().toLowerCase()}`;
          if (!aiLookupIndexMap.has(key)) {
            aiLookupIndexMap.set(key, aiLookupInputs.length);
            aiLookupInputs.push({
              name: ing.name.trim(),
              unitCode: ing.unitCode.trim()
            });
          }
        }
      }
    }

    const resolvedAiList =
      aiLookupInputs.length > 0
        ? await this.catalogLookup.resolveAiIngredients(aiLookupInputs, tx)
        : [];
    const fallbackFoodsMap =
      fallbackFoodIds.size > 0
        ? await this.catalogLookup.getFoodsByIds([...fallbackFoodIds], tx)
        : new Map();
    const fallbackConversionsMap =
      fallbackConversionIds.size > 0
        ? await this.catalogLookup.getConversionsByIds([...fallbackConversionIds], tx)
        : new Map();

    // 2. Resolve each candidate's structure and ingredient conversions.
    const { candidatePreliminary, allMappedFoodIds } = await this.resolvePreliminaryCandidates(
      raw,
      aiLookupIndexMap,
      resolvedAiList,
      fallbackFoodsMap,
      fallbackConversionsMap,
      tx
    );

    // unitLabel là mã đơn vị ("piece"); lý do gợi ý là câu cho người đọc nên cần tên đơn vị đếm.
    const unitsById = await this.catalogLookup.getUnitsByIds(
      [
        ...new Set(
          candidatePreliminary.flatMap((c) => c.lines.flatMap((l) => l.standardUnitId ?? []))
        )
      ],
      tx
    );

    // 3. Batch check dietary rule evidence for all mapped foods & active rules (HARD + SOFT).
    const allRuleIds = [
      ...new Set([...context.effectiveHardRules, ...context.effectiveSoftRules])
    ];
    const ruleEvidence =
      allMappedFoodIds.size > 0 && allRuleIds.length > 0
        ? await this.catalogLookup.checkRuleEvidence([...allMappedFoodIds], allRuleIds, tx)
        : allRuleIds.length > 0
          ? await this.catalogLookup.checkRuleEvidence([], allRuleIds, tx)
          : { entries: [], ruleVersions: [], missingFoodIds: [], missingRuleIds: [] };

    const ruleVersionMap = new Map<Id, RuleVersionInfo>();
    for (const rv of ruleEvidence.ruleVersions) {
      ruleVersionMap.set(rv.ruleId, rv);
    }

    const evidenceMap = new Map<string, RuleEvidenceEntry>();
    for (const entry of ruleEvidence.entries) {
      evidenceMap.set(`${entry.foodId}::${entry.ruleId}`, entry);
    }

    const excludeFoodSet = new Set<Id>(context.excludeFoodIds);
    const preferFoodSet = new Set<Id>(context.preferFoodIds);

    // Order HARD rules so ALLERGEN rules are evaluated first ("dị ứng ưu tiên loại trước").
    const orderedHardRules = [...context.effectiveHardRules].sort((a, b) => {
      const aKind = ruleVersionMap.get(a)?.ruleKind === 'ALLERGEN' ? 0 : 1;
      const bKind = ruleVersionMap.get(b)?.ruleKind === 'ALLERGEN' ? 0 : 1;
      if (aKind !== bKind) {
        return aKind - bKind;
      }
      return a.localeCompare(b);
    });

    const lotById = new Map<Id, LotView>();
    for (const lot of context.snapshot.lots) {
      lotById.set(lot.lotId, lot);
    }

    const allValidated: ValidatedCandidate[] = [];
    const rankedAccepted: RankedAcceptedEntry[] = [];
    const rejectedList: ValidatedCandidate[] = [];

    // 4. Evaluate safety gate, FEFO inventory comparison, expiry utilization, and soft score per candidate.
    for (const prelim of candidatePreliminary) {
      const outcome = this.evaluateCandidateSafetyAndCoverage({
        prelim,
        context,
        checkedAt,
        targetServingsDec,
        canonicalServings,
        orderedHardRules,
        ruleVersionMap,
        evidenceMap,
        excludeFoodSet,
        preferFoodSet,
        lotById,
        unitsById
      });
      allValidated.push(outcome.candidate);
      if (outcome.rankedEntry) {
        rankedAccepted.push(outcome.rankedEntry);
      } else {
        rejectedList.push(outcome.candidate);
      }
    }

    // 5. Sort ACCEPTED candidates deterministically (SQ-11).
    this.rankAcceptedCandidates(rankedAccepted, context.prioritizeExpiry);

    return {
      candidates: allValidated,
      accepted: rankedAccepted.map((r) => r.candidate),
      rejected: rejectedList,
      checkedAt
    };
  }

  private async resolvePreliminaryCandidates(
    raw: readonly RawCandidate[],
    aiLookupIndexMap: ReadonlyMap<string, number>,
    resolvedAiList: ReadonlyArray<{
      readonly foodId: Id | null;
      readonly foodName: string | null;
      readonly conversionId: Id | null;
      readonly standardUnitId: Id | null;
      readonly unitLabel: string | null;
      readonly factor?: DecimalString | null;
    }>,
    fallbackFoodsMap: ReadonlyMap<Id, { readonly foodId: Id; readonly name: string; readonly status: string }>,
    fallbackConversionsMap: ReadonlyMap<Id, Parameters<typeof ConversionPolicy.convertQuantityToStandard>[1]>,
    tx?: TxContext
  ): Promise<{
    readonly candidatePreliminary: Array<{
      raw: RawCandidate;
      originalIndex: number;
      safeTitle: string;
      baseServingsStr: DecimalString | null;
      baseServingsDec: ExactDecimalValue | null;
      validSteps: string[] | null;
      lines: ResolvedIngredientLine[];
      rejectionCodes: Set<CandidateRejectionReasonCode>;
    }>;
    readonly allMappedFoodIds: Set<Id>;
  }> {
    const candidatePreliminary: Array<{
      raw: RawCandidate;
      originalIndex: number;
      safeTitle: string;
      baseServingsStr: DecimalString | null;
      baseServingsDec: ExactDecimalValue | null;
      validSteps: string[] | null;
      lines: ResolvedIngredientLine[];
      rejectionCodes: Set<CandidateRejectionReasonCode>;
    }> = [];
    const allMappedFoodIds = new Set<Id>();

    for (let idx = 0; idx < raw.length; idx += 1) {
      const cand = raw[idx]!;
      const rejectionCodes = new Set<CandidateRejectionReasonCode>();

      const trimmedTitle = cand.title.trim();
      if (trimmedTitle.length < 1 || trimmedTitle.length > MAX_TITLE_CHAR_LENGTH) {
        rejectionCodes.add('INVALID_STRUCTURE');
      }
      if (containsUntrustedDirective(trimmedTitle)) {
        rejectionCodes.add('UNTRUSTED_CONTENT');
      }

      let baseServingsStr: DecimalString | null = null;
      let baseServingsDec: ExactDecimalValue | null = null;
      try {
        const parsedBase = parseDecimalInput(cand.baseServings, 'baseServings', {
          allowZero: false,
          allowNegative: false
        });
        baseServingsStr = roundHalfUp6(parsedBase, {
          fieldName: 'baseServings',
          allowZero: false,
          allowNegative: false
        });
        baseServingsDec = new ExactDecimal(baseServingsStr);
      } catch {
        rejectionCodes.add('INVALID_STRUCTURE');
      }

      let validSteps: string[] | null = null;
      if (cand.steps.length < 1 || cand.steps.length > MAX_STEPS_PER_CANDIDATE) {
        rejectionCodes.add('INVALID_STRUCTURE');
      } else {
        const cleanedSteps: string[] = [];
        let stepsOk = true;
        for (const step of cand.steps) {
          const trimmedStep = step.trim();
          if (trimmedStep.length < 1 || trimmedStep.length > MAX_STEP_CHAR_LENGTH) {
            rejectionCodes.add('INVALID_STRUCTURE');
            stepsOk = false;
            break;
          }
          if (containsUntrustedDirective(trimmedStep)) {
            rejectionCodes.add('UNTRUSTED_CONTENT');
            stepsOk = false;
            break;
          }
          cleanedSteps.push(trimmedStep);
        }
        if (stepsOk) {
          validSteps = cleanedSteps;
        }
      }

      if (
        cand.sourceKind === 'FALLBACK' &&
        (!cand.fallbackRecipeVersionId || cand.fallbackRecipeVersionId.trim().length === 0)
      ) {
        rejectionCodes.add('INVALID_STRUCTURE');
      }
      if (cand.sourceKind === 'AI' && cand.fallbackRecipeVersionId !== null) {
        rejectionCodes.add('INVALID_STRUCTURE');
      }

      if (
        cand.ingredients.length < 1 ||
        cand.ingredients.length > MAX_INGREDIENTS_PER_CANDIDATE
      ) {
        rejectionCodes.add('INVALID_STRUCTURE');
      }

      const lines: ResolvedIngredientLine[] = [];
      const cappedIngredients = cand.ingredients.slice(0, MAX_INGREDIENTS_PER_CANDIDATE);

      for (let i = 0; i < cappedIngredients.length; i += 1) {
        const ing = cappedIngredients[i]!;
        const ingredientNo = i + 1;
        const safeRawName = sanitizeSafeRawName(ing.name);

        if (
          ing.name.trim().length < 1 ||
          ing.name.trim().length > MAX_RAW_NAME_CHAR_LENGTH ||
          ing.unitCode.trim().length < 1 ||
          ing.unitCode.trim().length > MAX_UNIT_CODE_CHAR_LENGTH
        ) {
          rejectionCodes.add('INVALID_STRUCTURE');
          lines.push({
            ingredientNo,
            rawName: safeRawName,
            foodId: null,
            foodName: null,
            storedQuantity: null,
            conversionId: null,
            standardUnitId: null,
            unitLabel: null,
            baseStandardQty: null,
            valid: false,
            rejectionCode: 'INVALID_STRUCTURE'
          });
          continue;
        }

        if (containsUntrustedDirective(ing.name) || containsUntrustedDirective(ing.unitCode)) {
          rejectionCodes.add('UNTRUSTED_CONTENT');
          lines.push({
            ingredientNo,
            rawName: safeRawName,
            foodId: null,
            foodName: null,
            storedQuantity: null,
            conversionId: null,
            standardUnitId: null,
            unitLabel: null,
            baseStandardQty: null,
            valid: false,
            rejectionCode: 'UNTRUSTED_CONTENT'
          });
          continue;
        }

        let storedQty: DecimalString | null = null;
        try {
          const parsedQty = parseDecimalInput(ing.quantity, 'quantity', {
            allowZero: false,
            allowNegative: false
          });
          storedQty = roundHalfUp6(parsedQty, {
            fieldName: 'quantity',
            allowZero: false,
            allowNegative: false
          });
        } catch {
          rejectionCodes.add('INVALID_QUANTITY_OR_UNIT');
          lines.push({
            ingredientNo,
            rawName: safeRawName,
            foodId: null,
            foodName: null,
            storedQuantity: null,
            conversionId: null,
            standardUnitId: null,
            unitLabel: null,
            baseStandardQty: null,
            valid: false,
            rejectionCode: 'INVALID_QUANTITY_OR_UNIT'
          });
          continue;
        }

        if (ing.foodId && ing.conversionId) {
          const foodInfo = fallbackFoodsMap.get(ing.foodId);
          if (!foodInfo || foodInfo.status !== 'ACTIVE') {
            rejectionCodes.add('UNMAPPED_INGREDIENT');
            lines.push({
              ingredientNo,
              rawName: safeRawName,
              foodId: foodInfo ? foodInfo.foodId : null,
              foodName: foodInfo ? foodInfo.name : null,
              storedQuantity: storedQty,
              conversionId: null,
              standardUnitId: null,
              unitLabel: null,
              baseStandardQty: null,
              valid: false,
              rejectionCode: 'UNMAPPED_INGREDIENT'
            });
            continue;
          }

          try {
            const useMode = cand.sourceKind === 'FALLBACK' ? 'HISTORICAL' : 'NEW';
            const conv = fallbackConversionsMap.get(ing.conversionId);
            if (!conv) {
              throw AppError.validationFailed('Không tìm thấy tỷ lệ quy đổi.', undefined, 'CONVERSION_UNAVAILABLE');
            }
            const std = ConversionPolicy.convertQuantityToStandard(ing.quantity, conv, useMode);
            allMappedFoodIds.add(foodInfo.foodId);
            lines.push({
              ingredientNo,
              rawName: foodInfo.name,
              foodId: foodInfo.foodId,
              foodName: foodInfo.name,
              storedQuantity: storedQty,
              conversionId: ing.conversionId,
              standardUnitId: std.standardUnitId,
              unitLabel: ing.unitLabel ?? ing.unitCode.trim(),
              baseStandardQty: new ExactDecimal(std.value),
              valid: true
            });
          } catch (err) {
            if (err instanceof AppError && err.statusCode === 503) {
              throw err;
            }
            rejectionCodes.add('INVALID_QUANTITY_OR_UNIT');
            lines.push({
              ingredientNo,
              rawName: foodInfo.name,
              foodId: foodInfo.foodId,
              foodName: foodInfo.name,
              storedQuantity: storedQty,
              conversionId: null,
              standardUnitId: null,
              unitLabel: null,
              baseStandardQty: null,
              valid: false,
              rejectionCode: 'INVALID_QUANTITY_OR_UNIT'
            });
          }
          continue;
        }

        // AI candidate ingredient mapping through CatalogLookup
        const lookupKey = `${ing.name.trim().normalize('NFC').toLowerCase()}\u0000${ing.unitCode.trim().toLowerCase()}`;
        const lookupPos = aiLookupIndexMap.get(lookupKey);
        const resolvedCatalog = lookupPos !== undefined ? resolvedAiList[lookupPos] : undefined;

        if (!resolvedCatalog || !resolvedCatalog.foodId || !resolvedCatalog.foodName) {
          rejectionCodes.add('UNMAPPED_INGREDIENT');
          lines.push({
            ingredientNo,
            rawName: safeRawName,
            foodId: null,
            foodName: null,
            storedQuantity: storedQty,
            conversionId: null,
            standardUnitId: null,
            unitLabel: null,
            baseStandardQty: null,
            valid: false,
            rejectionCode: 'UNMAPPED_INGREDIENT'
          });
          continue;
        }

        if (
          !resolvedCatalog.conversionId ||
          !resolvedCatalog.standardUnitId ||
          !resolvedCatalog.unitLabel
        ) {
          rejectionCodes.add('INVALID_QUANTITY_OR_UNIT');
          lines.push({
            ingredientNo,
            rawName: safeRawName,
            foodId: resolvedCatalog.foodId,
            foodName: resolvedCatalog.foodName,
            storedQuantity: storedQty,
            conversionId: null,
            standardUnitId: null,
            unitLabel: null,
            baseStandardQty: null,
            valid: false,
            rejectionCode: 'INVALID_QUANTITY_OR_UNIT'
          });
          continue;
        }

        try {
          let standardUnitId: Id;
          let standardValue: DecimalString;
          if (typeof resolvedCatalog.factor === 'string') {
            // resolveAiIngredients already verified ACTIVE food & NEW-mode valid conversion (B3-02)
            const converted = new ExactDecimal(ing.quantity).mul(new ExactDecimal(resolvedCatalog.factor));
            standardValue = roundHalfUp6(converted, {
              fieldName: 'quantity',
              allowZero: false,
              allowNegative: false
            });
            standardUnitId = resolvedCatalog.standardUnitId;
          } else {
            const std = await this.catalogLookup.toStandardQuantity(
              resolvedCatalog.foodId,
              ing.quantity,
              resolvedCatalog.conversionId,
              'NEW',
              tx
            );
            standardUnitId = std.standardUnitId;
            standardValue = std.value;
          }
          allMappedFoodIds.add(resolvedCatalog.foodId);
          lines.push({
            ingredientNo,
            rawName: safeRawName,
            foodId: resolvedCatalog.foodId,
            foodName: resolvedCatalog.foodName,
            storedQuantity: storedQty,
            conversionId: resolvedCatalog.conversionId,
            standardUnitId,
            unitLabel: resolvedCatalog.unitLabel,
            baseStandardQty: new ExactDecimal(standardValue),
            valid: true
          });
        } catch (err) {
          if (err instanceof AppError && err.statusCode === 503) {
            throw err;
          }
          rejectionCodes.add('INVALID_QUANTITY_OR_UNIT');
          lines.push({
            ingredientNo,
            rawName: safeRawName,
            foodId: resolvedCatalog.foodId,
            foodName: resolvedCatalog.foodName,
            storedQuantity: storedQty,
            conversionId: resolvedCatalog.conversionId,
            standardUnitId: null,
            unitLabel: null,
            baseStandardQty: null,
            valid: false,
            rejectionCode: 'INVALID_QUANTITY_OR_UNIT'
          });
        }
      }

      candidatePreliminary.push({
        raw: cand,
        originalIndex: idx,
        safeTitle: sanitizeSafeTitle(cand.title),
        baseServingsStr,
        baseServingsDec,
        validSteps,
        lines,
        rejectionCodes
      });
    }

    return { candidatePreliminary, allMappedFoodIds };
  }

  private evaluateCandidateSafetyAndCoverage(params: {
    readonly prelim: {
      readonly raw: RawCandidate;
      readonly originalIndex: number;
      readonly safeTitle: string;
      readonly baseServingsStr: DecimalString | null;
      readonly baseServingsDec: ExactDecimalValue | null;
      readonly validSteps: string[] | null;
      readonly lines: ResolvedIngredientLine[];
      readonly rejectionCodes: Set<CandidateRejectionReasonCode>;
    };
    readonly context: AiContext;
    readonly checkedAt: Instant;
    readonly targetServingsDec: ExactDecimalValue;
    readonly canonicalServings: DecimalString;
    readonly orderedHardRules: readonly Id[];
    readonly ruleVersionMap: ReadonlyMap<Id, RuleVersionInfo>;
    readonly evidenceMap: ReadonlyMap<string, RuleEvidenceEntry>;
    readonly excludeFoodSet: ReadonlySet<Id>;
    readonly preferFoodSet: ReadonlySet<Id>;
    readonly lotById: ReadonlyMap<Id, LotView>;
    readonly unitsById: ReadonlyMap<Id, CatalogUnitInfo>;
  }): {
    readonly candidate: ValidatedCandidate;
    readonly rankedEntry: RankedAcceptedEntry | null;
  } {
    const {
      prelim,
      context,
      checkedAt,
      targetServingsDec,
      canonicalServings,
      orderedHardRules,
      ruleVersionMap,
      evidenceMap,
      excludeFoodSet,
      preferFoodSet,
      lotById,
      unitsById
    } = params;
    const { raw: cand, rejectionCodes, lines } = prelim;
    const mappedFoodIds: Id[] = [];

    for (const line of lines) {
      if (line.valid && line.foodId !== null) {
        mappedFoodIds.push(line.foodId);
        if (excludeFoodSet.has(line.foodId)) {
          rejectionCodes.add('EXCLUDED_FOOD');
        }
      }
    }

    // Recipe-level rule tags on FALLBACK recipes (if any): CONTAINS/INCOMPATIBLE also rejects.
    const recipeRuleVerdicts = new Map<Id, RuleEvidenceVerdict>();
    if (cand.recipeRules) {
      for (const tag of cand.recipeRules) {
        recipeRuleVerdicts.set(tag.ruleId, tag.assessment);
      }
    }

    // Hard safety gate (Decision table: ONLY 'COMPATIBLE' passes; 'CONTAINS', 'INCOMPATIBLE', 'UNKNOWN' reject)
    if (lines.length > 0 && lines.every((l) => l.valid)) {
      for (const hardRuleId of orderedHardRules) {
        const ruleMeta = ruleVersionMap.get(hardRuleId);
        if (!ruleMeta || ruleMeta.status !== 'ACTIVE' || !ruleMeta.hasEvaluator) {
          rejectionCodes.add('UNVERIFIABLE_HARD_RULE');
          continue;
        }

        const isAllergen = ruleMeta.ruleKind === 'ALLERGEN';
        const recipeLevelVerdict = recipeRuleVerdicts.get(hardRuleId);
        if (recipeLevelVerdict === 'CONTAINS' || recipeLevelVerdict === 'INCOMPATIBLE') {
          rejectionCodes.add(isAllergen ? 'HARD_ALLERGEN_VIOLATION' : 'HARD_RULE_VIOLATION');
        }

        for (const foodId of mappedFoodIds) {
          const entry = evidenceMap.get(`${foodId}::${hardRuleId}`);
          const verdict: RuleEvidenceVerdict = entry ? entry.verdict : 'UNKNOWN';

          if (verdict === 'CONTAINS' || verdict === 'INCOMPATIBLE') {
            rejectionCodes.add(
              isAllergen || verdict === 'CONTAINS'
                ? 'HARD_ALLERGEN_VIOLATION'
                : 'HARD_RULE_VIOLATION'
            );
          } else if (verdict !== 'COMPATIBLE') {
            // 'UNKNOWN' -> strictly rejected, never assumed safe
            rejectionCodes.add('MISSING_SAFETY_EVIDENCE');
          }
        }
      }
    }

    const candidateId = this.idGenerator();

    // If any structural, mapping, excluded-food, or HARD rule check failed -> REJECTED.
    if (
      rejectionCodes.size > 0 ||
      prelim.baseServingsStr === null ||
      prelim.baseServingsDec === null ||
      prelim.validSteps === null ||
      lines.length === 0
    ) {
      const persistedRejectedIngredients: ValidatedCandidateIngredientRecord[] = lines.map(
        (l) => ({
          ingredientNo: l.ingredientNo,
          rawName: l.rawName,
          foodId: l.foodId,
          quantity: l.storedQuantity,
          conversionId: l.conversionId,
          availableStandardQty: null,
          missingStandardQty: null
        })
      );

      const rejectedCandidate: ValidatedCandidate = {
        candidateId,
        sourceKind: cand.sourceKind,
        fallbackRecipeVersionId:
          cand.sourceKind === 'FALLBACK' ? cand.fallbackRecipeVersionId : null,
        title: prelim.safeTitle,
        baseServings: prelim.baseServingsStr,
        servings: canonicalServings,
        instructions: prelim.validSteps,
        validationStatus: 'REJECTED',
        rejectionCodes: [...rejectionCodes],
        safeReason: null,
        checkedAt,
        groupedIngredients: [],
        persistedIngredients: persistedRejectedIngredients,
        usesExpiringLots: false,
        minExpiringDate: null,
        softPreferenceScore: 0,
        canCookNow: false,
        coverageRatio: null
      };

      return { candidate: rejectedCandidate, rankedEntry: null };
    }

    // Soft preference score (SOFT rules + preferFoodIds)
    let softScore = 0;
    const uniqueCandidateFoods = [...new Set(mappedFoodIds)];

    for (const softRuleId of context.effectiveSoftRules) {
      const ruleMeta = ruleVersionMap.get(softRuleId);
      if (!ruleMeta || ruleMeta.status !== 'ACTIVE') {
        continue;
      }
      let allCompatible = uniqueCandidateFoods.length > 0;
      let anyIncompatible = false;

      const recipeLevel = recipeRuleVerdicts.get(softRuleId);
      if (recipeLevel === 'CONTAINS' || recipeLevel === 'INCOMPATIBLE') {
        anyIncompatible = true;
        allCompatible = false;
      }

      for (const foodId of uniqueCandidateFoods) {
        const verdict = evidenceMap.get(`${foodId}::${softRuleId}`)?.verdict ?? 'UNKNOWN';
        if (verdict === 'CONTAINS' || verdict === 'INCOMPATIBLE') {
          anyIncompatible = true;
          allCompatible = false;
        } else if (verdict !== 'COMPATIBLE') {
          allCompatible = false;
        }
      }

      if (anyIncompatible) {
        softScore -= 1;
      } else if (allCompatible) {
        softScore += 1;
      }
    }

    for (const foodId of uniqueCandidateFoods) {
      if (preferFoodSet.has(foodId)) {
        softScore += 1;
      }
    }

    // Group scaled needs by (foodId, standardUnitId) — never sum across incompatible dimensions
    const baseServingsDec = prelim.baseServingsDec;
    const groupsMap = new Map<
      string,
      {
        foodId: Id;
        standardUnitId: Id;
        foodName: string;
        unitLabel: string;
        requiredQty: ExactDecimalValue;
      }
    >();
    const orderedGroupKeys: string[] = [];
    const lineScaledNeeds: ExactDecimalValue[] = [];

    for (const line of lines) {
      const scaled = line.baseStandardQty!.mul(targetServingsDec).div(baseServingsDec);
      lineScaledNeeds.push(scaled);
      const gKey = `${line.foodId!}::${line.standardUnitId!}`;
      const existing = groupsMap.get(gKey);
      if (existing) {
        existing.requiredQty = existing.requiredQty.plus(scaled);
      } else {
        groupsMap.set(gKey, {
          foodId: line.foodId!,
          standardUnitId: line.standardUnitId!,
          foodName: line.foodName!,
          unitLabel: line.unitLabel!,
          requiredQty: scaled
        });
        orderedGroupKeys.push(gKey);
      }
    }

    // Independent FEFO allocation per candidate on cookDate via shared recipe-coverage evaluator (B1-11)
    const coverage = evaluateGroupedNeedsCoverage({
      groups: orderedGroupKeys.map((gKey) => {
        const g = groupsMap.get(gKey)!;
        return {
          foodId: g.foodId,
          standardUnitId: g.standardUnitId,
          foodName: g.foodName,
          unitLabel: g.unitLabel,
          requiredQuantity: g.requiredQty
        };
      }),
      lots: context.snapshot.lots,
      cookDate: context.cookDate,
      fefoAllocator: this.fefoAllocator
    });

    const exactAvailableByGroup = coverage.exactAvailableByKey;
    const groupedIngredients: IngredientCheck[] = [...coverage.ingredients];
    const allEnough = coverage.canCookNow;
    const coverageRatioValue = coverage.coverageRatioValue;
    const coverageRatio = coverage.coverageRatio;

    // Distribute group available/missing across persisted lines so each line satisfies
    // available_standard_qty + missing_standard_qty == scaled_need_at_checked_at.
    const remainingAvailForLines = new Map<string, ExactDecimalValue>();
    for (const [k, v] of exactAvailableByGroup.entries()) {
      remainingAvailForLines.set(k, v);
    }

    const persistedIngredients: ValidatedCandidateIngredientRecord[] = lines.map((line, i) => {
      const gKey = `${line.foodId!}::${line.standardUnitId!}`;
      const lineNeed = lineScaledNeeds[i]!;
      const remAvail = remainingAvailForLines.get(gKey) ?? new ExactDecimal(0);
      const lineAvail = Decimal.min(lineNeed, remAvail);
      const lineMissing = Decimal.max(new ExactDecimal(0), lineNeed.minus(lineAvail));
      remainingAvailForLines.set(gKey, Decimal.max(new ExactDecimal(0), remAvail.minus(lineAvail)));

      return {
        ingredientNo: line.ingredientNo,
        rawName: line.rawName,
        foodId: line.foodId,
        quantity: line.storedQuantity,
        conversionId: line.conversionId,
        availableStandardQty: formatDisplayDecimal(lineAvail),
        missingStandardQty: formatDisplayDecimal(lineMissing)
      };
    });

    // Evaluate 0-3 day Vietnam expiry utilization among lots actually allocated for cookDate
    const expiringUsageByGroup = new Map<
      string,
      { foodName: string; unitLabel: string; qty: ExactDecimalValue }
    >();
    let minExpiringDate: BusinessDate | null = null;

    for (const alloc of coverage.detailedAllocations) {
      const lot = lotById.get(alloc.lotId);
      if (!lot) {
        continue;
      }
      const daysFromToday = diffBusinessDatesDays(
        context.snapshot.businessDate,
        lot.expiryDate
      );
      if (daysFromToday >= 0 && daysFromToday <= EXPIRY_PRIORITY_MAX_DAYS) {
        const allocStd = new ExactDecimal(alloc.standardQuantity);
        if (allocStd.gt(0)) {
          if (minExpiringDate === null || lot.expiryDate < minExpiringDate) {
            minExpiringDate = lot.expiryDate;
          }
          const gKey = `${alloc.foodId}::${alloc.standardUnitId}`;
          const groupMeta = groupsMap.get(gKey);
          if (groupMeta) {
            const prev = expiringUsageByGroup.get(gKey);
            // FEFO may over-take up to 1e-6 lot unit (ROUND_UP); never show more than the recipe needs.
            if (prev) {
              prev.qty = Decimal.min(prev.qty.plus(allocStd), groupMeta.requiredQty);
            } else {
              const unit = unitsById.get(groupMeta.standardUnitId);
              expiringUsageByGroup.set(gKey, {
                foodName: groupMeta.foodName,
                unitLabel: unit?.dimensionCode.startsWith('COUNT_')
                  ? unit.name.toLocaleLowerCase('vi')
                  : groupMeta.unitLabel,
                qty: Decimal.min(allocStd, groupMeta.requiredQty)
              });
            }
          }
        }
      }
    }

    const usesExpiringLots = expiringUsageByGroup.size > 0;
    const safeReason = buildSafeCandidateReason({
      usesExpiringLots,
      expiringItems: [...expiringUsageByGroup.values()],
      canCookNow: allEnough,
      coverageRatioValue
    });

    const acceptedCandidate: ValidatedCandidate = {
      candidateId,
      sourceKind: cand.sourceKind,
      fallbackRecipeVersionId:
        cand.sourceKind === 'FALLBACK' ? cand.fallbackRecipeVersionId : null,
      title: prelim.safeTitle,
      baseServings: prelim.baseServingsStr,
      servings: canonicalServings,
      instructions: prelim.validSteps,
      validationStatus: 'ACCEPTED',
      rejectionCodes: [],
      safeReason,
      checkedAt,
      groupedIngredients,
      persistedIngredients,
      usesExpiringLots,
      minExpiringDate,
      softPreferenceScore: softScore,
      canCookNow: allEnough,
      coverageRatio
    };

    return {
      candidate: acceptedCandidate,
      rankedEntry: {
        candidate: acceptedCandidate,
        coverageRatioValue,
        originalIndex: prelim.originalIndex
      }
    };
  }

  /**
   * Deterministic SQ-11 candidate ranking:
   * (a) If prioritizeExpiry: usesExpiringLots DESC, minExpiringDate ASC
   * (b) softPreferenceScore DESC -> (c) canCookNow DESC -> (d) coverageRatioValue DESC -> (e) originalIndex ASC
   */
  private rankAcceptedCandidates(
    rankedAccepted: RankedAcceptedEntry[],
    prioritizeExpiry: boolean
  ): void {
    rankedAccepted.sort((a, b) => {
      if (prioritizeExpiry) {
        if (a.candidate.usesExpiringLots !== b.candidate.usesExpiringLots) {
          return a.candidate.usesExpiringLots ? -1 : 1;
        }
        if (
          a.candidate.usesExpiringLots &&
          b.candidate.usesExpiringLots &&
          a.candidate.minExpiringDate !== null &&
          b.candidate.minExpiringDate !== null &&
          a.candidate.minExpiringDate !== b.candidate.minExpiringDate
        ) {
          return a.candidate.minExpiringDate < b.candidate.minExpiringDate ? -1 : 1;
        }
      }

      if (a.candidate.softPreferenceScore !== b.candidate.softPreferenceScore) {
        return b.candidate.softPreferenceScore - a.candidate.softPreferenceScore;
      }

      if (a.candidate.canCookNow !== b.candidate.canCookNow) {
        return a.candidate.canCookNow ? -1 : 1;
      }

      const ratioCmp = b.coverageRatioValue.comparedTo(a.coverageRatioValue);
      if (ratioCmp !== 0) {
        return ratioCmp;
      }

      return a.originalIndex - b.originalIndex;
    });
  }
}

function buildSafeCandidateReason(params: {
  readonly usesExpiringLots: boolean;
  readonly expiringItems: ReadonlyArray<{
    readonly foodName: string;
    readonly unitLabel: string;
    readonly qty: ExactDecimalValue;
  }>;
  readonly canCookNow: boolean;
  readonly coverageRatioValue: ExactDecimalValue;
}): string {
  if (params.usesExpiringLots && params.expiringItems.length > 0) {
    const parts = params.expiringItems.map(
      (item) =>
        `${formatDisplayDecimal(item.qty)} ${item.unitLabel} ${item.foodName.toLowerCase()}`
    );
    const full = `Dùng ${parts.join(', ')} sắp hết hạn`;
    return full.length <= MAX_TITLE_CHAR_LENGTH
      ? full
      : `${full.slice(0, MAX_TITLE_CHAR_LENGTH - 1).trimEnd()}…`;
  }

  if (params.canCookNow) {
    return 'Đủ nguyên liệu khả dụng trong kho';
  }
  if (params.coverageRatioValue.gt(0)) {
    return 'Tận dụng nguyên liệu sẵn có trong kho';
  }
  return 'Phù hợp ràng buộc đã chọn';
}
