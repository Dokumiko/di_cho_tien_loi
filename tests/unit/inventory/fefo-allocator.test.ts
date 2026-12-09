import { describe, expect, it } from 'vitest';
import type { LotView } from '../../../src/contracts/inventory.js';
import { FefoAllocator } from '../../../src/domain/inventory/fefo-allocator.js';
import {
  computeConfirmUseRequestHash,
  computeCorrectionRequestHash,
  computeDiscardRequestHash,
  validateAllocationsInput,
  validateCorrectionTargetBalance,
  validateDiscardReason
} from '../../../src/domain/inventory/stock-change.js';

const FOOD_TOMATO = '10000000-0000-4000-8000-000000000001';
const FOOD_ONION = '10000000-0000-4000-8000-000000000002';
const UNIT_G = '20000000-0000-4000-8000-000000000001';
const UNIT_KG = '20000000-0000-4000-8000-000000000002';
const UNIT_PACK = '20000000-0000-4000-8000-000000000003';
const CAT_VEG = '30000000-0000-4000-8000-000000000001';
const CONV_G = '40000000-0000-4000-8000-000000000001';
const CONV_KG = '40000000-0000-4000-8000-000000000002';
const CONV_PACK = '40000000-0000-4000-8000-000000000003';
const SCOPE_ID = '50000000-0000-4000-8000-000000000001';

function makeLot(overrides: Partial<LotView> & { lotId: string }): LotView {
  return {
    foodId: FOOD_TOMATO,
    enteredName: 'Cà chua',
    categoryId: CAT_VEG,
    quantity: '300.000000',
    unitId: UNIT_G,
    standardQuantity: '300.000000',
    standardUnitId: UNIT_G,
    conversionId: CONV_G,
    expiryDate: '2026-11-20',
    storageLocation: 'Ngăn mát',
    version: 1,
    state: 'EXPIRING',
    lastChangeType: 'MANUAL_IN',
    createdAt: '2026-11-18T01:00:00.000Z',
    ...overrides
  };
}

describe('T-16 Unit: FefoAllocator & TX-02 domain rules (H2, CSDL §6.1, slide 08)', () => {
  const allocator = new FefoAllocator();

  describe('FefoAllocator partial take with non-terminating conversion factor', () => {
    it('does not report a phantom shortage when the lot fully covers the need (5 quả = 300 g, need 200 g)', () => {
      const lot = makeLot({
        lotId: '00000000-0000-4000-8000-0000000000a1',
        quantity: '5.000000',
        unitId: UNIT_PACK,
        standardQuantity: '300.000000',
        conversionId: CONV_PACK
      });
      for (const need of ['200', '100', '50']) {
        const result = allocator.allocate(
          [{ foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: need }],
          [lot],
          '2026-11-20'
        );
        expect(result.shortages).toEqual([]);
        expect(result.exactShortages).toEqual([]);
        expect(result.allocations).toHaveLength(1);
      }
    });
  });

  describe('FefoAllocator expiry boundary & eligibility (slide 08 BVA)', () => {
    it('allows lot with expiryDate === businessDate and excludes expiryDate === date - 1', () => {
      const lotExpired = makeLot({
        lotId: '00000000-0000-4000-8000-000000000001',
        quantity: '500.000000',
        standardQuantity: '500.000000',
        expiryDate: '2026-11-19',
        state: 'EXPIRED'
      });
      const lotToday = makeLot({
        lotId: '00000000-0000-4000-8000-000000000002',
        quantity: '200.000000',
        standardQuantity: '200.000000',
        expiryDate: '2026-11-20',
        version: 3
      });
      const lotZero = makeLot({
        lotId: '00000000-0000-4000-8000-000000000003',
        quantity: '0.000000',
        standardQuantity: '0.000000',
        expiryDate: '2026-11-25',
        state: 'USED_UP'
      });

      const result = allocator.allocate(
        [{ foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '250' }],
        [lotExpired, lotToday, lotZero],
        '2026-11-20'
      );

      expect(result.allocations).toEqual([
        {
          lotId: lotToday.lotId,
          expectedLotVersion: 3,
          quantity: '200.000000'
        }
      ]);
      expect(result.shortages).toEqual([
        {
          foodId: FOOD_TOMATO,
          quantity: '50.000000',
          unitId: UNIT_G
        }
      ]);
    });

    it('excludes free-text lots (foodId=null) and lots with null standardUnitId', () => {
      const freeTextLot = makeLot({
        lotId: '00000000-0000-4000-8000-000000000010',
        foodId: null
      });
      const unconvertibleLot = makeLot({
        lotId: '00000000-0000-4000-8000-000000000011',
        standardUnitId: null,
        standardQuantity: null
      });

      const result = allocator.allocate(
        [{ foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '100' }],
        [freeTextLot, unconvertibleLot],
        '2026-11-18'
      );

      expect(result.allocations).toEqual([]);
      expect(result.shortages).toEqual([
        { foodId: FOOD_TOMATO, quantity: '100.000000', unitId: UNIT_G }
      ]);
    });
  });

  describe('FEFO deterministic tie-break: expiryDate -> createdAt -> lotId', () => {
    it('breaks ties by createdAt ascending then lotId ascending', () => {
      const lotLateDate = makeLot({
        lotId: '00000000-0000-4000-8000-000000000001',
        expiryDate: '2026-11-22',
        createdAt: '2026-11-17T00:00:00.000Z',
        quantity: '100.000000',
        standardQuantity: '100.000000'
      });
      const lotSameDateLaterCreated = makeLot({
        lotId: '00000000-0000-4000-8000-000000000002',
        expiryDate: '2026-11-20',
        createdAt: '2026-11-18T02:00:00.000Z',
        quantity: '100.000000',
        standardQuantity: '100.000000'
      });
      const lotTieB = makeLot({
        lotId: '00000000-0000-4000-8000-00000000000b',
        expiryDate: '2026-11-20',
        createdAt: '2026-11-18T01:00:00.000Z',
        quantity: '100.000000',
        standardQuantity: '100.000000'
      });
      const lotTieA = makeLot({
        lotId: '00000000-0000-4000-8000-00000000000a',
        expiryDate: '2026-11-20',
        createdAt: '2026-11-18T01:00:00.000Z',
        quantity: '100.000000',
        standardQuantity: '100.000000'
      });

      const result = allocator.allocate(
        [{ foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '250' }],
        [lotLateDate, lotSameDateLaterCreated, lotTieB, lotTieA],
        '2026-11-18'
      );

      expect(result.allocations).toEqual([
        { lotId: lotTieA.lotId, expectedLotVersion: 1, quantity: '100.000000' },
        { lotId: lotTieB.lotId, expectedLotVersion: 1, quantity: '100.000000' },
        { lotId: lotSameDateLaterCreated.lotId, expectedLotVersion: 1, quantity: '50.000000' }
      ]);
      expect(result.shortages).toEqual([]);
    });
  });

  describe('Unit conversion (kg <-> g), partial shortages, and dimension isolation', () => {
    it('allocates in lot original unit (kg) when need is in standard unit (g)', () => {
      const lotKg = makeLot({
        lotId: '00000000-0000-4000-8000-000000000101',
        quantity: '0.500000',
        unitId: UNIT_KG,
        standardQuantity: '500.000000',
        standardUnitId: UNIT_G,
        conversionId: CONV_KG,
        expiryDate: '2026-11-20',
        version: 2
      });
      const lotGram = makeLot({
        lotId: '00000000-0000-4000-8000-000000000102',
        quantity: '300.000000',
        unitId: UNIT_G,
        standardQuantity: '300.000000',
        standardUnitId: UNIT_G,
        conversionId: CONV_G,
        expiryDate: '2026-11-22',
        version: 1
      });

      const result = allocator.allocate(
        [{ foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '700' }],
        [lotGram, lotKg],
        '2026-11-18'
      );

      expect(result.allocations).toEqual([
        { lotId: lotKg.lotId, expectedLotVersion: 2, quantity: '0.500000' },
        { lotId: lotGram.lotId, expectedLotVersion: 1, quantity: '200.000000' }
      ]);
      expect(result.shortages).toEqual([]);

      // Partial deduction from kg lot
      const partial = allocator.allocate(
        [{ foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '200' }],
        [lotKg],
        '2026-11-18'
      );
      expect(partial.allocations).toEqual([
        { lotId: lotKg.lotId, expectedLotVersion: 2, quantity: '0.200000' }
      ]);
      expect(partial.remainingLots[0]?.quantity).toBe('0.3');
      expect(partial.remainingLots[0]?.standardQuantity).toBe('300');
    });

    it('merges same (foodId, standardUnitId) needs without mixing different standard units', () => {
      const lotGram = makeLot({
        lotId: '00000000-0000-4000-8000-000000000201',
        quantity: '400.000000',
        standardQuantity: '400.000000',
        unitId: UNIT_G,
        standardUnitId: UNIT_G
      });
      const lotPack = makeLot({
        lotId: '00000000-0000-4000-8000-000000000202',
        quantity: '2.000000',
        standardQuantity: '2.000000',
        unitId: UNIT_PACK,
        standardUnitId: UNIT_PACK,
        conversionId: CONV_PACK
      });

      const result = allocator.allocate(
        [
          { foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '200' },
          { foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '300' },
          { foodId: FOOD_TOMATO, standardUnitId: UNIT_PACK, standardQuantity: '3' }
        ],
        [lotGram, lotPack],
        '2026-11-18'
      );

      expect(result.allocations).toEqual([
        { lotId: lotGram.lotId, expectedLotVersion: 1, quantity: '400.000000' },
        { lotId: lotPack.lotId, expectedLotVersion: 1, quantity: '2.000000' }
      ]);
      expect(result.shortages).toEqual([
        { foodId: FOOD_TOMATO, quantity: '100.000000', unitId: UNIT_G },
        { foodId: FOOD_TOMATO, quantity: '1.000000', unitId: UNIT_PACK }
      ]);
    });

    it('ceils tiny positive shortage (0.0000004 -> 0.000001) per H2 rule', () => {
      const result = allocator.allocate(
        [{ foodId: FOOD_ONION, standardUnitId: UNIT_G, standardQuantity: '0.0000004' }],
        [],
        '2026-11-18'
      );

      expect(result.allocations).toEqual([]);
      expect(result.shortages).toEqual([
        { foodId: FOOD_ONION, quantity: '0.000001', unitId: UNIT_G }
      ]);
      expect(result.exactShortages).toEqual([
        { foodId: FOOD_ONION, quantity: '0.0000004', unitId: UNIT_G }
      ]);
    });

    it('does not mutate input lots and supports sequential day-by-day allocation via remainingLots', () => {
      const lot = makeLot({
        lotId: '00000000-0000-4000-8000-000000000301',
        quantity: '300.000000',
        standardQuantity: '300.000000',
        expiryDate: '2026-11-22'
      });
      const inputLots = [lot];

      const day1 = allocator.allocate(
        [{ foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '200' }],
        inputLots,
        '2026-11-20'
      );

      // Original input untouched
      expect(lot.quantity).toBe('300.000000');
      expect(lot.standardQuantity).toBe('300.000000');

      // Day 2 receives remaining 100 g from day1.remainingLots
      const day2 = allocator.allocate(
        [{ foodId: FOOD_TOMATO, standardUnitId: UNIT_G, standardQuantity: '300' }],
        day1.remainingLots,
        '2026-11-21'
      );

      expect(day2.allocations).toEqual([
        { lotId: lot.lotId, expectedLotVersion: 1, quantity: '100.000000' }
      ]);
      expect(day2.shortages).toEqual([
        { foodId: FOOD_TOMATO, quantity: '200.000000', unitId: UNIT_G }
      ]);
    });
  });

  describe('TX-02 pure validation & canonical hash helpers', () => {
    it('rejects empty/oversized/duplicate allocations and quantities <= 0 or rounding to 0', () => {
      expect(() => validateAllocationsInput([])).toThrow(/1 đến 100/);

      expect(() =>
        validateAllocationsInput([
          { lotId: FOOD_TOMATO, expectedLotVersion: 1, quantity: '10' },
          { lotId: FOOD_TOMATO, expectedLotVersion: 1, quantity: '20' }
        ])
      ).toThrow(/trùng mã lô/i);

      expect(() =>
        validateAllocationsInput([
          { lotId: FOOD_TOMATO, expectedLotVersion: 1, quantity: '0' }
        ])
      ).toThrow();

      expect(() =>
        validateAllocationsInput([
          { lotId: FOOD_TOMATO, expectedLotVersion: 1, quantity: '0.0000004' }
        ])
      ).toThrow(/về 0/);
    });

    it('validates discard reasons and correction targetBalance boundaries', () => {
      expect(validateDiscardReason('EXPIRED_DISCARD')).toBe('EXPIRED_DISCARD');
      expect(validateDiscardReason('OTHER_DISCARD')).toBe('OTHER_DISCARD');
      expect(() => validateDiscardReason('USE')).toThrow();
      expect(() => validateDiscardReason('PURCHASE_IN')).toThrow();

      expect(validateCorrectionTargetBalance('0')).toBe('0');
      expect(validateCorrectionTargetBalance('250.500000')).toBe('250.5');
      expect(() => validateCorrectionTargetBalance('-0.01')).toThrow();
    });

    it('computes canonical order-independent and decimal-normalized request hashes', () => {
      const h1 = computeConfirmUseRequestHash(SCOPE_ID, {
        allocations: [
          { lotId: FOOD_ONION, expectedLotVersion: 2, quantity: '100' },
          { lotId: FOOD_TOMATO, expectedLotVersion: 1, quantity: '200.000000' }
        ],
        expectedInventoryVersion: 5,
        confirmed: true
      });
      const h2 = computeConfirmUseRequestHash(SCOPE_ID, {
        allocations: [
          { lotId: FOOD_TOMATO, expectedLotVersion: 1, quantity: '200' },
          { lotId: FOOD_ONION, expectedLotVersion: 2, quantity: '100.0' }
        ],
        expectedInventoryVersion: 5,
        confirmed: true
      });
      expect(h1).toBe(h2);

      const hDiscard = computeDiscardRequestHash(SCOPE_ID, {
        allocations: [{ lotId: FOOD_TOMATO, expectedLotVersion: 1, quantity: '200' }],
        reason: 'EXPIRED_DISCARD',
        reasonNote: 'Quá hạn',
        confirmed: true
      });
      const hCorrect = computeCorrectionRequestHash(SCOPE_ID, {
        lotId: FOOD_TOMATO,
        expectedVersion: 1,
        targetBalance: '250',
        reasonNote: 'Đối soát',
        confirmed: true
      });
      expect(h1).not.toBe(hDiscard);
      expect(hDiscard).not.toBe(hCorrect);
    });
  });
});
