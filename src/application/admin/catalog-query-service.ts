import type { IAccessGuard } from '../../contracts/access.js';
import type {
  CatalogLookup,
  CatalogOption,
  CatalogOptionFilter,
  CatalogOptionKind
} from '../../contracts/catalog.js';
import type { Caller, Page, PageQuery } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import { isUuid } from '../../domain/shared/identifiers.js';

/**
 * Application service for K01 (`GET /api/v1/catalog/options`, [BT-R03]).
 * Read-only lookup of active catalog options for user forms; never reads inventory or profile data.
 */

export const MAX_SEARCH_QUERY_LENGTH = 200;

const VALID_OPTION_KINDS: ReadonlySet<CatalogOptionKind> = new Set([
  'FOOD',
  'CATEGORY',
  'CONVERSION',
  'DIETARY_RULE'
]);

export interface LookupActiveOptionsQuery {
  readonly kind: string | undefined;
  readonly q?: string;
  readonly foodId?: string;
  readonly categoryId?: string;
  readonly scopeId?: string;
  readonly page: PageQuery;
}

export class CatalogQueryService {
  constructor(
    private readonly catalogLookup: Pick<CatalogLookup, 'listActiveOptions'>,
    private readonly accessGuard: Pick<IAccessGuard, 'authorize'>
  ) {}

  async lookupActiveOptions(
    caller: Caller,
    query: LookupActiveOptionsQuery
  ): Promise<Page<CatalogOption>> {
    if (caller.role !== 'USER') {
      throw AppError.forbidden('Chỉ tài khoản người dùng mới được tra cứu danh mục chọn cho biểu mẫu.');
    }

    const fieldErrors: FieldError[] = [];

    if (!query.kind || !VALID_OPTION_KINDS.has(query.kind as CatalogOptionKind)) {
      fieldErrors.push({
        field: 'kind',
        code: 'INVALID',
        message: 'Tham số kind phải là một trong: FOOD, CATEGORY, CONVERSION, DIETARY_RULE.'
      });
    }

    let trimmedQ: string | undefined;
    if (query.q !== undefined) {
      const normalized = query.q.trim();
      if (normalized.length > MAX_SEARCH_QUERY_LENGTH) {
        fieldErrors.push({
          field: 'q',
          code: 'MAX_LENGTH',
          message: `Từ khóa tìm kiếm không được vượt quá ${MAX_SEARCH_QUERY_LENGTH} ký tự.`
        });
      } else if (normalized.length > 0) {
        trimmedQ = normalized;
      }
    }

    let normalizedFoodId: string | undefined;
    if (query.foodId !== undefined && query.foodId !== '') {
      if (query.kind && query.kind !== 'CONVERSION') {
        fieldErrors.push({
          field: 'foodId',
          code: 'UNSUPPORTED_FILTER',
          message: 'Tham số foodId chỉ được dùng khi kind=CONVERSION.'
        });
      } else if (!isUuid(query.foodId)) {
        fieldErrors.push({
          field: 'foodId',
          code: 'INVALID_UUID',
          message: 'Tham số foodId phải là UUID hợp lệ.'
        });
      } else {
        normalizedFoodId = query.foodId.toLowerCase();
      }
    }

    let normalizedCategoryId: string | undefined;
    if (query.categoryId !== undefined && query.categoryId !== '') {
      if (query.kind && query.kind !== 'FOOD') {
        fieldErrors.push({
          field: 'categoryId',
          code: 'UNSUPPORTED_FILTER',
          message: 'Tham số categoryId chỉ được dùng khi kind=FOOD.'
        });
      } else if (!isUuid(query.categoryId)) {
        fieldErrors.push({
          field: 'categoryId',
          code: 'INVALID_UUID',
          message: 'Tham số categoryId phải là UUID hợp lệ.'
        });
      } else {
        normalizedCategoryId = query.categoryId.toLowerCase();
      }
    }

    let normalizedScopeId: string | undefined;
    if (query.scopeId !== undefined && query.scopeId !== '') {
      if (query.kind && query.kind !== 'CONVERSION') {
        fieldErrors.push({
          field: 'scopeId',
          code: 'UNSUPPORTED_FILTER',
          message: 'Tham số scopeId chỉ được dùng khi kind=CONVERSION.'
        });
      } else if (!isUuid(query.scopeId)) {
        fieldErrors.push({
          field: 'scopeId',
          code: 'INVALID_UUID',
          message: 'Tham số scopeId phải là UUID hợp lệ.'
        });
      } else {
        normalizedScopeId = query.scopeId.toLowerCase();
      }
    }

    if (fieldErrors.length > 0) {
      throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', fieldErrors);
    }

    if (normalizedScopeId !== undefined) {
      await this.accessGuard.authorize(caller, normalizedScopeId, 'READ');
    }

    const filter: CatalogOptionFilter = {
      ...(trimmedQ !== undefined ? { q: trimmedQ } : {}),
      ...(normalizedFoodId !== undefined ? { foodId: normalizedFoodId } : {}),
      ...(normalizedCategoryId !== undefined ? { categoryId: normalizedCategoryId } : {}),
      ...(normalizedScopeId !== undefined ? { scopeId: normalizedScopeId } : {})
    };

    return this.catalogLookup.listActiveOptions(
      query.kind as CatalogOptionKind,
      filter,
      query.page
    );
  }
}
