import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { CatalogQueryService } from '../../../application/admin/catalog-query-service.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery } from '../middleware/pagination.js';
import {
  assertAllowedQueryKeys,
  extractSingleStringQuery,
  requireCaller
} from './request-validators.js';

/**
 * CatalogOptionsController (boundary) for K01 `lookupActiveOptions` [BT-R03].
 * Route: GET /api/v1/catalog/options
 */

const ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set([
  'kind',
  'q',
  'foodId',
  'categoryId',
  'scopeId',
  'page',
  'pageSize'
]);

export class CatalogOptionsController {
  constructor(
    private readonly catalogQueryService: CatalogQueryService,
    private readonly accessGuard?: IAccessGuard,
    private readonly sessionCookieName?: string
  ) {}

  /** K01: GET /api/v1/catalog/options */
  lookupActiveOptions = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, ALLOWED_QUERY_KEYS);

      const page = parsePageQuery(queryObj);
      const kind = extractSingleStringQuery(queryObj, 'kind');
      const q = extractSingleStringQuery(queryObj, 'q');
      const foodId = extractSingleStringQuery(queryObj, 'foodId');
      const categoryId = extractSingleStringQuery(queryObj, 'categoryId');
      const scopeId = extractSingleStringQuery(queryObj, 'scopeId');

      const result = await this.catalogQueryService.lookupActiveOptions(caller, {
        kind,
        q,
        foodId,
        categoryId,
        scopeId,
        page
      });

      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}

export function createCatalogOptionsRouter(
  controller: CatalogOptionsController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(accessGuard, sessionCookieName);
  router.get('/catalog/options', requireAuth, controller.lookupActiveOptions);
  return router;
}
