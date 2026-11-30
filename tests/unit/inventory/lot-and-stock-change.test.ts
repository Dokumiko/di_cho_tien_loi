import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import type { ManualLotCommand } from '../../../src/contracts/inventory.js';
import type { PurchaseCommand } from '../../../src/contracts/shopping.js';
import {
  deriveLotState,
  evaluatePurchaseSplit,
  formatStandardQuantityDecimal,
  formatStorageDecimal6,
  normalizeLotQuantity,
  validateLotFilterDateRange,
  validateManualExpiryDate,
  validatePurchaseExpiryDate,
  validateReasonNote,
  validateStorageLocation
} from '../../../src/domain/inventory/lot.js';
import {
  computeAddLotRequestHash,
  computeConfirmPurchaseRequestHash,
  validateMovementDeltaForChangeType,
  validateStockChangeMovements
} from '../../../src/domain/inventory/stock-change.js';

const UNIT_G = '10000000-0000-4000-8000-000000000001';
const UNIT_PACK = '10000000-0000-4000-8000-000000000002';
const CONV_G = '20000000-0000-4000-8000-000000000001';
const CONV_KG = '20000000-0000-4000-8000-000000000002';
const SCOPE_A = '30000000-0000-4000-8000-000000000001';
const SCOPE_B = '30000000-0000-4000-8000-000000000002';
const LIST_1 = '40000000-0000-4000-8000-000000000001';
const ITEM_1 = '50000000-0000-4000-8000-000000000001';
const LOT_1 = '60000000-0000-4000-8000-000000000001';

describe('T-14 Unit: Inventory lot & stock-change domain rules (slide 08)', () => {
  describe('validateStorageLocation', () => {
    it('trims valid location within 1..200 chars', () => {
      expect(validateStorageLocation('  Ngăn mát  ')).toBe('Ngăn mát');
      expect(validateStorageLocation('A')).toBe('A');
      expect(validateStorageLocation('x'.repeat(200))).toBe('x'.repeat(200));
    });

    it('rejects empty, whitespace-only, or >200 chars with 422', () => {
      for (const bad of ['', '   ', 'x'.repeat(201)]) {
        try {
          validateStorageLocation(bad);
          expect.unreachable('Expected validation error');
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          expect((err as AppError).statusCode).toBe(422);
          expect((err as AppError).fieldErrors?.[0]?.field).toBe('storageLocation');
        }
      }
    });
  });

  describe('validatePurchaseExpiryDate (boundary around businessDate)', () => {
    it('accepts expiryDate equal to businessDate (boundary 0 days) and future dates', () => {
      expect(validatePurchaseExpiryDate('2026-11-18', '2026-11-18')).toBe('2026-11-18');
      expect(validatePurchaseExpiryDate('2026-11-25', '2026-11-18')).toBe('2026-11-25');
    });

    it('rejects past expiryDate (businessDate - 1) and invalid dates with 422', () => {
      try {
        validatePurchaseExpiryDate('2026-11-17', '2026-11-18');
        expect.unreachable('Expected past expiry error');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).fieldErrors?.[0]?.code).toBe('PAST_EXPIRY_DATE');
      }

      expect(() => validatePurchaseExpiryDate('2026-02-30', '2026-11-18')).toThrow(AppError);
    });
  });

  describe('normalizeLotQuantity & formatStorageDecimal6', () => {
    it('rounds HALF_UP to 6 decimal places and rejects zero/negative/round-to-zero/13 decimals', () => {
      expect(normalizeLotQuantity('300')).toBe('300');
      expect(normalizeLotQuantity('0.0000005')).toBe('0.000001');
      expect(normalizeLotQuantity('1.123456789012')).toBe('1.123457');
      expect(formatStorageDecimal6('300')).toBe('300.000000');
      expect(formatStorageDecimal6('0.7')).toBe('0.700000');

      for (const bad of ['0', '-5', '0.0000004', '1.1234567890123', '1e3']) {
        expect(() => normalizeLotQuantity(bad)).toThrow(AppError);
      }
    });
  });

  describe('evaluatePurchaseSplit (DB-T04 decision table)', () => {
    it('splits partial purchase in same unit: 300 g of 500 g -> 200 g remaining open', () => {
      const result = evaluatePurchaseSplit({
        itemQuantity: '500',
        neededStandardQuantity: '500',
        itemConversionId: CONV_G,
        itemStandardUnitId: UNIT_G,
        actualQuantity: '300',
        actualStandardQuantity: '300',
        actualConversionId: CONV_G,
        actualStandardUnitId: UNIT_G,
        confirmExcess: false
      });
      expect(result).toEqual({
        kind: 'PARTIAL',
        remainingOpenQuantity: '200'
      });
    });

    it('splits partial purchase across compatible units: 300 g of 1 kg -> 0.7 kg remaining', () => {
      const result = evaluatePurchaseSplit({
        itemQuantity: '1',
        neededStandardQuantity: '1000',
        itemConversionId: CONV_KG,
        itemStandardUnitId: UNIT_G,
        actualQuantity: '300',
        actualStandardQuantity: '300',
        actualConversionId: CONV_G,
        actualStandardUnitId: UNIT_G,
        confirmExcess: false
      });
      expect(result).toEqual({
        kind: 'PARTIAL',
        remainingOpenQuantity: '0.7'
      });
    });

    it('returns FULL when actual standard quantity matches needed exactly', () => {
      const result = evaluatePurchaseSplit({
        itemQuantity: '500',
        neededStandardQuantity: '500',
        itemConversionId: CONV_G,
        itemStandardUnitId: UNIT_G,
        actualQuantity: '0.5',
        actualStandardQuantity: '500',
        actualConversionId: CONV_KG,
        actualStandardUnitId: UNIT_G,
        confirmExcess: false
      });
      expect(result).toEqual({
        kind: 'FULL',
        remainingOpenQuantity: null
      });
    });

    it('rejects excess purchase without confirmExcess=true (422 EXCESS_CONFIRMATION_REQUIRED) and accepts with true', () => {
      try {
        evaluatePurchaseSplit({
          itemQuantity: '500',
          neededStandardQuantity: '500',
          itemConversionId: CONV_G,
          itemStandardUnitId: UNIT_G,
          actualQuantity: '600',
          actualStandardQuantity: '600',
          actualConversionId: CONV_G,
          actualStandardUnitId: UNIT_G,
          confirmExcess: false
        });
        expect.unreachable('Expected excess confirmation error');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).code).toBe('EXCESS_CONFIRMATION_REQUIRED');
        expect((err as AppError).fieldErrors?.[0]?.field).toBe('confirmExcess');
      }

      const confirmed = evaluatePurchaseSplit({
        itemQuantity: '500',
        neededStandardQuantity: '500',
        itemConversionId: CONV_G,
        itemStandardUnitId: UNIT_G,
        actualQuantity: '600',
        actualStandardQuantity: '600',
        actualConversionId: CONV_G,
        actualStandardUnitId: UNIT_G,
        confirmExcess: true
      });
      expect(confirmed).toEqual({ kind: 'EXCESS', remainingOpenQuantity: null });
    });

    it('rejects incompatible standard units (pack vs g) with 422 CONVERSION_UNAVAILABLE', () => {
      try {
        evaluatePurchaseSplit({
          itemQuantity: '500',
          neededStandardQuantity: '500',
          itemConversionId: CONV_G,
          itemStandardUnitId: UNIT_G,
          actualQuantity: '1',
          actualStandardQuantity: '1',
          actualConversionId: '20000000-0000-4000-8000-000000000099',
          actualStandardUnitId: UNIT_PACK,
          confirmExcess: false
        });
        expect.unreachable('Expected conversion mismatch');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).code).toBe('CONVERSION_UNAVAILABLE');
      }
    });
  });

  describe('StockChange movement sign guards', () => {
    it('enforces positive delta for PURCHASE_IN/MANUAL_IN, negative for USE/DISCARD, non-zero for CORRECTION', () => {
      expect(validateMovementDeltaForChangeType('PURCHASE_IN', '300')).toBe('300');
      expect(validateMovementDeltaForChangeType('MANUAL_IN', '10.5')).toBe('10.5');
      expect(validateMovementDeltaForChangeType('USE', '-50')).toBe('-50');
      expect(validateMovementDeltaForChangeType('EXPIRED_DISCARD', '-100')).toBe('-100');
      expect(validateMovementDeltaForChangeType('OTHER_DISCARD', '-25')).toBe('-25');
      expect(validateMovementDeltaForChangeType('CORRECTION', '50')).toBe('50');
      expect(validateMovementDeltaForChangeType('CORRECTION', '-50')).toBe('-50');

      expect(() => validateMovementDeltaForChangeType('PURCHASE_IN', '-10')).toThrow(AppError);
      expect(() => validateMovementDeltaForChangeType('PURCHASE_IN', '0')).toThrow(AppError);
      expect(() => validateMovementDeltaForChangeType('USE', '10')).toThrow(AppError);
      expect(() => validateMovementDeltaForChangeType('CORRECTION', '0')).toThrow(AppError);
    });

    it('rejects empty movement list or duplicate lotId', () => {
      expect(() => validateStockChangeMovements('PURCHASE_IN', [])).toThrow(AppError);
      expect(() =>
        validateStockChangeMovements('PURCHASE_IN', [
          { lotId: LOT_1, quantityDelta: '100', lotVersionAfter: 1 },
          { lotId: LOT_1, quantityDelta: '200', lotVersionAfter: 2 }
        ])
      ).toThrow(AppError);
    });
  });

  describe('computeConfirmPurchaseRequestHash (H5 canonicalization)', () => {
    const baseCmd: PurchaseCommand = {
      expectedListVersion: 1,
      itemId: ITEM_1,
      expectedItemVersion: 1,
      actualQuantity: '300',
      conversionId: CONV_G,
      expiryDate: '2026-11-20',
      storageLocation: 'Ngăn mát',
      confirmExcess: false,
      confirmed: true
    };

    it('produces identical hash for trailing-zero decimal representations and default confirmExcess', () => {
      const h1 = computeConfirmPurchaseRequestHash(SCOPE_A, LIST_1, baseCmd);
      const h2 = computeConfirmPurchaseRequestHash(SCOPE_A, LIST_1, {
        ...baseCmd,
        actualQuantity: '300.000000',
        confirmExcess: undefined
      });
      expect(h1).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(h1).toBe(h2);
    });

    it('produces different hash when quantity, scope, expiryDate, or versions differ', () => {
      const hBase = computeConfirmPurchaseRequestHash(SCOPE_A, LIST_1, baseCmd);
      expect(
        computeConfirmPurchaseRequestHash(SCOPE_A, LIST_1, { ...baseCmd, actualQuantity: '350' })
      ).not.toBe(hBase);
      expect(computeConfirmPurchaseRequestHash(SCOPE_B, LIST_1, baseCmd)).not.toBe(hBase);
      expect(
        computeConfirmPurchaseRequestHash(SCOPE_A, LIST_1, {
          ...baseCmd,
          expiryDate: '2026-11-21'
        })
      ).not.toBe(hBase);
      expect(
        computeConfirmPurchaseRequestHash(SCOPE_A, LIST_1, {
          ...baseCmd,
          expectedItemVersion: 2
        })
      ).not.toBe(hBase);
    });
  });

  describe('T-15 Unit: Manual expiry reconciliation, LotState derivation, filter dates & I04 hash (slide 08)', () => {
    it('validateManualExpiryDate enforces confirmExpired + reasonNote only for past dates (DB-T07)', () => {
      // Boundary: expiry == businessDate -> not expired, no confirmation needed
      expect(validateManualExpiryDate('2026-11-18', '2026-11-18', false, null)).toEqual({
        expiryDate: '2026-11-18',
        isExpired: false,
        reasonNote: null
      });

      // Boundary: expiry == businessDate - 1 without confirmExpired -> 422 EXPIRED_CONFIRMATION_REQUIRED
      try {
        validateManualExpiryDate('2026-11-17', '2026-11-18', false, 'Đối soát');
        expect.unreachable('Expected EXPIRED_CONFIRMATION_REQUIRED');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(422);
        expect((err as AppError).code).toBe('EXPIRED_CONFIRMATION_REQUIRED');
        expect((err as AppError).fieldErrors?.[0]?.field).toBe('confirmExpired');
      }

      // Past expiry with confirmExpired=true but missing/blank reasonNote -> 422 EXPIRED_CONFIRMATION_REQUIRED
      for (const blank of [null, undefined, '   ']) {
        try {
          validateManualExpiryDate('2026-11-17', '2026-11-18', true, blank);
          expect.unreachable('Expected missing reasonNote error');
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          expect((err as AppError).statusCode).toBe(422);
          expect((err as AppError).code).toBe('EXPIRED_CONFIRMATION_REQUIRED');
          expect((err as AppError).fieldErrors?.[0]?.field).toBe('reasonNote');
        }
      }

      // Past expiry with confirmExpired=true and valid reasonNote -> accepted as expired reconciliation
      expect(
        validateManualExpiryDate('2026-11-17', '2026-11-18', true, '  Kiểm kê tồn quá hạn  ')
      ).toEqual({
        expiryDate: '2026-11-17',
        isExpired: true,
        reasonNote: 'Kiểm kê tồn quá hạn'
      });
    });

    it('validateReasonNote rejects empty string instead of null and >1000 chars', () => {
      expect(validateReasonNote(null, { required: false })).toBeNull();
      expect(validateReasonNote('a'.repeat(1000), { required: true })).toBe('a'.repeat(1000));
      expect(() => validateReasonNote('   ', { required: false })).toThrow(AppError);
      expect(() => validateReasonNote('a'.repeat(1001), { required: false })).toThrow(AppError);
    });

    it('validateLotFilterDateRange accepts valid bounds and rejects expiryFrom > expiryTo', () => {
      expect(validateLotFilterDateRange('2026-11-18', '2026-11-18')).toEqual({
        expiryFrom: '2026-11-18',
        expiryTo: '2026-11-18'
      });
      expect(validateLotFilterDateRange('2026-11-18', '2026-11-25')).toEqual({
        expiryFrom: '2026-11-18',
        expiryTo: '2026-11-25'
      });
      expect(() => validateLotFilterDateRange('2026-11-25', '2026-11-18')).toThrow(AppError);
    });

    it('deriveLotState matches all 5 CSDL §6.1 states at exact day boundaries (-1, 0, 3, 4)', () => {
      // Balance > 0 boundaries: D+4 VALID, D+3 EXPIRING, D+0 EXPIRING, D-1 EXPIRED
      expect(deriveLotState('100.000000', '2026-11-22', '2026-11-18', 'MANUAL_IN')).toBe('VALID');
      expect(deriveLotState('100.000000', '2026-11-21', '2026-11-18', 'MANUAL_IN')).toBe('EXPIRING');
      expect(deriveLotState('100.000000', '2026-11-18', '2026-11-18', 'MANUAL_IN')).toBe('EXPIRING');
      expect(deriveLotState('100.000000', '2026-11-17', '2026-11-18', 'MANUAL_IN')).toBe('EXPIRED');

      // Balance == 0 states
      expect(deriveLotState('0.000000', '2026-11-25', '2026-11-18', 'USE', '-100')).toBe('USED_UP');
      expect(
        deriveLotState('0.000000', '2026-11-17', '2026-11-18', 'EXPIRED_DISCARD', '-100')
      ).toBe('DISCARDED');
      expect(
        deriveLotState('0.000000', '2026-11-25', '2026-11-18', 'OTHER_DISCARD', '-100')
      ).toBe('DISCARDED');
      expect(deriveLotState('0.000000', '2026-11-25', '2026-11-18', 'CORRECTION', '-100')).toBe(
        'DISCARDED'
      );
    });

    it('formatStandardQuantityDecimal formats canonical non-exponent decimal strings', () => {
      expect(formatStandardQuantityDecimal(null)).toBeNull();
      expect(formatStandardQuantityDecimal('300.000000000000000000')).toBe('300');
      expect(formatStandardQuantityDecimal('1250.5')).toBe('1250.5');
      expect(formatStandardQuantityDecimal('0.000000125000')).toBe('0.000000125');
    });

    it('computeAddLotRequestHash canonicalizes decimals and defaults independently of DB state', () => {
      const cmd: ManualLotCommand = {
        foodId: '70000000-0000-4000-8000-000000000001',
        enteredName: 'Cà chua',
        categoryOverrideId: null,
        quantity: '500',
        conversionId: CONV_G,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát',
        confirmExpired: false,
        reasonNote: null
      };
      const h1 = computeAddLotRequestHash(SCOPE_A, cmd);
      const h2 = computeAddLotRequestHash(SCOPE_A, {
        ...cmd,
        quantity: '500.000000',
        categoryOverrideId: undefined,
        confirmExpired: undefined,
        reasonNote: undefined
      });
      expect(h1).toBe(h2);
      expect(computeAddLotRequestHash(SCOPE_B, cmd)).not.toBe(h1);
      expect(computeAddLotRequestHash(SCOPE_A, { ...cmd, quantity: '501' })).not.toBe(h1);
    });
  });
});
