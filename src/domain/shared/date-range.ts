import type { BusinessDate } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import { assertValidBusinessDate, diffBusinessDatesDays } from './clock.js';

/**
 * Shared DAY / WEEK period and optional date-range validation
 * used by ShoppingList and MealPlan domain modules (TKCT-BT-1.0, B1-13).
 */

export const MAX_WEEK_SPAN_DAYS = 7;

export type DayOrWeekPeriod = 'DAY' | 'WEEK';

export interface ValidatedDatePeriod {
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
  readonly spanDays: number;
}

export function validateDayOrWeekPeriod(
  periodType: DayOrWeekPeriod,
  startDate: BusinessDate,
  endDate: BusinessDate,
  labels: {
    readonly subject: string;
    readonly typeField: string;
    readonly invalidTypeMessage: string;
    readonly invalidTypeDetail: string;
    readonly endBeforeStartDetail: string;
  }
): ValidatedDatePeriod {
  if (periodType !== 'DAY' && periodType !== 'WEEK') {
    throw AppError.validationFailed(labels.invalidTypeMessage, [
      {
        field: labels.typeField,
        code: 'INVALID_ENUM',
        message: labels.invalidTypeDetail
      }
    ]);
  }

  const validStart = assertValidBusinessDate(startDate, 'startDate');
  const validEnd = assertValidBusinessDate(endDate, 'endDate');
  const diffDays = diffBusinessDatesDays(validStart, validEnd);

  if (diffDays < 0) {
    throw AppError.validationFailed('Ngày kết thúc không được nhỏ hơn ngày bắt đầu.', [
      {
        field: 'endDate',
        code: 'INVALID_DATE_RANGE',
        message: labels.endBeforeStartDetail
      }
    ]);
  }

  const spanDays = diffDays + 1;

  if (periodType === 'DAY' && diffDays !== 0) {
    throw AppError.validationFailed(
      `${labels.subject} theo ngày phải có ngày bắt đầu và kết thúc trùng nhau.`,
      [
        {
          field: 'endDate',
          code: 'INVALID_DAY_PERIOD',
          message: 'Kỳ DAY yêu cầu startDate bằng endDate.'
        }
      ]
    );
  }

  if (periodType === 'WEEK' && spanDays > MAX_WEEK_SPAN_DAYS) {
    throw AppError.validationFailed(
      `${labels.subject} theo tuần chỉ được tối đa ${MAX_WEEK_SPAN_DAYS} ngày.`,
      [
        {
          field: 'endDate',
          code: 'INVALID_WEEK_PERIOD',
          message: `Kỳ WEEK chỉ cho phép khoảng từ 1 đến ${MAX_WEEK_SPAN_DAYS} ngày.`
        }
      ]
    );
  }

  return { startDate: validStart, endDate: validEnd, spanDays };
}

export function validateOptionalDateRange(
  fromDate: BusinessDate | undefined,
  toDate: BusinessDate | undefined,
  fromField: string,
  toField: string
): void {
  if (fromDate !== undefined) {
    assertValidBusinessDate(fromDate, fromField);
  }
  if (toDate !== undefined) {
    assertValidBusinessDate(toDate, toField);
  }
  if (fromDate !== undefined && toDate !== undefined) {
    if (diffBusinessDatesDays(fromDate, toDate) < 0) {
      throw AppError.validationFailed('Khoảng ngày lọc không hợp lệ.', [
        {
          field: toField,
          code: 'INVALID_DATE_RANGE',
          message: `${toField} phải lớn hơn hoặc bằng ${fromField}.`
        }
      ]);
    }
  }
}
