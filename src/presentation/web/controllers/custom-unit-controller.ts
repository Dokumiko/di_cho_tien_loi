import { Router, type NextFunction, type Request, type Response } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { CustomUnitService } from '../../../application/catalog/custom-unit-service.js';
import { AppError } from '../../../contracts/errors.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import {
  assertAllowedBodyKeys,
  assertJsonContentType,
  extractSingleUuidParam,
  isPlainObject,
  parseRequiredStringField,
  requireCaller
} from './request-validators.js';

/**
 * Đơn vị tự tạo của một phạm vi:
 * - POST   /api/v1/scopes/:scopeId/units           { name }
 * - DELETE /api/v1/scopes/:scopeId/units/:unitId
 */
const CREATE_KEYS: ReadonlySet<string> = new Set(['name']);

export class CustomUnitController {
  constructor(private readonly service: CustomUnitService) {}

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleUuidParam(req.params.scopeId, 'scopeId');
      assertJsonContentType(req);
      const body: unknown = req.body;
      if (!isPlainObject(body)) {
        throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
      }
      assertAllowedBodyKeys(body, CREATE_KEYS);
      const result = await this.service.create(caller, scopeId, parseRequiredStringField(body.name, 'name'));
      res.status(result.created ? 201 : 200).json(result.unit);
    } catch (error) {
      next(error);
    }
  };

  remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = requireCaller(req);
      const scopeId = extractSingleUuidParam(req.params.scopeId, 'scopeId');
      await this.service.delete(caller, scopeId, extractSingleUuidParam(req.params.unitId, 'unitId'));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };
}

export function createCustomUnitRouter(
  controller: CustomUnitController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(accessGuard, sessionCookieName);
  router.post('/scopes/:scopeId/units', requireAuth, controller.create);
  router.delete('/scopes/:scopeId/units/:unitId', requireAuth, controller.remove);
  return router;
}
