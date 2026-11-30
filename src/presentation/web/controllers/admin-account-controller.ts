import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type {
  AdminCreateAccountInput,
  AdminUpdateAccountInput,
  DeactivateAccountInput,
  LockAccountInput,
  UnlockAccountInput
} from '../../../contracts/admin-account.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type { AdminAccountService } from '../../../application/identity/admin-account-service.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery } from '../middleware/pagination.js';
import {
  assertAllowedQueryKeys,
  assertJsonContentType,
  checkUnknownFields,
  extractSingleStringQuery,
  extractSingleUuidParam,
  isPlainObject
} from './request-validators.js';

/**
 * AdminAccountController (boundary) for UC-15 / ST-38 (TKCT-BT-1.0, CD-01, API_Backend §5.1):
 * - A19: GET   /api/v1/admin/accounts
 * - A20: GET   /api/v1/admin/accounts/:accountId
 * - A21: POST  /api/v1/admin/accounts
 * - A22: PATCH /api/v1/admin/accounts/:accountId
 * - A23: POST  /api/v1/admin/accounts/:accountId/lock
 * - A24: POST  /api/v1/admin/accounts/:accountId/unlock
 * - A29: GET   /api/v1/admin/accounts/:accountId/deactivation-preview [BT-R03]
 * - A25: POST  /api/v1/admin/accounts/:accountId/deactivate
 */

const LIST_ACCOUNTS_ALLOWED_QUERY_KEYS = new Set(['q', 'status', 'page', 'pageSize']);
const EMPTY_QUERY_KEYS = new Set<string>();

const CREATE_ACCOUNT_ALLOWED_FIELDS = new Set([
  'displayName',
  'username',
  'email',
  'initialPassword'
]);
const UPDATE_ACCOUNT_ALLOWED_FIELDS = new Set([
  'expectedVersion',
  'username',
  'email',
  'displayName',
  'expectedProfileVersion'
]);
const LOCK_ACCOUNT_ALLOWED_FIELDS = new Set(['expectedVersion', 'reason']);
const UNLOCK_ACCOUNT_ALLOWED_FIELDS = new Set(['expectedVersion']);
const DEACTIVATE_ACCOUNT_ALLOWED_FIELDS = new Set([
  'expectedVersion',
  'reason',
  'confirmGroupImpact',
  'impactFingerprint'
]);

function parseCreateAccountBody(body: unknown): AdminCreateAccountInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, CREATE_ACCOUNT_ALLOWED_FIELDS);

  for (const field of ['displayName', 'username', 'email', 'initialPassword'] as const) {
    if (typeof body[field] !== 'string') {
      fieldErrors.push({
        field,
        code: 'INVALID_TYPE',
        message: `Trường "${field}" là bắt buộc và phải là chuỗi.`
      });
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    displayName: body.displayName as string,
    username: body.username as string,
    email: body.email as string,
    initialPassword: body.initialPassword as string
  };
}

function parseUpdateAccountBody(body: unknown): AdminUpdateAccountInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, UPDATE_ACCOUNT_ALLOWED_FIELDS);

  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion là bắt buộc và phải là số.'
    });
  }

  for (const field of ['username', 'email', 'displayName'] as const) {
    if (body[field] !== undefined && typeof body[field] !== 'string') {
      fieldErrors.push({
        field,
        code: 'INVALID_TYPE',
        message: `Trường "${field}" phải là chuỗi.`
      });
    }
  }

  if (
    body.expectedProfileVersion !== undefined &&
    (typeof body.expectedProfileVersion !== 'number' ||
      !Number.isFinite(body.expectedProfileVersion))
  ) {
    fieldErrors.push({
      field: 'expectedProfileVersion',
      code: 'INVALID_TYPE',
      message: 'expectedProfileVersion phải là số.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    expectedVersion: body.expectedVersion as number,
    username: body.username as string | undefined,
    email: body.email as string | undefined,
    displayName: body.displayName as string | undefined,
    expectedProfileVersion: body.expectedProfileVersion as number | undefined
  };
}

function parseLockAccountBody(body: unknown): LockAccountInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, LOCK_ACCOUNT_ALLOWED_FIELDS);

  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion là bắt buộc và phải là số.'
    });
  }

  if (typeof body.reason !== 'string') {
    fieldErrors.push({
      field: 'reason',
      code: 'INVALID_TYPE',
      message: 'reason là bắt buộc và phải là chuỗi.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    expectedVersion: body.expectedVersion as number,
    reason: body.reason as string
  };
}

function parseUnlockAccountBody(body: unknown): UnlockAccountInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, UNLOCK_ACCOUNT_ALLOWED_FIELDS);

  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion là bắt buộc và phải là số.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    expectedVersion: body.expectedVersion as number
  };
}

function parseDeactivateAccountBody(body: unknown): DeactivateAccountInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, DEACTIVATE_ACCOUNT_ALLOWED_FIELDS);

  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion là bắt buộc và phải là số.'
    });
  }

  if (typeof body.reason !== 'string') {
    fieldErrors.push({
      field: 'reason',
      code: 'INVALID_TYPE',
      message: 'reason là bắt buộc và phải là chuỗi.'
    });
  }

  if (typeof body.confirmGroupImpact !== 'boolean') {
    fieldErrors.push({
      field: 'confirmGroupImpact',
      code: 'INVALID_TYPE',
      message: 'confirmGroupImpact là bắt buộc và phải là kiểu boolean.'
    });
  }

  if (typeof body.impactFingerprint !== 'string') {
    fieldErrors.push({
      field: 'impactFingerprint',
      code: 'INVALID_TYPE',
      message: 'impactFingerprint là bắt buộc và phải là chuỗi.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    expectedVersion: body.expectedVersion as number,
    reason: body.reason as string,
    confirmGroupImpact: body.confirmGroupImpact as boolean,
    impactFingerprint: body.impactFingerprint as string
  };
}

export class AdminAccountController {
  constructor(private readonly adminAccountService: AdminAccountService) {}

  /** A19: GET /api/v1/admin/accounts */
  listAccounts = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, LIST_ACCOUNTS_ALLOWED_QUERY_KEYS);
      const page = parsePageQuery(queryObj);
      const q = extractSingleStringQuery(queryObj, 'q');
      const status = extractSingleStringQuery(queryObj, 'status');

      const result = await this.adminAccountService.listAccounts(caller, { q, status, page });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A20: GET /api/v1/admin/accounts/:accountId */
  getAccount = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, EMPTY_QUERY_KEYS);
      const accountId = extractSingleUuidParam(req.params.accountId, 'accountId');

      const detail = await this.adminAccountService.getAccount(caller, accountId);
      res.status(200).json(detail);
    } catch (error) {
      next(error);
    }
  };

  /** A21: POST /api/v1/admin/accounts */
  createAccount = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const input = parseCreateAccountBody(req.body);

      const created = await this.adminAccountService.createAccount(
        caller,
        input,
        getCorrelationId(req)
      );
      res.setHeader('Location', `/api/v1/admin/accounts/${created.accountId}`);
      res.status(201).json(created);
    } catch (error) {
      next(error);
    }
  };

  /** A22: PATCH /api/v1/admin/accounts/:accountId */
  updateAccount = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const accountId = extractSingleUuidParam(req.params.accountId, 'accountId');
      const input = parseUpdateAccountBody(req.body);

      const updated = await this.adminAccountService.updateAccount(
        caller,
        accountId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  };

  /** A23: POST /api/v1/admin/accounts/:accountId/lock */
  lockAccount = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const accountId = extractSingleUuidParam(req.params.accountId, 'accountId');
      const input = parseLockAccountBody(req.body);

      const result = await this.adminAccountService.lockAccount(
        caller,
        accountId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A24: POST /api/v1/admin/accounts/:accountId/unlock */
  unlockAccount = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const accountId = extractSingleUuidParam(req.params.accountId, 'accountId');
      const input = parseUnlockAccountBody(req.body);

      const result = await this.adminAccountService.unlockAccount(
        caller,
        accountId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A29 [BT-R03]: GET /api/v1/admin/accounts/:accountId/deactivation-preview */
  previewDeactivation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, EMPTY_QUERY_KEYS);
      const accountId = extractSingleUuidParam(req.params.accountId, 'accountId');

      const impact = await this.adminAccountService.previewDeactivation(caller, accountId);
      res.status(200).json(impact);
    } catch (error) {
      next(error);
    }
  };

  /** A25: POST /api/v1/admin/accounts/:accountId/deactivate */
  deactivateAccount = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const accountId = extractSingleUuidParam(req.params.accountId, 'accountId');
      const input = parseDeactivateAccountBody(req.body);

      const result = await this.adminAccountService.deactivateAccount(
        caller,
        accountId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}

export function createAdminAccountRouter(
  controller: AdminAccountController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const authMiddleware = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/admin/accounts', authMiddleware, controller.listAccounts);
  router.get('/admin/accounts/:accountId', authMiddleware, controller.getAccount);
  router.post('/admin/accounts', authMiddleware, controller.createAccount);
  router.patch('/admin/accounts/:accountId', authMiddleware, controller.updateAccount);
  router.post('/admin/accounts/:accountId/lock', authMiddleware, controller.lockAccount);
  router.post('/admin/accounts/:accountId/unlock', authMiddleware, controller.unlockAccount);
  router.get(
    '/admin/accounts/:accountId/deactivation-preview',
    authMiddleware,
    controller.previewDeactivation
  );
  router.post(
    '/admin/accounts/:accountId/deactivate',
    authMiddleware,
    controller.deactivateAccount
  );

  return router;
}
