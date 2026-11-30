import { Decimal } from 'decimal.js';
import type { BusinessDate, DecimalString, Id } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { ChangeType, LotState } from '../../contracts/inventory.js';
import { assertValidBusinessDate, diffBusinessDatesDays } from '../shared/clock.js';
import {
  ExactDecimal,
  formatCanonicalDecimal,
  parseDecimalInput,
  roundHalfUp6,
  STORAGE_SCALE
} from '../shared/decimal.js';

/**
 * Pure domain rules for InventoryLot, UC-06 purchase-to-lot conversion, and UC-07 lot management
 * (TKCT-BT-1.0, CSDL §5.3 & §6.1, API_Backend §5.2, DB-T04, DB-T07).
 */

export const MAX_STORAGE_LOCATION_LENGTH = 200;
export const MAX_REASON_NOTE_LENGTH = 1000;
export const EXPIRING_WINDOW_DAYS = 3;

export function validateStorageLocation(
  raw: string,
  fieldName = 'storageLocation'
): string {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_STORAGE_LOCATION_LENGTH) {
    throw AppError.validationFailed('Vị trí bảo quản phải từ 1 đến 200 ký tự.', [
      {
        field: fieldName,
        code: 'INVALID_LENGTH',
        message: `Vị trí bảo quản phải dài từ 1 đến ${MAX_STORAGE_LOCATION_LENGTH} ký tự.`
      }
    ]);
  }
  return trimmed;
}

export function validateReasonNote(
  raw: string | null | undefined,
  options: {
    readonly required: boolean;
    readonly fieldName?: string;
    readonly errorCode?: string;
    readonly requiredMessage?: string;
  }
): string | null {
  const fieldName = options.fieldName ?? 'reasonNote';
  const errorCode = options.errorCode ?? 'VALIDATION_FAILED';

  if (raw === undefined || raw === null) {
    if (options.required) {
      throw AppError.validationFailed(
        options.requiredMessage ?? 'Vui lòng nhập lý do đối soát.',
        [
          {
            field: fieldName,
            code: 'REQUIRED',
            message: options.requiredMessage ?? 'Lý do đối soát là bắt buộc.'
          }
        ],
        errorCode
      );
    }
    return null;
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw AppError.validationFailed(
      options.required
        ? (options.requiredMessage ?? 'Vui lòng nhập lý do đối soát.')
        : 'Không dùng chuỗi rỗng cho trường lý do.',
      [
        {
          field: fieldName,
          code: options.required ? 'REQUIRED' : 'INVALID_LENGTH',
          message: options.required
            ? (options.requiredMessage ?? 'Lý do đối soát là bắt buộc.')
            : 'Nếu gửi lý do thì phải dài từ 1 đến 1000 ký tự; bỏ trống dùng null.'
        }
      ],
      errorCode
    );
  }

  if (trimmed.length > MAX_REASON_NOTE_LENGTH) {
    throw AppError.validationFailed(
      `Lý do đối soát không được vượt quá ${MAX_REASON_NOTE_LENGTH} ký tự.`,
      [
        {
          field: fieldName,
          code: 'INVALID_LENGTH',
          message: `Lý do đối soát tối đa ${MAX_REASON_NOTE_LENGTH} ký tự.`
        }
      ],
      errorCode
    );
  }

  return trimmed;
}

/**
 * UC-06 requires `expiryDate >= businessDate` (Asia/Ho_Chi_Minh) for newly purchased lots.
 * Past expiry dates are rejected with 422 (unlike UC-07 manual reconciliation).
 */
export function validatePurchaseExpiryDate(
  rawExpiryDate: string,
  businessDate: BusinessDate,
  fieldName = 'expiryDate'
): BusinessDate {
  const expiryDate = assertValidBusinessDate(rawExpiryDate, fieldName);
  assertValidBusinessDate(businessDate, 'businessDate');

  if (expiryDate < businessDate) {
    throw AppError.validationFailed(
      'Hạn sử dụng khi mua hàng không được trước ngày mua hiện tại.',
      [
        {
          field: fieldName,
          code: 'PAST_EXPIRY_DATE',
          message: `Hạn sử dụng phải từ ngày ${businessDate} trở đi.`
        }
      ]
    );
  }

  return expiryDate;
}

export interface ValidatedManualExpiry {
  readonly expiryDate: BusinessDate;
  readonly isExpired: boolean;
  readonly reasonNote: string | null;
}

/**
 * UC-07 (I04 addLot / I05 editLot) expiry validation (DB-T07, API/stock.md #i04/#i05):
 * - Past expiryDate (`expiryDate < businessDate`) is allowed ONLY for reconciliation when
 *   `confirmExpired === true` AND a non-empty `reasonNote` (1..1000 chars) is provided.
 * - Otherwise throws 422 `EXPIRED_CONFIRMATION_REQUIRED`.
 */
export function validateManualExpiryDate(
  rawExpiryDate: string,
  businessDate: BusinessDate,
  confirmExpired: boolean,
  rawReasonNote: string | null | undefined
): ValidatedManualExpiry {
  const expiryDate = assertValidBusinessDate(rawExpiryDate, 'expiryDate');
  assertValidBusinessDate(businessDate, 'businessDate');

  const isExpired = expiryDate < businessDate;
  if (isExpired) {
    if (!confirmExpired) {
      throw AppError.validationFailed(
        'Cần xác nhận và lý do nhập lô quá hạn.',
        [
          {
            field: 'confirmExpired',
            code: 'INVALID',
            message: 'Cần xác nhận và lý do nhập lô quá hạn.'
          }
        ],
        'EXPIRED_CONFIRMATION_REQUIRED'
      );
    }

    const reasonNote = validateReasonNote(rawReasonNote, {
      required: true,
      fieldName: 'reasonNote',
      errorCode: 'EXPIRED_CONFIRMATION_REQUIRED',
      requiredMessage: 'Cần nhập lý do đối soát khi ghi nhận lô có hạn sử dụng quá khứ.'
    });

    return { expiryDate, isExpired: true, reasonNote };
  }

  const reasonNote = validateReasonNote(rawReasonNote, {
    required: false,
    fieldName: 'reasonNote'
  });

  return { expiryDate, isExpired: false, reasonNote };
}

export function validateLotFilterDateRange(
  rawExpiryFrom?: string,
  rawExpiryTo?: string
): { readonly expiryFrom?: BusinessDate; readonly expiryTo?: BusinessDate } {
  const expiryFrom =
    rawExpiryFrom !== undefined ? assertValidBusinessDate(rawExpiryFrom, 'expiryFrom') : undefined;
  const expiryTo =
    rawExpiryTo !== undefined ? assertValidBusinessDate(rawExpiryTo, 'expiryTo') : undefined;

  if (expiryFrom && expiryTo && expiryFrom > expiryTo) {
    throw AppError.validationFailed('Khoảng lọc hạn sử dụng không hợp lệ.', [
      {
        field: 'expiryTo',
        code: 'INVALID_DATE_RANGE',
        message: 'expiryTo phải lớn hơn hoặc bằng expiryFrom.'
      }
    ]);
  }

  return { expiryFrom, expiryTo };
}

/**
 * Pure derivation of the 5 LotState values matching SQL view `v_lot_state` (CSDL §6.1).
 */
export function deriveLotState(
  balance: DecimalString,
  expiryDate: BusinessDate,
  businessDate: BusinessDate,
  lastChangeType: ChangeType,
  lastQuantityDelta?: DecimalString | null
): LotState {
  const bal = new ExactDecimal(balance);
  if (bal.gt(0)) {
    const daysLeft = diffBusinessDatesDays(businessDate, expiryDate);
    if (daysLeft > EXPIRING_WINDOW_DAYS) {
      return 'VALID';
    }
    if (daysLeft >= 0) {
      return 'EXPIRING';
    }
    return 'EXPIRED';
  }

  if (lastChangeType === 'USE') {
    return 'USED_UP';
  }
  if (
    lastChangeType === 'EXPIRED_DISCARD' ||
    lastChangeType === 'OTHER_DISCARD' ||
    (lastChangeType === 'CORRECTION' &&
      lastQuantityDelta !== undefined &&
      lastQuantityDelta !== null &&
      new ExactDecimal(lastQuantityDelta).lt(0))
  ) {
    return 'DISCARDED';
  }
  return 'DISCARDED';
}

/**
 * Parses and rounds a positive lot quantity (up to 12 input decimals -> HALF_UP 6 decimals).
 * Rejects <= 0, rounding to 0, or overflow with 422 VALIDATION_FAILED.
 */
export function normalizeLotQuantity(
  raw: string,
  fieldName = 'actualQuantity'
): DecimalString {
  const parsed = parseDecimalInput(raw, fieldName, {
    allowZero: false,
    allowNegative: false
  });
  return roundHalfUp6(parsed, {
    allowZero: false,
    allowNegative: false,
    fieldName
  });
}

/**
 * Formats a NUMERIC(18,6) decimal string with exactly 6 fractional digits
 * matching PostgreSQL `NUMERIC(18,6)::text` and API/stock.md fixtures (e.g. "300.000000").
 */
export function formatStorageDecimal6(value: DecimalString): DecimalString {
  const dec = new ExactDecimal(value);
  return dec.toFixed(STORAGE_SCALE, Decimal.ROUND_HALF_UP);
}

/**
 * Formats a computed `standardQuantity` (`balance * factor`) as a canonical decimal string
 * without trailing fractional zeros or scientific notation (e.g. "0", "150", "1250.5", A-P3-01).
 */
export function formatStandardQuantityDecimal(raw: string | null): DecimalString | null {
  if (raw === null) {
    return null;
  }
  return formatCanonicalDecimal(raw);
}

export interface PurchaseSplitInput {
  readonly itemQuantity: DecimalString;
  readonly neededStandardQuantity: DecimalString;
  readonly itemConversionId: Id;
  readonly itemStandardUnitId: Id;
  readonly actualQuantity: DecimalString;
  readonly actualStandardQuantity: DecimalString;
  readonly actualConversionId: Id;
  readonly actualStandardUnitId: Id;
  readonly confirmExcess: boolean;
}

export type PurchaseSplitOutcome =
  | {
      readonly kind: 'PARTIAL';
      readonly remainingOpenQuantity: DecimalString;
    }
  | {
      readonly kind: 'FULL';
      readonly remainingOpenQuantity: null;
    }
  | {
      readonly kind: 'EXCESS';
      readonly remainingOpenQuantity: null;
    };

/**
 * Pure domain decision for UC-06 purchase comparison & partial split (DB-T04, CSDL §5.3):
 * - Rejects incompatible standard units (e.g. gói vs kg/g) with 422 CONVERSION_UNAVAILABLE.
 * - actual > needed without confirmExcess -> 422 EXCESS_CONFIRMATION_REQUIRED.
 * - actual > needed with confirmExcess -> EXCESS (closes source item with actualQuantity).
 * - actual == needed -> FULL (closes source item directly).
 * - actual < needed -> PARTIAL (keeps source item open with remainingOpenQuantity in item's unit,
 *   splits purchased quantity into a new shopping_item linked to PURCHASE_LINE + lot).
 */
export function evaluatePurchaseSplit(input: PurchaseSplitInput): PurchaseSplitOutcome {
  if (input.actualStandardUnitId !== input.itemStandardUnitId) {
    throw AppError.validationFailed(
      'Đơn vị mua không cùng đại lượng với mặt hàng trong danh sách.',
      [
        {
          field: 'conversionId',
          code: 'CONVERSION_UNAVAILABLE',
          message: 'Không thể đối chiếu đơn vị mua với đơn vị nhu cầu khác đại lượng.'
        }
      ],
      'CONVERSION_UNAVAILABLE'
    );
  }

  const neededStd = new ExactDecimal(input.neededStandardQuantity);
  const actualStd = new ExactDecimal(input.actualStandardQuantity);

  if (actualStd.gt(neededStd)) {
    if (!input.confirmExcess) {
      throw AppError.validationFailed(
        'Số lượng thực mua vượt nhu cầu danh sách. Vui lòng xác nhận mua vượt.',
        [
          {
            field: 'confirmExcess',
            code: 'EXCESS_CONFIRMATION_REQUIRED',
            message: 'Cần đặt confirmExcess=true để xác nhận lượng mua vượt nhu cầu.'
          }
        ],
        'EXCESS_CONFIRMATION_REQUIRED'
      );
    }
    return { kind: 'EXCESS', remainingOpenQuantity: null };
  }

  if (actualStd.eq(neededStd)) {
    return { kind: 'FULL', remainingOpenQuantity: null };
  }

  // Partial purchase: calculate remaining quantity in the open item's original unit
  const itemQty = new ExactDecimal(input.itemQuantity);
  const actualQty = new ExactDecimal(input.actualQuantity);

  let remainingDec: InstanceType<typeof ExactDecimal>;
  if (input.actualConversionId === input.itemConversionId) {
    remainingDec = itemQty.minus(actualQty);
  } else {
    const itemFactor = neededStd.div(itemQty);
    remainingDec = neededStd.minus(actualStd).div(itemFactor);
  }

  const roundedCheck = remainingDec.toDecimalPlaces(STORAGE_SCALE, Decimal.ROUND_HALF_UP);
  if (roundedCheck.lte(0)) {
    return { kind: 'FULL', remainingOpenQuantity: null };
  }

  const remainingOpenQuantity = roundHalfUp6(remainingDec, {
    allowZero: false,
    allowNegative: false,
    fieldName: 'actualQuantity'
  });

  return {
    kind: 'PARTIAL',
    remainingOpenQuantity
  };
}
