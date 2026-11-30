import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import {
  ExactDecimal,
  ceilShortage6,
  formatCanonicalDecimal,
  parseDecimalInput,
  parsePositiveFactor,
  roundHalfUp6
} from '../../../src/domain/shared/decimal.js';

describe('domain/shared/decimal (H2 number rules)', () => {
  describe('parseDecimalInput - fraction digit boundaries (0, 6, 12, 13)', () => {
    it('accepts 0 fraction digits', () => {
      const result = parseDecimalInput('500', 'quantity');
      expect(formatCanonicalDecimal(result)).toBe('500');
    });

    it('accepts 6 fraction digits', () => {
      const result = parseDecimalInput('1.123456', 'quantity');
      expect(formatCanonicalDecimal(result)).toBe('1.123456');
    });

    it('accepts 12 fraction digits (upper boundary)', () => {
      const result = parseDecimalInput('0.123456789012', 'quantity');
      expect(formatCanonicalDecimal(result)).toBe('0.123456789012');
    });

    it('rejects 13 fraction digits with 422 FRACTION_DIGITS_EXCEEDED', () => {
      try {
        parseDecimalInput('0.1234567890123', 'quantity');
        expect.fail('Expected AppError');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.code).toBe('VALIDATION_FAILED');
        expect(appErr.fieldErrors?.[0]?.code).toBe('FRACTION_DIGITS_EXCEEDED');
      }
    });

    it('rejects JS number float, exponent notation, whitespace, and non-numeric strings', () => {
      const invalidInputs: unknown[] = [500, 0.1, '1e5', '1E-3', ' 10', '10 ', '.5', '5.', '', 'abc'];
      for (const raw of invalidInputs) {
        expect(() => parseDecimalInput(raw, 'quantity')).toThrowError(AppError);
      }
    });

    it('enforces allowZero and allowNegative flags', () => {
      expect(() => parseDecimalInput('0', 'quantity')).toThrowError(AppError);
      expect(() => parseDecimalInput('-1', 'quantity')).toThrowError(AppError);

      expect(formatCanonicalDecimal(parseDecimalInput('0', 'targetBalance', { allowZero: true }))).toBe('0');
      expect(
        formatCanonicalDecimal(parseDecimalInput('-5.25', 'delta', { allowNegative: true }))
      ).toBe('-5.25');
    });
  });

  describe('roundHalfUp6 - lot write rounding', () => {
    it('rejects 0.0000004 rounding to 0 with 422 ROUNDED_TO_ZERO', () => {
      const tiny = new ExactDecimal('0.0000004');
      try {
        roundHalfUp6(tiny, { fieldName: 'actualQuantity' });
        expect.fail('Expected AppError');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.statusCode).toBe(422);
        expect(appErr.fieldErrors?.[0]?.code).toBe('ROUNDED_TO_ZERO');
      }
    });

    it('allows 0.0000004 to round to 0 only when allowZero is true', () => {
      expect(roundHalfUp6(new ExactDecimal('0.0000004'), { allowZero: true })).toBe('0');
    });

    it('rounds 0.0000005 HALF_UP to 0.000001', () => {
      expect(roundHalfUp6(new ExactDecimal('0.0000005'))).toBe('0.000001');
    });

    it('strips trailing zeros after rounding', () => {
      expect(roundHalfUp6(new ExactDecimal('500.0000004'))).toBe('500');
      expect(roundHalfUp6(new ExactDecimal('12.340000'))).toBe('12.34');
    });

    it('rejects overflow beyond NUMERIC(18,6) with 422 NUMERIC_OVERFLOW', () => {
      expect(() => roundHalfUp6(new ExactDecimal('999999999999.9999995'))).toThrowError(AppError);
      expect(roundHalfUp6(new ExactDecimal('999999999999.999999'))).toBe('999999999999.999999');
    });
  });

  describe('ceilShortage6 - positive shortage ceiling', () => {
    it('rounds 0.0000004 up to 0.000001 so positive shortage never becomes 0', () => {
      expect(ceilShortage6(new ExactDecimal('0.0000004'))).toBe('0.000001');
    });

    it('keeps exact 6-decimal values unchanged', () => {
      expect(ceilShortage6(new ExactDecimal('0.000001'))).toBe('0.000001');
      expect(ceilShortage6(new ExactDecimal('300'))).toBe('300');
    });

    it('returns 0 for zero or negative values', () => {
      expect(ceilShortage6(new ExactDecimal('0'))).toBe('0');
      expect(ceilShortage6(new ExactDecimal('-10'))).toBe('0');
    });

    it('rejects overflow beyond NUMERIC(18,6)', () => {
      expect(() => ceilShortage6(new ExactDecimal('1000000000000'))).toThrowError(AppError);
    });
  });

  describe('parsePositiveFactor - NUMERIC(24,12)', () => {
    it('accepts valid positive factor up to 12 fraction digits', () => {
      expect(formatCanonicalDecimal(parsePositiveFactor('0.001'))).toBe('0.001');
      expect(formatCanonicalDecimal(parsePositiveFactor('1000.000000000001'))).toBe(
        '1000.000000000001'
      );
    });

    it('rejects 0, negative, 13 decimals, and overflow', () => {
      expect(() => parsePositiveFactor('0')).toThrowError(AppError);
      expect(() => parsePositiveFactor('-1')).toThrowError(AppError);
      expect(() => parsePositiveFactor('1.0000000000001')).toThrowError(AppError);
      expect(() => parsePositiveFactor('1000000000000')).toThrowError(AppError);
    });
  });
});
