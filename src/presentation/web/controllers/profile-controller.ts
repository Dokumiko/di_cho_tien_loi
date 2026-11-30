import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type {
  ConstraintStrength,
  ProfileConstraintWriteInput,
  ProfileWriteInput,
  SetProfileGrantInput,
  SwitchScopeInput
} from '../../../contracts/profile.js';
import type { ProfileService } from '../../../application/identity/profile-service.js';
import type { WorkspaceScopeService } from '../../../application/identity/workspace-scope-service.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import {
  assertJsonContentType,
  checkUnknownFields,
  isPlainObject
} from './request-validators.js';

/**
 * ProfileController (boundary) for UC-03 (A05-A08, A26-A27 [BT-R01]):
 * - A05: GET  /api/v1/me/profile
 * - A06: PUT  /api/v1/me/profile
 * - A07: GET  /api/v1/me/scopes
 * - A08: PUT  /api/v1/me/current-scope
 * - A26: GET  /api/v1/me/profile/grants
 * - A27: PUT  /api/v1/me/profile/grants/:groupId
 */

const PROFILE_WRITE_ALLOWED_FIELDS = new Set([
  'expectedVersion',
  'displayName',
  'constraints',
  'confirmConstraints',
  'confirmRemoval'
]);

const CONSTRAINT_ITEM_ALLOWED_FIELDS = new Set(['ruleId', 'rawValue', 'strength']);

const SWITCH_SCOPE_ALLOWED_FIELDS = new Set(['scopeId', 'expectedVersion']);

const SET_GRANT_ALLOWED_FIELDS = new Set(['granted', 'expectedVersion']);

function parseProfileWriteBody(body: unknown): ProfileWriteInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, PROFILE_WRITE_ALLOWED_FIELDS);

  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion phải là số.'
    });
  }

  if (typeof body.displayName !== 'string') {
    fieldErrors.push({
      field: 'displayName',
      code: 'INVALID_TYPE',
      message: 'displayName phải là chuỗi.'
    });
  }

  if (typeof body.confirmConstraints !== 'boolean') {
    fieldErrors.push({
      field: 'confirmConstraints',
      code: 'INVALID_TYPE',
      message: 'confirmConstraints phải là boolean.'
    });
  }

  if (body.confirmRemoval !== undefined && typeof body.confirmRemoval !== 'boolean') {
    fieldErrors.push({
      field: 'confirmRemoval',
      code: 'INVALID_TYPE',
      message: 'confirmRemoval phải là boolean.'
    });
  }

  const constraints: ProfileConstraintWriteInput[] = [];
  if (!Array.isArray(body.constraints)) {
    fieldErrors.push({
      field: 'constraints',
      code: 'INVALID_TYPE',
      message: 'constraints phải là mảng.'
    });
  } else {
    for (let i = 0; i < body.constraints.length; i++) {
      const rawItem = body.constraints[i];
      const itemPrefix = `constraints[${i}]`;
      if (!isPlainObject(rawItem)) {
        fieldErrors.push({
          field: itemPrefix,
          code: 'INVALID_TYPE',
          message: 'Mỗi phần tử ràng buộc phải là object.'
        });
        continue;
      }

      fieldErrors.push(...checkUnknownFields(rawItem, CONSTRAINT_ITEM_ALLOWED_FIELDS, itemPrefix));

      if (
        rawItem.ruleId !== undefined &&
        rawItem.ruleId !== null &&
        typeof rawItem.ruleId !== 'string'
      ) {
        fieldErrors.push({
          field: `${itemPrefix}.ruleId`,
          code: 'INVALID_TYPE',
          message: 'ruleId phải là chuỗi UUID hoặc null.'
        });
      }

      if (
        rawItem.rawValue !== undefined &&
        rawItem.rawValue !== null &&
        typeof rawItem.rawValue !== 'string'
      ) {
        fieldErrors.push({
          field: `${itemPrefix}.rawValue`,
          code: 'INVALID_TYPE',
          message: 'rawValue phải là chuỗi hoặc null.'
        });
      }

      if (typeof rawItem.strength !== 'string') {
        fieldErrors.push({
          field: `${itemPrefix}.strength`,
          code: 'INVALID_TYPE',
          message: 'strength là bắt buộc và phải là chuỗi.'
        });
      }

      if (fieldErrors.length === 0) {
        constraints.push({
          ruleId: (rawItem.ruleId as string | null | undefined) ?? null,
          rawValue: (rawItem.rawValue as string | null | undefined) ?? null,
          strength: rawItem.strength as ConstraintStrength
        });
      }
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    expectedVersion: body.expectedVersion as number,
    displayName: body.displayName as string,
    constraints,
    confirmConstraints: body.confirmConstraints as boolean,
    confirmRemoval: (body.confirmRemoval as boolean | undefined) ?? false
  };
}

function parseSwitchScopeBody(body: unknown): SwitchScopeInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, SWITCH_SCOPE_ALLOWED_FIELDS);

  if (typeof body.scopeId !== 'string') {
    fieldErrors.push({
      field: 'scopeId',
      code: 'INVALID_TYPE',
      message: 'scopeId phải là chuỗi UUID.'
    });
  }
  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion phải là số.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    scopeId: body.scopeId as string,
    expectedVersion: body.expectedVersion as number
  };
}

function parseSetGrantBody(body: unknown): SetProfileGrantInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, SET_GRANT_ALLOWED_FIELDS);

  if (typeof body.granted !== 'boolean') {
    fieldErrors.push({
      field: 'granted',
      code: 'INVALID_TYPE',
      message: 'granted phải là boolean.'
    });
  }
  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion phải là số.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    granted: body.granted as boolean,
    expectedVersion: body.expectedVersion as number
  };
}

export class ProfileController {
  constructor(
    private readonly profileService: ProfileService,
    private readonly workspaceScopeService: WorkspaceScopeService
  ) {}

  /** A05: GET /api/v1/me/profile */
  getProfile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const profile = await this.profileService.getProfile(caller);
      res.status(200).json(profile);
    } catch (error) {
      next(error);
    }
  };

  /** A06: PUT /api/v1/me/profile */
  updateProfile = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const input = parseProfileWriteBody(req.body);
      const updated = await this.profileService.updateProfile(
        caller,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  };

  /** A07: GET /api/v1/me/scopes */
  listScopes = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const selection = await this.workspaceScopeService.listScopes(caller);
      res.status(200).json(selection);
    } catch (error) {
      next(error);
    }
  };

  /** A08: PUT /api/v1/me/current-scope */
  switchScope = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const input = parseSwitchScopeBody(req.body);
      const selection = await this.workspaceScopeService.switchScope(
        caller,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(selection);
    } catch (error) {
      next(error);
    }
  };

  /** A26: GET /api/v1/me/profile/grants */
  listProfileGrants = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const grants = await this.profileService.listProfileGrants(caller);
      res.status(200).json(grants);
    } catch (error) {
      next(error);
    }
  };

  /** A27: PUT /api/v1/me/profile/grants/:groupId */
  setProfileGrant = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const rawGroupId = req.params.groupId;
      const groupId = Array.isArray(rawGroupId) ? rawGroupId[0] : rawGroupId;
      if (!groupId) {
        throw AppError.malformedRequest('Thiếu mã nhóm trong đường dẫn.');
      }
      const input = parseSetGrantBody(req.body);
      const grant = await this.profileService.setGrant(
        caller,
        groupId,
        input.granted,
        input.expectedVersion,
        getCorrelationId(req)
      );
      res.status(200).json(grant);
    } catch (error) {
      next(error);
    }
  };
}

export function createProfileRouter(
  controller: ProfileController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const authMiddleware = createAuthMiddleware(accessGuard, sessionCookieName);

  router.get('/me/profile', authMiddleware, controller.getProfile);
  router.put('/me/profile', authMiddleware, controller.updateProfile);
  router.get('/me/scopes', authMiddleware, controller.listScopes);
  router.put('/me/current-scope', authMiddleware, controller.switchScope);
  router.get('/me/profile/grants', authMiddleware, controller.listProfileGrants);
  router.put('/me/profile/grants/:groupId', authMiddleware, controller.setProfileGrant);

  return router;
}
