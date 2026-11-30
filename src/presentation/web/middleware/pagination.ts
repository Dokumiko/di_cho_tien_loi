import type { Id, PageQuery } from '../../../contracts/common.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import { isUuid } from '../../../domain/shared/identifiers.js';
export { buildPage } from '../../../contracts/pagination.js';

/**
 * Pagination & UUID parameter parsing helpers (TKCT-BT-1.0, H5 & API_Backend §5).
 * Defaults: page = 1, pageSize = 20; valid page >= 1, 1 <= pageSize <= 100.
 */

export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

const POSITIVE_INT_REGEX = /^\d+$/;

function extractSingleQueryValue(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw === 'string') {
    return raw;
  }
  if (Array.isArray(raw)) {
    return undefined;
  }
  return String(raw);
}

export function parsePageQuery(query: Readonly<Record<string, unknown>>): PageQuery {
  const fieldErrors: FieldError[] = [];

  let page = DEFAULT_PAGE;
  if (query.page !== undefined) {
    const rawPage = extractSingleQueryValue(query.page);
    if (rawPage === undefined || !POSITIVE_INT_REGEX.test(rawPage)) {
      fieldErrors.push({
        field: 'page',
        code: 'INVALID_INTEGER',
        message: 'Tham số page phải là số nguyên dương (>= 1).'
      });
    } else {
      const parsed = Number.parseInt(rawPage, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        fieldErrors.push({
          field: 'page',
          code: 'OUT_OF_RANGE',
          message: 'Tham số page phải lớn hơn hoặc bằng 1.'
        });
      } else {
        page = parsed;
      }
    }
  }

  let pageSize = DEFAULT_PAGE_SIZE;
  if (query.pageSize !== undefined) {
    const rawPageSize = extractSingleQueryValue(query.pageSize);
    if (rawPageSize === undefined || !POSITIVE_INT_REGEX.test(rawPageSize)) {
      fieldErrors.push({
        field: 'pageSize',
        code: 'INVALID_INTEGER',
        message: 'Tham số pageSize phải là số nguyên từ 1 đến 100.'
      });
    } else {
      const parsed = Number.parseInt(rawPageSize, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_PAGE_SIZE) {
        fieldErrors.push({
          field: 'pageSize',
          code: 'OUT_OF_RANGE',
          message: `Tham số pageSize phải nằm trong khoảng 1..${MAX_PAGE_SIZE}.`
        });
      } else {
        pageSize = parsed;
      }
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Tham số phân trang không hợp lệ.', fieldErrors);
  }

  return { page, pageSize };
}

export function parseUuidParam(value: unknown, fieldName = 'id'): Id {
  if (typeof value !== 'string' || !isUuid(value)) {
    throw AppError.malformedRequest(`Tham số ${fieldName} không phải UUID hợp lệ.`, [
      {
        field: fieldName,
        code: 'INVALID_UUID',
        message: 'Giá trị phải đúng định dạng UUID.'
      }
    ]);
  }
  return value.toLowerCase();
}
