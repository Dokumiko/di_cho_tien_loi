import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { AppError } from '../../contracts/errors.js';
import type { GroupStatus, MembershipStatus } from '../../contracts/access.js';
import type {
  AffectedMemberSnapshot,
  AffectedMembershipSummary
} from '../../contracts/admin-account.js';
import type {
  AccountRole,
  AccountStatus,
  Id,
  Instant,
  Page,
  PageQuery,
  Version
} from '../../contracts/common.js';
import type {
  AppliedMembershipDecision,
  GroupMembershipRecord,
  GroupRepository,
  GroupView,
  InvitationMetadataRecord,
  InvitationNotificationPort,
  InvitationRowRecord,
  InvitationStatus,
  InvitationView,
  LockedGroupRecord,
  MembershipDecision,
  MemberView,
  NewFamilyGroupRecord,
  NewInvitationRecord,
  NotifyInvitationInput,
  UpdateInvitationStatusRecord,
  VerifiedAccountRecord
} from '../../contracts/group.js';
import type { TxContext } from '../../contracts/tx.js';
import { isUuid } from '../../domain/shared/identifiers.js';
import { getPgClient, resolveQueryable } from './pg-tx-manager.js';

/**
 * PostgreSQL implementation of GroupRepository & InvitationNotificationPort
 * (TKCT-BT-1.0, CD-01, SQ-04, DB §5.1/§5.6).
 */

function toIsoInstant(value: Date | string): Instant {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

interface VerifiedAccountRow {
  account_id: string;
  system_role: AccountRole;
  status: AccountStatus;
}

interface GroupRow {
  group_id: string;
  name: string;
  description: string | null;
  status: GroupStatus;
  version_no: number;
}

interface MemberRow {
  account_id: string;
  display_name: string;
  joined_at: Date | string;
  is_leader: boolean;
  membership_status: MembershipStatus;
  version_no: number;
}

interface MembershipRawRow {
  group_id: string;
  account_id: string;
  membership_status: MembershipStatus;
  is_leader: boolean;
  joined_at: Date | string;
  left_at: Date | string | null;
  version_no: number;
}

interface InvitationMetaRow {
  invitation_id: string;
  group_id: string;
  recipient_id: string;
}

interface InvitationFullRow {
  invitation_id: string;
  group_id: string;
  group_name: string;
  recipient_id: string;
  invited_by: string;
  status: InvitationStatus;
  sent_at: Date | string;
  expires_at: Date | string;
  responded_at: Date | string | null;
  version_no: number;
}

interface InvitationProjectedRow {
  invitation_id: string;
  group_id: string;
  group_name: string;
  recipient_id: string;
  effective_status: InvitationStatus;
  expires_at: Date | string;
  version_no: number;
}

interface CountRow {
  total: string;
}

function mapInvitationFullRow(row: InvitationFullRow): InvitationRowRecord {
  return {
    invitationId: row.invitation_id,
    groupId: row.group_id,
    groupName: row.group_name,
    recipientId: row.recipient_id,
    invitedBy: row.invited_by,
    status: row.status,
    sentAt: toIsoInstant(row.sent_at),
    expiresAt: toIsoInstant(row.expires_at),
    respondedAt: row.responded_at === null ? null : toIsoInstant(row.responded_at),
    version: row.version_no
  };
}

function mapInvitationProjectedRow(row: InvitationProjectedRow): InvitationView {
  return {
    invitationId: row.invitation_id,
    groupId: row.group_id,
    groupName: row.group_name,
    recipientId: row.recipient_id,
    status: row.effective_status,
    expiresAt: toIsoInstant(row.expires_at),
    version: row.version_no
  };
}

export class PostgresGroupRepository implements GroupRepository {
  constructor(private readonly pool: Pool) {}

  async lockAccountForVerify(tx: TxContext, accountId: Id): Promise<VerifiedAccountRecord | null> {
    if (!isUuid(accountId)) {
      return null;
    }
    const client = getPgClient(tx);
    const res = await client.query<VerifiedAccountRow>(
      `SELECT account_id, system_role, status
       FROM account
       WHERE account_id = $1
       FOR SHARE`,
      [accountId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      accountId: row.account_id,
      systemRole: row.system_role,
      status: row.status
    };
  }

  async findAccountByIdentifier(
    normalizedIdentifier: string,
    tx?: TxContext
  ): Promise<VerifiedAccountRecord | null> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<VerifiedAccountRow>(
      `SELECT account_id, system_role, status
       FROM account
       WHERE username = $1 OR email = $1
       LIMIT 1`,
      [normalizedIdentifier]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      accountId: row.account_id,
      systemRole: row.system_role,
      status: row.status
    };
  }

  async insertScope(tx: TxContext, groupId: Id): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO data_scope (
         scope_id,
         scope_type,
         personal_owner_id,
         inventory_version,
         version_no
       ) VALUES ($1, 'GROUP', NULL, 1, 1)`,
      [groupId]
    );
  }

  async insertGroup(tx: TxContext, group: NewFamilyGroupRecord): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO family_group (
         group_id,
         name,
         description,
         status,
         created_by,
         created_at,
         version_no
       ) VALUES ($1, $2, $3, $4, $5, $6, 1)`,
      [
        group.groupId,
        group.name,
        group.description,
        group.status,
        group.createdBy,
        group.createdAt
      ]
    );
  }

  async activateMember(
    tx: TxContext,
    groupId: Id,
    accountId: Id,
    asLeader: boolean,
    joinedAt: Instant
  ): Promise<MemberView> {
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO group_member (
         group_id,
         account_id,
         membership_status,
         is_leader,
         joined_at,
         left_at,
         version_no
       ) VALUES ($1, $2, 'ACTIVE', $3, $4, NULL, 1)
       ON CONFLICT (group_id, account_id) DO UPDATE
       SET membership_status = 'ACTIVE',
           is_leader = EXCLUDED.is_leader,
           joined_at = EXCLUDED.joined_at,
           left_at = NULL,
           version_no = group_member.version_no + 1`,
      [groupId, accountId, asLeader, joinedAt]
    );

    const res = await client.query<MemberRow>(
      `SELECT
         gm.account_id,
         p.display_name,
         gm.joined_at,
         gm.is_leader,
         gm.membership_status,
         gm.version_no
       FROM group_member gm
       JOIN user_profile p ON p.account_id = gm.account_id
       WHERE gm.group_id = $1 AND gm.account_id = $2`,
      [groupId, accountId]
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error(`Failed to load activated member ${accountId} in group ${groupId}`);
    }
    return {
      accountId: row.account_id,
      displayName: row.display_name,
      joinedAt: toIsoInstant(row.joined_at),
      isLeader: row.is_leader,
      membershipStatus: row.membership_status,
      version: row.version_no
    };
  }

  async findGroupById(
    groupId: Id,
    currentUserIsLeader: boolean,
    tx?: TxContext
  ): Promise<GroupView | null> {
    if (!isUuid(groupId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<GroupRow>(
      `SELECT group_id, name, description, status, version_no
       FROM family_group
       WHERE group_id = $1
       LIMIT 1`,
      [groupId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      groupId: row.group_id,
      name: row.name,
      description: row.description,
      status: row.status,
      version: row.version_no,
      currentUserIsLeader
    };
  }

  async lockGroupForUpdate(tx: TxContext, groupId: Id): Promise<LockedGroupRecord | null> {
    if (!isUuid(groupId)) {
      return null;
    }
    const client = getPgClient(tx);
    // Lock order: DATA_SCOPE (UUID) -> FAMILY_GROUP (UUID)
    const scopeRes = await client.query<{ scope_id: string }>(
      `SELECT scope_id
       FROM data_scope
       WHERE scope_id = $1 AND scope_type = 'GROUP'
       FOR UPDATE`,
      [groupId]
    );
    if (!scopeRes.rows[0]) {
      return null;
    }

    const res = await client.query<GroupRow>(
      `SELECT group_id, name, description, status, version_no
       FROM family_group
       WHERE group_id = $1
       FOR UPDATE`,
      [groupId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      groupId: row.group_id,
      name: row.name,
      description: row.description,
      status: row.status,
      version: row.version_no
    };
  }

  async incrementGroupVersion(
    tx: TxContext,
    groupId: Id,
    currentVersion: Version
  ): Promise<Version> {
    const client = getPgClient(tx);
    const nextVersion = currentVersion + 1;
    const res = await client.query<{ version_no: number }>(
      `UPDATE family_group
       SET version_no = $2
       WHERE group_id = $1 AND version_no = $3
       RETURNING version_no`,
      [groupId, nextVersion, currentVersion]
    );
    const row = res.rows[0];
    if (!row) {
      throw AppError.conflict(
        'VERSION_CONFLICT',
        'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
      );
    }
    return row.version_no;
  }

  async listActiveMembers(
    groupId: Id,
    page: PageQuery,
    capturedAt: Instant,
    tx?: TxContext
  ): Promise<Page<MemberView>> {
    const db = resolveQueryable(this.pool, tx);
    const countRes = await db.query<CountRow>(
      `SELECT COUNT(*)::text AS total
       FROM group_member
       WHERE group_id = $1 AND membership_status = 'ACTIVE'`,
      [groupId]
    );
    const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

    const offset = (page.page - 1) * page.pageSize;
    const rowsRes = await db.query<MemberRow>(
      `SELECT
         gm.account_id,
         p.display_name,
         gm.joined_at,
         gm.is_leader,
         gm.membership_status,
         gm.version_no
       FROM group_member gm
       JOIN user_profile p ON p.account_id = gm.account_id
       WHERE gm.group_id = $1 AND gm.membership_status = 'ACTIVE'
       ORDER BY gm.joined_at ASC, gm.account_id ASC
       LIMIT $2 OFFSET $3`,
      [groupId, page.pageSize, offset]
    );

    const items: MemberView[] = rowsRes.rows.map((row) => ({
      accountId: row.account_id,
      displayName: row.display_name,
      joinedAt: toIsoInstant(row.joined_at),
      isLeader: row.is_leader,
      membershipStatus: row.membership_status,
      version: row.version_no
    }));

    return {
      items,
      page: page.page,
      pageSize: page.pageSize,
      total,
      capturedAt
    };
  }

  async findMembership(
    groupId: Id,
    accountId: Id,
    tx?: TxContext
  ): Promise<GroupMembershipRecord | null> {
    if (!isUuid(groupId) || !isUuid(accountId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<MembershipRawRow>(
      `SELECT
         group_id,
         account_id,
         membership_status,
         is_leader,
         joined_at,
         left_at,
         version_no
       FROM group_member
       WHERE group_id = $1 AND account_id = $2
       LIMIT 1`,
      [groupId, accountId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      groupId: row.group_id,
      accountId: row.account_id,
      membershipStatus: row.membership_status,
      isLeader: row.is_leader,
      joinedAt: toIsoInstant(row.joined_at),
      leftAt: row.left_at === null ? null : toIsoInstant(row.left_at),
      version: row.version_no
    };
  }

  async findPendingInvitationForUpdate(
    tx: TxContext,
    groupId: Id,
    recipientId: Id
  ): Promise<InvitationRowRecord | null> {
    const client = getPgClient(tx);
    const res = await client.query<InvitationFullRow>(
      `SELECT
         gi.invitation_id,
         gi.group_id,
         fg.name AS group_name,
         gi.recipient_id,
         gi.invited_by,
         gi.status,
         gi.sent_at,
         gi.expires_at,
         gi.responded_at,
         gi.version_no
       FROM group_invitation gi
       JOIN family_group fg ON fg.group_id = gi.group_id
       WHERE gi.group_id = $1
         AND gi.recipient_id = $2
         AND gi.status = 'PENDING'
       FOR UPDATE OF gi`,
      [groupId, recipientId]
    );
    const row = res.rows[0];
    return row ? mapInvitationFullRow(row) : null;
  }

  async markInvitationExpired(tx: TxContext, invitationId: Id): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `UPDATE group_invitation
       SET status = 'EXPIRED',
           version_no = version_no + 1
       WHERE invitation_id = $1 AND status = 'PENDING'`,
      [invitationId]
    );
  }

  async insertInvitation(
    tx: TxContext,
    invitation: NewInvitationRecord
  ): Promise<InvitationView> {
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO group_invitation (
         invitation_id,
         group_id,
         recipient_id,
         invited_by,
         status,
         sent_at,
         expires_at,
         responded_at,
         version_no
       ) VALUES ($1, $2, $3, $4, 'PENDING', $5, $6, NULL, 1)`,
      [
        invitation.invitationId,
        invitation.groupId,
        invitation.recipientId,
        invitation.invitedBy,
        invitation.sentAt,
        invitation.expiresAt
      ]
    );

    const res = await client.query<InvitationFullRow>(
      `SELECT
         gi.invitation_id,
         gi.group_id,
         fg.name AS group_name,
         gi.recipient_id,
         gi.invited_by,
         gi.status,
         gi.sent_at,
         gi.expires_at,
         gi.responded_at,
         gi.version_no
       FROM group_invitation gi
       JOIN family_group fg ON fg.group_id = gi.group_id
       WHERE gi.invitation_id = $1`,
      [invitation.invitationId]
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error(`Failed to reload inserted invitation ${invitation.invitationId}`);
    }
    return {
      invitationId: row.invitation_id,
      groupId: row.group_id,
      groupName: row.group_name,
      recipientId: row.recipient_id,
      status: row.status,
      expiresAt: toIsoInstant(row.expires_at),
      version: row.version_no
    };
  }

  async findInvitationMetadata(
    invitationId: Id,
    tx?: TxContext
  ): Promise<InvitationMetadataRecord | null> {
    if (!isUuid(invitationId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<InvitationMetaRow>(
      `SELECT invitation_id, group_id, recipient_id
       FROM group_invitation
       WHERE invitation_id = $1
       LIMIT 1`,
      [invitationId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      invitationId: row.invitation_id,
      groupId: row.group_id,
      recipientId: row.recipient_id
    };
  }

  async lockInvitationForUpdate(
    tx: TxContext,
    invitationId: Id
  ): Promise<InvitationRowRecord | null> {
    if (!isUuid(invitationId)) {
      return null;
    }
    const client = getPgClient(tx);
    const res = await client.query<InvitationFullRow>(
      `SELECT
         gi.invitation_id,
         gi.group_id,
         fg.name AS group_name,
         gi.recipient_id,
         gi.invited_by,
         gi.status,
         gi.sent_at,
         gi.expires_at,
         gi.responded_at,
         gi.version_no
       FROM group_invitation gi
       JOIN family_group fg ON fg.group_id = gi.group_id
       WHERE gi.invitation_id = $1
       FOR UPDATE OF gi`,
      [invitationId]
    );
    const row = res.rows[0];
    return row ? mapInvitationFullRow(row) : null;
  }

  async updateInvitationStatus(
    tx: TxContext,
    update: UpdateInvitationStatusRecord
  ): Promise<InvitationView> {
    const client = getPgClient(tx);
    await client.query(
      `UPDATE group_invitation
       SET status = $2,
           responded_at = $3,
           version_no = $4
       WHERE invitation_id = $1`,
      [update.invitationId, update.status, update.respondedAt, update.nextVersion]
    );

    const res = await client.query<InvitationFullRow>(
      `SELECT
         gi.invitation_id,
         gi.group_id,
         fg.name AS group_name,
         gi.recipient_id,
         gi.invited_by,
         gi.status,
         gi.sent_at,
         gi.expires_at,
         gi.responded_at,
         gi.version_no
       FROM group_invitation gi
       JOIN family_group fg ON fg.group_id = gi.group_id
       WHERE gi.invitation_id = $1`,
      [update.invitationId]
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error(`Failed to reload updated invitation ${update.invitationId}`);
    }
    return {
      invitationId: row.invitation_id,
      groupId: row.group_id,
      groupName: row.group_name,
      recipientId: row.recipient_id,
      status: row.status,
      expiresAt: toIsoInstant(row.expires_at),
      version: row.version_no
    };
  }

  private async listInvitationsProjected(
    whereColumn: 'gi.recipient_id' | 'gi.group_id',
    filterId: Id,
    status: InvitationStatus | undefined,
    page: PageQuery,
    now: Instant,
    tx?: TxContext
  ): Promise<Page<InvitationView>> {
    const db = resolveQueryable(this.pool, tx);
    const countParams: unknown[] = status === undefined ? [filterId] : [filterId, now, status];
    const statusClause =
      status === undefined
        ? ''
        : `AND (CASE WHEN gi.status = 'PENDING' AND gi.expires_at <= $2::timestamptz THEN 'EXPIRED' ELSE gi.status END) = $3`;

    const countRes = await db.query<CountRow>(
      `SELECT COUNT(*)::text AS total
       FROM group_invitation gi
       WHERE ${whereColumn} = $1
       ${statusClause}`,
      countParams
    );
    const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

    const offset = (page.page - 1) * page.pageSize;
    const rowParams: unknown[] =
      status === undefined
        ? [filterId, now, page.pageSize, offset]
        : [filterId, now, status, page.pageSize, offset];
    const limitIdx = status === undefined ? 3 : 4;
    const offsetIdx = status === undefined ? 4 : 5;
    const rowsRes = await db.query<InvitationProjectedRow>(
      `SELECT
         gi.invitation_id,
         gi.group_id,
         fg.name AS group_name,
         gi.recipient_id,
         CASE
           WHEN gi.status = 'PENDING' AND gi.expires_at <= $2::timestamptz THEN 'EXPIRED'
           ELSE gi.status
         END AS effective_status,
         gi.expires_at,
         gi.version_no
       FROM group_invitation gi
       JOIN family_group fg ON fg.group_id = gi.group_id
       WHERE ${whereColumn} = $1
       ${statusClause}
       ORDER BY gi.sent_at DESC, gi.invitation_id DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      rowParams
    );

    return {
      items: rowsRes.rows.map(mapInvitationProjectedRow),
      page: page.page,
      pageSize: page.pageSize,
      total,
      capturedAt: now
    };
  }

  async listInvitationsForRecipient(
    recipientId: Id,
    status: InvitationStatus | undefined,
    page: PageQuery,
    now: Instant,
    tx?: TxContext
  ): Promise<Page<InvitationView>> {
    return this.listInvitationsProjected('gi.recipient_id', recipientId, status, page, now, tx);
  }

  async listInvitationsForGroup(
    groupId: Id,
    status: InvitationStatus | undefined,
    page: PageQuery,
    now: Instant,
    tx?: TxContext
  ): Promise<Page<InvitationView>> {
    return this.listInvitationsProjected('gi.group_id', groupId, status, page, now, tx);
  }

  async lockUserProfilesForUpdate(tx: TxContext, accountIds: readonly Id[]): Promise<void> {
    const validSorted = Array.from(new Set(accountIds.filter(isUuid))).sort();
    if (validSorted.length === 0) {
      return;
    }
    const client = getPgClient(tx);
    // Lock user_profile rows in deterministic UUID order BEFORE DATA_SCOPE (lock discipline)
    await client.query(
      `SELECT account_id
       FROM user_profile
       WHERE account_id = ANY($1::uuid[])
       ORDER BY account_id ASC
       FOR UPDATE`,
      [validSorted]
    );
  }

  async listActiveGrantAccountIdsForGroup(groupId: Id, tx?: TxContext): Promise<Id[]> {
    if (!isUuid(groupId)) {
      return [];
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ account_id: string }>(
      `SELECT account_id
       FROM profile_scope_grant
       WHERE scope_id = $1 AND revoked_at IS NULL
       ORDER BY account_id ASC`,
      [groupId]
    );
    return res.rows.map((r) => r.account_id);
  }

  async listActiveMembersForUpdate(
    tx: TxContext,
    groupId: Id
  ): Promise<GroupMembershipRecord[]> {
    if (!isUuid(groupId)) {
      return [];
    }
    const client = getPgClient(tx);
    const res = await client.query<MembershipRawRow>(
      `SELECT
         group_id,
         account_id,
         membership_status,
         is_leader,
         joined_at,
         left_at,
         version_no
       FROM group_member
       WHERE group_id = $1 AND membership_status = 'ACTIVE'
       ORDER BY joined_at ASC, account_id ASC
       FOR UPDATE`,
      [groupId]
    );
    return res.rows.map((row) => ({
      groupId: row.group_id,
      accountId: row.account_id,
      membershipStatus: row.membership_status,
      isLeader: row.is_leader,
      joinedAt: toIsoInstant(row.joined_at),
      leftAt: row.left_at === null ? null : toIsoInstant(row.left_at),
      version: row.version_no
    }));
  }

  async findPersonalScopeId(accountId: Id, tx?: TxContext): Promise<Id | null> {
    if (!isUuid(accountId)) {
      return null;
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ scope_id: string }>(
      `SELECT scope_id
       FROM data_scope
       WHERE personal_owner_id = $1 AND scope_type = 'PERSONAL'
       LIMIT 1`,
      [accountId]
    );
    return res.rows[0]?.scope_id ?? null;
  }

  async findAffectedMemberships(
    accountId: Id,
    tx?: TxContext
  ): Promise<AffectedMembershipSummary[]> {
    if (!isUuid(accountId)) {
      return [];
    }
    const db = resolveQueryable(this.pool, tx);
    const groupsRes = await db.query<{
      group_id: string;
      group_version: number;
      target_is_leader: boolean;
      target_membership_version: number;
    }>(
      `SELECT
         fg.group_id,
         fg.version_no AS group_version,
         gm.is_leader AS target_is_leader,
         gm.version_no AS target_membership_version
       FROM group_member gm
       JOIN family_group fg ON fg.group_id = gm.group_id
       WHERE gm.account_id = $1
         AND gm.membership_status = 'ACTIVE'
         AND fg.status = 'ACTIVE'
       ORDER BY fg.group_id ASC`,
      [accountId]
    );

    if (groupsRes.rows.length === 0) {
      return [];
    }

    const groupIds = groupsRes.rows.map((r) => r.group_id);
    const membersRes = await db.query<{
      group_id: string;
      account_id: string;
      joined_at: Date | string;
      membership_version: number;
      is_leader: boolean;
      account_status: AccountStatus;
      system_role: AccountRole;
    }>(
      `SELECT
         gm.group_id,
         gm.account_id,
         gm.joined_at,
         gm.version_no AS membership_version,
         gm.is_leader,
         a.status AS account_status,
         a.system_role
       FROM group_member gm
       JOIN account a ON a.account_id = gm.account_id
       WHERE gm.group_id = ANY($1::uuid[])
         AND gm.membership_status = 'ACTIVE'
       ORDER BY gm.group_id ASC, gm.joined_at ASC, gm.account_id ASC`,
      [groupIds]
    );

    const membersByGroup = new Map<Id, AffectedMemberSnapshot[]>();
    for (const row of membersRes.rows) {
      const list = membersByGroup.get(row.group_id) ?? [];
      list.push({
        accountId: row.account_id,
        joinedAt: toIsoInstant(row.joined_at),
        membershipVersion: row.membership_version,
        isLeader: row.is_leader,
        accountStatus: row.account_status,
        systemRole: row.system_role
      });
      membersByGroup.set(row.group_id, list);
    }

    return groupsRes.rows.map((g) => ({
      groupId: g.group_id,
      groupVersion: g.group_version,
      targetIsLeader: g.target_is_leader,
      targetMembershipVersion: g.target_membership_version,
      activeMembers: membersByGroup.get(g.group_id) ?? []
    }));
  }

  private async resetLastScopeIfPointingToGroup(
    tx: TxContext,
    accountId: Id,
    groupId: Id,
    personalScopeId: Id | null
  ): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `UPDATE user_profile
       SET last_scope_id = $3,
           version_no = version_no + 1
       WHERE account_id = $1
         AND last_scope_id = $2`,
      [accountId, groupId, personalScopeId]
    );
  }

  async applyMembershipDecision(
    tx: TxContext,
    decision: MembershipDecision
  ): Promise<AppliedMembershipDecision> {
    const client = getPgClient(tx);

    switch (decision.kind) {
      case 'TRANSFER_LEADER': {
        // Demote current leader FIRST to satisfy partial unique index uq_group_member_active_leader
        const demoteRes = await client.query(
          `UPDATE group_member
           SET is_leader = FALSE,
               version_no = version_no + 1
           WHERE group_id = $1
             AND account_id = $2
             AND is_leader = TRUE
             AND membership_status = 'ACTIVE'`,
          [decision.groupId, decision.currentLeaderId]
        );
        if (demoteRes.rowCount !== 1) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const promoteRes = await client.query(
          `UPDATE group_member
           SET is_leader = TRUE,
               version_no = version_no + 1
           WHERE group_id = $1
             AND account_id = $2
             AND membership_status = 'ACTIVE'`,
          [decision.groupId, decision.successorAccountId]
        );
        if (promoteRes.rowCount !== 1) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const nextGroupVersion = await this.incrementGroupVersion(
          tx,
          decision.groupId,
          decision.currentGroupVersion
        );

        return {
          groupId: decision.groupId,
          groupVersion: nextGroupVersion,
          groupStatus: 'ACTIVE',
          cancelledInvitationsCount: 0,
          nextScopeId: null
        };
      }

      case 'REMOVE_MEMBER': {
        const updateRes = await client.query(
          `UPDATE group_member
           SET membership_status = 'REMOVED',
               is_leader = FALSE,
               left_at = $3,
               version_no = version_no + 1
           WHERE group_id = $1
             AND account_id = $2
             AND membership_status = 'ACTIVE'`,
          [decision.groupId, decision.targetAccountId, decision.at]
        );
        if (updateRes.rowCount !== 1) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const nextGroupVersion = await this.incrementGroupVersion(
          tx,
          decision.groupId,
          decision.currentGroupVersion
        );

        const targetPersonalScope = await this.findPersonalScopeId(decision.targetAccountId, tx);
        await this.resetLastScopeIfPointingToGroup(
          tx,
          decision.targetAccountId,
          decision.groupId,
          targetPersonalScope
        );

        return {
          groupId: decision.groupId,
          groupVersion: nextGroupVersion,
          groupStatus: 'ACTIVE',
          cancelledInvitationsCount: 0,
          nextScopeId: null
        };
      }

      case 'LEAVE_MEMBER': {
        const updateRes = await client.query(
          `UPDATE group_member
           SET membership_status = 'LEFT',
               is_leader = FALSE,
               left_at = $3,
               version_no = version_no + 1
           WHERE group_id = $1
             AND account_id = $2
             AND membership_status = 'ACTIVE'`,
          [decision.groupId, decision.memberAccountId, decision.at]
        );
        if (updateRes.rowCount !== 1) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const nextGroupVersion = await this.incrementGroupVersion(
          tx,
          decision.groupId,
          decision.currentGroupVersion
        );

        const memberPersonalScope = await this.findPersonalScopeId(decision.memberAccountId, tx);
        await this.resetLastScopeIfPointingToGroup(
          tx,
          decision.memberAccountId,
          decision.groupId,
          memberPersonalScope
        );

        return {
          groupId: decision.groupId,
          groupVersion: nextGroupVersion,
          groupStatus: 'ACTIVE',
          cancelledInvitationsCount: 0,
          nextScopeId: memberPersonalScope
        };
      }

      case 'DEACTIVATE_GROUP_ON_LAST_LEAVE': {
        const updateRes = await client.query(
          `UPDATE group_member
           SET membership_status = 'LEFT',
               is_leader = FALSE,
               left_at = $3,
               version_no = version_no + 1
           WHERE group_id = $1
             AND account_id = $2
             AND membership_status = 'ACTIVE'`,
          [decision.groupId, decision.leaderAccountId, decision.at]
        );
        if (updateRes.rowCount !== 1) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const nextGroupVersion = decision.currentGroupVersion + 1;
        const groupRes = await client.query<{ version_no: number }>(
          `UPDATE family_group
           SET status = 'INACTIVE',
               version_no = $2
           WHERE group_id = $1 AND version_no = $3
           RETURNING version_no`,
          [decision.groupId, nextGroupVersion, decision.currentGroupVersion]
        );
        if (!groupRes.rows[0]) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        // Revoke all PENDING invitations when the group deactivates (SQ-04B / TV1 §4.1)
        const cancelRes = await client.query(
          `UPDATE group_invitation
           SET status = 'CANCELLED',
               responded_at = $2,
               version_no = version_no + 1
           WHERE group_id = $1 AND status = 'PENDING'`,
          [decision.groupId, decision.at]
        );

        const leaderPersonalScope = await this.findPersonalScopeId(decision.leaderAccountId, tx);
        await this.resetLastScopeIfPointingToGroup(
          tx,
          decision.leaderAccountId,
          decision.groupId,
          leaderPersonalScope
        );

        return {
          groupId: decision.groupId,
          groupVersion: groupRes.rows[0].version_no,
          groupStatus: 'INACTIVE',
          cancelledInvitationsCount: cancelRes.rowCount ?? 0,
          nextScopeId: leaderPersonalScope
        };
      }

      case 'DEACTIVATE_LEADER_TRANSFER': {
        // Demote & remove deactivated leader FIRST to satisfy uq_group_member_active_leader
        const removeRes = await client.query(
          `UPDATE group_member
           SET membership_status = 'REMOVED',
               is_leader = FALSE,
               left_at = $3,
               version_no = version_no + 1
           WHERE group_id = $1
             AND account_id = $2
             AND is_leader = TRUE
             AND membership_status = 'ACTIVE'`,
          [decision.groupId, decision.leaderAccountId, decision.at]
        );
        if (removeRes.rowCount !== 1) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const promoteRes = await client.query(
          `UPDATE group_member
           SET is_leader = TRUE,
               version_no = version_no + 1
           WHERE group_id = $1
             AND account_id = $2
             AND membership_status = 'ACTIVE'`,
          [decision.groupId, decision.successorAccountId]
        );
        if (promoteRes.rowCount !== 1) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const nextGroupVersion = await this.incrementGroupVersion(
          tx,
          decision.groupId,
          decision.currentGroupVersion
        );

        const leaderPersonalScope = await this.findPersonalScopeId(decision.leaderAccountId, tx);
        await this.resetLastScopeIfPointingToGroup(
          tx,
          decision.leaderAccountId,
          decision.groupId,
          leaderPersonalScope
        );

        return {
          groupId: decision.groupId,
          groupVersion: nextGroupVersion,
          groupStatus: 'ACTIVE',
          cancelledInvitationsCount: 0,
          nextScopeId: null
        };
      }

      case 'DEACTIVATE_GROUP_ON_ACCOUNT_DEACTIVATION': {
        const removeRes = await client.query(
          `UPDATE group_member
           SET membership_status = 'REMOVED',
               is_leader = FALSE,
               left_at = $3,
               version_no = version_no + 1
           WHERE group_id = $1
             AND account_id = $2
             AND membership_status = 'ACTIVE'`,
          [decision.groupId, decision.leaderAccountId, decision.at]
        );
        if (removeRes.rowCount !== 1) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const nextGroupVersion = decision.currentGroupVersion + 1;
        const groupRes = await client.query<{ version_no: number }>(
          `UPDATE family_group
           SET status = 'INACTIVE',
               version_no = $2
           WHERE group_id = $1 AND version_no = $3
           RETURNING version_no`,
          [decision.groupId, nextGroupVersion, decision.currentGroupVersion]
        );
        if (!groupRes.rows[0]) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu nhóm đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        // Cancel all PENDING invitations in the deactivated group
        const cancelRes = await client.query(
          `UPDATE group_invitation
           SET status = 'CANCELLED',
               responded_at = $2,
               version_no = version_no + 1
           WHERE group_id = $1 AND status = 'PENDING'`,
          [decision.groupId, decision.at]
        );

        // Reset last_scope_id for any user profile still pointing to the deactivated group
        await client.query(
          `UPDATE user_profile up
           SET last_scope_id = (
                 SELECT ds.scope_id
                 FROM data_scope ds
                 WHERE ds.personal_owner_id = up.account_id
                   AND ds.scope_type = 'PERSONAL'
                 LIMIT 1
               ),
               version_no = up.version_no + 1
           WHERE up.last_scope_id = $1`,
          [decision.groupId]
        );

        return {
          groupId: decision.groupId,
          groupVersion: groupRes.rows[0].version_no,
          groupStatus: 'INACTIVE',
          cancelledInvitationsCount: cancelRes.rowCount ?? 0,
          nextScopeId: null
        };
      }
    }
  }
}

/**
 * Atomic INVITATION notification writer (`InboxService.notifyInvitation(tx, invitation): Id` in SQ-04).
 * Writes NOTIFICATION (type='INVITATION') and NOTIFICATION_RECIPIENT in the caller's transaction.
 */
export class PostgresInvitationNotificationAdapter implements InvitationNotificationPort {
  async notifyInvitation(tx: TxContext, input: NotifyInvitationInput): Promise<Id> {
    const client = getPgClient(tx);
    const notificationId = randomUUID();
    const title = `Lời mời tham gia nhóm ${input.groupName}`.slice(0, 200);
    const body = `Bạn được mời tham gia nhóm gia đình "${input.groupName}". Hãy kiểm tra và phản hồi lời mời.`;

    await client.query(
      `INSERT INTO notification (
         notification_id,
         notification_type,
         title,
         body,
         invitation_id,
         item_id,
         item_version,
         created_at
       ) VALUES ($1, 'INVITATION', $2, $3, $4, NULL, NULL, $5)`,
      [notificationId, title, body, input.invitationId, input.createdAt]
    );

    await client.query(
      `INSERT INTO notification_recipient (
         notification_id,
         account_id,
         delivered_at,
         read_at
       ) VALUES ($1, $2, $3, NULL)`,
      [notificationId, input.recipientId, input.createdAt]
    );

    return notificationId;
  }
}
