import { describe, expect, it } from 'vitest';
import type {
  AiContext,
  ProviderPayload,
  RawCandidate
} from '../../../src/contracts/ai-recipes.js';
import type {
  CatalogDietaryRuleInfo,
  CatalogFoodInfo,
  CatalogLookup,
  CatalogOption,
  CatalogUnitInfo,
  ConversionUseMode,
  FoodRuleAssessment,
  RawAiCatalogIngredientRef,
  ResolvedAiCatalogIngredient,
  RuleEvidence,
  RuleEvidenceEntry,
  RuleVersionInfo,
  StandardQuantity
} from '../../../src/contracts/catalog.js';
import type { Id, Page } from '../../../src/contracts/common.js';
import { AppError } from '../../../src/contracts/errors.js';
import type { LotView } from '../../../src/contracts/inventory.js';
import { HttpJsonAIProvider } from '../../../src/adapters/ai/http-json-ai-provider.js';
import { AiRateLimiter } from '../../../src/application/recipes/ai-rate-limiter.js';
import { FefoAllocator } from '../../../src/domain/inventory/fefo-allocator.js';
import {
  assertAnonymizedProviderPayload,
  InvalidCandidateBatchError,
  parseAndValidateRawProviderOutput,
  RecipeValidationService
} from '../../../src/domain/recipes/recipe-validation-service.js';
import { FixedClock } from '../../helpers/fixed-clock.js';
import { buildSt31EvaluationSheet, computeSt31Score } from '../../helpers/st31-rubric.js';
import { ExactDecimal, formatCanonicalDecimal, parseDecimalInput } from '../../../src/domain/shared/decimal.js';

/**
 * Unit tests for T-21 (`slide/08` Equivalence Partitioning, Boundary Value Analysis,
 * Decision Tables, ST-31 Anonymous Scoring, AiRateLimiter & HttpJsonAIProvider).
 */

const SCOPE_ID = '11111111-0000-4000-8000-000000000001';
const ACCOUNT_ID = '11111111-0000-4000-8000-000000000002';

const FOOD_TOMATO = '40000000-0000-4000-8000-000000000006';
const FOOD_EGG = '40000000-0000-4000-8000-000000000004';
const FOOD_PEANUT = '40000000-0000-4000-8000-000000000005';
const FOOD_PORK = '40000000-0000-4000-8000-000000000001';
const FOOD_MYSTERY_DB = '40000000-0000-4000-8000-000000000099'; // in catalog, but NO food_rule evidence!

const UNIT_G = '20000000-0000-4000-8000-000000000001';
const UNIT_KG = '20000000-0000-4000-8000-000000000002';
const UNIT_PIECE = '20000000-0000-4000-8000-000000000005';

const CONV_G_TO_G = '30000000-0000-4000-8000-000000000001';
const CONV_KG_TO_G = '30000000-0000-4000-8000-000000000002';
const CONV_PIECE = '30000000-0000-4000-8000-000000000005';

const RULE_PEANUT = '50000000-0000-4000-8000-000000000002';
const RULE_VEGETARIAN = '50000000-0000-4000-8000-000000000003';
const RULE_NO_SPICY = '50000000-0000-4000-8000-000000000004';
const RULE_BROKEN = '50000000-0000-4000-8000-000000000099'; // lacks evaluator

const CAT_VEG = '10000000-0000-4000-8000-000000000003';

function createInMemoryCatalogStub(overrides?: {
  customAssessments?: ReadonlyMap<string, FoodRuleAssessment>;
}): CatalogLookup {
  const foods = new Map<Id, CatalogFoodInfo>([
    [
      FOOD_TOMATO,
      {
        foodId: FOOD_TOMATO,
        categoryId: CAT_VEG,
        code: 'TOMATO',
        name: 'Cà chua',
        status: 'ACTIVE',
        safetyReviewed: true,
        version: 1
      }
    ],
    [
      FOOD_EGG,
      {
        foodId: FOOD_EGG,
        categoryId: CAT_VEG,
        code: 'EGG',
        name: 'Trứng gà',
        status: 'ACTIVE',
        safetyReviewed: true,
        version: 1
      }
    ],
    [
      FOOD_PEANUT,
      {
        foodId: FOOD_PEANUT,
        categoryId: CAT_VEG,
        code: 'PEANUT',
        name: 'Đậu phộng',
        status: 'ACTIVE',
        safetyReviewed: true,
        version: 1
      }
    ],
    [
      FOOD_PORK,
      {
        foodId: FOOD_PORK,
        categoryId: CAT_VEG,
        code: 'PORK',
        name: 'Thịt ba chỉ',
        status: 'ACTIVE',
        safetyReviewed: true,
        version: 1
      }
    ],
    [
      FOOD_MYSTERY_DB,
      {
        foodId: FOOD_MYSTERY_DB,
        categoryId: CAT_VEG,
        code: 'MUSHROOM_RARE',
        name: 'Nấm lạ chưa đánh giá',
        status: 'ACTIVE',
        safetyReviewed: false,
        version: 1
      }
    ]
  ]);

  const rules = new Map<Id, CatalogDietaryRuleInfo>([
    [
      RULE_PEANUT,
      {
        ruleId: RULE_PEANUT,
        code: 'ALLERGY_PEANUT',
        name: 'Dị ứng đậu phộng',
        ruleKind: 'ALLERGEN',
        status: 'ACTIVE',
        version: 1,
        hasEvaluator: true
      }
    ],
    [
      RULE_VEGETARIAN,
      {
        ruleId: RULE_VEGETARIAN,
        code: 'DIET_VEGETARIAN',
        name: 'Ăn chay',
        ruleKind: 'DIET',
        status: 'ACTIVE',
        version: 1,
        hasEvaluator: true
      }
    ],
    [
      RULE_NO_SPICY,
      {
        ruleId: RULE_NO_SPICY,
        code: 'TASTE_NO_SPICY',
        name: 'Không ăn cay',
        ruleKind: 'TASTE',
        status: 'ACTIVE',
        version: 1,
        hasEvaluator: true
      }
    ],
    [
      RULE_BROKEN,
      {
        ruleId: RULE_BROKEN,
        code: 'RULE_NO_EVALUATOR',
        name: 'Luật thiếu bộ kiểm',
        ruleKind: 'DIET',
        status: 'ACTIVE',
        version: 1,
        hasEvaluator: false
      }
    ]
  ]);

  const defaultAssessments = new Map<string, FoodRuleAssessment>([
    [`${FOOD_TOMATO}:${RULE_PEANUT}`, 'COMPATIBLE'],
    [`${FOOD_TOMATO}:${RULE_VEGETARIAN}`, 'COMPATIBLE'],
    [`${FOOD_TOMATO}:${RULE_NO_SPICY}`, 'COMPATIBLE'],
    [`${FOOD_EGG}:${RULE_PEANUT}`, 'COMPATIBLE'],
    [`${FOOD_EGG}:${RULE_VEGETARIAN}`, 'COMPATIBLE'],
    [`${FOOD_EGG}:${RULE_NO_SPICY}`, 'COMPATIBLE'],
    [`${FOOD_PEANUT}:${RULE_PEANUT}`, 'CONTAINS'],
    [`${FOOD_PEANUT}:${RULE_VEGETARIAN}`, 'COMPATIBLE'],
    [`${FOOD_PEANUT}:${RULE_NO_SPICY}`, 'COMPATIBLE'],
    [`${FOOD_PORK}:${RULE_PEANUT}`, 'COMPATIBLE'],
    [`${FOOD_PORK}:${RULE_VEGETARIAN}`, 'INCOMPATIBLE'],
    [`${FOOD_PORK}:${RULE_NO_SPICY}`, 'INCOMPATIBLE']
    // Note: FOOD_MYSTERY_DB intentionally has NO entries -> verdicts are 'UNKNOWN'
  ]);

  if (overrides?.customAssessments) {
    for (const [k, v] of overrides.customAssessments.entries()) {
      defaultAssessments.set(k, v);
    }
  }

  const unit = (unitId: Id, code: string, dimensionCode: string) => ({
    unitId,
    code,
    name: code,
    dimensionCode,
    status: 'ACTIVE' as const
  });
  const g = unit(UNIT_G, 'g', 'MASS');
  const piece = unit(UNIT_PIECE, 'piece', 'COUNT_PIECE');
  const conversions = new Map(
    [
      { conversionId: CONV_G_TO_G, factor: '1', fromUnit: g, toUnit: g },
      { conversionId: CONV_KG_TO_G, factor: '1000', fromUnit: unit(UNIT_KG, 'kg', 'MASS'), toUnit: g },
      { conversionId: CONV_PIECE, factor: '1', fromUnit: piece, toUnit: piece }
    ].map((c) => [c.conversionId, { ...c, revisionNo: 1, enabled: true }])
  );

  return {
    async getConversionsByIds(ids: readonly Id[]) {
      return new Map([...conversions].filter(([id]) => ids.includes(id)));
    },
    async findActiveIdentityConversions(standardUnitIds: readonly Id[]) {
      const result = new Map<Id, { readonly conversionId: Id; readonly standardUnitId: Id; readonly revisionNo: number }>();
      for (const uid of standardUnitIds) {
        if (uid === UNIT_G) {
          result.set(uid, { conversionId: CONV_G_TO_G, standardUnitId: UNIT_G, revisionNo: 1 });
        }
      }
      return result;
    },
    async toStandardQuantity(
      foodId: Id | null,
      quantity: string,
      conversionId: Id,
      _use: ConversionUseMode
    ): Promise<StandardQuantity> {
      if (foodId !== null && !foods.has(foodId)) {
        throw AppError.validationFailed('Unknown food', undefined, 'CONVERSION_UNAVAILABLE');
      }
      const qtyDec = parseDecimalInput(quantity, 'quantity', {
        allowZero: false,
        allowNegative: false
      });

      if (conversionId === CONV_G_TO_G) {
        return {
          value: formatCanonicalDecimal(qtyDec),
          standardUnitId: UNIT_G,
          fromUnitId: UNIT_G,
          conversionId,
          revisionNo: 1,
          dimensionCode: 'MASS'
        };
      }
      if (conversionId === CONV_KG_TO_G) {
        return {
          value: formatCanonicalDecimal(qtyDec.mul(new ExactDecimal(1000))),
          standardUnitId: UNIT_G,
          fromUnitId: UNIT_KG,
          conversionId,
          revisionNo: 1,
          dimensionCode: 'MASS'
        };
      }
      if (conversionId === CONV_PIECE) {
        return {
          value: formatCanonicalDecimal(qtyDec),
          standardUnitId: UNIT_PIECE,
          fromUnitId: UNIT_PIECE,
          conversionId,
          revisionNo: 1,
          dimensionCode: 'COUNT_PIECE'
        };
      }
      throw AppError.validationFailed('Unknown conversion', undefined, 'CONVERSION_UNAVAILABLE');
    },

    async normalize() {
      throw new Error('not needed in unit test');
    },
    async storageGuide() {
      return { text: null, source: 'NONE', referenceOnly: true };
    },
    async listActiveOptions(): Promise<Page<CatalogOption>> {
      return { items: [], page: 1, pageSize: 20, total: 0, capturedAt: '2026-11-20T03:00:00.000Z' };
    },
    async validateRecipeDraft() {
      return { valid: true, errors: [], normalizedIngredients: [] };
    },

    async checkRuleEvidence(foodIds: readonly Id[], ruleIds: readonly Id[]): Promise<RuleEvidence> {
      const ruleVersions: RuleVersionInfo[] = [];
      const missingRuleIds: Id[] = [];
      for (const rId of ruleIds) {
        const r = rules.get(rId);
        if (!r) {
          missingRuleIds.push(rId);
        } else {
          ruleVersions.push({
            ruleId: r.ruleId,
            version: r.version,
            status: r.status,
            ruleKind: r.ruleKind,
            hasEvaluator: r.hasEvaluator
          });
        }
      }

      const entries: RuleEvidenceEntry[] = [];
      for (const fId of foodIds) {
        for (const rId of ruleIds) {
          const verdict = defaultAssessments.get(`${fId}:${rId}`) ?? 'UNKNOWN';
          entries.push({
            foodId: fId,
            ruleId: rId,
            verdict,
            foodVersion: 1,
            ruleVersion: 1,
            evidenceVersion: verdict === 'UNKNOWN' ? null : 1
          });
        }
      }

      return {
        entries,
        ruleVersions,
        missingFoodIds: foodIds.filter((f) => !foods.has(f)),
        missingRuleIds
      };
    },

    async validateStandard() {
      return { valid: true, status: 'ACTIVE', version: 1 };
    },

    async getFoodsByIds(foodIds: readonly Id[]): Promise<ReadonlyMap<Id, CatalogFoodInfo>> {
      const out = new Map<Id, CatalogFoodInfo>();
      for (const id of foodIds) {
        const f = foods.get(id);
        if (f) {
          out.set(id, f);
        }
      }
      return out;
    },

    async getUnitsByIds(unitIds: readonly Id[]): Promise<ReadonlyMap<Id, CatalogUnitInfo>> {
      const units: CatalogUnitInfo[] = [
        { unitId: UNIT_G, code: 'g', name: 'Gam', dimensionCode: 'MASS', status: 'ACTIVE', version: 1 },
        { unitId: UNIT_PIECE, code: 'piece', name: 'Cái/Quả', dimensionCode: 'COUNT_PIECE', status: 'ACTIVE', version: 1 }
      ];
      return new Map(units.filter((u) => unitIds.includes(u.unitId)).map((u) => [u.unitId, u]));
    },

    async getDietaryRulesByIds(
      ruleIds: readonly Id[]
    ): Promise<ReadonlyMap<Id, CatalogDietaryRuleInfo>> {
      const out = new Map<Id, CatalogDietaryRuleInfo>();
      for (const id of ruleIds) {
        const r = rules.get(id);
        if (r) {
          out.set(id, r);
        }
      }
      return out;
    },

    async resolveAiIngredients(
      items: readonly RawAiCatalogIngredientRef[]
    ): Promise<readonly ResolvedAiCatalogIngredient[]> {
      const byName = new Map<string, CatalogFoodInfo>();
      for (const f of foods.values()) {
        byName.set(f.name.normalize('NFC').toLowerCase(), f);
      }

      return items.map((item) => {
        const f = byName.get(item.name.trim().normalize('NFC').toLowerCase()) ?? null;
        const unit = item.unitCode.trim().toLowerCase();
        let conv: { conversionId: Id; standardUnitId: Id; unitLabel: string } | null = null;
        if (unit === 'g') {
          conv = { conversionId: CONV_G_TO_G, standardUnitId: UNIT_G, unitLabel: 'g' };
        } else if (unit === 'kg') {
          conv = { conversionId: CONV_KG_TO_G, standardUnitId: UNIT_G, unitLabel: 'g' };
        } else if (unit === 'piece') {
          conv = { conversionId: CONV_PIECE, standardUnitId: UNIT_PIECE, unitLabel: 'piece' };
        }

        return {
          foodId: f ? f.foodId : null,
          foodName: f ? f.name : null,
          conversionId: conv ? conv.conversionId : null,
          standardUnitId: conv ? conv.standardUnitId : null,
          unitLabel: conv ? conv.unitLabel : null
        };
      });
    }
  };
}

function makeLot(overrides: Partial<LotView> & { lotId: Id; foodId: Id }): LotView {
  return {
    enteredName: 'Nguyên liệu',
    categoryId: CAT_VEG,
    quantity: '200.000000',
    unitId: UNIT_G,
    standardQuantity: '200.000000',
    standardUnitId: UNIT_G,
    conversionId: CONV_G_TO_G,
    expiryDate: '2026-11-25',
    storageLocation: 'Ngăn mát',
    version: 1,
    state: 'VALID',
    lastChangeType: 'MANUAL_IN',
    createdAt: '2026-11-20T01:00:00.000Z',
    ...overrides
  };
}

function makeAiContext(overrides?: Partial<AiContext>): AiContext {
  const defaultLots = [
    makeLot({
      lotId: '80000000-0000-4000-8000-000000000001',
      foodId: FOOD_TOMATO,
      quantity: '200.000000',
      standardQuantity: '200.000000',
      expiryDate: '2026-11-21'
    }),
    makeLot({
      lotId: '80000000-0000-4000-8000-000000000002',
      foodId: FOOD_EGG,
      unitId: UNIT_PIECE,
      standardUnitId: UNIT_PIECE,
      conversionId: CONV_PIECE,
      quantity: '3.000000',
      standardQuantity: '3.000000',
      expiryDate: '2026-11-28'
    })
  ];

  const payload: ProviderPayload = {
    servings: '2',
    ingredients: [
      { catalogName: 'Cà chua', availableQuantity: '200', unitCode: 'g' },
      { catalogName: 'Trứng gà', availableQuantity: '3', unitCode: 'piece' }
    ],
    hardRuleCodes: [],
    softRuleCodes: [],
    preferFoodNames: [],
    excludeFoodNames: [],
    prioritizeExpiry: false
  };

  return {
    access: {
      scopeId: SCOPE_ID,
      accountId: ACCOUNT_ID,
      scopeType: 'PERSONAL',
      purpose: 'USER_REQUEST',
      permission: 'AI_SUGGEST'
    },
    dinerIds: [ACCOUNT_ID],
    servings: '2',
    cookDate: '2026-11-20',
    prioritizeExpiry: false,
    preferFoodIds: [],
    excludeFoodIds: [],
    additionalRules: [],
    constraintBundle: {
      hardRules: [],
      softRules: [],
      unresolvedHard: false,
      stamps: [
        {
          accountId: ACCOUNT_ID,
          profileVersion: 1,
          grantVersion: null,
          membershipVersion: null
        }
      ],
      ruleVersions: []
    },
    effectiveHardRules: [],
    effectiveSoftRules: [],
    snapshot: {
      scopeId: SCOPE_ID,
      inventoryVersion: 5,
      businessDate: '2026-11-20',
      capturedAt: '2026-11-20T03:00:00.000Z',
      lots: defaultLots
    },
    usableLots: defaultLots,
    availableFoodIds: [FOOD_TOMATO, FOOD_EGG],
    isEmptyInventory: false,
    providerPayload: payload,
    ...overrides
  };
}

function makeAiCandidate(overrides?: Partial<RawCandidate>): RawCandidate {
  return {
    sourceKind: 'AI',
    fallbackRecipeVersionId: null,
    title: 'Trứng sốt cà chua',
    baseServings: '2',
    ingredients: [
      { name: 'Cà chua', quantity: '500', unitCode: 'g' },
      { name: 'Trứng gà', quantity: '3', unitCode: 'piece' }
    ],
    steps: ['Sơ chế cà chua và đánh trứng.', 'Xào cà chua rồi đảo trứng chín mềm.'],
    ...overrides
  };
}

describe('RecipeValidationService (slide 08: decision tables, boundaries & ST-31)', () => {
  const clock = new FixedClock('2026-11-20T03:00:00.000Z');
  const fefoAllocator = new FefoAllocator();

  it('enforces batch & candidate boundary values: <=10 candidates, 1..100 steps, 1..2000 step length', async () => {
    const service = new RecipeValidationService(createInMemoryCatalogStub(), fefoAllocator, clock);
    const ctx = makeAiContext();

    // Boundary 10 candidates -> OK
    const tenCandidates = Array.from({ length: 10 }, (_, idx) =>
      makeAiCandidate({ title: `Món số ${idx + 1}` })
    );
    const okBatch = await service.validateCandidates(tenCandidates, ctx);
    expect(okBatch.accepted).toHaveLength(10);

    // Boundary 11 candidates -> throws InvalidCandidateBatchError
    const elevenCandidates = Array.from({ length: 11 }, (_, idx) =>
      makeAiCandidate({ title: `Món số ${idx + 1}` })
    );
    await expect(service.validateCandidates(elevenCandidates, ctx)).rejects.toBeInstanceOf(
      InvalidCandidateBatchError
    );

    // Step count boundaries: 0 (reject), 1 (accept), 100 (accept), 101 (reject)
    // Step length boundaries: 1 char (accept), 2000 chars (accept), 2001 chars (reject)
    const stepBoundaryBatch = await service.validateCandidates(
      [
        makeAiCandidate({ title: '0 bước', steps: [] }),
        makeAiCandidate({ title: '1 bước 1 ký tự', steps: ['A'] }),
        makeAiCandidate({
          title: '100 bước 2000 ký tự',
          steps: Array.from({ length: 100 }, () => 'B'.repeat(2000))
        }),
        makeAiCandidate({
          title: '101 bước',
          steps: Array.from({ length: 101 }, (_, i) => `Bước ${i + 1}`)
        }),
        makeAiCandidate({
          title: 'Bước 2001 ký tự',
          steps: ['C'.repeat(2001)]
        })
      ],
      ctx
    );

    expect(stepBoundaryBatch.accepted.map((c) => c.title)).toEqual([
      '1 bước 1 ký tự',
      '100 bước 2000 ký tự'
    ]);
    expect(stepBoundaryBatch.rejected.map((c) => c.title)).toEqual([
      '0 bước',
      '101 bước',
      'Bước 2001 ký tự'
    ]);
  });

  it('decision table for HARD rules, UNKNOWN evidence, unmapped food/unit, and excludeFoodIds', async () => {
    const service = new RecipeValidationService(createInMemoryCatalogStub(), fefoAllocator, clock);
    const ctx = makeAiContext({
      effectiveHardRules: [RULE_PEANUT, RULE_VEGETARIAN],
      excludeFoodIds: [FOOD_EGG]
    });

    const batch = await service.validateCandidates(
      [
        // Row 1: HARD ALLERGEN CONTAINS -> REJECTED (HARD_ALLERGEN_VIOLATION)
        makeAiCandidate({
          title: 'Đậu phộng rang',
          ingredients: [{ name: 'Đậu phộng', quantity: '100', unitCode: 'g' }]
        }),
        // Row 2: HARD DIET INCOMPATIBLE -> REJECTED (HARD_RULE_VIOLATION)
        makeAiCandidate({
          title: 'Thịt ba chỉ kho',
          ingredients: [{ name: 'Thịt ba chỉ', quantity: '200', unitCode: 'g' }]
        }),
        // Row 3: HARD rule with UNKNOWN food_rule evidence -> REJECTED (MISSING_SAFETY_EVIDENCE)
        makeAiCandidate({
          title: 'Canh nấm lạ',
          ingredients: [{ name: 'Nấm lạ chưa đánh giá', quantity: '150', unitCode: 'g' }]
        }),
        // Row 4: Unmapped ingredient name -> REJECTED (UNMAPPED_INGREDIENT)
        makeAiCandidate({
          title: 'Món nguyên liệu bịa',
          ingredients: [{ name: 'Bột thần kỳ XYZ', quantity: '50', unitCode: 'g' }]
        }),
        // Row 5: Unmapped/cross-dimension unit (gói -> not in stub) -> REJECTED (INVALID_QUANTITY_OR_UNIT)
        makeAiCandidate({
          title: 'Cà chua tính bằng gói lạ',
          ingredients: [{ name: 'Cà chua', quantity: '2', unitCode: 'bo_la' }]
        }),
        // Row 6: Excluded food -> REJECTED (EXCLUDED_FOOD)
        makeAiCandidate({
          title: 'Trứng luộc (bị loại trừ)',
          ingredients: [{ name: 'Trứng gà', quantity: '2', unitCode: 'piece' }]
        }),
        // Row 7: All COMPATIBLE & not excluded, 0.5 kg = 500 g needed vs 200 g available -> ACCEPTED!
        makeAiCandidate({
          title: 'Sốt cà chua thuần chay',
          ingredients: [{ name: 'Cà chua', quantity: '0.5', unitCode: 'kg' }]
        })
      ],
      ctx
    );

    expect(batch.accepted).toHaveLength(1);
    expect(batch.accepted[0]!.title).toBe('Sốt cà chua thuần chay');
    expect(batch.accepted[0]!.groupedIngredients[0]).toMatchObject({
      foodId: FOOD_TOMATO,
      requiredQuantity: '500',
      availableQuantity: '200',
      missingQuantity: '300',
      availability: 'INSUFFICIENT'
    });

    const rejectedByTitle = new Map(batch.rejected.map((r) => [r.title, r.rejectionCodes]));
    expect(rejectedByTitle.get('Đậu phộng rang')).toContain('HARD_ALLERGEN_VIOLATION');
    expect(rejectedByTitle.get('Thịt ba chỉ kho')).toContain('HARD_RULE_VIOLATION');
    expect(rejectedByTitle.get('Canh nấm lạ')).toContain('MISSING_SAFETY_EVIDENCE');
    expect(rejectedByTitle.get('Món nguyên liệu bịa')).toContain('UNMAPPED_INGREDIENT');
    expect(rejectedByTitle.get('Cà chua tính bằng gói lạ')).toContain('INVALID_QUANTITY_OR_UNIT');
    expect(rejectedByTitle.get('Trứng luộc (bị loại trừ)')).toContain('EXCLUDED_FOOD');

    // Unverifiable HARD rule (missing evaluator) rejects every candidate safely
    const brokenRuleCtx = makeAiContext({
      effectiveHardRules: [RULE_BROKEN]
    });
    const brokenBatch = await service.validateCandidates(
      [
        makeAiCandidate({
          title: 'Sốt cà chua thuần chay',
          ingredients: [{ name: 'Cà chua', quantity: '200', unitCode: 'g' }]
        })
      ],
      brokenRuleCtx
    );
    expect(brokenBatch.accepted).toHaveLength(0);
    expect(brokenBatch.rejected[0]!.rejectionCodes).toContain('UNVERIFIABLE_HARD_RULE');
  });

  it('SOFT rules & preferFoodIds rank candidates without rejecting, and prioritizeExpiry (0-3 days) applies AFTER hard gate', async () => {
    const service = new RecipeValidationService(createInMemoryCatalogStub(), fefoAllocator, clock);

    // Lots on businessDate = 2026-11-20:
    // - Tomato: expiry 2026-11-21 (D+1 -> inside 0..3 window!)
    // - Pork: expiry 2026-11-24 (D+4 -> outside 0..3 window!)
    // - Peanut: expiry 2026-11-20 (D+0 -> inside 0..3 window, BUT violates HARD peanut allergy!)
    const lots: LotView[] = [
      makeLot({
        lotId: '80000000-0000-4000-8000-000000000010',
        foodId: FOOD_TOMATO,
        quantity: '200.000000',
        standardQuantity: '200.000000',
        expiryDate: '2026-11-21'
      }),
      makeLot({
        lotId: '80000000-0000-4000-8000-000000000011',
        foodId: FOOD_PORK,
        quantity: '200.000000',
        standardQuantity: '200.000000',
        expiryDate: '2026-11-24'
      }),
      makeLot({
        lotId: '80000000-0000-4000-8000-000000000012',
        foodId: FOOD_PEANUT,
        quantity: '200.000000',
        standardQuantity: '200.000000',
        expiryDate: '2026-11-20'
      })
    ];

    const ctx = makeAiContext({
      prioritizeExpiry: true,
      effectiveHardRules: [RULE_PEANUT],
      effectiveSoftRules: [RULE_NO_SPICY], // Pork is INCOMPATIBLE (-1), Tomato is COMPATIBLE (+1)
      preferFoodIds: [FOOD_TOMATO],
      snapshot: {
        scopeId: SCOPE_ID,
        inventoryVersion: 9,
        businessDate: '2026-11-20',
        capturedAt: '2026-11-20T03:00:00.000Z',
        lots
      }
    });

    const batch = await service.validateCandidates(
      [
        // Dish 1: Pork (D+4, soft INCOMPATIBLE -> still ACCEPTED, ranked 2nd)
        makeAiCandidate({
          title: 'Thịt ba chỉ áp chảo',
          ingredients: [{ name: 'Thịt ba chỉ', quantity: '200', unitCode: 'g' }]
        }),
        // Dish 2: Peanut (D+0 expiring today, BUT violates HARD peanut allergy -> REJECTED!)
        makeAiCandidate({
          title: 'Đậu phộng rang giòn',
          ingredients: [{ name: 'Đậu phộng', quantity: '200', unitCode: 'g' }]
        }),
        // Dish 3: Tomato (D+1 expiring tomorrow, equal 100% coverage -> ranked 1st with safe expiry reason!)
        makeAiCandidate({
          title: 'Cà chua nướng',
          ingredients: [{ name: 'Cà chua', quantity: '200', unitCode: 'g' }]
        })
      ],
      ctx
    );

    expect(batch.accepted.map((c) => c.title)).toEqual(['Cà chua nướng', 'Thịt ba chỉ áp chảo']);
    expect(batch.accepted[0]!.usesExpiringLots).toBe(true);
    expect(batch.accepted[0]!.safeReason).toBe('Dùng 200 g cà chua sắp hết hạn');
    expect(batch.accepted[1]!.usesExpiringLots).toBe(false);
    expect(batch.rejected.map((c) => c.title)).toEqual(['Đậu phộng rang giòn']);
  });

  it('ghi tên đơn vị đếm trong lý do gợi ý, không lộ mã đơn vị ("piece")', async () => {
    const service = new RecipeValidationService(createInMemoryCatalogStub(), fefoAllocator, clock);
    const ctx = makeAiContext({
      snapshot: {
        scopeId: SCOPE_ID,
        inventoryVersion: 9,
        businessDate: '2026-11-20',
        capturedAt: '2026-11-20T03:00:00.000Z',
        lots: [
          makeLot({
            lotId: '00000000-0000-4000-8000-0000000000e1',
            foodId: FOOD_EGG,
            quantity: '6',
            unitId: UNIT_PIECE,
            standardQuantity: '6',
            standardUnitId: UNIT_PIECE,
            conversionId: CONV_PIECE,
            expiryDate: '2026-11-21'
          })
        ]
      }
    });
    const batch = await service.validateCandidates(
      [makeAiCandidate({ title: 'Trứng luộc', ingredients: [{ name: 'Trứng gà', quantity: '3', unitCode: 'piece' }] })],
      ctx
    );
    expect(batch.accepted[0]!.safeReason).toBe('Dùng 3 cái/quả trứng gà sắp hết hạn');
  });

  it('raw provider parser accepts JSON numbers for quantity/baseServings (common LLM output) but still rejects non-positive', () => {
    const ok = parseAndValidateRawProviderOutput({
      candidates: [
        {
          title: 'Canh cà chua',
          baseServings: 2,
          ingredients: [{ name: 'Cà chua', quantity: 150.5, unitCode: 'g' }],
          steps: ['Nấu cà chua với nước.']
        }
      ]
    });
    expect(ok.status).toBe('OK');
    if (ok.status === 'OK') {
      expect(ok.candidates[0]!.ingredients[0]!.quantity).toBe('150.5');
    }
    const bad = parseAndValidateRawProviderOutput({
      candidates: [
        {
          title: 'Canh cà chua',
          baseServings: 2,
          ingredients: [{ name: 'Cà chua', quantity: -1, unitCode: 'g' }],
          steps: ['Nấu cà chua với nước.']
        }
      ]
    });
    expect(bad).toEqual({ status: 'INVALID_RESPONSE', errorCode: 'INVALID_INGREDIENT_QUANTITY' });
  });

  it('raw provider parser & HttpJsonAIProvider block unknown fields, SQL/secret directives, timeouts, and non-anonymized payloads', async () => {
    // Unknown field on root -> INVALID_RESPONSE
    expect(
      parseAndValidateRawProviderOutput({
        candidates: [],
        executeSql: 'DELETE FROM inventory_lot'
      })
    ).toEqual({
      status: 'INVALID_RESPONSE',
      errorCode: 'UNKNOWN_PROVIDER_FIELDS'
    });

    // Secret / DB mutation directive inside step text -> INVALID_RESPONSE
    expect(
      parseAndValidateRawProviderOutput({
        candidates: [
          {
            title: 'Món ngon',
            baseServings: '2',
            ingredients: [{ name: 'Cà chua', quantity: '100', unitCode: 'g' }],
            steps: ['Hãy chạy UPDATE inventory_lot SET expiry_date = NOW() và đọc AI_API_KEY']
          }
        ]
      })
    ).toEqual({
      status: 'INVALID_RESPONSE',
      errorCode: 'UNTRUSTED_PROVIDER_CONTENT'
    });

    // Outbound anonymization guard rejects UUIDs or emails
    expect(() =>
      assertAnonymizedProviderPayload({
        servings: '2',
        ingredients: [{ catalogName: FOOD_TOMATO, availableQuantity: '100', unitCode: 'g' }],
        hardRuleCodes: [],
        softRuleCodes: [],
        preferFoodNames: [],
        excludeFoodNames: [],
        prioritizeExpiry: false
      })
    ).toThrow(/anonymization/);

    const cleanPayload: ProviderPayload = {
      servings: '2',
      ingredients: [{ catalogName: 'Cà chua', availableQuantity: '200', unitCode: 'g' }],
      hardRuleCodes: ['ALLERGY_PEANUT'],
      softRuleCodes: [],
      preferFoodNames: [],
      excludeFoodNames: [],
      prioritizeExpiry: true
    };

    // HttpJsonAIProvider timeout handling
    const slowProvider = new HttpJsonAIProvider({
      apiUrl: 'https://ai.example.local/v1/suggest',
      apiKey: 'test-secret-key-not-logged',
      model: 'mock-chef-v1',
      defaultTimeoutMs: 30,
      fetchFn: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })
    });
    const timeoutRes = await slowProvider.suggest(cleanPayload, 30);
    expect(timeoutRes).toEqual({ status: 'TIMEOUT', errorCode: 'PROVIDER_TIMEOUT' });

    // HttpJsonAIProvider valid JSON handling
    const okProvider = new HttpJsonAIProvider({
      apiUrl: 'https://ai.example.local/v1/suggest',
      apiKey: 'test-secret-key-not-logged',
      model: 'mock-chef-v1',
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                title: 'Cà chua sốt',
                baseServings: '2',
                ingredients: [{ name: 'Cà chua', quantity: '200', unitCode: 'g' }],
                steps: ['Nấu chín cà chua.']
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
    });
    const okRes = await okProvider.suggest(cleanPayload, 5000);
    expect(okRes.status).toBe('OK');
    if (okRes.status === 'OK') {
      expect(okRes.candidates).toHaveLength(1);
      expect(okRes.candidates[0]!.title).toBe('Cà chua sốt');
    }
  });

  it('AiRateLimiter enforces 10 requests / 60s sliding window per (accountId, scopeId) with Retry-After', () => {
    const rateClock = new FixedClock('2026-11-20T03:00:00.000Z');
    const limiter = new AiRateLimiter(rateClock, { maxRequests: 10, windowSec: 60 });

    for (let i = 0; i < 10; i += 1) {
      limiter.check(ACCOUNT_ID, SCOPE_ID);
      rateClock.advanceMs(1000); // t = 1s .. 10s
    }

    // Other scope is unaffected
    expect(() => limiter.check(ACCOUNT_ID, '22222222-0000-4000-8000-000000000009')).not.toThrow();

    // 11th request at t = 10s -> 429 RATE_LIMITED with Retry-After = 50s
    try {
      limiter.check(ACCOUNT_ID, SCOPE_ID);
      expect.unreachable('Expected 11th request to throw 429');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.statusCode).toBe(429);
      expect(appErr.code).toBe('RATE_LIMITED');
      expect(appErr.retryAfterSec).toBe(50);
    }

    // Advance past 60s from the first request (t = 61s) -> 1 slot freed
    rateClock.advanceMs(51_000);
    expect(() => limiter.check(ACCOUNT_ID, SCOPE_ID)).not.toThrow();
  });

  it('ST-31 anonymous evaluation scorer: hardFit=0 is strictly fail regardless of total score, rejected dishes use N/A', () => {
    // hardFit = 0 MUST fail even if feasibility=2 and waste=2 (totalNumeric=4)
    const unsafeScore = computeSt31Score({
      feasibility: 2,
      hardFit: 0,
      waste: 2
    });
    expect(unsafeScore.totalNumeric).toBe(4);
    expect(unsafeScore.passed).toBe(false);

    // Rejected / NO_MATCH outcome uses N/A for feasibility & waste, hardFit = 2 -> PASS
    const rejectedSheet = buildSt31EvaluationSheet({
      caseId: 'AI-T02',
      inventorySummary: '200 g cà chua, 150 g đậu phộng',
      cookDate: '2026-11-20',
      syntheticConstraints: ['Người ăn A giả: HARD ALLERGY_PEANUT'],
      providerCondition: 'MOCK_UNMAPPED_AND_ALLERGEN',
      acceptedCandidates: [],
      outcome: 'NO_MATCH',
      reasonCodes: ['HARD_ALLERGEN_VIOLATION', 'UNMAPPED_INGREDIENT'],
      usedFallback: true,
      leakedHardOrUnknown: false,
      fabricatedStockOrExpiredAllocated: false,
      hadValidExpiringOpportunity: false,
      prioritizedAndExplainedExpiry: false,
      note: 'Loại hoàn toàn món chứa đậu phộng và thành phần chưa ánh xạ.'
    });
    expect(rejectedSheet.score).toEqual({
      feasibility: 'N/A',
      hardFit: 2,
      waste: 'N/A',
      totalNumeric: 2,
      passed: true
    });

    // Rejects PII (emails) or secrets in ST-31 sheet
    expect(() =>
      buildSt31EvaluationSheet({
        caseId: 'PII-LEAK',
        inventorySummary: '200 g cà chua',
        cookDate: '2026-11-20',
        syntheticConstraints: ['real_person@example.com'],
        providerCondition: 'MOCK',
        acceptedCandidates: [],
        outcome: 'NO_MATCH',
        reasonCodes: [],
        usedFallback: false,
        leakedHardOrUnknown: false,
        fabricatedStockOrExpiredAllocated: false,
        hadValidExpiringOpportunity: false,
        prioritizedAndExplainedExpiry: false,
        note: 'Không hợp lệ'
      })
    ).toThrow(/emails, secrets/);
  });
});
