import { Decimal } from 'decimal.js';
import type { DecimalString } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';

/**
 * Exact decimal utilities (TKCT-BT-1.0, H2).
 * - Storage quantities: NUMERIC(18,6) -> max 12 integer digits, 6 fraction digits.
 * - Conversion factors: NUMERIC(24,12) -> max 12 integer digits, 12 fraction digits.
 * - JSON input: decimal string without exponent, up to 12 fraction digits.
 * - Lot write rounding: HALF_UP to 6 fraction digits once (reject 0 or overflow -> 422).
 * - Positive shortage rounding: ceil(shortage * 10^6) / 10^6.
 */

export const ExactDecimal = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 40
});

export type ExactDecimalValue = InstanceType<typeof ExactDecimal>;

export const MAX_INPUT_FRACTION_DIGITS = 12;
export const STORAGE_SCALE = 6;
export const FACTOR_SCALE = 12;

// Max magnitude for NUMERIC(18,6): 999,999,999,999.999999
export const MAX_STORAGE_QUANTITY = new ExactDecimal('999999999999.999999');
// Max magnitude for NUMERIC(24,12): 999,999,999,999.999999999999
export const MAX_CONVERSION_FACTOR = new ExactDecimal('999999999999.999999999999');

const DECIMAL_STRING_REGEX = /^[+-]?\d+(?:\.\d+)?$/;

export interface ParseDecimalOptions {
  readonly allowZero?: boolean;
  readonly allowNegative?: boolean;
  readonly maxFractionDigits?: number;
}

export interface RoundHalfUp6Options {
  readonly allowZero?: boolean;
  readonly allowNegative?: boolean;
  readonly fieldName?: string;
}

export function isDecimalString(raw: unknown): raw is string {
  return typeof raw === 'string' && DECIMAL_STRING_REGEX.test(raw);
}

export function parseDecimalInput(
  raw: unknown,
  fieldName = 'quantity',
  options: ParseDecimalOptions = {}
): ExactDecimalValue {
  const {
    allowZero = false,
    allowNegative = false,
    maxFractionDigits = MAX_INPUT_FRACTION_DIGITS
  } = options;

  if (typeof raw !== 'string') {
    throw AppError.validationFailed('Giá trị số lượng phải là chuỗi thập phân hợp lệ.', [
      {
        field: fieldName,
        code: 'INVALID_DECIMAL',
        message: 'Giá trị phải là chuỗi số thập phân không dùng ký hiệu khoa học.'
      }
    ]);
  }

  if (!DECIMAL_STRING_REGEX.test(raw)) {
    throw AppError.validationFailed('Giá trị số lượng không đúng định dạng thập phân.', [
      {
        field: fieldName,
        code: 'INVALID_DECIMAL',
        message: 'Chuỗi số không hợp lệ hoặc có chứa ký hiệu khoa học/khoảng trắng.'
      }
    ]);
  }

  const dotIndex = raw.indexOf('.');
  if (dotIndex !== -1) {
    const fractionLength = raw.length - dotIndex - 1;
    if (fractionLength > maxFractionDigits) {
      throw AppError.validationFailed(
        `Số chữ số thập phân vượt quá giới hạn tối đa ${maxFractionDigits}.`,
        [
          {
            field: fieldName,
            code: 'FRACTION_DIGITS_EXCEEDED',
            message: `Chỉ cho phép tối đa ${maxFractionDigits} chữ số thập phân.`
          }
        ]
      );
    }
  }

  const value = new ExactDecimal(raw);
  if (!value.isFinite()) {
    throw AppError.validationFailed('Giá trị số không hợp lệ.', [
      { field: fieldName, code: 'INVALID_DECIMAL', message: 'Giá trị số không hữu hạn.' }
    ]);
  }

  if (!allowNegative && value.isNegative()) {
    throw AppError.validationFailed('Giá trị không được âm.', [
      { field: fieldName, code: 'NEGATIVE_NOT_ALLOWED', message: 'Giá trị không được nhỏ hơn 0.' }
    ]);
  }

  if (!allowZero && value.isZero()) {
    throw AppError.validationFailed('Số lượng phải lớn hơn 0.', [
      { field: fieldName, code: 'POSITIVE_REQUIRED', message: 'Nhập số lượng lớn hơn 0.' }
    ]);
  }

  return value;
}

export function parsePositiveFactor(raw: unknown, fieldName = 'factor'): ExactDecimalValue {
  const value = parseDecimalInput(raw, fieldName, {
    allowZero: false,
    allowNegative: false,
    maxFractionDigits: FACTOR_SCALE
  });

  if (value.abs().gt(MAX_CONVERSION_FACTOR)) {
    throw AppError.validationFailed('Hệ số quy đổi vượt quá phạm vi cho phép.', [
      {
        field: fieldName,
        code: 'NUMERIC_OVERFLOW',
        message: 'Hệ số quy đổi vượt quá giới hạn NUMERIC(24,12).'
      }
    ]);
  }

  return value;
}

export function formatCanonicalDecimal(value: ExactDecimalValue | Decimal | string): DecimalString {
  const dec = value instanceof ExactDecimal ? value : new ExactDecimal(value);
  if (dec.isZero()) {
    return '0';
  }
  const fixed = dec.toFixed();
  if (!fixed.includes('.')) {
    return fixed;
  }
  const trimmed = fixed.replace(/\.?0+$/, '');
  return trimmed === '-0' ? '0' : trimmed;
}

export function roundHalfUp6(
  value: ExactDecimalValue | Decimal,
  options: RoundHalfUp6Options = {}
): DecimalString {
  const { allowZero = false, allowNegative = false, fieldName = 'quantity' } = options;
  const dec = new ExactDecimal(value);
  const rounded = dec.toDecimalPlaces(STORAGE_SCALE, Decimal.ROUND_HALF_UP);

  if (rounded.abs().gt(MAX_STORAGE_QUANTITY)) {
    throw AppError.validationFailed('Số lượng sau làm tròn vượt quá phạm vi lưu trữ.', [
      {
        field: fieldName,
        code: 'NUMERIC_OVERFLOW',
        message: 'Giá trị vượt quá giới hạn NUMERIC(18,6).'
      }
    ]);
  }

  if (!allowNegative && rounded.isNegative()) {
    throw AppError.validationFailed('Số lượng sau làm tròn không được âm.', [
      {
        field: fieldName,
        code: 'NEGATIVE_NOT_ALLOWED',
        message: 'Giá trị không được nhỏ hơn 0.'
      }
    ]);
  }

  if (!allowZero && rounded.isZero()) {
    throw AppError.validationFailed('Số lượng sau làm tròn về 0, không thể ghi nhận.', [
      {
        field: fieldName,
        code: 'ROUNDED_TO_ZERO',
        message: 'Số lượng quá nhỏ, sau khi làm tròn 6 chữ số thập phân bị về 0.'
      }
    ]);
  }

  return formatCanonicalDecimal(rounded);
}

export function ceilShortage6(
  shortage: ExactDecimalValue | Decimal,
  fieldName = 'proposedPurchaseQuantity'
): DecimalString {
  const dec = new ExactDecimal(shortage);
  if (dec.lte(0)) {
    return '0';
  }

  const ceiled = dec.toDecimalPlaces(STORAGE_SCALE, Decimal.ROUND_CEIL);

  if (ceiled.gt(MAX_STORAGE_QUANTITY)) {
    throw AppError.validationFailed('Lượng thiếu vượt quá phạm vi lưu trữ.', [
      {
        field: fieldName,
        code: 'NUMERIC_OVERFLOW',
        message: 'Giá trị vượt quá giới hạn NUMERIC(18,6).'
      }
    ]);
  }

  return formatCanonicalDecimal(ceiled);
}
