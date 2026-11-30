import { describe, expect, it } from 'vitest';
import type { LotView } from '../../../src/contracts/inventory.js';
import { FefoAllocator } from '../../../src/domain/inventory/fefo-allocator.js';
import {
  compareRankedRecipes,
  evaluateRecipeCoverage,
  mapOriginToSourceKind,
  scaleAndGroupIngredients,
  type StandardizedRecipeIngredient
} from '../../../src/domain/recipes/recipe-coverage.js';
import { ExactDecimal } from '../../../src/domain/shared/decimal.js';

const FOOD_TOMATO = '10000000-0000-4000-8000-000000000001';
const FOOD_EGG = '10000000-0000-4000-8000-000000000002';
const FOOD_MILK = '10000000-0000-4000-8000-000000000003';

const UNIT_G = '20000000-0000-4000-8000-000000000001';
const UNIT_ML = '20000000-0000-4000-8000-000000000002';
const UNIT_PIECE = '20000000-0000-4000-8000-000000000003';
const CONV_G = '30000000-0000-4000-8000-000000000001';
const CONV_ML = '30000000-0000-4000-8000-000000000002';
const CAT_VEG = '40000000-0000-4000-8000-000000000001';

function makeLot(overrides: Partial<LotView> & { lotId: string; foodId: string }): LotView {
  return {
    enteredName: 'Nguyên liệu',
    categoryId: CAT_VEG,
    quantity: '200.000000',
    unitId: UNIT_G,
    standardQuantity: '200.000000',
    standardUnitId: UNIT_G,
    conversionId: CONV_G,
    expiryDate: '2026-11-25',
    storageLocation: 'Ngăn mát',
    version: 1,
    state: 'VALID',
    lastChangeType: 'MANUAL_IN',
    createdAt: '2026-11-20T01:00:00.000Z',
    ...overrides
  };
}

describe('recipe-coverage (UC-10 pure domain logic)', () => {
  const fefoAllocator = new FefoAllocator();

  it('scales ingredients accurately by servings/baseServings and merges duplicate (foodId, standardUnitId)', () => {
    const ingredients: StandardizedRecipeIngredient[] = [
      {
        foodId: FOOD_TOMATO,
        standardUnitId: UNIT_G,
        foodName: 'Cà chua',
        unitLabel: 'g',
        baseStandardQuantity: '200'
      },
      {
        foodId: FOOD_TOMATO,
        standardUnitId: UNIT_G,
        foodName: 'Cà chua',
        unitLabel: 'g',
        baseStandardQuantity: '300'
      }
    ];

    const scaled = scaleAndGroupIngredients(ingredients, '2', '4');
    expect(scaled.effectiveServings).toBe('4');
    expect(scaled.groups).toHaveLength(1);
    expect(scaled.groups[0]!.requiredQuantity?.toFixed()).toBe('1000');
  });

  it('never sums across incompatible dimensions (g vs ml) even for the same foodId', () => {
    const ingredients: StandardizedRecipeIngredient[] = [
      {
        foodId: FOOD_MILK,
        standardUnitId: UNIT_G,
        foodName: 'Sữa',
        unitLabel: 'g',
        baseStandardQuantity: '100'
      },
      {
        foodId: FOOD_MILK,
        standardUnitId: UNIT_ML,
        foodName: 'Sữa',
        unitLabel: 'ml',
        baseStandardQuantity: '200'
      }
    ];

    const lots: LotView[] = [
      makeLot({
        lotId: '50000000-0000-4000-8000-000000000001',
        foodId: FOOD_MILK,
        quantity: '100.000000',
        unitId: UNIT_G,
        standardQuantity: '100.000000',
        standardUnitId: UNIT_G,
        conversionId: CONV_G
      }),
      makeLot({
        lotId: '50000000-0000-4000-8000-000000000002',
        foodId: FOOD_MILK,
        quantity: '0.000000',
        unitId: UNIT_ML,
        standardQuantity: '0.000000',
        standardUnitId: UNIT_ML,
        conversionId: CONV_ML
      })
    ];

    const result = evaluateRecipeCoverage({
      ingredients,
      baseServings: '2',
      targetServings: '2',
      lots,
      cookDate: '2026-11-20',
      fefoAllocator
    });

    // Two distinct ingredient groups: 100 g (100% covered) and 200 ml (0% covered) -> avg = 0.5
    expect(result.ingredients).toHaveLength(2);
    expect(result.ingredients[0]).toMatchObject({
      standardUnitId: UNIT_G,
      requiredQuantity: '100',
      availableQuantity: '100',
      missingQuantity: '0',
      availability: 'ENOUGH'
    });
    expect(result.ingredients[1]).toMatchObject({
      standardUnitId: UNIT_ML,
      requiredQuantity: '200',
      availableQuantity: '0',
      missingQuantity: '200',
      availability: 'INSUFFICIENT'
    });
    expect(result.coverageRatio).toBe('0.5');
    expect(result.canCookNow).toBe(false);
  });

  it('computes 200/500 g -> coverageRatio 0.4, missing 300, and respects cookDate expiry boundary', () => {
    const ingredients: StandardizedRecipeIngredient[] = [
      {
        foodId: FOOD_TOMATO,
        standardUnitId: UNIT_G,
        foodName: 'Cà chua',
        unitLabel: 'g',
        baseStandardQuantity: '500'
      }
    ];

    const lots: LotView[] = [
      makeLot({
        lotId: '50000000-0000-4000-8000-000000000010',
        foodId: FOOD_TOMATO,
        quantity: '200.000000',
        standardQuantity: '200.000000',
        expiryDate: '2026-11-20'
      })
    ];

    // On 2026-11-20 (expiryDate == cookDate): usable!
    const onExpiry = evaluateRecipeCoverage({
      ingredients,
      baseServings: '2',
      targetServings: '2',
      lots,
      cookDate: '2026-11-20',
      fefoAllocator
    });
    expect(onExpiry.coverageRatio).toBe('0.4');
    expect(onExpiry.canCookNow).toBe(false);
    expect(onExpiry.ingredients[0]).toMatchObject({
      requiredQuantity: '500',
      availableQuantity: '200',
      missingQuantity: '300',
      availability: 'INSUFFICIENT'
    });

    // On 2026-11-21 (expiryDate < cookDate): expired -> 0 available, 500 missing!
    const afterExpiry = evaluateRecipeCoverage({
      ingredients,
      baseServings: '2',
      targetServings: '2',
      lots,
      cookDate: '2026-11-21',
      fefoAllocator
    });
    expect(afterExpiry.coverageRatio).toBe('0');
    expect(afterExpiry.canCookNow).toBe(false);
    expect(afterExpiry.ingredients[0]).toMatchObject({
      requiredQuantity: '500',
      availableQuantity: '0',
      missingQuantity: '500',
      availability: 'INSUFFICIENT'
    });
  });

  it('returns UNKNOWN and nulls (never fake 0) when inventory snapshot is null', () => {
    const ingredients: StandardizedRecipeIngredient[] = [
      {
        foodId: FOOD_EGG,
        standardUnitId: UNIT_PIECE,
        foodName: 'Trứng gà',
        unitLabel: 'piece',
        baseStandardQuantity: '3'
      }
    ];

    const result = evaluateRecipeCoverage({
      ingredients,
      baseServings: '2',
      targetServings: '4',
      lots: null,
      cookDate: '2026-11-20',
      fefoAllocator
    });

    expect(result.effectiveServings).toBe('4');
    expect(result.coverageRatio).toBeNull();
    expect(result.canCookNow).toBeNull();
    expect(result.ingredients[0]).toMatchObject({
      requiredQuantity: '6',
      availableQuantity: null,
      missingQuantity: null,
      availability: 'UNKNOWN'
    });
  });

  it('ranks canCookNow=true first, then higher coverageRatio, then recipeId ascending', () => {
    const entries = [
      { recipeId: '00000000-0000-4000-8000-000000000003', canCookNow: false, coverageRatioValue: new ExactDecimal('0.8') },
      { recipeId: '00000000-0000-4000-8000-000000000002', canCookNow: true, coverageRatioValue: new ExactDecimal('1') },
      { recipeId: '00000000-0000-4000-8000-000000000001', canCookNow: true, coverageRatioValue: new ExactDecimal('1') },
      { recipeId: '00000000-0000-4000-8000-000000000004', canCookNow: false, coverageRatioValue: new ExactDecimal('0.4') }
    ];

    entries.sort(compareRankedRecipes);
    expect(entries.map((e) => e.recipeId)).toEqual([
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
      '00000000-0000-4000-8000-000000000003',
      '00000000-0000-4000-8000-000000000004'
    ]);
  });

  it('maps recipe origin CURATED -> CURATED and PERSONAL/AI_SAVED -> PERSONAL', () => {
    expect(mapOriginToSourceKind('CURATED')).toBe('CURATED');
    expect(mapOriginToSourceKind('PERSONAL')).toBe('PERSONAL');
    expect(mapOriginToSourceKind('AI_SAVED')).toBe('PERSONAL');
  });
});
