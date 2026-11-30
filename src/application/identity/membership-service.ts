import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Caller, Clock, Id, Version } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  GroupRepository,
  GroupResult,
  LeaveGroupInput,
  TransferLeaderInput
} from '../../contracts/group.js';
import type { ProfileGrantRevoker } from '../../contracts/profile.js';
import type { IOpenAssignmentPort } from '../../contracts/shopping.js';
import type { TransactionManager } from '../../contracts/tx.js';
import {
  assertCanRemoveMember,
  assertValidLeaderSuccessor,
  evaluateLeaveGroupDecision,
  validateExpectedVersion,
  validateLeaveGroupInput,
  validateTransferLeaderInput
} from '../../domain/identity/group.js';

/**
 * MembershipService (control) for UC-04 A4-A6 & E3 (SQ-04B, TX-05, H1/H3, [BT-R01]):
 * - A16 removeMember
 * - A17 leaveGroup
 * - A18 transferLeader
 *
 * Strictly enforces lock order:
 * account/user_profile (UUID ASC) -> DATA_SCOPE -> FAMILY_GROUP -> GROUP_MEMBER -> SHOPPING_LIST (UUID ASC) -> SHOPPING_ITEM
 */

const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';

export class MembershipService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly groupRepo: GroupRepository,
    private readonly openAssignmentPort: IOpenAssignmentPort,
    private readonly grantRevoker: ProfileGrantRevoker,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  /** A16: DELETE /api/v1/scopes/:scopeId/group/members/:accountId?expectedVersion=... */
  async removeMember(
    caller: Caller,
    scopeId: Id,
    targetAccountId: Id,
    expectedVersion: Version,
    correlationId: string
  ): Promise<GroupResult> {
    const validatedVersion = validateExpectedVersion(expectedVersion);

    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'MANAGE_GROUP', tx);
      if (access.scopeType !== 'GROUP') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      // Lock user_profile of target BEFORE DATA_SCOPE / FAMILY_GROUP to prevent AB-BA deadlocks with ProfileService
      await this.groupRepo.lockUserProfilesForUpdate(tx, [targetAccountId]);

      const group = await this.groupRepo.lockGroupForUpdate(tx, scopeId);
      if (!group || group.status !== 'ACTIVE') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (group.version !== validatedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Thông tin nhóm đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      const activeMembers = await this.groupRepo.listActiveMembersForUpdate(tx, scopeId);
      const callerMember = activeMembers.find((m) => m.accountId === caller.accountId);
      if (!callerMember) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      if (!callerMember.isLeader) {
        throw AppError.forbidden('Thao tác này yêu cầu quyền trưởng nhóm.');
      }

      if (targetAccountId === caller.accountId) {
        assertCanRemoveMember({
          actorAccountId: caller.accountId,
          targetAccountId,
          targetIsLeader: true
        });
      }

      const targetMember = activeMembers.find((m) => m.accountId === targetAccountId);
      if (!targetMember) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      assertCanRemoveMember({
        actorAccountId: caller.accountId,
        targetAccountId,
        targetIsLeader: targetMember.isLeader
      });

      const now = this.clock.nowInstant();

      // TX-05 atomic execution: membership REMOVED + group version + last_scope reset + open assignments + grant revocation + audit
      const decisionResult = await this.groupRepo.applyMembershipDecision(tx, {
        kind: 'REMOVE_MEMBER',
        groupId: scopeId,
        currentGroupVersion: group.version,
        targetAccountId,
        at: now
      });

      const affectedLists = await this.openAssignmentPort.clearOpenAssignments(
        tx,
        scopeId,
        targetAccountId
      );

      const grantRevoked = await this.grantRevoker.revokeForScopeInTx(
        tx,
        targetAccountId,
        scopeId,
        now,
        correlationId
      );

      const clearedItemsCount = affectedLists.reduce((sum, item) => sum + item.clearedCount, 0);

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'GROUP_MEMBER_REMOVED',
        targetType: 'FAMILY_GROUP',
        targetId: scopeId,
        targetVersion: decisionResult.groupVersion,
        correlationId,
        metadata: {
          removedAccountId: targetAccountId,
          affectedListCount: affectedLists.length,
          clearedItemsCount,
          grantRevoked
        }
      });

      return {
        groupId: scopeId,
        version: decisionResult.groupVersion,
        groupStatus: decisionResult.groupStatus,
        memberStatus: 'REMOVED',
        leaderAccountId: caller.accountId,
        affectedLists: affectedLists.map((item) => item.listId),
        nextScopeId: null
      };
    });
  }

  /** A17: POST /api/v1/scopes/:scopeId/group/leave */
  async leaveGroup(
    caller: Caller,
    scopeId: Id,
    input: LeaveGroupInput,
    correlationId: string
  ): Promise<GroupResult> {
    const validated = validateLeaveGroupInput(input);

    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      if (access.scopeType !== 'GROUP') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      // Pre-discover any accounts with unrevoked grants in this group so all user_profile locks happen BEFORE DATA_SCOPE
      const preGrantAccounts = await this.groupRepo.listActiveGrantAccountIdsForGroup(scopeId, tx);
      const profileIdsToLock = Array.from(new Set([caller.accountId, ...preGrantAccounts])).sort();
      await this.groupRepo.lockUserProfilesForUpdate(tx, profileIdsToLock);

      const group = await this.groupRepo.lockGroupForUpdate(tx, scopeId);
      if (!group || group.status !== 'ACTIVE') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (group.version !== validated.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Thông tin nhóm đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      const activeMembers = await this.groupRepo.listActiveMembersForUpdate(tx, scopeId);
      const callerMember = activeMembers.find((m) => m.accountId === caller.accountId);
      if (!callerMember) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const otherActiveMemberCount = activeMembers.length - 1;
      const decisionKind = evaluateLeaveGroupDecision({
        isLeader: callerMember.isLeader,
        otherActiveMemberCount,
        confirmDeactivateGroup: validated.confirmDeactivateGroup
      });

      const now = this.clock.nowInstant();

      if (decisionKind === 'DEACTIVATE_GROUP') {
        const decisionResult = await this.groupRepo.applyMembershipDecision(tx, {
          kind: 'DEACTIVATE_GROUP_ON_LAST_LEAVE',
          groupId: scopeId,
          currentGroupVersion: group.version,
          leaderAccountId: caller.accountId,
          at: now
        });

        const affectedLists = await this.openAssignmentPort.clearOpenAssignments(
          tx,
          scopeId,
          caller.accountId
        );

        // Revoke caller's grant plus any remaining unrevoked grants in the deactivated group (H1/SQ-04B)
        const activeGrantAccounts = await this.groupRepo.listActiveGrantAccountIdsForGroup(
          scopeId,
          tx
        );
        const accountsToRevoke = Array.from(
          new Set([caller.accountId, ...activeGrantAccounts])
        ).sort();
        let revokedGrantsCount = 0;
        for (const accId of accountsToRevoke) {
          const revoked = await this.grantRevoker.revokeForScopeInTx(
            tx,
            accId,
            scopeId,
            now,
            correlationId
          );
          if (revoked) {
            revokedGrantsCount += 1;
          }
        }

        const clearedItemsCount = affectedLists.reduce((sum, item) => sum + item.clearedCount, 0);

        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId,
          action: 'GROUP_DEACTIVATED',
          targetType: 'FAMILY_GROUP',
          targetId: scopeId,
          targetVersion: decisionResult.groupVersion,
          correlationId,
          metadata: {
            reason: 'LAST_LEADER_LEFT',
            cancelledInvitationsCount: decisionResult.cancelledInvitationsCount,
            affectedListCount: affectedLists.length,
            clearedItemsCount,
            revokedGrantsCount
          }
        });

        return {
          groupId: scopeId,
          version: decisionResult.groupVersion,
          groupStatus: 'INACTIVE',
          memberStatus: 'LEFT',
          leaderAccountId: null,
          affectedLists: affectedLists.map((item) => item.listId),
          nextScopeId: decisionResult.nextScopeId
        };
      }

      // Regular member leave (group stays ACTIVE)
      const currentLeaderId =
        activeMembers.find((m) => m.isLeader && m.accountId !== caller.accountId)?.accountId ??
        null;

      const decisionResult = await this.groupRepo.applyMembershipDecision(tx, {
        kind: 'LEAVE_MEMBER',
        groupId: scopeId,
        currentGroupVersion: group.version,
        memberAccountId: caller.accountId,
        at: now
      });

      const affectedLists = await this.openAssignmentPort.clearOpenAssignments(
        tx,
        scopeId,
        caller.accountId
      );

      const grantRevoked = await this.grantRevoker.revokeForScopeInTx(
        tx,
        caller.accountId,
        scopeId,
        now,
        correlationId
      );

      const clearedItemsCount = affectedLists.reduce((sum, item) => sum + item.clearedCount, 0);

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'GROUP_MEMBER_LEFT',
        targetType: 'FAMILY_GROUP',
        targetId: scopeId,
        targetVersion: decisionResult.groupVersion,
        correlationId,
        metadata: {
          affectedListCount: affectedLists.length,
          clearedItemsCount,
          grantRevoked
        }
      });

      return {
        groupId: scopeId,
        version: decisionResult.groupVersion,
        groupStatus: decisionResult.groupStatus,
        memberStatus: 'LEFT',
        leaderAccountId: currentLeaderId,
        affectedLists: affectedLists.map((item) => item.listId),
        nextScopeId: decisionResult.nextScopeId
      };
    });
  }

  /** A18: POST /api/v1/scopes/:scopeId/group/transfer-leader */
  async transferLeader(
    caller: Caller,
    scopeId: Id,
    input: TransferLeaderInput,
    correlationId: string
  ): Promise<GroupResult> {
    const validated = validateTransferLeaderInput(input);

    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'MANAGE_GROUP', tx);
      if (access.scopeType !== 'GROUP') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      // Lock order: ACCOUNT (UUID ASC) -> DATA_SCOPE -> FAMILY_GROUP -> GROUP_MEMBER
      const accountIdsToLock = Array.from(
        new Set([caller.accountId, validated.successorAccountId])
      ).sort();
      let successorAccountActiveUser = false;
      for (const accId of accountIdsToLock) {
        const acc = await this.groupRepo.lockAccountForVerify(tx, accId);
        if (accId === validated.successorAccountId) {
          successorAccountActiveUser =
            acc !== null && acc.systemRole === 'USER' && acc.status === 'ACTIVE';
        }
      }

      const group = await this.groupRepo.lockGroupForUpdate(tx, scopeId);
      if (!group || group.status !== 'ACTIVE') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (group.version !== validated.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Thông tin nhóm đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      const activeMembers = await this.groupRepo.listActiveMembersForUpdate(tx, scopeId);
      const callerMember = activeMembers.find((m) => m.accountId === caller.accountId);
      if (!callerMember) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      if (!callerMember.isLeader) {
        throw AppError.forbidden('Thao tác này yêu cầu quyền trưởng nhóm.');
      }

      const successorMembershipActive = activeMembers.some(
        (m) => m.accountId === validated.successorAccountId
      );

      assertValidLeaderSuccessor({
        currentLeaderId: caller.accountId,
        successorAccountId: validated.successorAccountId,
        successorAccountActiveUser,
        successorMembershipActive
      });

      const decisionResult = await this.groupRepo.applyMembershipDecision(tx, {
        kind: 'TRANSFER_LEADER',
        groupId: scopeId,
        currentGroupVersion: group.version,
        currentLeaderId: caller.accountId,
        successorAccountId: validated.successorAccountId
      });

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'GROUP_LEADER_TRANSFERRED',
        targetType: 'FAMILY_GROUP',
        targetId: scopeId,
        targetVersion: decisionResult.groupVersion,
        correlationId,
        metadata: {
          previousLeaderId: caller.accountId,
          successorAccountId: validated.successorAccountId
        }
      });

      return {
        groupId: scopeId,
        version: decisionResult.groupVersion,
        groupStatus: decisionResult.groupStatus,
        leaderAccountId: validated.successorAccountId,
        affectedLists: [],
        nextScopeId: null
      };
    });
  }
}
