import type { BusinessDate } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { ListStatus, PeriodType } from '../../contracts/shopping.js';
import {
  MAX_WEEK_SPAN_DAYS,
  validateDayOrWeekPeriod,
  validateOptionalDateRange
} from '../shared/date-range.js';

/**
 * Pure domain rules for ShoppingList (TKCT-BT-1.0, UC-05, ST-08–ST-13, GT-04, CSDL §5.3).
 */

export const MAX_SHOPPING_LIST_NAME_LENGTH = 200;
export { MAX_WEEK_SPAN_DAYS };
export const MAX_SHOPPING_ITEMS_PER_REQUEST = 100;

export function validateListName(raw: string, fieldName = 'name'): string {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_SHOPPING_LIST_NAME_LENGTH) {
    throw AppError.validationFailed('Tên danh sách phải từ 1 đến 200 ký tự.', [
      {
        field: fieldName,
        code: 'INVALID_LENGTH',
        message: `Tên danh sách phải dài từ 1 đến ${MAX_SHOPPING_LIST_NAME_LENGTH} ký tự.`
      }
    ]);
  }
  return trimmed;
}

export function validateListPeriod(
  periodType: PeriodType,
  startDate: BusinessDate,
  endDate: BusinessDate
): { readonly startDate: BusinessDate; readonly endDate: BusinessDate; readonly spanDays: number } {
  return validateDayOrWeekPeriod(periodType, startDate, endDate, {
    subject: 'Danh sách',
    typeField: 'periodType',
    invalidTypeMessage: 'Loại kỳ danh sách không hợp lệ.',
    invalidTypeDetail: 'Loại kỳ phải là DAY hoặc WEEK.',
    endBeforeStartDetail: 'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.'
  });
}

export function validateListFilterDateRange(
  fromDate?: BusinessDate,
  toDate?: BusinessDate
): void {
  validateOptionalDateRange(fromDate, toDate, 'fromDate', 'toDate');
}

/**
 * Derives SHOPPING_LIST.status from open unpurchased items and purchased items (GT-04, CSDL §5.3, H3):
 * - No visible unpurchased items remaining -> COMPLETED
 * - Has visible unpurchased items and at least 1 purchased item -> SHOPPING
 * - Has visible unpurchased items and 0 purchased items -> DRAFT
 */
export function deriveListStatus(
  openUnpurchasedCount: number,
  purchasedCount: number
): ListStatus {
  if (openUnpurchasedCount <= 0) {
    return 'COMPLETED';
  }
  if (purchasedCount > 0) {
    return 'SHOPPING';
  }
  return 'DRAFT';
}
