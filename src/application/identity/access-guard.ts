import type {
  AuthorizedNotificationTarget,
  IAccessGuard,
  IdentityRepository,
  NotificationTargetRef,
  ObjectRef,
  SessionWithAccountRecord,
  ShareableListRef
} from '../../contracts/access.js';
import type {
  Caller,
  Clock,
  Id,
  ScopeAccess,
  ScopePermission
} from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { TxContext } from '../../contracts/tx.js';
import {
  deriveCsrfToken,
  hashSessionToken,
  isSessionActive
} from '../../domain/identity/session.js';

/**
 * AccessGuard — full implementation of H1 `IAccessGuard` (TKCT-BT-1.0).
 * Server-side authorization for all modules:
 * - 401 UNAUTHENTICATED: missing/expired/revoked session or non-ACTIVE account.
 * - 403 FORBIDDEN: non-ADMIN on admin actions, or non-leader/non-owner on visible objects.
 * - 404 NOT_FOUND: missing or out-of-scope objects (uniform message to prevent IDOR/BOLA).
 * Read-only: never mutates database state.
 */

const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';
const UNAUTHENTICATED_MESSAGE = 'Vui lòng đăng nhập lại.';

export class AccessGuard implements IAccessGuard {
  constructor(
    private readonly identityRepo: IdentityRepository,
    private readonly clock: Clock
  ) {}

  async authenticate(sessionCookie?: string | null): Promise<Caller> {
    if (!sessionCookie || sessionCookie.trim().length === 0) {
      throw AppError.unauthenticated('UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE);
    }

    const tokenHash = hashSessionToken(sessionCookie);
    const record = await this.identityRepo.findSessionByTokenHash(tokenHash);
    if (
      !record ||
      record.accountStatus !== 'ACTIVE' ||
      !isSessionActive(record, this.clock.now())
    ) {
      throw AppError.unauthenticated('UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE);
    }

    return {
      accountId: record.accountId,
      sessionRef: record.sessionId,
      role: record.systemRole,
      csrfToken: deriveCsrfToken(record.tokenHash, record.sessionId, record.accountId)
    };
  }

  private async verifyCallerLive(
    caller: Caller,
    tx?: TxContext
  ): Promise<SessionWithAccountRecord> {
    const record = await this.identityRepo.findSessionById(caller.sessionRef, tx);
    if (
      !record ||
      record.accountId !== caller.accountId ||
      record.accountStatus !== 'ACTIVE' ||
      !isSessionActive(record, this.clock.now())
    ) {
      throw AppError.unauthenticated('UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE);
    }
    return record;
  }

  async requireAdmin(caller: Caller, tx?: TxContext): Promise<void> {
    const record = await this.verifyCallerLive(caller, tx);
    if (record.systemRole !== 'ADMIN') {
      throw AppError.forbidden('Bạn không có quyền thực hiện thao tác quản trị này.');
    }
  }

  async verifyActiveUser(caller: Caller, tx?: TxContext): Promise<void> {
    const record = await this.verifyCallerLive(caller, tx);
    if (record.systemRole !== 'USER') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }
  }

  private async authorizeVerifiedRecord(
    record: SessionWithAccountRecord,
    scopeId: Id,
    permission: ScopePermission,
    tx?: TxContext
  ): Promise<ScopeAccess> {
    if (permission === 'EXPIRY_INTERNAL') {
      throw AppError.forbidden('Quyền nội bộ chỉ dành cho tác vụ hệ thống.');
    }

    // ADMIN does not have user/family inventory scope access (DB-T02 -> uniform 404)
    if (record.systemRole !== 'USER') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    const accessRecord = await this.identityRepo.findScopeAccessRecord(
      scopeId,
      record.accountId,
      tx
    );
    if (!accessRecord) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    if (accessRecord.scopeType === 'PERSONAL') {
      if (accessRecord.personalOwnerId !== record.accountId) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      if (permission === 'MANAGE_GROUP') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      return {
        scopeId: accessRecord.scopeId,
        accountId: record.accountId,
        scopeType: 'PERSONAL',
        purpose: 'USER_REQUEST',
        permission,
        isLeader: false
      };
    }

    // GROUP scope requires both ACTIVE group and ACTIVE membership
    if (accessRecord.groupStatus !== 'ACTIVE' || accessRecord.membershipStatus !== 'ACTIVE') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    const isLeader = accessRecord.isLeader === true;
    if (permission === 'MANAGE_GROUP' && !isLeader) {
      throw AppError.forbidden('Thao tác này yêu cầu quyền trưởng nhóm.');
    }

    return {
      scopeId: accessRecord.scopeId,
      accountId: record.accountId,
      scopeType: 'GROUP',
      purpose: 'USER_REQUEST',
      permission,
      isLeader
    };
  }

  async authorize(
    caller: Caller,
    scopeId: Id,
    permission: ScopePermission,
    tx?: TxContext
  ): Promise<ScopeAccess> {
    const record = await this.verifyCallerLive(caller, tx);
    return this.authorizeVerifiedRecord(record, scopeId, permission, tx);
  }

  async requireObject(access: ScopeAccess, ref: ObjectRef, tx?: TxContext): Promise<void> {
    const exists = await this.identityRepo.objectExistsInScope(access, ref, tx);
    if (!exists) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }
  }

  async authorizeShare(
    caller: Caller,
    list: ShareableListRef,
    targetScopeId: Id,
    tx: TxContext
  ): Promise<ScopeAccess> {
    const record = await this.verifyCallerLive(caller, tx);

    if (record.systemRole !== 'USER') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    const listRow = await this.identityRepo.findShareableShoppingList(list.listId, tx);
    if (!listRow) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    if (list.currentScopeId !== undefined && list.currentScopeId !== listRow.scopeId) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    // Must still have access to the list's current scope before checking owner/leader rules
    const sourceAccess = await this.authorizeVerifiedRecord(record, listRow.scopeId, 'READ', tx);

    // GT-25 / H1: list owner; if currently in a GROUP scope, must also be the ACTIVE group leader
    if (listRow.createdBy !== record.accountId) {
      throw AppError.forbidden('Chỉ người tạo danh sách mới có quyền đổi phạm vi danh sách.');
    }
    if (sourceAccess.scopeType === 'GROUP' && !sourceAccess.isLeader) {
      throw AppError.forbidden('Chỉ trưởng nhóm mới có quyền đổi phạm vi danh sách của nhóm.');
    }

    // Target must be the owner's personal scope or an ACTIVE group the caller belongs to
    return this.authorizeVerifiedRecord(record, targetScopeId, 'WRITE', tx);
  }

  async authorizeInternalExpiry(scopeId: Id, tx: TxContext): Promise<ScopeAccess> {
    const scope = await this.identityRepo.findDataScope(scopeId, tx);
    if (!scope) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }
    if (scope.scopeType === 'GROUP' && scope.groupStatus !== 'ACTIVE') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    return {
      scopeId: scope.scopeId,
      accountId: null,
      scopeType: scope.scopeType,
      purpose: 'INTERNAL_EXPIRY',
      permission: 'EXPIRY_INTERNAL'
    };
  }

  async recipients(scopeId: Id, tx: TxContext): Promise<Id[]> {
    return this.identityRepo.listActiveScopeRecipients(scopeId, tx);
  }

  private async resolveNotificationInternal(
    caller: Caller,
    target: NotificationTargetRef,
    tx?: TxContext
  ): Promise<AuthorizedNotificationTarget> {
    const record = await this.verifyCallerLive(caller, tx);

    if (record.systemRole !== 'USER') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    // Check own recipient FIRST (H1)
    const notif = await this.identityRepo.findNotificationAccessRecord(
      target.notificationId,
      record.accountId,
      tx
    );
    if (!notif) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    switch (notif.notificationType) {
      case 'EXPIRY': {
        if (!notif.lotId || !notif.lotScopeId) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (target.kind !== undefined && target.kind !== 'LOT') {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (target.objectId !== undefined && target.objectId !== notif.lotId) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (
          target.scopeId !== undefined &&
          target.scopeId !== null &&
          target.scopeId !== notif.lotScopeId
        ) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        await this.authorizeVerifiedRecord(record, notif.lotScopeId, 'READ', tx);
        return {
          kind: 'LOT',
          objectId: notif.lotId,
          scopeId: notif.lotScopeId,
          listId: null
        };
      }

      case 'ASSIGNMENT': {
        if (!notif.itemId || !notif.listId || !notif.listScopeId) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (target.kind !== undefined && target.kind !== 'ITEM') {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (target.objectId !== undefined && target.objectId !== notif.itemId) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (
          target.listId !== undefined &&
          target.listId !== null &&
          target.listId !== notif.listId
        ) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (
          target.scopeId !== undefined &&
          target.scopeId !== null &&
          target.scopeId !== notif.listScopeId
        ) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        await this.authorizeVerifiedRecord(record, notif.listScopeId, 'READ', tx);
        return {
          kind: 'ITEM',
          objectId: notif.itemId,
          scopeId: notif.listScopeId,
          listId: notif.listId
        };
      }

      case 'INVITATION': {
        // Explicit exception (CSDL §5.6 & H1): recipient can access their own invitation
        // before joining the group, without granting any group/inventory access.
        if (!notif.invitationId || notif.invitationRecipientId !== record.accountId) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (target.kind !== undefined && target.kind !== 'INVITATION') {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        if (target.objectId !== undefined && target.objectId !== notif.invitationId) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }
        return {
          kind: 'INVITATION',
          objectId: notif.invitationId,
          scopeId: null,
          listId: null
        };
      }
    }
  }

  async authorizeNotification(
    caller: Caller,
    target: NotificationTargetRef,
    tx?: TxContext
  ): Promise<void> {
    await this.resolveNotificationInternal(caller, target, tx);
  }

  async resolveAuthorizedNotificationTarget(
    caller: Caller,
    notificationId: Id,
    tx?: TxContext
  ): Promise<AuthorizedNotificationTarget> {
    return this.resolveNotificationInternal(caller, { notificationId }, tx);
  }
}
