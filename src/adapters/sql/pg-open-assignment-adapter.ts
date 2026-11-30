import type { Id } from '../../contracts/common.js';
import type { AffectedList, IOpenAssignmentPort } from '../../contracts/shopping.js';
import type { TxContext } from '../../contracts/tx.js';
import { getPgClient } from './pg-tx-manager.js';

/**
 * PostgreSQL implementation of H3 `IOpenAssignmentPort` (TKCT-BT-1.0, TX-05, DB-T17).
 *
 * Clears `assigned_to` only on unpurchased `shopping_item` rows (`NOT EXISTS PURCHASE_LINE`)
 * belonging to `scope_id = groupId` (including hidden lists and hidden items).
 * Never mutates `PURCHASE_LINE` or purchased items.
 * Acquires locks strictly in deterministic UUID order (`shopping_list` -> `shopping_item`).
 */

interface LockedListRow {
  list_id: string;
  version_no: number;
}

interface LockedItemRow {
  item_id: string;
  list_id: string;
}

interface UpdatedListRow {
  list_id: string;
  version_no: number;
}

export class PostgresOpenAssignmentAdapter implements IOpenAssignmentPort {
  async clearOpenAssignments(
    tx: TxContext,
    groupId: Id,
    memberId: Id
  ): Promise<AffectedList[]> {
    const client = getPgClient(tx);

    // 1. Lock all affected shopping_list rows in deterministic UUID order (including hidden lists)
    const listsRes = await client.query<LockedListRow>(
      `SELECT sl.list_id, sl.version_no
       FROM shopping_list sl
       WHERE sl.scope_id = $1
         AND EXISTS (
           SELECT 1
           FROM shopping_item si
           WHERE si.list_id = sl.list_id
             AND si.assigned_to = $2
             AND NOT EXISTS (
               SELECT 1
               FROM purchase_line pl
               WHERE pl.item_id = si.item_id
             )
         )
       ORDER BY sl.list_id ASC
       FOR UPDATE OF sl`,
      [groupId, memberId]
    );

    if (listsRes.rows.length === 0) {
      return [];
    }

    const lockedListIds = listsRes.rows.map((row) => row.list_id);

    // 2. Lock all matching unpurchased shopping_item rows in deterministic (list_id, item_id) order
    const itemsRes = await client.query<LockedItemRow>(
      `SELECT si.item_id, si.list_id
       FROM shopping_item si
       WHERE si.list_id = ANY($1::uuid[])
         AND si.assigned_to = $2
         AND NOT EXISTS (
           SELECT 1
           FROM purchase_line pl
           WHERE pl.item_id = si.item_id
         )
       ORDER BY si.list_id ASC, si.item_id ASC
       FOR UPDATE OF si`,
      [lockedListIds, memberId]
    );

    if (itemsRes.rows.length === 0) {
      return [];
    }

    const itemIds: Id[] = [];
    const clearedCountByList = new Map<Id, number>();
    for (const row of itemsRes.rows) {
      itemIds.push(row.item_id);
      clearedCountByList.set(row.list_id, (clearedCountByList.get(row.list_id) ?? 0) + 1);
    }

    // 3. Clear assigned_to and increment item version_no only for changed unpurchased items
    await client.query(
      `UPDATE shopping_item
       SET assigned_to = NULL,
           version_no = version_no + 1
       WHERE item_id = ANY($1::uuid[])`,
      [itemIds]
    );

    // 4. Increment shopping_list version_no only for lists that had >= 1 cleared item
    const touchedListIds = Array.from(clearedCountByList.keys()).sort();
    const updatedListsRes = await client.query<UpdatedListRow>(
      `UPDATE shopping_list
       SET version_no = version_no + 1
       WHERE list_id = ANY($1::uuid[])
       RETURNING list_id, version_no`,
      [touchedListIds]
    );

    const versionByList = new Map<Id, number>();
    for (const row of updatedListsRes.rows) {
      versionByList.set(row.list_id, row.version_no);
    }

    return touchedListIds.map((listId) => ({
      listId,
      version: versionByList.get(listId) ?? 1,
      clearedCount: clearedCountByList.get(listId) ?? 0
    }));
  }
}
