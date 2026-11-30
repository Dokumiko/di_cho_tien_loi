import type { Pool, PoolClient } from 'pg';
import type { Id } from '../../contracts/common.js';
import type {
  AuthorizedInboxPageResult,
  InboxEntry,
  InboxFilter,
  NotificationRepository,
  NotificationTarget,
  NotificationType,
  ReadResult
} from '../../contracts/inbox.js';
import type { TxContext } from '../../contracts/tx.js';
import { isUuid } from '../../domain/shared/identifiers.js';
import { getPgClient } from './pg-tx-manager.js';

/**
 * PostgreSQL implementation of `NotificationRepository` for N01–N03
 * (TKCT-BT-1.0, CSDL §5.6, SQ-07a).
 *
 * - `markReadWriteOnce` uses `COALESCE(read_at, GREATEST($3, delivered_at))` so the first
 *   `read_at` is preserved idempotently and `chk_notification_recipient_read` is always respected.
 * - Never writes `INVENTORY_MOVEMENT` or mutates `inventory_lot.version_no`.
 */

function resolveQueryable(pool: Pool, tx?: TxContext): Pool | PoolClient {
  return tx ? getPgClient(tx) : pool;
}

interface InboxPageRow {
  total_count: number;
  notification_id: string | null;
  notification_type: NotificationType | null;
  title: string | null;
  body: string | null;
  created_at: Date | null;
  read_at: Date | null;
  lot_id: string | null;
  lot_scope_id: string | null;
  item_id: string | null;
  list_id: string | null;
  list_scope_id: string | null;
  invitation_id: string | null;
}

function mapTargetFromRow(row: {
  notification_type: NotificationType;
  lot_id: string | null;
  lot_scope_id: string | null;
  item_id: string | null;
  list_id: string | null;
  list_scope_id: string | null;
  invitation_id: string | null;
}): NotificationTarget | null {
  switch (row.notification_type) {
    case 'EXPIRY':
      if (!row.lot_id || !row.lot_scope_id) {
        return null;
      }
      return {
        kind: 'LOT',
        objectId: row.lot_id,
        scopeId: row.lot_scope_id,
        listId: null
      };
    case 'ASSIGNMENT':
      if (!row.item_id || !row.list_id || !row.list_scope_id) {
        return null;
      }
      return {
        kind: 'ITEM',
        objectId: row.item_id,
        scopeId: row.list_scope_id,
        listId: row.list_id
      };
    case 'INVITATION':
      if (!row.invitation_id) {
        return null;
      }
      return {
        kind: 'INVITATION',
        objectId: row.invitation_id,
        scopeId: null,
        listId: null
      };
  }
}

export class PostgresNotificationRepository implements NotificationRepository {
  constructor(private readonly pool: Pool) {}

  async listAuthorizedPage(
    accountId: Id,
    filter: InboxFilter,
    tx?: TxContext
  ): Promise<AuthorizedInboxPageResult> {
    if (!isUuid(accountId)) {
      return { items: [], total: 0 };
    }

    const offset = (filter.page.page - 1) * filter.page.pageSize;
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<InboxPageRow>(
      `WITH authorized AS (
         SELECT
           n.notification_id,
           n.notification_type,
           n.title,
           n.body,
           n.created_at,
           nr.read_at,
           er.lot_id,
           il.scope_id AS lot_scope_id,
           n.item_id,
           si.list_id,
           sl.scope_id AS list_scope_id,
           n.invitation_id
         FROM notification_recipient nr
         JOIN notification n ON n.notification_id = nr.notification_id
         LEFT JOIN expiry_reminder er ON er.notification_id = n.notification_id
         LEFT JOIN inventory_lot il ON il.lot_id = er.lot_id
         LEFT JOIN data_scope ds_lot ON ds_lot.scope_id = il.scope_id
         LEFT JOIN family_group fg_lot ON fg_lot.group_id = ds_lot.scope_id
         LEFT JOIN group_member gm_lot
           ON gm_lot.group_id = ds_lot.scope_id AND gm_lot.account_id = $1
         LEFT JOIN shopping_item si ON si.item_id = n.item_id
         LEFT JOIN shopping_list sl ON sl.list_id = si.list_id
         LEFT JOIN data_scope ds_list ON ds_list.scope_id = sl.scope_id
         LEFT JOIN family_group fg_list ON fg_list.group_id = ds_list.scope_id
         LEFT JOIN group_member gm_list
           ON gm_list.group_id = ds_list.scope_id AND gm_list.account_id = $1
         LEFT JOIN group_invitation gi ON gi.invitation_id = n.invitation_id
         WHERE nr.account_id = $1
           AND ($2::text IS NULL OR n.notification_type = $2)
           AND ($3::boolean IS NOT TRUE OR nr.read_at IS NULL)
           AND (
             (
               n.notification_type = 'EXPIRY'
               AND er.lot_id IS NOT NULL
               AND ds_lot.scope_id IS NOT NULL
               AND (
                 (ds_lot.scope_type = 'PERSONAL' AND ds_lot.personal_owner_id = $1)
                 OR (ds_lot.scope_type = 'GROUP' AND fg_lot.status = 'ACTIVE' AND gm_lot.membership_status = 'ACTIVE')
               )
             )
             OR (
               n.notification_type = 'ASSIGNMENT'
               AND n.item_id IS NOT NULL
               AND si.list_id IS NOT NULL
               AND ds_list.scope_id IS NOT NULL
               AND (
                 (ds_list.scope_type = 'PERSONAL' AND ds_list.personal_owner_id = $1)
                 OR (ds_list.scope_type = 'GROUP' AND fg_list.status = 'ACTIVE' AND gm_list.membership_status = 'ACTIVE')
               )
             )
             OR (
               n.notification_type = 'INVITATION'
               AND n.invitation_id IS NOT NULL
               AND gi.recipient_id = $1
             )
           )
       ),
       counted AS (
         SELECT COUNT(*)::int AS total_count FROM authorized
       )
       SELECT c.total_count, a.*
       FROM counted c
       LEFT JOIN (
         SELECT *
         FROM authorized
         ORDER BY created_at DESC, notification_id ASC
         LIMIT $4 OFFSET $5
       ) a ON TRUE
       ORDER BY a.created_at DESC NULLS LAST, a.notification_id ASC NULLS LAST`,
      [accountId, filter.type ?? null, filter.unreadOnly ?? false, filter.page.pageSize, offset]
    );

    const total = res.rows[0]?.total_count ?? 0;
    const items: InboxEntry[] = [];
    for (const row of res.rows) {
      if (
        !row.notification_id ||
        !row.notification_type ||
        row.title === null ||
        row.body === null ||
        !row.created_at
      ) {
        continue;
      }
      const target = mapTargetFromRow({
        notification_type: row.notification_type,
        lot_id: row.lot_id,
        lot_scope_id: row.lot_scope_id,
        item_id: row.item_id,
        list_id: row.list_id,
        list_scope_id: row.list_scope_id,
        invitation_id: row.invitation_id
      });
      if (!target) {
        continue;
      }
      items.push({
        notificationId: row.notification_id,
        type: row.notification_type,
        title: row.title,
        body: row.body,
        createdAt: row.created_at.toISOString(),
        readAt: row.read_at ? row.read_at.toISOString() : null,
        target
      });
    }

    return { items, total };
  }

  async markReadWriteOnce(
    notificationId: Id,
    accountId: Id,
    readAt: Date,
    tx: TxContext
  ): Promise<ReadResult | null> {
    if (!isUuid(notificationId) || !isUuid(accountId)) {
      return null;
    }

    const client = getPgClient(tx);
    const res = await client.query<{ notification_id: string; read_at: Date }>(
      `UPDATE notification_recipient
       SET read_at = COALESCE(read_at, GREATEST($3::timestamptz, delivered_at))
       WHERE notification_id = $1
         AND account_id = $2
       RETURNING notification_id, read_at`,
      [notificationId, accountId, readAt.toISOString()]
    );

    const row = res.rows[0];
    if (!row) {
      return null;
    }

    return {
      notificationId: row.notification_id,
      readAt: row.read_at.toISOString()
    };
  }
}
