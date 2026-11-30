import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import {
  assertNoDuplicateOpenItemKey,
  assertPlanSourceRequiresStandardFood,
  computeOpenItemBusinessKey,
  normalizeShoppingItemQuantity,
  validateItemEnteredName
} from '../../../src/domain/shopping/shopping-item.js';
import {
  deriveListStatus,
  validateListFilterDateRange,
  validateListName,
  validateListPeriod
} from '../../../src/domain/shopping/shopping-list.js';

describe('Shopping domain unit tests (T-13, slide 08: equivalence, boundaries, decision table)', () => {
  describe('validateListPeriod — DAY & WEEK boundaries (1 / 7 / 8 days)', () => {
    it('accepts DAY period when startDate equals endDate (1 day)', () => {
      const res = validateListPeriod('DAY', '2026-11-18', '2026-11-18');
      expect(res).toEqual({
        startDate: '2026-11-18',
        endDate: '2026-11-18',
        spanDays: 1
      });
    });

    it('rejects DAY period when endDate differs from startDate', () => {
      expect(() => validateListPeriod('DAY', '2026-11-18', '2026-11-19')).toThrow(AppError);
      try {
        validateListPeriod('DAY', '2026-11-18', '2026-11-19');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
      }
    });

    it('accepts WEEK period at lower boundary (1 day) and upper boundary (7 days)', () => {
      expect(validateListPeriod('WEEK', '2026-11-18', '2026-11-18').spanDays).toBe(1);
      expect(validateListPeriod('WEEK', '2026-11-18', '2026-11-24').spanDays).toBe(7);
    });

    it('rejects WEEK period exceeding 7 days (boundary: 8 days) with 422', () => {
      try {
        validateListPeriod('WEEK', '2026-11-18', '2026-11-25');
        expect.unreachable('Expected 8-day WEEK period to throw');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).fieldErrors?.[0]?.field).toBe('endDate');
      }
    });

    it('rejects endDate < startDate with 422', () => {
      try {
        validateListPeriod('WEEK', '2026-11-18', '2026-11-17');
        expect.unreachable('Expected reversed range to throw');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
      }
    });
  });

  describe('validateListName & validateListFilterDateRange', () => {
    it('trims valid name and enforces 1..200 length boundaries', () => {
      expect(validateListName('  Chợ sáng  ')).toBe('Chợ sáng');
      expect(validateListName('A')).toBe('A');
      expect(validateListName('a'.repeat(200))).toHaveLength(200);
      expect(() => validateListName('   ')).toThrow(AppError);
      expect(() => validateListName('a'.repeat(201))).toThrow(AppError);
    });

    it('validates filter date range ordering', () => {
      expect(() => validateListFilterDateRange('2026-11-01', '2026-11-30')).not.toThrow();
      expect(() => validateListFilterDateRange('2026-11-18', '2026-11-18')).not.toThrow();
      expect(() => validateListFilterDateRange('2026-11-20', '2026-11-19')).toThrow(AppError);
    });
  });

  describe('deriveListStatus — GT-04 decision table', () => {
    it.each([
      { open: 3, purchased: 0, expected: 'DRAFT' },
      { open: 1, purchased: 0, expected: 'DRAFT' },
      { open: 2, purchased: 1, expected: 'SHOPPING' },
      { open: 1, purchased: 5, expected: 'SHOPPING' },
      { open: 0, purchased: 1, expected: 'COMPLETED' },
      { open: 0, purchased: 0, expected: 'COMPLETED' }
    ] as const)(
      'open=$open, purchased=$purchased -> $expected',
      ({ open, purchased, expected }) => {
        expect(deriveListStatus(open, purchased)).toBe(expected);
      }
    );
  });

  describe('ShoppingItem validation & open business key', () => {
    it('validates enteredName length 1..200', () => {
      expect(validateItemEnteredName('  Rau muống  ')).toBe('Rau muống');
      expect(() => validateItemEnteredName('')).toThrow(AppError);
      expect(() => validateItemEnteredName('x'.repeat(201))).toThrow(AppError);
    });

    it('normalizes decimal quantities with HALF_UP 6 scale and rejects <=0 / >12 decimals / rounds to 0', () => {
      expect(normalizeShoppingItemQuantity('500')).toBe('500');
      expect(normalizeShoppingItemQuantity('0.0000005')).toBe('0.000001');
      expect(normalizeShoppingItemQuantity('1.123456789012')).toBe('1.123457');

      for (const bad of ['0', '-5', '0.0000004', '1.1234567890123', '1e3', 'abc']) {
        expect(() => normalizeShoppingItemQuantity(bad)).toThrow(AppError);
      }
    });

    it('computes open-item business key and rejects duplicates with 409 DUPLICATE_OPEN_ITEM', () => {
      const unitG = '00000000-0000-4000-8000-000000000001';
      const unitMl = '00000000-0000-4000-8000-000000000002';
      const foodId = '00000000-0000-4000-8000-000000000010';
      const planId = '00000000-0000-4000-8000-000000000020';

      const k1 = computeOpenItemBusinessKey({
        sourcePlanId: null,
        foodId,
        needDate: null,
        standardUnitId: unitG,
        enteredName: 'Cà chua'
      });
      const k2 = computeOpenItemBusinessKey({
        sourcePlanId: null,
        foodId,
        needDate: null,
        standardUnitId: unitMl,
        enteredName: 'Cà chua'
      });
      const kPlan = computeOpenItemBusinessKey({
        sourcePlanId: planId,
        foodId,
        needDate: '2026-11-20',
        standardUnitId: unitG,
        enteredName: 'Cà chua'
      });

      expect(k1).not.toBe(k2);
      expect(k1).not.toBe(kPlan);

      const keys = new Set([k1]);
      try {
        assertNoDuplicateOpenItemKey(keys, k1);
        expect.unreachable('Expected duplicate open key to throw');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(409);
        expect((err as AppError).code).toBe('DUPLICATE_OPEN_ITEM');
      }

      // Free-text key is case-insensitive & trimmed
      const raw1 = computeOpenItemBusinessKey({
        sourcePlanId: null,
        foodId: null,
        needDate: null,
        standardUnitId: unitG,
        enteredName: '  Rau Nhà Trồng '
      });
      const raw2 = computeOpenItemBusinessKey({
        sourcePlanId: null,
        foodId: null,
        needDate: null,
        standardUnitId: unitG,
        enteredName: 'rau nhà trồng'
      });
      expect(raw1).toBe(raw2);
    });

    it('blocks changing plan-sourced item to free-text (foodId = null)', () => {
      expect(() => assertPlanSourceRequiresStandardFood(null, null)).not.toThrow();
      expect(() =>
        assertPlanSourceRequiresStandardFood(
          '00000000-0000-4000-8000-000000000020',
          '00000000-0000-4000-8000-000000000010'
        )
      ).not.toThrow();
      expect(() =>
        assertPlanSourceRequiresStandardFood('00000000-0000-4000-8000-000000000020', null)
      ).toThrow(AppError);
    });
  });
});
