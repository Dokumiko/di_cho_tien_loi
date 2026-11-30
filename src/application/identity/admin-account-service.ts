import argon2 from 'argon2';
import type { IAccessGuard, IdentityRepository } from '../../contracts/access.js';
import type {
  AccountDetailView,
  AccountStateResult,
  AccountView,
  AdminCreateAccountInput,
  AdminUpdateAccountInput,
  AffectedMembershipSummary,
  DeactivateAccountInput,
  ImpactView,
  LockAccountInput,
  UnlockAccountInput
} from '../../contracts/admin-account.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Caller, Clock, Id, Page, PageQuery } from '../../contracts/common.js';
import { AppError, isUniqueConstraintError } from '../../contracts/errors.js';
import type { GroupRepository } from '../../contracts/group.js';
import type { ProfileGrantRevoker } from '../../contracts/profile.js';
import type { IOpenAssignmentPort } from '../../contracts/shopping.js';
import type { TransactionManager, TxContext } from '../../contracts/tx.js';
import {
  assertNotProtectedAdmin,
  computeDeactivationImpact,
  validateAdminCreateAccountInput,
  validateAdminUpdateAccountInput,
  validateDeactivateAccountInput,
  validateListAccountsFilter,
  validateLockAccountInput,
  validateUnlockAccountInput,
  type ValidatedDeactivateAccount
} from '../../domain/identity/admin-account.js';
import {
  mapDuplicateIdentityError,
  type RegistrationService
} from './registration-service.js';

/**
 * AdminAccountService (control) for UC-15 / ST-38 (TKCT-BT-1.0, CD-01, SQ-15, DB-T16, TX-05):
 * - A19 listAccounts
 * - A20 getAccount
 * - A21 createAccount
 * - A22 updateAccount
 * - A23 lockAccount
 * - A24 unlockAccount
 * - A29 previewDeactivation [BT-R03]
 * - A25 deactivateAccount
 *
 * Strictly enforces:
 * - requireAdmin on every read/write
 * - sole ADMIN account protection (403 FORBIDDEN on lock/unlock/preview/deactivate)
 * - lock != deactivate (A23 revokes sessions only; never alters groups/leadership/assignments)
 * - idempotent same-state no-op without duplicate audit (SQ-15)
 * - atomic TX-05 deactivation with impactFingerprint verification under locks
 * - deterministic lock order: ACCOUNT (UUID) -> USER_PROFILE (UUID) -> DATA_SCOPE/GROUP (UUID) -> SHOPPING_LIST (UUID)
 */

const ACCOUNT_NOT_FOUND_MESSAGE = 'Không tìm thấy tài khoản hoặc bạn không có quyền truy cập.';

export interface RawListAccountsQuery {
  readonly q?: string;
  readonly status?: string;
  readonly page: PageQuery;
}

export class AdminAccountService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly identityRepo: IdentityRepository,
    private readonly groupRepo: GroupRepository,
    private readonly registrationService: RegistrationService,
    private readonly openAssignmentPort: IOpenAssignmentPort,
    private readonly grantRevoker: ProfileGrantRevoker,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  /** A19: GET /api/v1/admin/accounts */
  async listAccounts(caller: Caller, rawQuery: RawListAccountsQuery): Promise<Page<AccountView>> {
    await this.accessGuard.requireAdmin(caller);
    const filter = validateListAccountsFilter({
      q: rawQuery.q,
      status: rawQuery.status
    });
    return this.identityRepo.listAccounts(
      {
        q: filter.q,
        status: filter.status,
        page: rawQuery.page
      },
      this.clock.nowInstant()
    );
  }

  /** A20: GET /api/v1/admin/accounts/:accountId */
  async getAccount(caller: Caller, accountId: Id): Promise<AccountDetailView> {
    await this.accessGuard.requireAdmin(caller);
    const detail = await this.identityRepo.findAccountDetail(accountId, this.clock.nowInstant());
    if (!detail) {
      throw AppError.notFound(ACCOUNT_NOT_FOUND_MESSAGE);
    }
    return detail;
  }

  /** A21: POST /api/v1/admin/accounts */
  async createAccount(
    caller: Caller,
    input: AdminCreateAccountInput,
    correlationId: string
  ): Promise<AccountView> {
    // Validate and hash password outside DB transaction (SQ-01 / SQ-15)
    await this.accessGuard.requireAdmin(caller);
    const validated = validateAdminCreateAccountInput(input);
    const passwordHash = await argon2.hash(validated.initialPassword, {
      type: argon2.argon2id
    });

    try {
      const created = await this.txManager.withTransaction(async (tx) => {
        await this.accessGuard.requireAdmin(caller, tx);
        return this.registrationService.createUserInTx(tx, {
          displayName: validated.displayName,
          username: validated.username,
          email: validated.email,
          passwordHash,
          actorAccountId: caller.accountId,
          actionCode: 'ADMIN_ACCOUNT_CREATED',
          correlationId
        });
      });

      return {
        accountId: created.accountId,
        displayName: validated.displayName,
        username: validated.username,
        email: validated.email,
        role: 'USER',
        status: 'ACTIVE',
        version: 1,
        profileVersion: 1
      };
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if (isUniqueConstraintError(error)) {
        throw mapDuplicateIdentityError(error);
      }
      throw AppError.serviceUnavailable(
        'SERVICE_UNAVAILABLE',
        'Không thể tạo tài khoản lúc này. Vui lòng thử lại.'
      );
    }
  }

  /** A22: PATCH /api/v1/admin/accounts/:accountId */
  async updateAccount(
    caller: Caller,
    accountId: Id,
    input: AdminUpdateAccountInput,
    correlationId: string
  ): Promise<AccountView> {
    const validated = validateAdminUpdateAccountInput(input);

    try {
      return await this.txManager.withTransaction(async (tx) => {
        await this.accessGuard.requireAdmin(caller, tx);

        const locked = await this.identityRepo.lockAccountForAdmin(tx, accountId);
        if (!locked) {
          throw AppError.notFound(ACCOUNT_NOT_FOUND_MESSAGE);
        }

        if (locked.version !== validated.expectedVersion) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Thông tin tài khoản đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        if (
          validated.expectedProfileVersion !== undefined &&
          locked.profileVersion !== validated.expectedProfileVersion
        ) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Thông tin hồ sơ đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const nextUsername = validated.username ?? locked.username;
        const nextEmail = validated.email ?? locked.email;
        const nextDisplayName = validated.displayName ?? locked.displayName;

        const updateAccount = nextUsername !== locked.username || nextEmail !== locked.email;
        const updateProfile = nextDisplayName !== locked.displayName;

        if (!updateAccount && !updateProfile) {
          // Values already match target -> read-only commit, no spurious version bump or audit
          return locked;
        }

        const updated = await this.identityRepo.updateAccountAdmin(tx, {
          accountId: locked.accountId,
          username: nextUsername,
          email: nextEmail,
          displayName: nextDisplayName,
          updateAccount,
          updateProfile,
          expectedAccountVersion: locked.version,
          expectedProfileVersion: locked.profileVersion
        });

        const changedFields: string[] = [];
        if (nextUsername !== locked.username) {
          changedFields.push('username');
        }
        if (nextEmail !== locked.email) {
          changedFields.push('email');
        }
        if (nextDisplayName !== locked.displayName) {
          changedFields.push('displayName');
        }

        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId: null,
          action: 'ADMIN_ACCOUNT_UPDATED',
          targetType: 'ACCOUNT',
          targetId: updated.accountId,
          targetVersion: updated.version,
          correlationId,
          metadata: {
            changedFields: changedFields.join(','),
            accountVersion: updated.version,
            profileVersion: updated.profileVersion
          }
        });

        return updated;
      });
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      if (isUniqueConstraintError(error)) {
        throw mapDuplicateIdentityError(error);
      }
      throw error;
    }
  }

  /** A23: POST /api/v1/admin/accounts/:accountId/lock */
  async lockAccount(
    caller: Caller,
    accountId: Id,
    input: LockAccountInput,
    correlationId: string
  ): Promise<AccountStateResult> {
    const validated = validateLockAccountInput(input);

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(caller, tx);

      const target = await this.identityRepo.lockAccountForAdmin(tx, accountId);
      if (!target) {
        throw AppError.notFound(ACCOUNT_NOT_FOUND_MESSAGE);
      }

      assertNotProtectedAdmin(target.role);

      if (target.status === 'DEACTIVATED') {
        throw AppError.conflict(
          'INVALID_ACCOUNT_STATE',
          'Tài khoản đã bị vô hiệu hóa vĩnh viễn và không thể khóa.'
        );
      }

      // Same target state -> idempotent 200 no-op without duplicate audit (SQ-15)
      if (target.status === 'LOCKED') {
        return {
          accountId: target.accountId,
          status: 'LOCKED',
          version: target.version
        };
      }

      if (target.version !== validated.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Trạng thái tài khoản đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      const now = this.clock.nowInstant();
      const updated = await this.identityRepo.setAccountStatus(
        tx,
        target.accountId,
        target.version,
        'LOCKED'
      );
      const revokedSessionsCount = await this.identityRepo.revokeSessions(
        tx,
        target.accountId,
        now
      );

      // Note (SQ-15 / DB-T16): Locking NEVER alters group membership, leadership, grants, or open assignments.
      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: null,
        action: 'ADMIN_ACCOUNT_LOCKED',
        targetType: 'ACCOUNT',
        targetId: updated.accountId,
        targetVersion: updated.version,
        correlationId,
        metadata: {
          reason: validated.reason,
          revokedSessionsCount
        }
      });

      return {
        accountId: updated.accountId,
        status: updated.status,
        version: updated.version
      };
    });
  }

  /** A24: POST /api/v1/admin/accounts/:accountId/unlock */
  async unlockAccount(
    caller: Caller,
    accountId: Id,
    input: UnlockAccountInput,
    correlationId: string
  ): Promise<AccountStateResult> {
    const validated = validateUnlockAccountInput(input);

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(caller, tx);

      const target = await this.identityRepo.lockAccountForAdmin(tx, accountId);
      if (!target) {
        throw AppError.notFound(ACCOUNT_NOT_FOUND_MESSAGE);
      }

      assertNotProtectedAdmin(target.role);

      if (target.status === 'DEACTIVATED') {
        throw AppError.conflict(
          'INVALID_ACCOUNT_STATE',
          'Tài khoản đã bị vô hiệu hóa vĩnh viễn và không thể mở khóa.'
        );
      }

      // Same target state -> idempotent 200 no-op without duplicate audit (SQ-15)
      if (target.status === 'ACTIVE') {
        return {
          accountId: target.accountId,
          status: 'ACTIVE',
          version: target.version
        };
      }

      if (target.version !== validated.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Trạng thái tài khoản đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      const updated = await this.identityRepo.setAccountStatus(
        tx,
        target.accountId,
        target.version,
        'ACTIVE'
      );

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: null,
        action: 'ADMIN_ACCOUNT_UNLOCKED',
        targetType: 'ACCOUNT',
        targetId: updated.accountId,
        targetVersion: updated.version,
        correlationId,
        metadata: {}
      });

      return {
        accountId: updated.accountId,
        status: updated.status,
        version: updated.version
      };
    });
  }

  /** A29 [BT-R03]: GET /api/v1/admin/accounts/:accountId/deactivation-preview */
  async previewDeactivation(caller: Caller, accountId: Id): Promise<ImpactView> {
    await this.accessGuard.requireAdmin(caller);

    const target = await this.identityRepo.findAccountDetail(accountId, this.clock.nowInstant());
    if (!target) {
      throw AppError.notFound(ACCOUNT_NOT_FOUND_MESSAGE);
    }

    assertNotProtectedAdmin(target.role);

    if (target.status === 'DEACTIVATED') {
      return computeDeactivationImpact(target.accountId, 'DEACTIVATED', []);
    }

    const memberships = await this.groupRepo.findAffectedMemberships(target.accountId);
    return computeDeactivationImpact(target.accountId, target.status, memberships);
  }

  /** A25: POST /api/v1/admin/accounts/:accountId/deactivate */
  async deactivateAccount(
    caller: Caller,
    accountId: Id,
    input: DeactivateAccountInput,
    correlationId: string
  ): Promise<AccountStateResult> {
    const validated = validateDeactivateAccountInput(input);

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(caller, tx);

      // 1. Pre-discover affected groups & accounts BEFORE acquiring FOR UPDATE locks
      //    so we can lock ACCOUNT (UUID ASC) -> USER_PROFILE (UUID ASC) -> DATA_SCOPE/GROUP (UUID ASC)
      const preMemberships = await this.groupRepo.findAffectedMemberships(accountId, tx);
      const accountIdsSet = new Set<Id>([accountId]);
      for (const m of preMemberships) {
        for (const member of m.activeMembers) {
          accountIdsSet.add(member.accountId);
        }
        const grantAccounts = await this.groupRepo.listActiveGrantAccountIdsForGroup(m.groupId, tx);
        for (const accId of grantAccounts) {
          accountIdsSet.add(accId);
        }
      }
      const sortedAccountIds = Array.from(accountIdsSet).sort();

      // 2. Acquire locks in strict global lock order: ACCOUNT -> USER_PROFILE
      await this.identityRepo.lockAccountsForUpdate(tx, sortedAccountIds);
      await this.groupRepo.lockUserProfilesForUpdate(tx, sortedAccountIds);

      const target = await this.identityRepo.lockAccountForAdmin(tx, accountId);
      if (!target) {
        throw AppError.notFound(ACCOUNT_NOT_FOUND_MESSAGE);
      }

      assertNotProtectedAdmin(target.role);

      // Same target state -> idempotent 200 no-op without duplicate audit (SQ-15)
      if (target.status === 'DEACTIVATED') {
        return {
          accountId: target.accountId,
          status: 'DEACTIVATED',
          version: target.version
        };
      }

      if (target.version !== validated.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Trạng thái tài khoản đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      // 3. Acquire DATA_SCOPE / FAMILY_GROUP / GROUP_MEMBER locks in ascending groupId UUID order
      const preGroupIds = preMemberships.map((m) => m.groupId).sort();
      for (const groupId of preGroupIds) {
        await this.groupRepo.lockGroupForUpdate(tx, groupId);
        await this.groupRepo.listActiveMembersForUpdate(tx, groupId);
      }

      // 4. Re-read live affected memberships under locks and verify impactFingerprint
      const liveMemberships = await this.groupRepo.findAffectedMemberships(target.accountId, tx);
      const liveImpact = computeDeactivationImpact(target.accountId, target.status, liveMemberships);

      if (liveImpact.impactFingerprint !== validated.impactFingerprint) {
        throw AppError.conflict(
          'IMPACT_CHANGED',
          'Ảnh hưởng lên nhóm đã thay đổi. Xem lại trước khi xác nhận.'
        );
      }

      // 5. Execute atomic TX-05 deactivation across account, sessions, groups, assignments, grants, and audit
      return this.applyDeactivationInTx(
        tx,
        caller,
        target,
        validated,
        liveMemberships,
        liveImpact,
        correlationId
      );
    });
  }

  /**
   * Internal TX-05 atomic worker (`applyDeactivationInTx` in SQ-15).
   * Handles ALL active memberships (leader transfer, group deactivation when no ACTIVE successor,
   * and non-leader membership removal), clears open assignments via IOpenAssignmentPort, revokes grants
   * via ProfileService.revokeForScopeInTx, revokes all sessions, and writes consolidated audit.
   */
  private async applyDeactivationInTx(
    tx: TxContext,
    admin: Caller,
    target: AccountView,
    cmd: ValidatedDeactivateAccount,
    memberships: readonly AffectedMembershipSummary[],
    impact: ImpactView,
    correlationId: string
  ): Promise<AccountStateResult> {
    const now = this.clock.nowInstant();

    const updatedAccount = await this.identityRepo.setAccountStatus(
      tx,
      target.accountId,
      target.version,
      'DEACTIVATED'
    );
    const revokedSessionsCount = await this.identityRepo.revokeSessions(tx, target.accountId, now);

    const actionByGroupId = new Map(impact.groupActions.map((a) => [a.groupId, a]));

    let transferredGroupsCount = 0;
    let deactivatedGroupsCount = 0;
    let cancelledInvitationsCount = 0;
    let clearedItemsCount = 0;
    let revokedGrantsCount = 0;

    for (const membership of memberships) {
      if (!membership.targetIsLeader) {
        await this.groupRepo.applyMembershipDecision(tx, {
          kind: 'REMOVE_MEMBER',
          groupId: membership.groupId,
          currentGroupVersion: membership.groupVersion,
          targetAccountId: target.accountId,
          at: now
        });

        const affectedLists = await this.openAssignmentPort.clearOpenAssignments(
          tx,
          membership.groupId,
          target.accountId
        );
        clearedItemsCount += affectedLists.reduce((sum, item) => sum + item.clearedCount, 0);

        const grantRevoked = await this.grantRevoker.revokeForScopeInTx(
          tx,
          target.accountId,
          membership.groupId,
          now,
          correlationId
        );
        if (grantRevoked) {
          revokedGrantsCount += 1;
        }
        continue;
      }

      const groupAction = actionByGroupId.get(membership.groupId);
      if (groupAction?.action === 'TRANSFER_LEADER' && groupAction.successorAccountId) {
        await this.groupRepo.applyMembershipDecision(tx, {
          kind: 'DEACTIVATE_LEADER_TRANSFER',
          groupId: membership.groupId,
          currentGroupVersion: membership.groupVersion,
          leaderAccountId: target.accountId,
          successorAccountId: groupAction.successorAccountId,
          at: now
        });
        transferredGroupsCount += 1;

        const affectedLists = await this.openAssignmentPort.clearOpenAssignments(
          tx,
          membership.groupId,
          target.accountId
        );
        clearedItemsCount += affectedLists.reduce((sum, item) => sum + item.clearedCount, 0);

        const grantRevoked = await this.grantRevoker.revokeForScopeInTx(
          tx,
          target.accountId,
          membership.groupId,
          now,
          correlationId
        );
        if (grantRevoked) {
          revokedGrantsCount += 1;
        }
      } else {
        // No eligible ACTIVE successor -> deactivate group, cancel pending invitations,
        // clear open assignments & revoke grants for ALL affected members in this group (SQ-15 / DB-T16).
        const decisionRes = await this.groupRepo.applyMembershipDecision(tx, {
          kind: 'DEACTIVATE_GROUP_ON_ACCOUNT_DEACTIVATION',
          groupId: membership.groupId,
          currentGroupVersion: membership.groupVersion,
          leaderAccountId: target.accountId,
          at: now
        });
        deactivatedGroupsCount += 1;
        cancelledInvitationsCount += decisionRes.cancelledInvitationsCount;

        const membersToClear = Array.from(
          new Set([target.accountId, ...membership.activeMembers.map((m) => m.accountId)])
        ).sort();
        for (const memberId of membersToClear) {
          const affectedLists = await this.openAssignmentPort.clearOpenAssignments(
            tx,
            membership.groupId,
            memberId
          );
          clearedItemsCount += affectedLists.reduce((sum, item) => sum + item.clearedCount, 0);
        }

        const activeGrantAccounts = await this.groupRepo.listActiveGrantAccountIdsForGroup(
          membership.groupId,
          tx
        );
        const accountsToRevoke = Array.from(
          new Set([target.accountId, ...activeGrantAccounts])
        ).sort();
        for (const accId of accountsToRevoke) {
          const revoked = await this.grantRevoker.revokeForScopeInTx(
            tx,
            accId,
            membership.groupId,
            now,
            correlationId
          );
          if (revoked) {
            revokedGrantsCount += 1;
          }
        }
      }
    }

    await this.auditPort.append(tx, {
      actorAccountId: admin.accountId,
      scopeId: null,
      action: 'ADMIN_ACCOUNT_DEACTIVATED',
      targetType: 'ACCOUNT',
      targetId: updatedAccount.accountId,
      targetVersion: updatedAccount.version,
      correlationId,
      metadata: {
        reason: cmd.reason,
        revokedSessionsCount,
        affectedGroupCount: memberships.length,
        transferredGroupsCount,
        deactivatedGroupsCount,
        cancelledInvitationsCount,
        clearedItemsCount,
        revokedGrantsCount
      }
    });

    return {
      accountId: updatedAccount.accountId,
      status: updatedAccount.status,
      version: updatedAccount.version
    };
  }
}
