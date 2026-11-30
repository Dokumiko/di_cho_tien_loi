import type { IAccessGuard } from '../../contracts/access.js';
import type { Caller, Clock, Id } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import {
  type FoodReportReadRepository,
  type ReportFilter,
  type ReportView
} from '../../contracts/reports.js';
import {
  buildFoodReportView,
  normalizeReportFilter
} from '../../domain/reports/report-aggregator.js';

/**
 * ReportQueryService (TKCT-BT-1.0, UC-13, F1, SQ-13).
 * Read-only service: authorizes READ on scope, validates filter, reads snapshot at `asOf`,
 * and translates repository QUERY_FAILED into 503 REPORT_SOURCE_UNAVAILABLE (never fake zeros).
 */

export class ReportQueryService {
  constructor(
    private readonly accessGuard: IAccessGuard,
    private readonly foodReportRepo: FoodReportReadRepository,
    private readonly clock: Clock
  ) {}

  async get(
    caller: Caller,
    scopeId: Id,
    filter: Partial<ReportFilter>
  ): Promise<ReportView> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    const normalized = normalizeReportFilter(filter);
    const asOf = this.clock.nowInstant();
    const asOfBusinessDate = this.clock.todayBusinessDate();

    try {
      const raw = await this.foodReportRepo.read(access, normalized, asOf, asOfBusinessDate);
      return buildFoodReportView(access.scopeId, normalized, asOf, raw);
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError({
        statusCode: 503,
        code: 'REPORT_SOURCE_UNAVAILABLE',
        message: 'Chưa tải được báo cáo.',
        cause: error
      });
    }
  }
}
