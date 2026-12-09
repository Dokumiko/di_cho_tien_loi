import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import { AppError } from '../../../contracts/errors.js';
import type { PushSubscriptionService } from '../../../application/reminders/push-subscription-service.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import {
  assertAllowedBodyKeys,
  assertJsonContentType,
  isPlainObject,
  parseRequiredStringField,
  requireCaller
} from './request-validators.js';

/**
 * PushController (PWA Web Push):
 * - P01: GET  /api/v1/push/public-key          -> { publicKey: string | null } (null = push off)
 * - P02: POST /api/v1/push/subscriptions        body = PushSubscription.toJSON() -> 204
 * - P03: POST /api/v1/push/subscriptions/remove body = { endpoint }             -> 204
 * P03 is a POST because DELETE must not carry a body here and the endpoint does not belong in a URL.
 */

const SUBSCRIBE_KEYS = new Set(['endpoint', 'expirationTime', 'keys']);
const SUBSCRIBE_KEY_KEYS = new Set(['p256dh', 'auth']);
const REMOVE_KEYS = new Set(['endpoint']);

function requireObjectBody(req: Request): Record<string, unknown> {
  assertJsonContentType(req);
  const body = req.body as unknown;
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Thân yêu cầu phải là đối tượng JSON.');
  }
  return body;
}

export class PushController {
  constructor(private readonly service: PushSubscriptionService) {}

  getPublicKey(req: Request, res: Response, next: NextFunction): void {
    try {
      requireCaller(req);
      res.status(200).json({ publicKey: this.service.getPublicKey() });
    } catch (error) {
      next(error);
    }
  }

  async subscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caller = requireCaller(req);
      const body = requireObjectBody(req);
      assertAllowedBodyKeys(body, SUBSCRIBE_KEYS);
      const keys = body.keys;
      if (!isPlainObject(keys)) {
        throw AppError.validationFailed('Thiếu khóa mã hóa của đăng ký.', [
          { field: 'keys', code: 'REQUIRED', message: 'Trường "keys" là bắt buộc.' }
        ]);
      }
      assertAllowedBodyKeys(keys, SUBSCRIBE_KEY_KEYS, 'keys');
      await this.service.subscribe(caller, {
        endpoint: parseRequiredStringField(body.endpoint, 'endpoint'),
        p256dh: parseRequiredStringField(keys.p256dh, 'keys.p256dh'),
        auth: parseRequiredStringField(keys.auth, 'keys.auth')
      });
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  }

  async unsubscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caller = requireCaller(req);
      const body = requireObjectBody(req);
      assertAllowedBodyKeys(body, REMOVE_KEYS);
      await this.service.unsubscribe(caller, parseRequiredStringField(body.endpoint, 'endpoint'));
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  }
}

export function createPushRouter(
  controller: PushController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const auth = createAuthMiddleware(accessGuard, sessionCookieName);
  router.get('/push/public-key', auth, (req, res, next) => controller.getPublicKey(req, res, next));
  router.post('/push/subscriptions', auth, (req, res, next) =>
    void controller.subscribe(req, res, next)
  );
  router.post('/push/subscriptions/remove', auth, (req, res, next) =>
    void controller.unsubscribe(req, res, next)
  );
  return router;
}
