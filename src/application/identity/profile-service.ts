import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Caller, Clock, Id, Instant, Version } from '../../contracts/common.js';
import type { ContentFlagPort } from '../../contracts/content-flag.js';
import { AppError } from '../../contracts/errors.js';
import type {
  DietaryRuleLookupRecord,
  GrantView,
  ProfileGrantRevoker,
  ProfileGrantsListView,
  ProfileRepository,
  ProfileView,
  ProfileWriteInput
} from '../../contracts/profile.js';
import type { TransactionManager, TxContext } from '../../contracts/tx.js';
import {
  detectRemovedConstraints,
  hasConstraintsChanged,
  isValidUuid,
  reconcileDesiredConstraints,
  validateConstraintsAgainstCatalog,
  validateProfileWriteInput
} from '../../domain/identity/profile-constraints.js';

/**
 * ProfileService (control) for UC-03 A1/A3/A4 [BT-R01]:
 * - A05 getProfile
 * - A06 updateProfile
 * - A26 listProfileGrants
 * - A27 setGrant
 * - revokeForScopeInTx (internal TX-05 hook for MembershipService / AdminAccountService)
 */

const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';

export class ProfileService implements ProfileGrantRevoker {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly profileRepo: ProfileRepository,
    private readonly accessGuard: IAccessGuard,
    private readonly contentFlagPort: ContentFlagPort,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  private assertUserCaller(caller: Caller): void {
    if (caller.role !== 'USER') {
      throw AppError.forbidden('Chỉ tài khoản người dùng mới có hồ sơ ăn uống cá nhân.');
    }
  }

  /** A05: GET /api/v1/me/profile */
  async getProfile(caller: Caller): Promise<ProfileView> {
    this.assertUserCaller(caller);
    const profile = await this.profileRepo.loadOwned(caller.accountId);
    if (!profile) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }
    return profile;
  }

  /** A06: PUT /api/v1/me/profile */
  async updateProfile(
    caller: Caller,
    input: ProfileWriteInput,
    correlationId: string
  ): Promise<ProfileView> {
    this.assertUserCaller(caller);

    // Pure input validation outside TX
    const validated = validateProfileWriteInput(input);

    return this.txManager.withTransaction(async (tx) => {
      const locked = await this.profileRepo.loadOwnedForUpdate(tx, caller.accountId);
      if (!locked) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (locked.version !== validated.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Hồ sơ đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      // Verify referenced dietary rules against catalog in the same TX
      const ruleIds = validated.constraints
        .map((c) => c.ruleId)
        .filter((id): id is Id => id !== null);
      const rules = await this.profileRepo.loadDietaryRulesByIds(ruleIds, tx);
      const rulesById = new Map<Id, DietaryRuleLookupRecord>(
        rules.map((r) => [r.ruleId, r])
      );
      validateConstraintsAgainstCatalog(validated.constraints, rulesById);

      // Require explicit confirmRemoval=true when removing any saved constraint
      const removedAny = detectRemovedConstraints(locked.constraints, validated.constraints);
      if (removedAny && !validated.confirmRemoval) {
        throw AppError.validationFailed(
          'Cần xác nhận trước khi xóa ràng buộc đã lưu.',
          [
            {
              field: 'confirmRemoval',
              code: 'CONFIRMATION_REQUIRED',
              message: 'Đặt confirmRemoval=true để xác nhận xóa ràng buộc.'
            }
          ],
          'REMOVAL_CONFIRMATION_REQUIRED'
        );
      }

      const constraintsChanged = hasConstraintsChanged(locked.constraints, validated.constraints);
      const now = this.clock.nowInstant();

      let nextConfirmedAt: Instant | null;
      if (validated.confirmConstraints) {
        nextConfirmedAt = now;
      } else if (constraintsChanged) {
        // Modifying/removing constraints without confirming resets confirmation timestamp (H1)
        nextConfirmedAt = null;
      } else {
        nextConfirmedAt = locked.constraintsConfirmedAt;
      }

      const nextVersion = locked.version + 1;
      const desiredConstraints = reconcileDesiredConstraints(
        locked.constraints,
        validated.constraints
      );

      const updatedProfile = await this.profileRepo.replaceConstraints(tx, {
        accountId: caller.accountId,
        displayName: validated.displayName,
        constraintsConfirmedAt: nextConfirmedAt,
        nextVersion,
        constraints: desiredConstraints
      });

      // Flag newly submitted unmapped raw constraints atomically in the same TX (UC-03 / DB-T03)
      let rawFlaggedCount = 0;
      for (const c of desiredConstraints) {
        if (c.ruleId === null && c.rawText !== null && c.isNewlyCreated) {
          await this.contentFlagPort.flagPending(tx, {
            submittedBy: caller.accountId,
            scopeId: null,
            targetType: 'USER_CONSTRAINT',
            targetId: c.constraintId,
            targetVersion: 1,
            rawValue: c.rawText
          });
          rawFlaggedCount += 1;
        }
      }

      // Safe audit — never record raw constraint text or allergy details
      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: null,
        action: 'PROFILE_UPDATED',
        targetType: 'USER_PROFILE',
        targetId: caller.accountId,
        targetVersion: updatedProfile.version,
        correlationId,
        metadata: {
          constraintCount: updatedProfile.constraints.length,
          constraintsConfirmed: updatedProfile.constraintsConfirmedAt !== null,
          rawFlaggedCount
        }
      });

      return updatedProfile;
    });
  }

  /** A26: GET /api/v1/me/profile/grants [BT-R01] */
  async listProfileGrants(caller: Caller): Promise<ProfileGrantsListView> {
    this.assertUserCaller(caller);
    const list = await this.profileRepo.listActiveGroupGrants(caller.accountId);
    if (!list) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }
    return list;
  }

  /** A27: PUT /api/v1/me/profile/grants/:groupId [BT-R01] */
  async setGrant(
    caller: Caller,
    groupId: Id,
    desired: boolean,
    expectedVersion: Version,
    correlationId: string
  ): Promise<GrantView> {
    this.assertUserCaller(caller);

    if (!isValidUuid(groupId)) {
      throw AppError.malformedRequest('Mã nhóm không hợp lệ.', [
        { field: 'groupId', code: 'INVALID_UUID', message: 'groupId phải là UUID hợp lệ.' }
      ]);
    }
    if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
      throw AppError.validationFailed('Phiên bản hồ sơ kỳ vọng không hợp lệ.', [
        {
          field: 'expectedVersion',
          code: 'INVALID_VERSION',
          message: 'expectedVersion phải là số nguyên >= 1.'
        }
      ]);
    }

    return this.txManager.withTransaction(async (tx) => {
      // Lock order (H1): account/user_profile first, then DATA_SCOPE / group membership
      const locked = await this.profileRepo.loadOwnedForUpdate(tx, caller.accountId);
      if (!locked) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      // Authorize caller as ACTIVE member of ACTIVE GROUP scope
      const access = await this.accessGuard.authorize(caller, groupId, 'READ', tx);
      if (access.scopeType !== 'GROUP') {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (locked.version !== expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Hồ sơ đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      const now = this.clock.nowInstant();
      const { grant, changed } = await this.profileRepo.upsertGrant(
        tx,
        caller.accountId,
        groupId,
        desired,
        now
      );

      if (changed) {
        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId: groupId,
          action: desired ? 'PROFILE_GRANT_ENABLED' : 'PROFILE_GRANT_REVOKED',
          targetType: 'PROFILE_SCOPE_GRANT',
          targetId: groupId,
          targetVersion: grant.grantVersion,
          correlationId,
          metadata: {
            granted: desired,
            profileVersion: grant.profileVersion
          }
        });
      }

      return grant;
    });
  }

  /**
   * Internal H1 port for MembershipService / AdminAccountService inside TX-05.
   * Never opens or commits a transaction.
   */
  async revokeForScopeInTx(
    tx: TxContext,
    accountId: Id,
    groupId: Id,
    at: Instant,
    correlationId?: string
  ): Promise<boolean> {
    const revoked = await this.profileRepo.revokeGrantInTx(tx, accountId, groupId, at);
    if (revoked && correlationId) {
      await this.auditPort.append(tx, {
        actorAccountId: accountId,
        scopeId: groupId,
        action: 'PROFILE_GRANT_REVOKED',
        targetType: 'PROFILE_SCOPE_GRANT',
        targetId: groupId,
        targetVersion: null,
        correlationId,
        metadata: {
          reason: 'MEMBERSHIP_OR_GROUP_REVOKED'
        }
      });
    }
    return revoked;
  }
}
