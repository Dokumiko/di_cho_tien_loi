import { describe, expect, it } from 'vitest';
import type { LotView } from '../../../src/contracts/inventory.js';
import type { DatedNeed, MealSlotRecord } from '../../../src/contracts/meal.js';
import {
  computePlanShortageLines,
  indexExistingPlanDishes,
  isUnchangedDish,
  validatePlanFilterDateRange,
  validatePlanPeriod,
  validatePlanSlots,
  validatePlanStatusTransition
} from '../../../src/domain/meal/meal-plan.js';

/**
 * Unit tests for pure MealPlan domain logic (slide/08: equivalence partitioning,
 * boundary values, decision table; TKCT-BT-1.0, H2, CSDL §5.4 & §6.2).
 */

const FOOD_TOMATO = '10000000-0000-4000-8000-000000000001';
const FOOD_EGG = '10000000-0000-4000-8000-000000000002';
const UNIT_G = '20000000-0000-4000-8000-000000000001';
const UNIT_PCS = '20000000-0000-4000-8000-000000000002';
const CONV_G = '30000000-0000-4000-8000-000000000001';
const CAT_VEG = '40000000-0000-4000-8000-000000000001';
const RV_1 = '50000000-0000-4000-8000-000000000001';
const CAND_1 = '60000000-0000-4000-8000-000000000001';
const DISH_1 = '70000000-0000-4000-8000-000000000001';

function makeLot(overrides: Partial<LotView> = {}): LotView {
  return {
    lotId: '80000000-0000-4000-8000-000000000001',
    foodId: FOOD_TOMATO,
    enteredName: 'Cà chua',
    categoryId: CAT_VEG,
    quantity: '300.000000',
    unitId: UNIT_G,
    standardQuantity: '300',
    standardUnitId: UNIT_G,
    conversionId: CONV_G,
    expiryDate: '2026-11-25',
    storageLocation: 'Ngăn mát',
    version: 1,
    state: 'VALID',
    lastChangeType: 'MANUAL_IN',
    createdAt: '2026-11-19T01:00:00.000Z',
    ...overrides
  };
}

describe('MealPlan domain rules (T-24 unit)', () => {
  describe('validatePlanPeriod — boundary & equivalence classes', () => {
    it('accepts DAY with startDate === endDate', () => {
      const res = validatePlanPeriod('DAY', '2026-11-20', '2026-11-20');
      expect(res).toEqual({ startDate: '2026-11-20', endDate: '2026-11-20', spanDays: 1 });
    });

    it('rejects DAY with span > 1 day', () => {
      expect(() => validatePlanPeriod('DAY', '2026-11-20', '2026-11-21')).toThrow(/ngày bắt đầu/);
    });

    it('accepts WEEK boundaries: 1 day and 7 days', () => {
      expect(validatePlanPeriod('WEEK', '2026-11-20', '2026-11-20').spanDays).toBe(1);
      expect(validatePlanPeriod('WEEK', '2026-11-20', '2026-11-26').spanDays).toBe(7);
    });

    it('rejects WEEK with 8 days or reversed dates', () => {
      expect(() => validatePlanPeriod('WEEK', '2026-11-20', '2026-11-27')).toThrow(/tối đa 7 ngày/);
      expect(() => validatePlanPeriod('WEEK', '2026-11-21', '2026-11-20')).toThrow(/nhỏ hơn/);
    });

    it('validates filter date ranges', () => {
      expect(() => validatePlanFilterDateRange('2026-11-20', '2026-11-20')).not.toThrow();
      expect(() => validatePlanFilterDateRange('2026-11-21', '2026-11-20')).toThrow(/không hợp lệ/);
    });
  });

  describe('validatePlanStatusTransition — decision table', () => {
    it('allows DRAFT->DRAFT, DRAFT->CONFIRMED, CONFIRMED->CONFIRMED', () => {
      expect(() => validatePlanStatusTransition('DRAFT', 'DRAFT')).not.toThrow();
      expect(() => validatePlanStatusTransition('DRAFT', 'CONFIRMED')).not.toThrow();
      expect(() => validatePlanStatusTransition('CONFIRMED', 'CONFIRMED')).not.toThrow();
    });

    it('rejects CONFIRMED->DRAFT with INVALID_STATUS_TRANSITION', () => {
      try {
        validatePlanStatusTransition('CONFIRMED', 'DRAFT');
        expect.unreachable('Should reject CONFIRMED -> DRAFT');
      } catch (err: unknown) {
        expect((err as { statusCode?: number; code?: string }).statusCode).toBe(422);
        expect((err as { code?: string }).code).toBe('INVALID_STATUS_TRANSITION');
      }
    });
  });

  describe('validatePlanSlots — slot uniqueness, date bounds, XOR source, decimal servings', () => {
    it('accepts valid slots and sorts deterministically by date and mealType', () => {
      const slots = validatePlanSlots(
        [
          {
            mealDate: '2026-11-21',
            mealType: 'DINNER',
            dishes: [{ recipeVersionId: RV_1, candidateId: null, servings: '2.500000' }]
          },
          {
            mealDate: '2026-11-20',
            mealType: 'SNACK',
            dishes: [{ recipeVersionId: null, candidateId: CAND_1, servings: '1' }]
          },
          {
            mealDate: '2026-11-20',
            mealType: 'BREAKFAST',
            dishes: [{ recipeVersionId: RV_1, candidateId: null, servings: '0.5' }]
          }
        ],
        '2026-11-20',
        '2026-11-21',
        false
      );

      expect(slots.map((s) => `${s.mealDate}:${s.mealType}`)).toEqual([
        '2026-11-20:BREAKFAST',
        '2026-11-20:SNACK',
        '2026-11-21:DINNER'
      ]);
      expect(slots[2]!.dishes[0]!.servings).toBe('2.5');
    });

    it('rejects empty slots, duplicate (mealDate, mealType), out-of-range mealDate, and empty dishes', () => {
      expect(() => validatePlanSlots([], '2026-11-20', '2026-11-20', false)).toThrow();
      expect(() =>
        validatePlanSlots(
          [
            { mealDate: '2026-11-20', mealType: 'DINNER', dishes: [{ recipeVersionId: RV_1, servings: '2' }] },
            { mealDate: '2026-11-20', mealType: 'DINNER', dishes: [{ recipeVersionId: RV_1, servings: '1' }] }
          ],
          '2026-11-20',
          '2026-11-20',
          false
        )
      ).toThrow();
      expect(() =>
        validatePlanSlots(
          [{ mealDate: '2026-11-22', mealType: 'LUNCH', dishes: [{ recipeVersionId: RV_1, servings: '1' }] }],
          '2026-11-20',
          '2026-11-21',
          false
        )
      ).toThrow();
      expect(() =>
        validatePlanSlots(
          [{ mealDate: '2026-11-20', mealType: 'LUNCH', dishes: [] }],
          '2026-11-20',
          '2026-11-20',
          false
        )
      ).toThrow();
    });

    it('enforces XOR source (neither or both rejected) and decimal servings boundaries', () => {
      // Both provided
      expect(() =>
        validatePlanSlots(
          [
            {
              mealDate: '2026-11-20',
              mealType: 'DINNER',
              dishes: [{ recipeVersionId: RV_1, candidateId: CAND_1, servings: '2' }]
            }
          ],
          '2026-11-20',
          '2026-11-20',
          false
        )
      ).toThrow();

      // Neither provided
      expect(() =>
        validatePlanSlots(
          [
            {
              mealDate: '2026-11-20',
              mealType: 'DINNER',
              dishes: [{ recipeVersionId: null, candidateId: null, servings: '2' }]
            }
          ],
          '2026-11-20',
          '2026-11-20',
          false
        )
      ).toThrow();

      // Zero, negative, or rounds to 0 at 6 decimals
      for (const bad of ['0', '-1', '0.0000004', '1e2']) {
        expect(() =>
          validatePlanSlots(
            [
              {
                mealDate: '2026-11-20',
                mealType: 'DINNER',
                dishes: [{ recipeVersionId: RV_1, servings: bad }]
              }
            ],
            '2026-11-20',
            '2026-11-20',
            false
          )
        ).toThrow();
      }
    });

    it('rejects dishId on create and duplicate dishId on replace', () => {
      expect(() =>
        validatePlanSlots(
          [
            {
              mealDate: '2026-11-20',
              mealType: 'DINNER',
              dishes: [{ dishId: DISH_1, recipeVersionId: RV_1, servings: '2' }]
            }
          ],
          '2026-11-20',
          '2026-11-20',
          false
        )
      ).toThrow();

      expect(() =>
        validatePlanSlots(
          [
            {
              mealDate: '2026-11-20',
              mealType: 'DINNER',
              dishes: [
                { dishId: DISH_1, recipeVersionId: RV_1, servings: '2' },
                { dishId: DISH_1, recipeVersionId: RV_1, servings: '1' }
              ]
            }
          ],
          '2026-11-20',
          '2026-11-20',
          true
        )
      ).toThrow();
    });
  });

  describe('isUnchangedDish — H4 historical preservation rule', () => {
    const slots: MealSlotRecord[] = [
      {
        slotId: '90000000-0000-4000-8000-000000000001',
        planId: '90000000-0000-4000-8000-000000000002',
        mealDate: '2026-11-20',
        mealType: 'DINNER',
        dishes: [
          {
            dishId: DISH_1,
            slotId: '90000000-0000-4000-8000-000000000001',
            recipeVersionId: RV_1,
            candidateId: null,
            servings: '2.000000'
          }
        ]
      }
    ];
    const map = indexExistingPlanDishes(slots);
    const existing = map.get(DISH_1)!;

    it('returns true only when dishId, mealDate, mealType, source, and numeric servings match', () => {
      expect(
        isUnchangedDish(
          existing,
          { mealDate: '2026-11-20', mealType: 'DINNER' },
          { dishId: DISH_1, recipeVersionId: RV_1, candidateId: null, servings: '2' }
        )
      ).toBe(true);

      // Changed servings
      expect(
        isUnchangedDish(
          existing,
          { mealDate: '2026-11-20', mealType: 'DINNER' },
          { dishId: DISH_1, recipeVersionId: RV_1, candidateId: null, servings: '3' }
        )
      ).toBe(false);

      // Moved mealType
      expect(
        isUnchangedDish(
          existing,
          { mealDate: '2026-11-20', mealType: 'LUNCH' },
          { dishId: DISH_1, recipeVersionId: RV_1, candidateId: null, servings: '2' }
        )
      ).toBe(false);

      // Changed source
      expect(
        isUnchangedDish(
          existing,
          { mealDate: '2026-11-20', mealType: 'DINNER' },
          { dishId: DISH_1, recipeVersionId: null, candidateId: CAND_1, servings: '2' }
        )
      ).toBe(false);
    });
  });

  describe('computePlanShortageLines — multi-day FEFO & exact decimal ceiling (H2, CSDL §6.2)', () => {
    it('consumes cloned stock across days without double-counting and respects expiryDate >= needDate', () => {
      const needs: DatedNeed[] = [
        {
          needDate: '2026-11-20',
          mealType: 'DINNER',
          slotIndex: 0,
          dishIndex: 0,
          ingredientIndex: 0,
          foodId: FOOD_TOMATO,
          standardUnitId: UNIT_G,
          standardQuantity: '200'
        },
        {
          needDate: '2026-11-21',
          mealType: 'LUNCH',
          slotIndex: 1,
          dishIndex: 0,
          ingredientIndex: 0,
          foodId: FOOD_TOMATO,
          standardUnitId: UNIT_G,
          standardQuantity: '300'
        }
      ];

      // Lot 1 expires 2026-11-20 (150g): usable on 2026-11-20 only
      // Lot 2 expires 2026-11-25 (150g): usable on both days (50g on 20th, 100g left for 21st)
      const lots: LotView[] = [
        makeLot({
          lotId: '80000000-0000-4000-8000-000000000002',
          quantity: '150.000000',
          standardQuantity: '150',
          expiryDate: '2026-11-25'
        }),
        makeLot({
          lotId: '80000000-0000-4000-8000-000000000001',
          quantity: '150.000000',
          standardQuantity: '150',
          expiryDate: '2026-11-20'
        })
      ];

      const lines = computePlanShortageLines(needs, lots);
      expect(lines).toEqual([
        {
          foodId: FOOD_TOMATO,
          needDate: '2026-11-20',
          standardUnitId: UNIT_G,
          requiredQuantity: '200',
          allocatedQuantity: '200',
          missingQuantity: '0',
          proposedPurchaseQuantity: '0'
        },
        {
          foodId: FOOD_TOMATO,
          needDate: '2026-11-21',
          standardUnitId: UNIT_G,
          requiredQuantity: '300',
          allocatedQuantity: '100',
          missingQuantity: '200',
          proposedPurchaseQuantity: '200'
        }
      ]);
    });

    it('excludes lot expiring before meal 2 even if unused on meal 1', () => {
      const needs: DatedNeed[] = [
        {
          needDate: '2026-11-21',
          mealType: 'LUNCH',
          slotIndex: 0,
          dishIndex: 0,
          ingredientIndex: 0,
          foodId: FOOD_TOMATO,
          standardUnitId: UNIT_G,
          standardQuantity: '100'
        }
      ];
      const lots = [makeLot({ quantity: '500.000000', standardQuantity: '500', expiryDate: '2026-11-20' })];

      const lines = computePlanShortageLines(needs, lots);
      expect(lines[0]).toEqual({
        foodId: FOOD_TOMATO,
        needDate: '2026-11-21',
        standardUnitId: UNIT_G,
        requiredQuantity: '100',
        allocatedQuantity: '0',
        missingQuantity: '100',
        proposedPurchaseQuantity: '100'
      });
    });

    it('ceils tiny positive shortage 0.0000004 to 0.000001 and never merges incompatible units', () => {
      const needs: DatedNeed[] = [
        {
          needDate: '2026-11-20',
          mealType: 'BREAKFAST',
          slotIndex: 0,
          dishIndex: 0,
          ingredientIndex: 0,
          foodId: FOOD_TOMATO,
          standardUnitId: UNIT_G,
          standardQuantity: '0.0000004'
        },
        {
          needDate: '2026-11-20',
          mealType: 'BREAKFAST',
          slotIndex: 0,
          dishIndex: 1,
          ingredientIndex: 0,
          foodId: FOOD_EGG,
          standardUnitId: UNIT_PCS,
          standardQuantity: '2'
        }
      ];

      const lines = computePlanShortageLines(needs, []);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toEqual({
        foodId: FOOD_TOMATO,
        needDate: '2026-11-20',
        standardUnitId: UNIT_G,
        requiredQuantity: '0.0000004',
        allocatedQuantity: '0',
        missingQuantity: '0.0000004',
        proposedPurchaseQuantity: '0.000001'
      });
      expect(lines[1]).toEqual({
        foodId: FOOD_EGG,
        needDate: '2026-11-20',
        standardUnitId: UNIT_PCS,
        requiredQuantity: '2',
        allocatedQuantity: '0',
        missingQuantity: '2',
        proposedPurchaseQuantity: '2'
      });
    });
  });
});
