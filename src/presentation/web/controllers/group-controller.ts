import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type {
  CreateGroupInput,
  InvitationDecision,
  InviteMemberInput,
  LeaveGroupInput,
  RespondInvitationInput,
  TransferLeaderInput
} from '../../../contracts/group.js';
import type { GroupService } from '../../../application/identity/group-service.js';
import type { MembershipService } from '../../../application/identity/membership-service.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { createAuthMiddleware } from '../middleware/csrf.js';
import { parsePageQuery, parseUuidParam } from '../middleware/pagination.js';
import {
  assertAllowedQueryKeys,
  assertJsonContentType,
  checkUnknownFields,
  extractSingleStringQuery,
  extractSingleUuidParam as extractSingleParam,
  isPlainObject
} from './request-validators.js';

/**
 * GroupController (boundary) for UC-04 A09-A15, A28 (TKCT-BT-1.0, CD-01, API_Backend §5.1):
 * - A09: POST   /api/v1/groups
 * - A10: GET    /api/v1/scopes/:scopeId/group
 * - A11: GET    /api/v1/scopes/:scopeId/group/members
 * - A12: POST   /api/v1/scopes/:scopeId/group/invitations
 * - A13: GET    /api/v1/me/invitations
 * - A28: GET    /api/v1/scopes/:scopeId/group/invitations
 * - A14: POST   /api/v1/invitations/:invitationId/response
 * - A15: DELETE /api/v1/scopes/:scopeId/group/invitations/:invitationId?expectedVersion=...
 */

const CREATE_GROUP_ALLOWED_FIELDS = new Set(['name', 'description']);
const INVITE_ALLOWED_FIELDS = new Set(['recipientIdentifier', 'expectedVersion']);
const RESPOND_ALLOWED_FIELDS = new Set(['decision', 'expectedVersion']);
const LEAVE_GROUP_ALLOWED_FIELDS = new Set(['expectedVersion', 'confirmDeactivateGroup']);
const TRANSFER_LEADER_ALLOWED_FIELDS = new Set([
  'expectedVersion',
  'successorAccountId',
  'confirmed'
]);

const MEMBERS_ALLOWED_QUERY_KEYS = new Set(['page', 'pageSize']);
const INVITATIONS_ALLOWED_QUERY_KEYS = new Set(['status', 'page', 'pageSize']);
const CANCEL_INVITATION_ALLOWED_QUERY_KEYS = new Set(['expectedVersion']);
const REMOVE_MEMBER_ALLOWED_QUERY_KEYS = new Set(['expectedVersion']);

const STRICT_INT_REGEX = /^-?\d+$/;

function parseCreateGroupBody(body: unknown): CreateGroupInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, CREATE_GROUP_ALLOWED_FIELDS);

  if (typeof body.name !== 'string') {
    fieldErrors.push({
      field: 'name',
      code: 'INVALID_TYPE',
      message: 'name là bắt buộc và phải là chuỗi.'
    });
  }

  if (
    body.description !== undefined &&
    body.description !== null &&
    typeof body.description !== 'string'
  ) {
    fieldErrors.push({
      field: 'description',
      code: 'INVALID_TYPE',
      message: 'description phải là chuỗi hoặc null.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    name: body.name as string,
    description: (body.description as string | null | undefined) ?? null
  };
}

function parseInviteBody(body: unknown): InviteMemberInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, INVITE_ALLOWED_FIELDS);

  if (typeof body.recipientIdentifier !== 'string') {
    fieldErrors.push({
      field: 'recipientIdentifier',
      code: 'INVALID_TYPE',
      message: 'recipientIdentifier là bắt buộc và phải là chuỗi.'
    });
  }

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
    recipientIdentifier: body.recipientIdentifier as string,
    expectedVersion: body.expectedVersion as number
  };
}

function parseRespondBody(body: unknown): RespondInvitationInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, RESPOND_ALLOWED_FIELDS);

  if (typeof body.decision !== 'string') {
    fieldErrors.push({
      field: 'decision',
      code: 'INVALID_TYPE',
      message: 'decision là bắt buộc và phải là chuỗi.'
    });
  }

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
    decision: body.decision as InvitationDecision,
    expectedVersion: body.expectedVersion as number
  };
}

function parseExpectedVersionQuery(query: Readonly<Record<string, unknown>>): number {
  const raw = extractSingleStringQuery(query, 'expectedVersion');
  if (raw === undefined || !STRICT_INT_REGEX.test(raw)) {
    throw AppError.malformedRequest('Tham số expectedVersion bắt buộc và phải là số nguyên.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_INTEGER',
        message: 'expectedVersion phải là số nguyên.'
      }
    ]);
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed)) {
    throw AppError.malformedRequest('Tham số expectedVersion không hợp lệ.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_INTEGER',
        message: 'expectedVersion phải là số nguyên hợp lệ.'
      }
    ]);
  }
  return parsed;
}

function parseLeaveGroupBody(body: unknown): LeaveGroupInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, LEAVE_GROUP_ALLOWED_FIELDS);

  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion là bắt buộc và phải là số.'
    });
  }

  if (
    body.confirmDeactivateGroup !== undefined &&
    typeof body.confirmDeactivateGroup !== 'boolean'
  ) {
    fieldErrors.push({
      field: 'confirmDeactivateGroup',
      code: 'INVALID_TYPE',
      message: 'confirmDeactivateGroup phải là kiểu boolean.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    expectedVersion: body.expectedVersion as number,
    confirmDeactivateGroup: (body.confirmDeactivateGroup as boolean | undefined) ?? false
  };
}

function parseTransferLeaderBody(body: unknown): TransferLeaderInput {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors = checkUnknownFields(body, TRANSFER_LEADER_ALLOWED_FIELDS);

  if (typeof body.expectedVersion !== 'number' || !Number.isFinite(body.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_TYPE',
      message: 'expectedVersion là bắt buộc và phải là số.'
    });
  }

  let successorAccountId = '';
  if (typeof body.successorAccountId !== 'string') {
    fieldErrors.push({
      field: 'successorAccountId',
      code: 'INVALID_TYPE',
      message: 'successorAccountId là bắt buộc và phải là chuỗi UUID.'
    });
  } else {
    try {
      successorAccountId = parseUuidParam(body.successorAccountId, 'successorAccountId');
    } catch {
      fieldErrors.push({
        field: 'successorAccountId',
        code: 'INVALID_UUID',
        message: 'successorAccountId phải là UUID hợp lệ.'
      });
    }
  }

  if (typeof body.confirmed !== 'boolean') {
    fieldErrors.push({
      field: 'confirmed',
      code: 'INVALID_TYPE',
      message: 'confirmed là bắt buộc và phải là kiểu boolean.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  return {
    expectedVersion: body.expectedVersion as number,
    successorAccountId,
    confirmed: body.confirmed as boolean
  };
}

export class GroupController {
  constructor(
    private readonly groupService: GroupService,
    private readonly membershipService: MembershipService
  ) {}

  /** A09: POST /api/v1/groups */
  createGroup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const input = parseCreateGroupBody(req.body);
      const created = await this.groupService.createGroup(caller, input, getCorrelationId(req));
      res.setHeader('Location', `/api/v1/scopes/${created.groupId}/group`);
      res.status(201).json(created);
    } catch (error) {
      next(error);
    }
  };

  /** A10: GET /api/v1/scopes/:scopeId/group */
  getGroup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const group = await this.groupService.getGroup(caller, scopeId);
      res.status(200).json(group);
    } catch (error) {
      next(error);
    }
  };

  /** A11: GET /api/v1/scopes/:scopeId/group/members */
  listMembers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, MEMBERS_ALLOWED_QUERY_KEYS);
      const page = parsePageQuery(queryObj);
      const result = await this.groupService.listMembers(caller, scopeId, page);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A12: POST /api/v1/scopes/:scopeId/group/invitations */
  invite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const input = parseInviteBody(req.body);
      const result = await this.groupService.invite(
        caller,
        scopeId,
        input,
        getCorrelationId(req)
      );
      res.status(result.statusCode).json(result.body);
    } catch (error) {
      next(error);
    }
  };

  /** A13: GET /api/v1/me/invitations */
  listInvitations = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, INVITATIONS_ALLOWED_QUERY_KEYS);
      const page = parsePageQuery(queryObj);
      const status = extractSingleStringQuery(queryObj, 'status');
      const result = await this.groupService.listInvitations(caller, { status, page });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A28: GET /api/v1/scopes/:scopeId/group/invitations */
  listGroupInvitations = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, INVITATIONS_ALLOWED_QUERY_KEYS);
      const page = parsePageQuery(queryObj);
      const status = extractSingleStringQuery(queryObj, 'status');
      const result = await this.groupService.listGroupInvitations(caller, scopeId, {
        status,
        page
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A14: POST /api/v1/invitations/:invitationId/response */
  respondInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const invitationId = extractSingleParam(req.params.invitationId, 'invitationId');
      const input = parseRespondBody(req.body);
      const updated = await this.groupService.respondInvitation(
        caller,
        invitationId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  };

  /** A15: DELETE /api/v1/scopes/:scopeId/group/invitations/:invitationId?expectedVersion=... */
  cancelInvitation = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const invitationId = extractSingleParam(req.params.invitationId, 'invitationId');
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, CANCEL_INVITATION_ALLOWED_QUERY_KEYS);
      const expectedVersion = parseExpectedVersionQuery(queryObj);

      const updated = await this.groupService.cancelInvitation(
        caller,
        scopeId,
        invitationId,
        expectedVersion,
        getCorrelationId(req)
      );
      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  };

  /** A16: DELETE /api/v1/scopes/:scopeId/group/members/:accountId?expectedVersion=... */
  removeMember = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const accountId = extractSingleParam(req.params.accountId, 'accountId');
      const queryObj = req.query as Readonly<Record<string, unknown>>;
      assertAllowedQueryKeys(queryObj, REMOVE_MEMBER_ALLOWED_QUERY_KEYS);
      const expectedVersion = parseExpectedVersionQuery(queryObj);

      const result = await this.membershipService.removeMember(
        caller,
        scopeId,
        accountId,
        expectedVersion,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A17: POST /api/v1/scopes/:scopeId/group/leave */
  leaveGroup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const input = parseLeaveGroupBody(req.body);

      const result = await this.membershipService.leaveGroup(
        caller,
        scopeId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A18: POST /api/v1/scopes/:scopeId/group/transfer-leader */
  transferLeader = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const caller = req.caller;
      if (!caller) {
        throw AppError.unauthenticated();
      }
      assertJsonContentType(req);
      const scopeId = extractSingleParam(req.params.scopeId, 'scopeId');
      const input = parseTransferLeaderBody(req.body);

      const result = await this.membershipService.transferLeader(
        caller,
        scopeId,
        input,
        getCorrelationId(req)
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}

export function createGroupRouter(
  controller: GroupController,
  accessGuard: IAccessGuard,
  sessionCookieName: string
): Router {
  const router = express.Router();
  const authMiddleware = createAuthMiddleware(accessGuard, sessionCookieName);

  router.post('/groups', authMiddleware, controller.createGroup);
  router.get('/scopes/:scopeId/group', authMiddleware, controller.getGroup);
  router.get('/scopes/:scopeId/group/members', authMiddleware, controller.listMembers);
  router.post('/scopes/:scopeId/group/invitations', authMiddleware, controller.invite);
  router.get('/me/invitations', authMiddleware, controller.listInvitations);
  router.get('/scopes/:scopeId/group/invitations', authMiddleware, controller.listGroupInvitations);
  router.post('/invitations/:invitationId/response', authMiddleware, controller.respondInvitation);
  router.delete(
    '/scopes/:scopeId/group/invitations/:invitationId',
    authMiddleware,
    controller.cancelInvitation
  );
  router.delete(
    '/scopes/:scopeId/group/members/:accountId',
    authMiddleware,
    controller.removeMember
  );
  router.post('/scopes/:scopeId/group/leave', authMiddleware, controller.leaveGroup);
  router.post(
    '/scopes/:scopeId/group/transfer-leader',
    authMiddleware,
    controller.transferLeader
  );

  return router;
}
