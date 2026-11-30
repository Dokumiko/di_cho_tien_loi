import { randomUUID } from 'node:crypto';
import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Caller, Clock, Id, Page, PageQuery, Version } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  CreateGroupInput,
  GroupRepository,
  GroupView,
  InvitationNotificationPort,
  InvitationView,
  InviteMemberInput,
  InviteResult,
  ListInvitationsQuery,
  MemberView,
  RespondInvitationInput
} from '../../contracts/group.js';
import type { TransactionManager } from '../../contracts/tx.js';
import {
  assertInvitationActionable,
  computeInvitationExpiresAt,
  DEFAULT_INVITATION_TTL_DAYS,
  isInvitationExpired,
  validateCreateGroupInput,
  validateExpectedVersion,
  validateInvitationStatusFilter,
  validateInviteMemberInput,
  validateRespondInvitationInput
} from '../../domain/identity/group.js';

/**
 * GroupService (control) for UC-04 main flow, A1-A3, E1-E2 (SQ-04):
 * - A09 createGroup
 * - A10 getGroup
 * - A11 listMembers
 * - A12 invite
 * - A13 listInvitations
 * - A28 listGroupInvitations
 * - A14 respondInvitation
 * - A15 cancelInvitation
 */

const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';
const UNAUTHENTICATED_MESSAGE = 'Vui lòng đăng nhập lại.';

export interface GroupServiceOptions {
  readonly invitationTtlDays?: number;
}

export class GroupService {
  private readonly invitationTtlDays: number;

  constructor(
    private readonly txManager: TransactionManager,
    private readonly groupRepo: GroupRepository,
    private readonly invitationNotifier: InvitationNotificationPort,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock,
    options: GroupServiceOptions = {}
  ) {
    this.invitationTtlDays = options.invitationTtlDays ?? DEFAULT_INVITATION_TTL_DAYS;
  }

  private assertUserCaller(caller: Caller): void {
    if (caller.role !== 'USER') {
      throw AppError.forbidden('Chỉ tài khoản người dùng mới có thể thực hiện thao tác nhóm.');
    }
  }

  /** A09: POST /api/v1/groups */
  async createGroup(
    caller: Caller,
    input: CreateGroupInput,
    correlationId: string
  ): Promise<GroupView> {
    this.assertUserCaller(caller);
    const validated = validateCreateGroupInput(input);

    return this.txManager.withTransaction(async (tx) => {
      const account = await this.groupRepo.lockAccountForVerify(tx, caller.accountId);
      if (!account || account.status !== 'ACTIVE') {
        throw AppError.unauthenticated('UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE);
      }
      if (account.systemRole !== 'USER') {
        throw AppError.forbidden('Chỉ tài khoản người dùng mới có thể tạo nhóm gia đình.');
      }

      const groupId = randomUUID();
      const now = this.clock.nowInstant();

      await this.groupRepo.insertScope(tx, groupId);
      await this.groupRepo.insertGroup(tx, {
        groupId,
        name: validated.name,
        description: validated.description,
        status: 'ACTIVE',
        createdBy: caller.accountId,
        createdAt: now
      });
      await this.groupRepo.activateMember(tx, groupId, caller.accountId, true, now);

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: groupId,
        action: 'GROUP_CREATED',
        targetType: 'FAMILY_GROUP',
        targetId: groupId,
        targetVersion: 1,
        correlationId
      });

      return {
        groupId,
        name: validated.name,
        description: validated.description,
        status: 'ACTIVE',
        version: 1,
        currentUserIsLeader: true
      };
    });
  }

  /** A10: GET /api/v1/scopes/:scopeId/group */
  async getGroup(caller: Caller, scopeId: Id): Promise<GroupView> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    if (access.scopeType !== 'GROUP') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    const group = await this.groupRepo.findGroupById(scopeId, access.isLeader === true);
    if (!group || group.status !== 'ACTIVE') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }
    return group;
  }

  /** A11: GET /api/v1/scopes/:scopeId/group/members */
  async listMembers(caller: Caller, scopeId: Id, page: PageQuery): Promise<Page<MemberView>> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    if (access.scopeType !== 'GROUP') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    return this.groupRepo.listActiveMembers(scopeId, page, this.clock.nowInstant());
  }

  /** A12: POST /api/v1/scopes/:scopeId/group/invitations */
  async invite(
    caller: Caller,
    scopeId: Id,
    input: InviteMemberInput,
    correlationId: string
  ): Promise<InviteResult> {
    const validated = validateInviteMemberInput(input);

    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'MANAGE_GROUP', tx);
      if (access.scopeType !== 'GROUP') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      // Resolve recipient account first so account locks (if any) stay before DATA_SCOPE/FAMILY_GROUP
      const recipientLookup = await this.groupRepo.findAccountByIdentifier(
        validated.recipientIdentifier,
        tx
      );
      let verifiedRecipient = recipientLookup;
      if (recipientLookup) {
        const accountIdsToLock = Array.from(
          new Set([caller.accountId, recipientLookup.accountId])
        ).sort();
        for (const accId of accountIdsToLock) {
          const lockedAcc = await this.groupRepo.lockAccountForVerify(tx, accId);
          if (accId === recipientLookup.accountId) {
            verifiedRecipient = lockedAcc;
          }
        }
      }

      const group = await this.groupRepo.lockGroupForUpdate(tx, scopeId);
      if (!group || group.status !== 'ACTIVE') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (group.version !== validated.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Thông tin nhóm đã thay đổi. Tải lại trước khi gửi lời mời.'
        );
      }

      if (
        !verifiedRecipient ||
        verifiedRecipient.systemRole !== 'USER' ||
        verifiedRecipient.status !== 'ACTIVE'
      ) {
        throw AppError.validationFailed('Người nhận lời mời không hợp lệ.', [
          {
            field: 'recipientIdentifier',
            code: 'INVALID_RECIPIENT',
            message: 'Không tìm thấy tài khoản người dùng đang hoạt động phù hợp để mời.'
          }
        ]);
      }

      const existingMembership = await this.groupRepo.findMembership(
        scopeId,
        verifiedRecipient.accountId,
        tx
      );
      if (existingMembership && existingMembership.membershipStatus === 'ACTIVE') {
        return {
          statusCode: 200,
          body: { alreadyMember: true }
        };
      }

      const nowDate = this.clock.now();
      const nowInstant = nowDate.toISOString();

      const existingPending = await this.groupRepo.findPendingInvitationForUpdate(
        tx,
        scopeId,
        verifiedRecipient.accountId
      );
      if (existingPending) {
        if (!isInvitationExpired(existingPending.expiresAt, nowDate)) {
          return {
            statusCode: 200,
            body: {
              invitationId: existingPending.invitationId,
              groupId: existingPending.groupId,
              groupName: existingPending.groupName,
              recipientId: existingPending.recipientId,
              status: existingPending.status,
              expiresAt: existingPending.expiresAt,
              version: existingPending.version
            }
          };
        }

        // Transition expired PENDING row to EXPIRED under lock before inserting new invitation
        await this.groupRepo.markInvitationExpired(tx, existingPending.invitationId);
      }

      const invitationId = randomUUID();
      const expiresAt = computeInvitationExpiresAt(nowDate, this.invitationTtlDays);

      const created = await this.groupRepo.insertInvitation(tx, {
        invitationId,
        groupId: scopeId,
        recipientId: verifiedRecipient.accountId,
        invitedBy: caller.accountId,
        sentAt: nowInstant,
        expiresAt
      });

      const nextGroupVersion = await this.groupRepo.incrementGroupVersion(
        tx,
        scopeId,
        group.version
      );

      // Atomic INVITATION inbox notification + recipient in the same TX (SQ-04)
      await this.invitationNotifier.notifyInvitation(tx, {
        invitationId,
        groupId: scopeId,
        groupName: group.name,
        recipientId: verifiedRecipient.accountId,
        createdAt: nowInstant
      });

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'GROUP_INVITATION_SENT',
        targetType: 'GROUP_INVITATION',
        targetId: invitationId,
        targetVersion: created.version,
        correlationId,
        metadata: {
          recipientId: verifiedRecipient.accountId,
          groupVersionAfter: nextGroupVersion
        }
      });

      return {
        statusCode: 201,
        body: created
      };
    });
  }

  /** A13: GET /api/v1/me/invitations */
  async listInvitations(
    caller: Caller,
    query: ListInvitationsQuery
  ): Promise<Page<InvitationView>> {
    this.assertUserCaller(caller);
    const status = validateInvitationStatusFilter(query.status);
    return this.groupRepo.listInvitationsForRecipient(
      caller.accountId,
      status,
      query.page,
      this.clock.nowInstant()
    );
  }

  /** A28: GET /api/v1/scopes/:scopeId/group/invitations */
  async listGroupInvitations(
    caller: Caller,
    scopeId: Id,
    query: ListInvitationsQuery
  ): Promise<Page<InvitationView>> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'MANAGE_GROUP');
    if (access.scopeType !== 'GROUP') {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }
    const status = validateInvitationStatusFilter(query.status);
    return this.groupRepo.listInvitationsForGroup(
      scopeId,
      status,
      query.page,
      this.clock.nowInstant()
    );
  }

  /** A14: POST /api/v1/invitations/:invitationId/response */
  async respondInvitation(
    caller: Caller,
    invitationId: Id,
    input: RespondInvitationInput,
    correlationId: string
  ): Promise<InvitationView> {
    const validated = validateRespondInvitationInput(input);

    return this.txManager.withTransaction(async (tx) => {
      const account = await this.groupRepo.lockAccountForVerify(tx, caller.accountId);
      if (!account || account.status !== 'ACTIVE') {
        throw AppError.unauthenticated('UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE);
      }
      if (account.systemRole !== 'USER') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const meta = await this.groupRepo.findInvitationMetadata(invitationId, tx);
      if (!meta || meta.recipientId !== caller.accountId) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      // Lock order: ACCOUNT -> DATA_SCOPE -> FAMILY_GROUP -> GROUP_INVITATION
      const group = await this.groupRepo.lockGroupForUpdate(tx, meta.groupId);
      const invitation = await this.groupRepo.lockInvitationForUpdate(tx, invitationId);
      if (!invitation || invitation.recipientId !== caller.accountId) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      if (!group || group.status !== 'ACTIVE') {
        throw AppError.conflict(
          'INVITATION_NOT_PENDING',
          'Lời mời đã hết hạn hoặc nhóm không còn hoạt động.'
        );
      }

      const nowDate = this.clock.now();
      const nowInstant = nowDate.toISOString();

      assertInvitationActionable({
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        now: nowDate,
        currentVersion: invitation.version,
        expectedVersion: validated.expectedVersion
      });

      const nextStatus = validated.decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED';
      const nextInvitationVersion = invitation.version + 1;

      if (validated.decision === 'ACCEPT') {
        // Activate membership only; NEVER auto-grant PROFILE_SCOPE_GRANT ([BT-R01])
        await this.groupRepo.activateMember(
          tx,
          meta.groupId,
          caller.accountId,
          false,
          nowInstant
        );
      }

      const updated = await this.groupRepo.updateInvitationStatus(tx, {
        invitationId,
        status: nextStatus,
        respondedAt: nowInstant,
        nextVersion: nextInvitationVersion
      });

      let groupVersionAfter = group.version;
      if (validated.decision === 'ACCEPT') {
        groupVersionAfter = await this.groupRepo.incrementGroupVersion(
          tx,
          meta.groupId,
          group.version
        );
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: meta.groupId,
        action:
          validated.decision === 'ACCEPT'
            ? 'GROUP_INVITATION_ACCEPTED'
            : 'GROUP_INVITATION_REJECTED',
        targetType: 'GROUP_INVITATION',
        targetId: invitationId,
        targetVersion: updated.version,
        correlationId,
        metadata: {
          decision: validated.decision,
          groupVersionAfter
        }
      });

      return updated;
    });
  }

  /** A15: DELETE /api/v1/scopes/:scopeId/group/invitations/:invitationId?expectedVersion=... */
  async cancelInvitation(
    caller: Caller,
    scopeId: Id,
    invitationId: Id,
    expectedVersion: Version,
    correlationId: string
  ): Promise<InvitationView> {
    const validatedVersion = validateExpectedVersion(expectedVersion);

    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'MANAGE_GROUP', tx);
      if (access.scopeType !== 'GROUP') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const group = await this.groupRepo.lockGroupForUpdate(tx, scopeId);
      if (!group || group.status !== 'ACTIVE') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const invitation = await this.groupRepo.lockInvitationForUpdate(tx, invitationId);
      if (!invitation || invitation.groupId !== scopeId) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const nowDate = this.clock.now();
      const nowInstant = nowDate.toISOString();

      assertInvitationActionable({
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        now: nowDate,
        currentVersion: invitation.version,
        expectedVersion: validatedVersion
      });

      const updated = await this.groupRepo.updateInvitationStatus(tx, {
        invitationId,
        status: 'CANCELLED',
        respondedAt: nowInstant,
        nextVersion: invitation.version + 1
      });

      const groupVersionAfter = await this.groupRepo.incrementGroupVersion(
        tx,
        scopeId,
        group.version
      );

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'GROUP_INVITATION_CANCELLED',
        targetType: 'GROUP_INVITATION',
        targetId: invitationId,
        targetVersion: updated.version,
        correlationId,
        metadata: {
          recipientId: invitation.recipientId,
          groupVersionAfter
        }
      });

      return updated;
    });
  }
}
