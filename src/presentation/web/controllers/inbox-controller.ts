import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import { AppError } from '../../../contracts/errors.js';
import type { InboxFilter, NotificationType } from '../../../contracts/inbox.js';
import type { InboxService } from '../../../application/reminders/inbox-service.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery } from '../middleware/pagination.js';
import {
  assertAllowedKeys,
  extractSingleStringQuery,
  extractSingleUuidParam as extractSingleParam,
  requireCaller
} from './request-validators.js';

/**
 * InboxController (boundary) for N01–N03 (TKCT-BT-1.0, API/stock.md #n01–#n03, SQ-07a):
 * - N01: GET /api/v1/notifications
 * - N02: PUT /api/v1/notifications/:notificationId/read
 * - N03: GET /api/v1/notifications/:notificationId/target
 *
 * INT-01 has NO HTTP trigger endpoint here or anywhere else.
 */

const LIST_INBOX_QUERY_KEYS = new Set(['type', 'unreadOnly', 'page', 'pageSize']);
const VALID_NOTIFICATION_TYPES = new Set<NotificationType>(['EXPIRY', 'ASSIGNMENT', 'INVITATION']);

function parseNotificationType(raw: string | undefined): NotificationType | undefined {
  if (raw === undefined || raw === '') {
    return undefined;
  }
  if (!VALID_NOTIFICATION_TYPES.has(raw as NotificationType)) {
    throw AppError.validationFailed('Loại thông báo không hợp lệ.', [
      {
        field: 'type',
        code: 'INVALID_ENUM',
        message: 'Loại thông báo phải là EXPIRY, ASSIGNMENT hoặc INVITATION.'
      }
    ]);
  }
  return raw as NotificationType;
}

function parseUnreadOnly(raw: string | undefined): boolean | undefined {
  if (raw === undefined || raw === '') {
    return undefined;
  }
  if (raw === 'true') {
    return true;
  }
  if (raw === 'false') {
    return false;
  }
  throw AppError.validationFailed('Tham số unreadOnly không hợp lệ.', [
    {
      field: 'unreadOnly',
      code: 'INVALID_BOOLEAN',
      message: 'Tham số unreadOnly phải là true hoặc false.'
    }
  ]);
}

export class InboxController {
  constructor(private readonly inboxService: InboxService) {}

  async listInbox(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caller = requireCaller(req);
      const query = req.query as Record<string, unknown>;
      assertAllowedKeys(query, LIST_INBOX_QUERY_KEYS);
      const page = parsePageQuery(query);
      const type = parseNotificationType(extractSingleStringQuery(query, 'type'));
      const unreadOnly = parseUnreadOnly(extractSingleStringQuery(query, 'unreadOnly'));
      const filter: InboxFilter = {
        type,
        unreadOnly,
        page
      };
      const result = await this.inboxService.listInbox(caller, filter);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }

  async markNotificationRead(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caller = requireCaller(req);
      const notificationId = extractSingleParam(req.params.notificationId, 'notificationId');
      const result = await this.inboxService.markNotificationRead(caller, notificationId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }

  async openNotification(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const caller = requireCaller(req);
      const notificationId = extractSingleParam(req.params.notificationId, 'notificationId');
      const result = await this.inboxService.openNotification(caller, notificationId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  }
}

export function createInboxRouter(
  controller: InboxController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const auth = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/notifications', auth, (req, res, next) =>
    void controller.listInbox(req, res, next)
  );
  router.put('/notifications/:notificationId/read', auth, (req, res, next) =>
    void controller.markNotificationRead(req, res, next)
  );
  router.get('/notifications/:notificationId/target', auth, (req, res, next) =>
    void controller.openNotification(req, res, next)
  );

  return router;
}
