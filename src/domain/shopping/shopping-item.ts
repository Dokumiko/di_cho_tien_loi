import type { BusinessDate, DecimalString, Id } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import { parseDecimalInput, roundHalfUp6 } from '../shared/decimal.js';

/**
 * Pure domain rules for ShoppingItem (TKCT-BT-1.0, UC-05, CSDL §5.3, API_Backend §5.2).
 */

export const MAX_ITEM_NAME_LENGTH = 200;

export function validateItemEnteredName(raw: string, fieldName = 'enteredName'): string {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_ITEM_NAME_LENGTH) {
    throw AppError.validationFailed('Tên mặt hàng phải từ 1 đến 200 ký tự.', [
      {
        field: fieldName,
        code: 'INVALID_LENGTH',
        message: `Tên mặt hàng phải dài từ 1 đến ${MAX_ITEM_NAME_LENGTH} ký tự.`
      }
    ]);
  }
  return trimmed;
}

/**
 * Parses a positive decimal quantity (up to 12 fraction digits) and rounds HALF_UP to 6 digits.
 * Rejects <= 0, rounding to 0, or overflow with 422 VALIDATION_FAILED.
 */
export function normalizeShoppingItemQuantity(
  raw: string,
  fieldName = 'quantity'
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

export interface OpenItemBusinessKeyInput {
  readonly sourcePlanId: Id | null;
  readonly foodId: Id | null;
  readonly needDate: BusinessDate | null;
  readonly standardUnitId: Id;
  readonly enteredName: string;
}

/**
 * Computes the business uniqueness key for an open (unpurchased, visible) shopping item
 * per CSDL §5.3: `(list_id, source_plan_id, food_id, need_date, standard_unit_id)`.
 * For free-text items (`foodId === null`), uses normalized enteredName + standardUnitId
 * so duplicate open free-text entries are also caught deterministically.
 */
export function computeOpenItemBusinessKey(input: OpenItemBusinessKeyInput): string {
  if (input.foodId !== null) {
    return `STD|${input.sourcePlanId ?? ''}|${input.foodId}|${input.needDate ?? ''}|${input.standardUnitId}`;
  }
  const normalizedName = input.enteredName.trim().toLowerCase();
  return `RAW|${input.sourcePlanId ?? ''}|${normalizedName}|${input.standardUnitId}`;
}

export function assertNoDuplicateOpenItemKey(
  existingKeys: ReadonlySet<string>,
  candidateKey: string,
  fieldName = 'foodId'
): void {
  if (existingKeys.has(candidateKey)) {
    throw AppError.conflict(
      'DUPLICATE_OPEN_ITEM',
      'Mặt hàng mở cùng thực phẩm, nguồn và đơn vị chuẩn đã tồn tại trong danh sách.',
      [
        {
          field: fieldName,
          code: 'DUPLICATE_OPEN_ITEM',
          message: 'Đã có dòng chưa mua trùng khóa nghiệp vụ trong danh sách này.'
        }
      ]
    );
  }
}

export function assertPlanSourceRequiresStandardFood(
  sourcePlanId: Id | null,
  foodId: Id | null
): void {
  if (sourcePlanId !== null && foodId === null) {
    throw AppError.validationFailed(
      'Dòng có nguồn kế hoạch bắt buộc sử dụng thực phẩm chuẩn.',
      [
        {
          field: 'foodId',
          code: 'STANDARD_FOOD_REQUIRED',
          message: 'Không thể đổi dòng sinh từ kế hoạch sang tên tự do khi vẫn giữ nguồn kế hoạch.'
        }
      ]
    );
  }
}
