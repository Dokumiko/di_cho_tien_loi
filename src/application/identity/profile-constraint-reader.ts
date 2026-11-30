import type { Id, ScopeAccess } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  ConstraintBundle,
  IProfileConstraintReader,
  ProfileRepository
} from '../../contracts/profile.js';
import type { TxContext } from '../../contracts/tx.js';
import { evaluateDinersConstraintBundle } from '../../domain/identity/profile-constraints.js';
import { isUuid } from '../../domain/shared/identifiers.js';

/**
 * ProfileConstraintReader — H1 implementation of `IProfileConstraintReader` (TKCT-BT-1.0).
 * Reads the minimal internal ConstraintBundle for a set of diners in an authorized scope.
 * Never returns raw constraint text, emails, or medical details.
 */

export class ProfileConstraintReader implements IProfileConstraintReader {
  constructor(private readonly profileRepo: ProfileRepository) {}

  async readForDiners(
    access: ScopeAccess,
    dinerIds: readonly Id[],
    tx?: TxContext
  ): Promise<ConstraintBundle> {
    if (access.purpose !== 'USER_REQUEST' || access.accountId === null) {
      throw AppError.forbidden('Ngữ cảnh truy cập không được phép đọc ràng buộc người ăn.');
    }

    // Load diner records in deterministic UUID order (pure validation inside evaluateDinersConstraintBundle
    // will reject invalid UUIDs / duplicates / empty arrays before using DB rows, so only query valid UUIDs).
    const validIds = dinerIds.filter((id) => isUuid(id));
    const uniqueValidIds = [...new Set(validIds)].sort();

    const dinersData =
      uniqueValidIds.length > 0 && uniqueValidIds.length === dinerIds.length
        ? await this.profileRepo.loadDinersConstraintData(
            access.scopeId,
            access.scopeType,
            uniqueValidIds,
            tx
          )
        : [];

    return evaluateDinersConstraintBundle(
      access.scopeType,
      access.accountId,
      dinerIds,
      dinersData
    );
  }
}
