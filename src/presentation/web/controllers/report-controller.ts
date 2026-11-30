import { Router, type NextFunction, type Request, type Response } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { ReportBucket, ReportFilter, ReportType } from '../../../contracts/reports.js';
import type { ReportQueryService } from '../../../application/reports/report-query-service.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import {
  assertAllowedQueryKeys,
  extractSingleStringQuery,
  extractSingleUuidParam,
  requireCaller
} from './request-validators.js';

/**
 * ReportController (TKCT-BT-1.0, UC-13, F1, SQ-13).
 * Endpoint:
 *  - F1: GET /api/v1/scopes/:scopeId/reports/food
 */

const ALLOWED_REPORT_QUERY_KEYS: ReadonlySet<string> = new Set([
  'fromDate',
  'toDate',
  'categoryId',
  'unitId',
  'reportType',
  'bucket'
]);

export class ReportController {
  constructor(private readonly reportQueryService: ReportQueryService) {}

  getFoodReport = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleUuidParam(req.params.scopeId, 'scopeId');
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, ALLOWED_REPORT_QUERY_KEYS);

      const filter: Partial<ReportFilter> = {
        fromDate: extractSingleStringQuery(queryObj, 'fromDate', true),
        toDate: extractSingleStringQuery(queryObj, 'toDate', true),
        categoryId: extractSingleStringQuery(queryObj, 'categoryId', true),
        unitId: extractSingleStringQuery(queryObj, 'unitId', true),
        reportType: extractSingleStringQuery(queryObj, 'reportType', true) as ReportType | undefined,
        bucket: extractSingleStringQuery(queryObj, 'bucket', true) as ReportBucket | undefined
      };

      const view = await this.reportQueryService.get(caller, scopeId, filter);
      res.status(200).json(view);
    } catch (error) {
      next(error);
    }
  };
}

export function createReportRouter(
  controller: ReportController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(accessGuard, sessionCookieName);

  // F1: GET /api/v1/scopes/:scopeId/reports/food
  router.get('/scopes/:scopeId/reports/food', requireAuth, controller.getFoodReport);

  return router;
}
