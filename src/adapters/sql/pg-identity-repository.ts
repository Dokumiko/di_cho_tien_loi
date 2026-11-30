import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type {
  AccessibleScopeSelection,
  AccountCredentialRecord,
  DataScopeRecord,
  GroupStatus,
  IdentityRepository,
  MembershipStatus,
  NewSessionRecord,
  NewUserRecord,
  NotificationAccessRecord,
  NotificationType,
  ObjectRef,
  ScopeAccessRecord,
  ScopeOption,
  SessionWithAccountRecord,
  ShareableShoppingListRecord
} from '../../contracts/access.js';
import type {
  AccountDetailView,
  AccountView,
  AdminAccountUpdateRecord,
  ListAccountsQuery
} from '../../contracts/admin-account.js';
import type {
  AccountRole,
  AccountStatus,
  Id,
  Instant,
  Page,
  ScopeAccess,
  ScopeType,
  Version
} from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { TxContext } from '../../contracts/tx.js';
import { isUuid } from '../../domain/shared/identifiers.js';
import { rethrowMappedUniqueViolation } from './pg-errors.js';
import { getPgClient, resolveQueryable } from './pg-tx-manager.js';

/**
 * PostgreSQL implementation of IdentityRepository (TKCT-BT-1.0, SQ-01, SQ-02 & H1).
 * Uses strictly parameterized queries and fixed allowlist switches for object guards.
 */

function toIsoInstant(value: Date | string): Instant {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

interface CredentialRow {
  account_id: string;
  username: string;
  email: string;
  display_name: string;
  password_hash: string;
  system_role: AccountRole;
  status: AccountStatus;
  version_no: number;
}

interface SessionRow {
  session_id: string;
  account_id: string;
  token_hash: string;
  created_at: Date | string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
  display_name: string;
  system_role: AccountRole;
  account_status: AccountStatus;
}

function mapCredentialRow(row: CredentialRow): AccountCredentialRecord {
  return {
    accountId: row.account_id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    passwordHash: row.password_hash,
    systemRole: row.system_role,
    status: row.status,
    version: row.version_no
  };
}

function mapSessionRow(row: SessionRow): SessionWithAccountRecord {
  return {
    sessionId: row.session_id,
    accountId: row.account_id,
    tokenHash: row.token_hash,
    createdAt: toIsoInstant(row.created_at),
    expiresAt: toIsoInstant(row.expires_at),
    revokedAt: row.revoked_at === null ? null : toIsoInstant(row.revoked_at),
    displayName: row.display_name,
    systemRole: row.system_role,
    accountStatus: row.account_status
  };
}

export class PostgresIdentityRepository implements IdentityRepository {
  constructor(private readonly pool: Pool) {}

  async insertUser(tx: TxContext, user: NewUserRecord): Promise<Id> {
    const client = getPgClient(tx);
    try {
      await client.query(
        `INSERT INTO account (
           account_id,
           username,
           email,
           password_hash,
           system_role,
           status,
           created_at,
           version_no
         ) VALUES ($1, $2, $3, $4, 'USER', $5, $6, 1)`,
        [
          user.accountId,
          user.username,
          user.email,
          user.passwordHash,
          user.status,
          user.createdAt
        ]
      );
    } catch (error) {
      rethrowMappedUniqueViolation(error, ['ACCOUNT_EMAIL', 'ACCOUNT_USERNAME']);
    }
    return user.accountId;
  }

  async insertPersonalScope(tx: TxContext, accountId: Id): Promise<Id> {
    const client = getPgClient(tx);
    const scopeId = randomUUID();
    await client.query(
      `INSERT INTO data_scope (
         scope_id,
         scope_type,
         personal_owner_id,
         inventory_version,
         version_no
       ) VALUES ($1, 'PERSONAL', $2, 1, 1)`,
      [scopeId, accountId]
    );
    return scopeId;
  }

  async insertProfile(
    tx: TxContext,
    accountId: Id,
    displayName: string,
    lastScopeId: Id | null
  ): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO user_profile (
         account_id,
         display_name,
         last_scope_id,
         constraints_confirmed_at,
         version_no
       ) VALUES ($1, $2, $3, NULL, 1)`,
      [accountId, displayName, lastScopeId]
    );
  }

  async lookupCredential(
    identifier: string,
    tx?: TxContext
  ): Promise<AccountCredentialRecord | null> {
    const db = resolveQueryable(this.pool, tx);
    const queryText = identifier.includes('@')
      ? `SELECT
           a.account_id,
           a.username,
           a.email,
           p.display_name,
           a.password_hash,
           a.system_role,
           a.status,
           a.version_no
         FROM account a
         JOIN user_profile p ON p.account_id = a.account_id
         WHERE a.email = $1
         LIMIT 1`
      : `SELECT
           a.account_id,
           a.username,
           a.email,
           p.display_name,
           a.password_hash,
           a.system_role,
           a.status,
           a.version_no
         FROM account a
         JOIN user_profile p ON p.account_id = a.account_id
         WHERE a.username = $1
         LIMIT 1`;

    const res = await db.query<CredentialRow>(queryText, [identifier]);
    return res.rows[0] ? mapCredentialRow(res.rows[0]) : null;
  }

  async lockAccountForLogin(
    tx: TxContext,
    accountId: Id
  ): Promise<AccountCredentialRecord | null> {
    if (!isUuid(accountId)) {
      return null;
    }
    const client = getPgClient(tx);
    const res = await client.query<CredentialRow>(
      `SELECT
         a.account_id,
         a.username,
         a.email,
         p.display_name,
         a.password_hash,
         a.system_role,
         a.status,
         a.version_no
       FROM account a
       JOIN user_profile p ON p.account_id = a.account_id
       WHERE a.account_id = $1
       FOR UPDATE OF a`,
      [accountId]
    );
    return res.rows[0] ? mapCredentialRow(res.rows[0]) : null;
  }

  async insertSession(tx: TxContext, session: NewSessionRecord): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO access_session (
         session_id,
         account_id,
         token_hash,
         created_at,
         expires_at,
         revoked_at
       ) VALUES ($1, $2, $3, $4, $5, NULL)`,
      [
        session.sessionId,
        session.accountId,
        session.tokenHash,
        session.createdAt,
        session.expiresAt
      ]
    );
  }

  async revokeSessionById(tx: TxContext, sessionId: Id, revokedAt: Instant): Promise<boolean> {
    if (!isUuid(sessionId)) {
      return false;
    }
    const client = getPgClient(tx);
    const res = await client.query(
      `UPDATE access_session
       SET revoked_at = $2
       WHERE session_id = $1
         AND revoked_at IS NULL`,
      [sessionId, revokedAt]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async findSessionByTokenHash(
    tokenHash: string,
    tx?: TxContext
  ): Promise<SessionWithAccountRecord | null> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<SessionRow>(
      `SELECT
         s.session_id,
         s.account_id,
         s.token_hash,
         s.created_at,
         s.expires_at,
         s.revoked_at,
         p.display_name,
         a.system_role,
         a.status AS account_status
       FROM access_session s
       JOIN account a ON a.account_id = s.account_id
       JOIN user_profile p ON p.account_id = a.account_id
       WHERE s.token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );
    return res.rows[0] ? mapSessionRow(res.rows[0]) : null;
  }

  async findSessionById(
    sessionId: Id,
    tx?: TxContext
  ): Promise<SessionWithAccountRecord | null> {
    if (!isUuid(sessionId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<SessionRow>(
      `SELECT
         s.session_id,
         s.account_id,
         s.token_hash,
         s.created_at,
         s.expires_at,
         s.revoked_at,
         p.display_name,
         a.system_role,
         a.status AS account_status
       FROM access_session s
       JOIN account a ON a.account_id = s.account_id
       JOIN user_profile p ON p.account_id = a.account_id
       WHERE s.session_id = $1
       LIMIT 1`,
      [sessionId]
    );
    return res.rows[0] ? mapSessionRow(res.rows[0]) : null;
  }

  async listAccessibleScopes(
    accountId: Id,
    role: AccountRole,
    tx?: TxContext
  ): Promise<AccessibleScopeSelection> {
    if (role !== 'USER' || !isUuid(accountId)) {
      return { currentScopeId: null, scopes: [] };
    }

    const db = resolveQueryable(this.pool, tx);

    const personalRes = await db.query<{
      scope_id: string;
      last_scope_id: string | null;
    }>(
      `SELECT ds.scope_id, p.last_scope_id
       FROM data_scope ds
       JOIN user_profile p ON p.account_id = ds.personal_owner_id
       WHERE ds.scope_type = 'PERSONAL'
         AND ds.personal_owner_id = $1
       LIMIT 1`,
      [accountId]
    );

    const groupRes = await db.query<{
      group_id: string;
      name: string;
    }>(
      `SELECT fg.group_id, fg.name
       FROM group_member gm
       JOIN family_group fg ON fg.group_id = gm.group_id
       JOIN data_scope ds ON ds.scope_id = fg.group_id
       WHERE gm.account_id = $1
         AND gm.membership_status = 'ACTIVE'
         AND fg.status = 'ACTIVE'
         AND ds.scope_type = 'GROUP'
       ORDER BY fg.name ASC, fg.group_id ASC`,
      [accountId]
    );

    const scopes: ScopeOption[] = [];
    const personalRow = personalRes.rows[0];
    if (personalRow) {
      scopes.push({
        scopeId: personalRow.scope_id,
        type: 'PERSONAL',
        label: 'Cá nhân'
      });
    }

    for (const row of groupRes.rows) {
      scopes.push({
        scopeId: row.group_id,
        type: 'GROUP',
        label: row.name
      });
    }

    const preferredScopeId = personalRow?.last_scope_id ?? null;
    const preferredStillAccessible =
      preferredScopeId !== null && scopes.some((s) => s.scopeId === preferredScopeId);

    const currentScopeId = preferredStillAccessible
      ? preferredScopeId
      : (personalRow?.scope_id ?? null);

    return {
      currentScopeId,
      scopes
    };
  }

  async findScopeAccessRecord(
    scopeId: Id,
    accountId: Id,
    tx?: TxContext
  ): Promise<ScopeAccessRecord | null> {
    if (!isUuid(scopeId) || !isUuid(accountId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{
      scope_id: string;
      scope_type: ScopeType;
      personal_owner_id: string | null;
      group_status: GroupStatus | null;
      membership_status: MembershipStatus | null;
      is_leader: boolean | null;
    }>(
      `SELECT
         ds.scope_id,
         ds.scope_type,
         ds.personal_owner_id,
         fg.status AS group_status,
         gm.membership_status,
         gm.is_leader
       FROM data_scope ds
       LEFT JOIN family_group fg ON fg.group_id = ds.scope_id
       LEFT JOIN group_member gm
         ON gm.group_id = fg.group_id
        AND gm.account_id = $2
       WHERE ds.scope_id = $1
       LIMIT 1`,
      [scopeId, accountId]
    );

    const row = res.rows[0];
    if (!row) {
      return null;
    }

    return {
      scopeId: row.scope_id,
      scopeType: row.scope_type,
      personalOwnerId: row.personal_owner_id,
      groupStatus: row.group_status,
      membershipStatus: row.membership_status,
      isLeader: row.is_leader
    };
  }

  async findDataScope(scopeId: Id, tx?: TxContext): Promise<DataScopeRecord | null> {
    if (!isUuid(scopeId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{
      scope_id: string;
      scope_type: ScopeType;
      personal_owner_id: string | null;
      group_status: GroupStatus | null;
    }>(
      `SELECT
         ds.scope_id,
         ds.scope_type,
         ds.personal_owner_id,
         fg.status AS group_status
       FROM data_scope ds
       LEFT JOIN family_group fg ON fg.group_id = ds.scope_id
       WHERE ds.scope_id = $1
       LIMIT 1`,
      [scopeId]
    );

    const row = res.rows[0];
    if (!row) {
      return null;
    }

    return {
      scopeId: row.scope_id,
      scopeType: row.scope_type,
      personalOwnerId: row.personal_owner_id,
      groupStatus: row.group_status
    };
  }

  async listActiveScopeRecipients(scopeId: Id, tx: TxContext): Promise<Id[]> {
    if (!isUuid(scopeId)) {
      return [];
    }
    const client = getPgClient(tx);
    const scope = await this.findDataScope(scopeId, tx);
    if (!scope) {
      return [];
    }

    if (scope.scopeType === 'PERSONAL') {
      if (!scope.personalOwnerId) {
        return [];
      }
      const res = await client.query<{ account_id: string }>(
        `SELECT account_id
         FROM account
         WHERE account_id = $1
           AND system_role = 'USER'
           AND status = 'ACTIVE'`,
        [scope.personalOwnerId]
      );
      return res.rows.map((r) => r.account_id);
    }

    if (scope.groupStatus !== 'ACTIVE') {
      return [];
    }

    const res = await client.query<{ account_id: string }>(
      `SELECT gm.account_id
       FROM group_member gm
       JOIN family_group fg ON fg.group_id = gm.group_id
       JOIN account a ON a.account_id = gm.account_id
       WHERE gm.group_id = $1
         AND fg.status = 'ACTIVE'
         AND gm.membership_status = 'ACTIVE'
         AND a.system_role = 'USER'
         AND a.status = 'ACTIVE'
       ORDER BY gm.account_id ASC`,
      [scopeId]
    );
    return res.rows.map((r) => r.account_id);
  }

  async findShareableShoppingList(
    listId: Id,
    tx?: TxContext
  ): Promise<ShareableShoppingListRecord | null> {
    if (!isUuid(listId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{
      list_id: string;
      scope_id: string;
      created_by: string;
    }>(
      `SELECT list_id, scope_id, created_by
       FROM shopping_list
       WHERE list_id = $1
       LIMIT 1`,
      [listId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      listId: row.list_id,
      scopeId: row.scope_id,
      createdBy: row.created_by
    };
  }

  async objectExistsInScope(
    access: ScopeAccess,
    ref: ObjectRef,
    tx?: TxContext
  ): Promise<boolean> {
    if (!isUuid(access.scopeId) || !isUuid(ref.id)) {
      return false;
    }
    const db = resolveQueryable(this.pool, tx);

    switch (ref.kind) {
      case 'FAMILY_GROUP': {
        if (access.scopeType !== 'GROUP' || ref.id !== access.scopeId) {
          return false;
        }
        const res = await db.query(
          `SELECT 1 FROM family_group WHERE group_id = $1 LIMIT 1`,
          [ref.id]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'GROUP_INVITATION': {
        const res = await db.query(
          `SELECT 1
           FROM group_invitation
           WHERE invitation_id = $1 AND group_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'SHOPPING_LIST': {
        const res = await db.query(
          `SELECT 1
           FROM shopping_list
           WHERE list_id = $1 AND scope_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'SHOPPING_ITEM': {
        if (ref.listId !== undefined) {
          if (!isUuid(ref.listId)) {
            return false;
          }
          const res = await db.query(
            `SELECT 1
             FROM shopping_item si
             JOIN shopping_list sl ON sl.list_id = si.list_id
             WHERE si.item_id = $1
               AND si.list_id = $2
               AND sl.scope_id = $3
             LIMIT 1`,
            [ref.id, ref.listId, access.scopeId]
          );
          return (res.rowCount ?? 0) > 0;
        }
        const res = await db.query(
          `SELECT 1
           FROM shopping_item si
           JOIN shopping_list sl ON sl.list_id = si.list_id
           WHERE si.item_id = $1
             AND sl.scope_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'STOCK_CHANGE': {
        const res = await db.query(
          `SELECT 1
           FROM stock_change
           WHERE change_id = $1 AND scope_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'INVENTORY_LOT': {
        const res = await db.query(
          `SELECT 1
           FROM inventory_lot
           WHERE lot_id = $1 AND scope_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'MEAL_PLAN': {
        const res = await db.query(
          `SELECT 1
           FROM meal_plan
           WHERE plan_id = $1 AND scope_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'MISSING_GENERATION': {
        const res = await db.query(
          `SELECT 1
           FROM missing_generation mg
           JOIN meal_plan mp ON mp.plan_id = mg.plan_id
           WHERE mg.generation_id = $1 AND mp.scope_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'RECIPE': {
        const res = await db.query(
          `SELECT 1
           FROM recipe
           WHERE recipe_id = $1
             AND (owner_scope_id IS NULL OR owner_scope_id = $2)
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'RECIPE_VERSION': {
        const res = await db.query(
          `SELECT 1
           FROM recipe_version rv
           JOIN recipe r ON r.recipe_id = rv.recipe_id
           WHERE rv.recipe_version_id = $1
             AND (r.owner_scope_id IS NULL OR r.owner_scope_id = $2)
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'AI_REQUEST': {
        const res = await db.query(
          `SELECT 1
           FROM ai_request
           WHERE request_id = $1 AND scope_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }

      case 'AI_CANDIDATE': {
        const res = await db.query(
          `SELECT 1
           FROM ai_candidate c
           JOIN ai_request r ON r.request_id = c.request_id
           WHERE c.candidate_id = $1 AND r.scope_id = $2
           LIMIT 1`,
          [ref.id, access.scopeId]
        );
        return (res.rowCount ?? 0) > 0;
      }
    }
  }

  async findNotificationAccessRecord(
    notificationId: Id,
    accountId: Id,
    tx?: TxContext
  ): Promise<NotificationAccessRecord | null> {
    if (!isUuid(notificationId) || !isUuid(accountId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{
      notification_id: string;
      notification_type: NotificationType;
      invitation_id: string | null;
      invitation_recipient_id: string | null;
      item_id: string | null;
      list_id: string | null;
      list_scope_id: string | null;
      lot_id: string | null;
      lot_scope_id: string | null;
    }>(
      `SELECT
         n.notification_id,
         n.notification_type,
         n.invitation_id,
         gi.recipient_id AS invitation_recipient_id,
         n.item_id,
         si.list_id,
         sl.scope_id AS list_scope_id,
         er.lot_id,
         il.scope_id AS lot_scope_id
       FROM notification_recipient nr
       JOIN notification n ON n.notification_id = nr.notification_id
       LEFT JOIN group_invitation gi ON gi.invitation_id = n.invitation_id
       LEFT JOIN shopping_item si ON si.item_id = n.item_id
       LEFT JOIN shopping_list sl ON sl.list_id = si.list_id
       LEFT JOIN expiry_reminder er ON er.notification_id = n.notification_id
       LEFT JOIN inventory_lot il ON il.lot_id = er.lot_id
       WHERE nr.notification_id = $1
         AND nr.account_id = $2
       LIMIT 1`,
      [notificationId, accountId]
    );

    const row = res.rows[0];
    if (!row) {
      return null;
    }

    return {
      notificationId: row.notification_id,
      notificationType: row.notification_type,
      invitationId: row.invitation_id,
      invitationRecipientId: row.invitation_recipient_id,
      itemId: row.item_id,
      listId: row.list_id,
      listScopeId: row.list_scope_id,
      lotId: row.lot_id,
      lotScopeId: row.lot_scope_id
    };
  }

  async listAccounts(
    query: ListAccountsQuery,
    capturedAt: Instant,
    tx?: TxContext
  ): Promise<Page<AccountView>> {
    const db = resolveQueryable(this.pool, tx);
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.status !== undefined) {
      params.push(query.status);
      conditions.push(`a.status = $${params.length}`);
    }

    if (query.q !== undefined) {
      const escaped = query.q.replace(/[\\%_]/g, (ch) => `\\${ch}`);
      params.push(escaped);
      const idx = params.length;
      conditions.push(
        `(dctl_unaccent_lower(p.display_name) LIKE '%' || dctl_unaccent_lower($${idx}) || '%' ESCAPE '\\' ` +
          `OR dctl_unaccent_lower(a.username) LIKE '%' || dctl_unaccent_lower($${idx}) || '%' ESCAPE '\\' ` +
          `OR dctl_unaccent_lower(a.email) LIKE '%' || dctl_unaccent_lower($${idx}) || '%' ESCAPE '\\')`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM account a
       JOIN user_profile p ON p.account_id = a.account_id
       ${whereClause}`,
      params
    );
    const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

    const offset = (query.page.page - 1) * query.page.pageSize;
    const rowParams = [...params, query.page.pageSize, offset];
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;

    const rowsRes = await db.query<{
      account_id: string;
      display_name: string;
      username: string;
      email: string;
      system_role: AccountRole;
      status: AccountStatus;
      version_no: number;
      profile_version: number;
    }>(
      `SELECT
         a.account_id,
         p.display_name,
         a.username,
         a.email,
         a.system_role,
         a.status,
         a.version_no,
         p.version_no AS profile_version
       FROM account a
       JOIN user_profile p ON p.account_id = a.account_id
       ${whereClause}
       ORDER BY a.created_at DESC, a.account_id ASC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      rowParams
    );

    const items: AccountView[] = rowsRes.rows.map((row) => ({
      accountId: row.account_id,
      displayName: row.display_name,
      username: row.username,
      email: row.email,
      role: row.system_role,
      status: row.status,
      version: row.version_no,
      profileVersion: row.profile_version
    }));

    return {
      items,
      page: query.page.page,
      pageSize: query.page.pageSize,
      total,
      capturedAt
    };
  }

  async findAccountDetail(
    accountId: Id,
    now: Instant,
    tx?: TxContext
  ): Promise<AccountDetailView | null> {
    if (!isUuid(accountId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{
      account_id: string;
      display_name: string;
      username: string;
      email: string;
      system_role: AccountRole;
      status: AccountStatus;
      version_no: number;
      profile_version: number;
      active_session_count: number;
    }>(
      `SELECT
         a.account_id,
         p.display_name,
         a.username,
         a.email,
         a.system_role,
         a.status,
         a.version_no,
         p.version_no AS profile_version,
         (
           SELECT COUNT(*)::int
           FROM access_session s
           WHERE s.account_id = a.account_id
             AND s.revoked_at IS NULL
             AND s.expires_at > $2::timestamptz
         ) AS active_session_count
       FROM account a
       JOIN user_profile p ON p.account_id = a.account_id
       WHERE a.account_id = $1
       LIMIT 1`,
      [accountId, now]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      accountId: row.account_id,
      displayName: row.display_name,
      username: row.username,
      email: row.email,
      role: row.system_role,
      status: row.status,
      version: row.version_no,
      profileVersion: row.profile_version,
      activeSessionCount: row.active_session_count
    };
  }

  async lockAccountsForUpdate(tx: TxContext, accountIds: readonly Id[]): Promise<void> {
    const validSorted = Array.from(new Set(accountIds.filter(isUuid))).sort();
    if (validSorted.length === 0) {
      return;
    }
    const client = getPgClient(tx);
    await client.query(
      `SELECT account_id
       FROM account
       WHERE account_id = ANY($1::uuid[])
       ORDER BY account_id ASC
       FOR UPDATE`,
      [validSorted]
    );
  }

  async lockAccountForAdmin(tx: TxContext, accountId: Id): Promise<AccountView | null> {
    if (!isUuid(accountId)) {
      return null;
    }
    const client = getPgClient(tx);
    // Strict lock order: ACCOUNT -> USER_PROFILE
    const accRes = await client.query<{
      account_id: string;
      username: string;
      email: string;
      system_role: AccountRole;
      status: AccountStatus;
      version_no: number;
    }>(
      `SELECT account_id, username, email, system_role, status, version_no
       FROM account
       WHERE account_id = $1
       FOR UPDATE`,
      [accountId]
    );
    const accRow = accRes.rows[0];
    if (!accRow) {
      return null;
    }

    const profRes = await client.query<{
      display_name: string;
      version_no: number;
    }>(
      `SELECT display_name, version_no
       FROM user_profile
       WHERE account_id = $1
       FOR UPDATE`,
      [accountId]
    );
    const profRow = profRes.rows[0];
    if (!profRow) {
      return null;
    }

    return {
      accountId: accRow.account_id,
      displayName: profRow.display_name,
      username: accRow.username,
      email: accRow.email,
      role: accRow.system_role,
      status: accRow.status,
      version: accRow.version_no,
      profileVersion: profRow.version_no
    };
  }

  async updateAccountAdmin(
    tx: TxContext,
    update: AdminAccountUpdateRecord
  ): Promise<AccountView> {
    const client = getPgClient(tx);

    if (update.updateAccount) {
      let accRes;
      try {
        accRes = await client.query<{ version_no: number }>(
          `UPDATE account
           SET username = $2,
               email = $3,
               version_no = version_no + 1
           WHERE account_id = $1
             AND version_no = $4
           RETURNING version_no`,
          [update.accountId, update.username, update.email, update.expectedAccountVersion]
        );
      } catch (error) {
        rethrowMappedUniqueViolation(error, ['ACCOUNT_EMAIL', 'ACCOUNT_USERNAME']);
      }
      if (!accRes.rows[0]) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Thông tin tài khoản đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }
    }

    if (update.updateProfile) {
      const profRes = await client.query<{ version_no: number }>(
        `UPDATE user_profile
         SET display_name = $2,
             version_no = version_no + 1
         WHERE account_id = $1
           AND version_no = $3
         RETURNING version_no`,
        [update.accountId, update.displayName, update.expectedProfileVersion]
      );
      if (!profRes.rows[0]) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Thông tin hồ sơ đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }
    }

    const reloaded = await this.lockAccountForAdmin(tx, update.accountId);
    if (!reloaded) {
      throw AppError.notFound('Không tìm thấy tài khoản.');
    }
    return reloaded;
  }

  async setAccountStatus(
    tx: TxContext,
    accountId: Id,
    expectedVersion: Version,
    desired: AccountStatus
  ): Promise<AccountView> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE account
       SET status = $2,
           version_no = version_no + 1
       WHERE account_id = $1
         AND version_no = $3
       RETURNING version_no`,
      [accountId, desired, expectedVersion]
    );
    if (!res.rows[0]) {
      throw AppError.conflict(
        'VERSION_CONFLICT',
        'Trạng thái tài khoản đã thay đổi. Tải lại trước khi xác nhận.'
      );
    }

    const reloaded = await this.lockAccountForAdmin(tx, accountId);
    if (!reloaded) {
      throw AppError.notFound('Không tìm thấy tài khoản.');
    }
    return reloaded;
  }

  async revokeSessions(tx: TxContext, accountId: Id, at: Instant): Promise<number> {
    if (!isUuid(accountId)) {
      return 0;
    }
    const client = getPgClient(tx);
    const res = await client.query(
      `UPDATE access_session
       SET revoked_at = $2
       WHERE account_id = $1
         AND revoked_at IS NULL`,
      [accountId, at]
    );
    return res.rowCount ?? 0;
  }
}
