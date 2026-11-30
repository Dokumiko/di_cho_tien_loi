import type { Instant, Page, PageQuery } from './common.js';

/**
 * Shared page-envelope builder accessible from contracts, application, adapters,
 * and presentation layers without reverse dependencies (TKCT-BT-1.0, H5, B1-07).
 */
export function buildPage<T>(
  items: T[],
  pageQuery: PageQuery,
  total: number,
  capturedAt: Instant
): Page<T> {
  return {
    items,
    page: pageQuery.page,
    pageSize: pageQuery.pageSize,
    total,
    capturedAt
  };
}
