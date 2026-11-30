import type { IAccessGuard, IdentityRepository } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Caller } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  ProfileRepository,
  ScopeSelection,
  SwitchScopeInput
} from '../../contracts/profile.js';
import type { TransactionManager } from '../../contracts/tx.js';
import { isValidUuid } from '../../domain/identity/profile-constraints.js';

/**
 * WorkspaceScopeService (control) for UC-03 A2/E2:
 * - A07 listScopes
 * - A08 switchScope (updates USER_PROFILE.last_scope_id only; never moves data — DB-T03)
 */

const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';

export class WorkspaceScopeService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly identityRepo: IdentityRepository,
    private readonly profileRepo: ProfileRepository,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort
  ) {}

  private assertUserCaller(caller: Caller): void {
    if (caller.role !== 'USER') {
      throw AppError.forbidden('Chỉ tài khoản người dùng mới có phạm vi làm việc.');
    }
  }

  /** A07: GET /api/v1/me/scopes */
  async listScopes(caller: Caller): Promise<ScopeSelection> {
    this.assertUserCaller(caller);

    const [accessible, profileVersion] = await Promise.all([
      this.identityRepo.listAccessibleScopes(caller.accountId, caller.role),
      this.profileRepo.loadProfileVersion(caller.accountId)
    ]);

    if (profileVersion === null) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }

    return {
      currentScopeId: accessible.currentScopeId,
      scopes: accessible.scopes,
      profileVersion
    };
  }

  /** A08: PUT /api/v1/me/current-scope */
  async switchScope(
    caller: Caller,
    input: SwitchScopeInput,
    correlationId: string
  ): Promise<ScopeSelection> {
    this.assertUserCaller(caller);

    if (!isValidUuid(input.scopeId)) {
      throw AppError.malformedRequest('Mã phạm vi không hợp lệ.', [
        { field: 'scopeId', code: 'INVALID_UUID', message: 'scopeId phải là UUID hợp lệ.' }
      ]);
    }
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
      throw AppError.validationFailed('Phiên bản hồ sơ kỳ vọng không hợp lệ.', [
        {
          field: 'expectedVersion',
          code: 'INVALID_VERSION',
          message: 'expectedVersion phải là số nguyên >= 1.'
        }
      ]);
    }

    return this.txManager.withTransaction(async (tx) => {
      // Lock order (H1): lock profile (account) -> authorize target DATA_SCOPE
      const locked = await this.profileRepo.loadOwnedForUpdate(tx, caller.accountId);
      if (!locked) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      // Authorize caller has access to target scope (404 uniform if not member/inactive/other user)
      await this.accessGuard.authorize(caller, input.scopeId, 'READ', tx);

      // Guard profile version & update last_scope_id only (never moves any domain data)
      const { changed, profileVersion } = await this.profileRepo.updateLastScope(
        tx,
        caller.accountId,
        input.scopeId,
        input.expectedVersion
      );

      if (changed) {
        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId: input.scopeId,
          action: 'WORKSPACE_SCOPE_SWITCHED',
          targetType: 'USER_PROFILE',
          targetId: caller.accountId,
          targetVersion: profileVersion,
          correlationId,
          metadata: {
            targetScopeId: input.scopeId
          }
        });
      }

      const accessible = await this.identityRepo.listAccessibleScopes(
        caller.accountId,
        caller.role,
        tx
      );

      return {
        currentScopeId: accessible.currentScopeId,
        scopes: accessible.scopes,
        profileVersion
      };
    });
  }
}
