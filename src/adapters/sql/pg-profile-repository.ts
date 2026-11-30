import type { Pool } from 'pg';
import type { CatalogStatus, DietaryRuleKind } from '../../contracts/catalog.js';
import type {
  AccountStatus,
  Id,
  Instant,
  ScopeType,
  Version
} from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  ConstraintStrength,
  DietaryRuleLookupRecord,
  DinerConstraintDataRecord,
  DinerConstraintItemRecord,
  GrantView,
  OwnedProfileLockedRecord,
  ProfileConstraintView,
  ProfileGrantsListView,
  ProfileRepository,
  ProfileView,
  ReplaceProfileConstraintsRecord,
  UpdateLastScopeResult,
  UpsertGrantResult
} from '../../contracts/profile.js';
import type { TxContext } from '../../contracts/tx.js';
import { getPgClient, resolveQueryable } from './pg-tx-manager.js';

/**
 * PostgreSQL implementation of ProfileRepository (TKCT-BT-1.0, SQ-03, H1, [BT-R01]).
 * Strictly parameterized SQL; owner-only projections for profile & grants.
 */

function toIsoInstant(value: Date | string): Instant {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

interface ProfileRow {
  account_id: string;
  display_name: string;
  last_scope_id: string | null;
  constraints_confirmed_at: Date | string | null;
  version_no: number;
}

interface ConstraintRow {
  constraint_id: string;
  rule_id: string | null;
  raw_text: string | null;
  strength: ConstraintStrength;
}

interface GrantJoinRow {
  group_id: string;
  grant_version: number | null;
  granted_at: Date | string | null;
  revoked_at: Date | string | null;
}

interface DietaryRuleRow {
  rule_id: string;
  rule_kind: DietaryRuleKind;
  allergen_food_id: string | null;
  allergen_category_id: string | null;
  evaluator_key: string | null;
  status: CatalogStatus;
  version_no: number;
}

interface DinerHeaderRow {
  account_id: string;
  account_status: AccountStatus;
  profile_version: number;
  constraints_confirmed_at: Date | string | null;
  membership_status: 'ACTIVE' | 'LEFT' | 'REMOVED' | null;
  membership_version: number | null;
  grant_version: number | null;
  grant_revoked_at: Date | string | null;
}

interface DinerConstraintRow {
  account_id: string;
  constraint_id: string;
  rule_id: string | null;
  raw_text: string | null;
  strength: ConstraintStrength;
  rule_kind: DietaryRuleKind | null;
  rule_status: CatalogStatus | null;
  rule_version: number | null;
  allergen_food_id: string | null;
  allergen_category_id: string | null;
  evaluator_key: string | null;
}

function mapGrantRow(row: GrantJoinRow, profileVersion: Version): GrantView {
  const hasRow = row.grant_version !== null;
  const revokedAt = row.revoked_at === null ? null : toIsoInstant(row.revoked_at);
  const grantedAt = row.granted_at === null ? null : toIsoInstant(row.granted_at);
  return {
    scopeId: row.group_id,
    granted: hasRow && revokedAt === null,
    grantVersion: row.grant_version,
    profileVersion,
    grantedAt,
    revokedAt
  };
}

export class PostgresProfileRepository implements ProfileRepository {
  constructor(private readonly pool: Pool) {}

  private async fetchConstraints(
    accountId: Id,
    tx?: TxContext
  ): Promise<ProfileConstraintView[]> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<ConstraintRow>(
      `SELECT constraint_id, rule_id, raw_text, strength
       FROM user_constraint
       WHERE account_id = $1
       ORDER BY constraint_id ASC`,
      [accountId]
    );
    return res.rows.map((row) => ({
      constraintId: row.constraint_id,
      ruleId: row.rule_id,
      rawValue: row.raw_text,
      strength: row.strength
    }));
  }

  private async fetchActiveGroupGrants(
    accountId: Id,
    profileVersion: Version,
    tx?: TxContext
  ): Promise<GrantView[]> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<GrantJoinRow>(
      `SELECT
         gm.group_id,
         psg.version_no AS grant_version,
         psg.granted_at,
         psg.revoked_at
       FROM group_member gm
       JOIN family_group fg
         ON fg.group_id = gm.group_id
       LEFT JOIN profile_scope_grant psg
         ON psg.account_id = gm.account_id
        AND psg.scope_id = gm.group_id
       WHERE gm.account_id = $1
         AND gm.membership_status = 'ACTIVE'
         AND fg.status = 'ACTIVE'
       ORDER BY gm.group_id ASC`,
      [accountId]
    );
    return res.rows.map((row) => mapGrantRow(row, profileVersion));
  }

  async loadOwned(accountId: Id, tx?: TxContext): Promise<ProfileView | null> {
    const db = resolveQueryable(this.pool, tx);
    const profileRes = await db.query<ProfileRow>(
      `SELECT account_id, display_name, last_scope_id, constraints_confirmed_at, version_no
       FROM user_profile
       WHERE account_id = $1`,
      [accountId]
    );
    const row = profileRes.rows[0];
    if (!row) {
      return null;
    }

    const constraints = await this.fetchConstraints(accountId, tx);
    const grants = await this.fetchActiveGroupGrants(accountId, row.version_no, tx);

    return {
      accountId: row.account_id,
      displayName: row.display_name,
      constraints,
      constraintsConfirmedAt:
        row.constraints_confirmed_at === null
          ? null
          : toIsoInstant(row.constraints_confirmed_at),
      version: row.version_no,
      grants
    };
  }

  async loadOwnedForUpdate(
    tx: TxContext,
    accountId: Id
  ): Promise<OwnedProfileLockedRecord | null> {
    const client = getPgClient(tx);
    const res = await client.query<ProfileRow>(
      `SELECT account_id, display_name, last_scope_id, constraints_confirmed_at, version_no
       FROM user_profile
       WHERE account_id = $1
       FOR UPDATE`,
      [accountId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }

    const constraints = await this.fetchConstraints(accountId, tx);

    return {
      accountId: row.account_id,
      displayName: row.display_name,
      lastScopeId: row.last_scope_id,
      constraintsConfirmedAt:
        row.constraints_confirmed_at === null
          ? null
          : toIsoInstant(row.constraints_confirmed_at),
      version: row.version_no,
      constraints
    };
  }

  async loadProfileVersion(accountId: Id, tx?: TxContext): Promise<Version | null> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ version_no: number }>(
      `SELECT version_no FROM user_profile WHERE account_id = $1`,
      [accountId]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async replaceConstraints(
    tx: TxContext,
    input: ReplaceProfileConstraintsRecord
  ): Promise<ProfileView> {
    const client = getPgClient(tx);

    await client.query(
      `UPDATE user_profile
       SET display_name = $2,
           constraints_confirmed_at = $3,
           version_no = $4
       WHERE account_id = $1`,
      [input.accountId, input.displayName, input.constraintsConfirmedAt, input.nextVersion]
    );

    // Replace constraint set atomically under the locked user_profile row
    await client.query(`DELETE FROM user_constraint WHERE account_id = $1`, [input.accountId]);

    if (input.constraints.length > 0) {
      await client.query(
        `INSERT INTO user_constraint (
           constraint_id,
           account_id,
           rule_id,
           raw_text,
           strength,
           version_no
         )
         SELECT u.constraint_id, $1::uuid, u.rule_id, u.raw_text, u.strength, 1
         FROM UNNEST($2::uuid[], $3::uuid[], $4::text[], $5::text[])
           AS u(constraint_id, rule_id, raw_text, strength)`,
        [
          input.accountId,
          input.constraints.map((c) => c.constraintId),
          input.constraints.map((c) => c.ruleId),
          input.constraints.map((c) => c.rawText),
          input.constraints.map((c) => c.strength)
        ]
      );
    }

    const constraints = await this.fetchConstraints(input.accountId, tx);
    const grants = await this.fetchActiveGroupGrants(input.accountId, input.nextVersion, tx);

    return {
      accountId: input.accountId,
      displayName: input.displayName,
      constraints,
      constraintsConfirmedAt: input.constraintsConfirmedAt,
      version: input.nextVersion,
      grants
    };
  }

  async listActiveGroupGrants(
    accountId: Id,
    tx?: TxContext
  ): Promise<ProfileGrantsListView | null> {
    const profileVersion = await this.loadProfileVersion(accountId, tx);
    if (profileVersion === null) {
      return null;
    }
    const items = await this.fetchActiveGroupGrants(accountId, profileVersion, tx);
    return {
      items,
      profileVersion
    };
  }

  async upsertGrant(
    tx: TxContext,
    ownerId: Id,
    groupId: Id,
    desired: boolean,
    at: Instant
  ): Promise<UpsertGrantResult> {
    const client = getPgClient(tx);

    // Caller already holds FOR UPDATE lock on user_profile
    const profileRes = await client.query<{ version_no: number }>(
      `SELECT version_no FROM user_profile WHERE account_id = $1`,
      [ownerId]
    );
    const currentProfileVersion = profileRes.rows[0]?.version_no;
    if (currentProfileVersion === undefined) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }

    const grantRes = await client.query<{
      granted_at: Date | string;
      revoked_at: Date | string | null;
      version_no: number;
    }>(
      `SELECT granted_at, revoked_at, version_no
       FROM profile_scope_grant
       WHERE account_id = $1 AND scope_id = $2
       FOR UPDATE`,
      [ownerId, groupId]
    );
    const existing = grantRes.rows[0];

    if (desired) {
      if (!existing) {
        await client.query(
          `INSERT INTO profile_scope_grant (
             account_id, scope_id, granted_at, revoked_at, version_no
           ) VALUES ($1, $2, $3, NULL, 1)`,
          [ownerId, groupId, at]
        );
        const nextProfileVersion = currentProfileVersion + 1;
        await client.query(
          `UPDATE user_profile SET version_no = $2 WHERE account_id = $1`,
          [ownerId, nextProfileVersion]
        );
        return {
          changed: true,
          grant: {
            scopeId: groupId,
            granted: true,
            grantVersion: 1,
            profileVersion: nextProfileVersion,
            grantedAt: at,
            revokedAt: null
          }
        };
      }

      if (existing.revoked_at === null) {
        // Already granted — no-op (H1)
        return {
          changed: false,
          grant: {
            scopeId: groupId,
            granted: true,
            grantVersion: existing.version_no,
            profileVersion: currentProfileVersion,
            grantedAt: toIsoInstant(existing.granted_at),
            revokedAt: null
          }
        };
      }

      // Re-granting after prior revocation
      const nextGrantVersion = existing.version_no + 1;
      const nextProfileVersion = currentProfileVersion + 1;
      await client.query(
        `UPDATE profile_scope_grant
         SET granted_at = $3,
             revoked_at = NULL,
             version_no = $4
         WHERE account_id = $1 AND scope_id = $2`,
        [ownerId, groupId, at, nextGrantVersion]
      );
      await client.query(
        `UPDATE user_profile SET version_no = $2 WHERE account_id = $1`,
        [ownerId, nextProfileVersion]
      );
      return {
        changed: true,
        grant: {
          scopeId: groupId,
          granted: true,
          grantVersion: nextGrantVersion,
          profileVersion: nextProfileVersion,
          grantedAt: at,
          revokedAt: null
        }
      };
    }

    // desired === false
    if (!existing) {
      // No row exists — already not granted, no-op (H1: no-row returns null)
      return {
        changed: false,
        grant: {
          scopeId: groupId,
          granted: false,
          grantVersion: null,
          profileVersion: currentProfileVersion,
          grantedAt: null,
          revokedAt: null
        }
      };
    }

    if (existing.revoked_at !== null) {
      // Already revoked — no-op
      return {
        changed: false,
        grant: {
          scopeId: groupId,
          granted: false,
          grantVersion: existing.version_no,
          profileVersion: currentProfileVersion,
          grantedAt: toIsoInstant(existing.granted_at),
          revokedAt: toIsoInstant(existing.revoked_at)
        }
      };
    }

    // Active grant -> revoke
    const nextGrantVersion = existing.version_no + 1;
    const nextProfileVersion = currentProfileVersion + 1;
    await client.query(
      `UPDATE profile_scope_grant
       SET revoked_at = $3,
           version_no = $4
       WHERE account_id = $1 AND scope_id = $2`,
      [ownerId, groupId, at, nextGrantVersion]
    );
    await client.query(
      `UPDATE user_profile SET version_no = $2 WHERE account_id = $1`,
      [ownerId, nextProfileVersion]
    );
    return {
      changed: true,
      grant: {
        scopeId: groupId,
        granted: false,
        grantVersion: nextGrantVersion,
        profileVersion: nextProfileVersion,
        grantedAt: toIsoInstant(existing.granted_at),
        revokedAt: at
      }
    };
  }

  async revokeGrantInTx(
    tx: TxContext,
    accountId: Id,
    groupId: Id,
    at: Instant
  ): Promise<boolean> {
    const client = getPgClient(tx);

    // Lock user_profile row to safely bump profile version if grant is active
    await client.query(
      `SELECT version_no FROM user_profile WHERE account_id = $1 FOR UPDATE`,
      [accountId]
    );

    const res = await client.query<{ version_no: number }>(
      `UPDATE profile_scope_grant
       SET revoked_at = $3,
           version_no = version_no + 1
       WHERE account_id = $1
         AND scope_id = $2
         AND revoked_at IS NULL
       RETURNING version_no`,
      [accountId, groupId, at]
    );

    if (res.rowCount === 0) {
      return false;
    }

    await client.query(
      `UPDATE user_profile
       SET version_no = version_no + 1
       WHERE account_id = $1`,
      [accountId]
    );
    return true;
  }

  async updateLastScope(
    tx: TxContext,
    accountId: Id,
    scopeId: Id,
    expectedVersion: Version
  ): Promise<UpdateLastScopeResult> {
    const client = getPgClient(tx);

    const res = await client.query<{ last_scope_id: string | null; version_no: number }>(
      `SELECT last_scope_id, version_no
       FROM user_profile
       WHERE account_id = $1
       FOR UPDATE`,
      [accountId]
    );
    const row = res.rows[0];
    if (!row) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }

    if (row.version_no !== expectedVersion) {
      throw AppError.conflict(
        'VERSION_CONFLICT',
        'Hồ sơ đã thay đổi. Tải lại trước khi xác nhận.'
      );
    }

    if (row.last_scope_id === scopeId) {
      return {
        changed: false,
        profileVersion: row.version_no
      };
    }

    const nextVersion = row.version_no + 1;
    await client.query(
      `UPDATE user_profile
       SET last_scope_id = $2,
           version_no = $3
       WHERE account_id = $1`,
      [accountId, scopeId, nextVersion]
    );

    return {
      changed: true,
      profileVersion: nextVersion
    };
  }

  async loadDietaryRulesByIds(
    ruleIds: readonly Id[],
    tx?: TxContext
  ): Promise<DietaryRuleLookupRecord[]> {
    if (ruleIds.length === 0) {
      return [];
    }
    const db = resolveQueryable(this.pool, tx);
    const uniqueIds = [...new Set(ruleIds)];
    const res = await db.query<DietaryRuleRow>(
      `SELECT
         rule_id,
         rule_kind,
         allergen_food_id,
         allergen_category_id,
         evaluator_key,
         status,
         version_no
       FROM dietary_rule
       WHERE rule_id = ANY($1::uuid[])`,
      [uniqueIds]
    );
    return res.rows.map((r) => ({
      ruleId: r.rule_id,
      ruleKind: r.rule_kind,
      allergenFoodId: r.allergen_food_id,
      allergenCategoryId: r.allergen_category_id,
      evaluatorKey: r.evaluator_key,
      status: r.status,
      version: r.version_no
    }));
  }

  async loadDinersConstraintData(
    scopeId: Id,
    scopeType: ScopeType,
    dinerIds: readonly Id[],
    tx?: TxContext
  ): Promise<DinerConstraintDataRecord[]> {
    if (dinerIds.length === 0) {
      return [];
    }
    const db = resolveQueryable(this.pool, tx);
    const uniqueIds = [...new Set(dinerIds)].sort();

    const headerRes =
      scopeType === 'GROUP'
        ? await db.query<DinerHeaderRow>(
            `SELECT
               a.account_id,
               a.status AS account_status,
               up.version_no AS profile_version,
               up.constraints_confirmed_at,
               gm.membership_status,
               gm.version_no AS membership_version,
               psg.version_no AS grant_version,
               psg.revoked_at AS grant_revoked_at
             FROM account a
             JOIN user_profile up
               ON up.account_id = a.account_id
             LEFT JOIN group_member gm
               ON gm.account_id = a.account_id
              AND gm.group_id = $2
             LEFT JOIN profile_scope_grant psg
               ON psg.account_id = a.account_id
              AND psg.scope_id = $2
             WHERE a.account_id = ANY($1::uuid[])
             ORDER BY a.account_id ASC`,
            [uniqueIds, scopeId]
          )
        : await db.query<DinerHeaderRow>(
            `SELECT
               a.account_id,
               a.status AS account_status,
               up.version_no AS profile_version,
               up.constraints_confirmed_at,
               NULL::varchar AS membership_status,
               NULL::int AS membership_version,
               NULL::int AS grant_version,
               NULL::timestamptz AS grant_revoked_at
             FROM account a
             JOIN user_profile up
               ON up.account_id = a.account_id
             WHERE a.account_id = ANY($1::uuid[])
             ORDER BY a.account_id ASC`,
            [uniqueIds]
          );

    const constraintsRes = await db.query<DinerConstraintRow>(
      `SELECT
         uc.account_id,
         uc.constraint_id,
         uc.rule_id,
         uc.raw_text,
         uc.strength,
         dr.rule_kind,
         dr.status AS rule_status,
         dr.version_no AS rule_version,
         dr.allergen_food_id,
         dr.allergen_category_id,
         dr.evaluator_key
       FROM user_constraint uc
       LEFT JOIN dietary_rule dr
         ON dr.rule_id = uc.rule_id
       WHERE uc.account_id = ANY($1::uuid[])
       ORDER BY uc.account_id ASC, uc.constraint_id ASC`,
      [uniqueIds]
    );

    const constraintsByAccount = new Map<Id, DinerConstraintItemRecord[]>();
    for (const row of constraintsRes.rows) {
      const list = constraintsByAccount.get(row.account_id) ?? [];
      list.push({
        constraintId: row.constraint_id,
        ruleId: row.rule_id,
        rawText: row.raw_text,
        strength: row.strength,
        ruleKind: row.rule_kind,
        ruleStatus: row.rule_status,
        ruleVersion: row.rule_version,
        allergenFoodId: row.allergen_food_id,
        allergenCategoryId: row.allergen_category_id,
        evaluatorKey: row.evaluator_key
      });
      constraintsByAccount.set(row.account_id, list);
    }

    return headerRes.rows.map((h) => ({
      accountId: h.account_id,
      accountStatus: h.account_status,
      profileVersion: h.profile_version,
      constraintsConfirmedAt:
        h.constraints_confirmed_at === null ? null : toIsoInstant(h.constraints_confirmed_at),
      membershipStatus: h.membership_status,
      membershipVersion: h.membership_version,
      grantVersion: h.grant_version,
      grantRevokedAt: h.grant_revoked_at === null ? null : toIsoInstant(h.grant_revoked_at),
      constraints: constraintsByAccount.get(h.account_id) ?? []
    }));
  }
}
