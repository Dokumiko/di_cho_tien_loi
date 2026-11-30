import type {
  CatalogStatus,
  ConversionUseMode,
  StandardQuantity
} from '../../contracts/catalog.js';
import type { DecimalString, Id, Version } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import {
  ExactDecimal,
  formatCanonicalDecimal,
  parseDecimalInput,
  parsePositiveFactor,
  roundHalfUp6
} from '../shared/decimal.js';

/**
 * Pure domain policy for measurement unit conversions (TKCT-BT-1.0, H2 & DB-T10).
 *
 * Invariants:
 * - Same `dimensionCode` between `fromUnit` and `toUnit` (forbids COUNT_* <-> MASS/VOLUME and MASS <-> VOLUME).
 * - Target unit must be standard: MASS -> 'g', VOLUME -> 'ml', COUNT_* -> identity (fromUnit == toUnit).
 * - Conversion factor > 0 within NUMERIC(24,12); identity conversion must have factor == 1.
 * - `NEW` mode requires enabled=true and both units ACTIVE.
 * - `HISTORICAL` mode reads immutable revision even when disabled/inactive.
 * - Converted quantity rounding to 0 at 6 decimal places or overflowing NUMERIC(18,6) is rejected with 422.
 */

export const MASS_STANDARD_UNIT_CODE = 'g';
export const VOLUME_STANDARD_UNIT_CODE = 'ml';

const COUNT_DIMENSION_REGEX = /^COUNT_[A-Z0-9_]+$/;

export interface UnitDescriptor {
  readonly unitId: Id;
  readonly code: string;
  readonly name: string;
  readonly dimensionCode: string;
  readonly status: CatalogStatus;
}

export interface ConversionRecord {
  readonly conversionId: Id;
  readonly revisionNo: Version;
  readonly factor: DecimalString;
  readonly enabled: boolean;
  readonly fromUnit: UnitDescriptor;
  readonly toUnit: UnitDescriptor;
}

export interface ValidatedConversion {
  readonly conversionId: Id;
  readonly revisionNo: Version;
  readonly factorDecimal: ReturnType<typeof parsePositiveFactor>;
  readonly fromUnitId: Id;
  readonly standardUnitId: Id;
  readonly dimensionCode: string;
}

export function isValidDimensionCode(dimensionCode: string): boolean {
  return (
    dimensionCode === 'MASS' ||
    dimensionCode === 'VOLUME' ||
    COUNT_DIMENSION_REGEX.test(dimensionCode)
  );
}

export function isCountDimension(dimensionCode: string): boolean {
  return COUNT_DIMENSION_REGEX.test(dimensionCode);
}

export function isStandardTarget(
  fromUnit: Pick<UnitDescriptor, 'unitId' | 'code' | 'dimensionCode'>,
  toUnit: Pick<UnitDescriptor, 'unitId' | 'code' | 'dimensionCode'>
): boolean {
  if (!isValidDimensionCode(fromUnit.dimensionCode) || !isValidDimensionCode(toUnit.dimensionCode)) {
    return false;
  }
  if (fromUnit.dimensionCode !== toUnit.dimensionCode) {
    return false;
  }

  const normalizedToCode = toUnit.code.trim().toLowerCase();
  if (toUnit.dimensionCode === 'MASS') {
    return normalizedToCode === MASS_STANDARD_UNIT_CODE;
  }
  if (toUnit.dimensionCode === 'VOLUME') {
    return normalizedToCode === VOLUME_STANDARD_UNIT_CODE;
  }
  // COUNT_* must convert only to itself (identity)
  return fromUnit.unitId === toUnit.unitId;
}

export function validateConversion(
  record: ConversionRecord,
  use: ConversionUseMode = 'NEW'
): ValidatedConversion {
  const { fromUnit, toUnit } = record;

  if (!isValidDimensionCode(fromUnit.dimensionCode) || !isValidDimensionCode(toUnit.dimensionCode)) {
    throw AppError.validationFailed(
      'Đại lượng của đơn vị quy đổi không hợp lệ.',
      [
        {
          field: 'conversionId',
          code: 'CONVERSION_UNAVAILABLE',
          message: 'Đơn vị có đại lượng không được hỗ trợ.'
        }
      ],
      'CONVERSION_UNAVAILABLE'
    );
  }

  if (fromUnit.dimensionCode !== toUnit.dimensionCode) {
    throw AppError.validationFailed(
      'Không thể quy đổi giữa hai đơn vị khác đại lượng.',
      [
        {
          field: 'conversionId',
          code: 'CONVERSION_UNAVAILABLE',
          message: `Không thể quy đổi từ ${fromUnit.dimensionCode} sang ${toUnit.dimensionCode}.`
        }
      ],
      'CONVERSION_UNAVAILABLE'
    );
  }

  if (!isStandardTarget(fromUnit, toUnit)) {
    throw AppError.validationFailed(
      'Đơn vị đích của tỷ lệ quy đổi không phải đơn vị chuẩn hợp lệ.',
      [
        {
          field: 'conversionId',
          code: 'CONVERSION_UNAVAILABLE',
          message: 'Đích chuẩn phải là g (khối lượng), ml (thể tích) hoặc chính đơn vị đếm.'
        }
      ],
      'CONVERSION_UNAVAILABLE'
    );
  }

  let factorDecimal;
  try {
    factorDecimal = parsePositiveFactor(record.factor, 'factor');
  } catch {
    throw AppError.validationFailed(
      'Hệ số quy đổi không hợp lệ (phải lớn hơn 0).',
      [
        {
          field: 'conversionId',
          code: 'CONVERSION_UNAVAILABLE',
          message: 'Hệ số quy đổi phải lớn hơn 0 và nằm trong giới hạn NUMERIC(24,12).'
        }
      ],
      'CONVERSION_UNAVAILABLE'
    );
  }

  if (fromUnit.unitId === toUnit.unitId && !factorDecimal.eq(1)) {
    throw AppError.validationFailed(
      'Quy đổi đồng nhất phải có hệ số bằng 1.',
      [
        {
          field: 'conversionId',
          code: 'CONVERSION_UNAVAILABLE',
          message: 'Đơn vị nguồn và đích trùng nhau bắt buộc có hệ số bằng 1.'
        }
      ],
      'CONVERSION_UNAVAILABLE'
    );
  }

  if (use === 'NEW') {
    if (!record.enabled) {
      throw AppError.validationFailed(
        'Phiên bản quy đổi đơn vị đã ngừng sử dụng cho giao dịch mới.',
        [
          {
            field: 'conversionId',
            code: 'CONVERSION_UNAVAILABLE',
            message: 'Tỷ lệ quy đổi hiện không còn được bật cho nhập mới.'
          }
        ],
        'CONVERSION_UNAVAILABLE'
      );
    }

    if (fromUnit.status !== 'ACTIVE' || toUnit.status !== 'ACTIVE') {
      throw AppError.validationFailed(
        'Đơn vị đo lường đã ngừng hoạt động cho giao dịch mới.',
        [
          {
            field: 'conversionId',
            code: 'CONVERSION_UNAVAILABLE',
            message: 'Đơn vị nguồn hoặc đích hiện không còn ở trạng thái ACTIVE.'
          }
        ],
        'CONVERSION_UNAVAILABLE'
      );
    }
  }

  return {
    conversionId: record.conversionId,
    revisionNo: record.revisionNo,
    factorDecimal,
    fromUnitId: fromUnit.unitId,
    standardUnitId: toUnit.unitId,
    dimensionCode: fromUnit.dimensionCode
  };
}

export function convertQuantityToStandard(
  quantity: DecimalString,
  record: ConversionRecord,
  use: ConversionUseMode
): StandardQuantity {
  const qtyDecimal = parseDecimalInput(quantity, 'quantity', {
    allowZero: false,
    allowNegative: false
  });
  const validated = validateConversion(record, use);
  const product = new ExactDecimal(qtyDecimal).mul(validated.factorDecimal);

  // Guard against rounding to zero at storage scale (6 decimals) or NUMERIC(18,6) overflow
  roundHalfUp6(product, {
    allowZero: false,
    allowNegative: false,
    fieldName: 'quantity'
  });

  return {
    value: formatCanonicalDecimal(product),
    standardUnitId: validated.standardUnitId,
    fromUnitId: validated.fromUnitId,
    conversionId: validated.conversionId,
    revisionNo: validated.revisionNo,
    dimensionCode: validated.dimensionCode
  };
}

export const ConversionPolicy = {
  isValidDimensionCode,
  isCountDimension,
  isStandardTarget,
  validateConversion,
  convertQuantityToStandard
} as const;
