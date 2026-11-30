import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type {
  BusinessDate,
  DecimalString,
  Id,
  Instant,
  Page,
  PageQuery,
  Version
} from '../../contracts/common.js';
import type {
  AssignmentNotificationInput,
  AssignmentNotificationPort,
  ItemFilter,
  ItemView,
  ListFilter,
  ListStatus,
  ListStatusCounts,
  ListSummary,
  ManualItemHint,
  NewShoppingItemRecord,
  NewShoppingListRecord,
  OpenPlanSourceItem,
  PeriodType,
  ShoppingItemRecord,
  ShoppingListRecord,
  ShoppingListView,
  ShoppingRepository,
  UpdateShoppingItemRecord
} from '../../contracts/shopping.js';
import type { TxContext } from '../../contracts/tx.js';
import { ExactDecimal, formatCanonicalDecimal } from '../../domain/shared/decimal.js';
import { getPgClient, resolveQueryable } from './pg-tx-manager.js';

/**
 * PostgreSQL implementation of ShoppingRepository & AssignmentNotificationPort
 * (TKCT-BT-1.0, CD-02, SQ-05, CSDL §5.3, TX-05, DB-T17).
 */

interface ShoppingListRow {
  list_id: string;
  scope_id: string;
  created_by: string;
  name: string;
  period_type: PeriodType;
  start_date: string;
  end_date: string;
  status: ListStatus;
  is_hidden: boolean;
  version_no: number;
}

interface ShoppingItemRow {
  item_id: string;
  list_id: string;
  food_id: string | null;
  entered_name: string;
  category_override_id: string | null;
  category_id: string;
  quantity: string;
  conversion_id: string;
  unit_id: string;
  standard_unit_id: string;
  source_plan_id: string | null;
  need_date: string | null;
  assigned_to: string | null;
  is_hidden: boolean;
  version_no: number;
  lot_id: string | null;
}

function mapListRow(row: ShoppingListRow): ShoppingListRecord {
  return {
    listId: row.list_id,
    scopeId: row.scope_id,
    createdBy: row.created_by,
    name: row.name,
    periodType: row.period_type,
    startDate: row.start_date as BusinessDate,
    endDate: row.end_date as BusinessDate,
    status: row.status,
    isHidden: row.is_hidden,
    version: row.version_no
  };
}

function mapListSummaryRow(row: ShoppingListRow): ListSummary {
  return {
    listId: row.list_id,
    name: row.name,
    periodType: row.period_type,
    startDate: row.start_date as BusinessDate,
    endDate: row.end_date as BusinessDate,
    status: row.status,
    version: row.version_no
  };
}

function mapItemRow(row: ShoppingItemRow): ShoppingItemRecord {
  return {
    itemId: row.item_id,
    listId: row.list_id,
    foodId: row.food_id,
    enteredName: row.entered_name,
    categoryOverrideId: row.category_override_id,
    categoryId: row.category_id,
    quantity: row.quantity,
    conversionId: row.conversion_id,
    unitId: row.unit_id,
    standardUnitId: row.standard_unit_id,
    sourcePlanId: row.source_plan_id,
    needDate: row.need_date ? (row.need_date as BusinessDate) : null,
    assignedTo: row.assigned_to,
    isHidden: row.is_hidden,
    version: row.version_no,
    isPurchased: row.lot_id !== null,
    lotId: row.lot_id
  };
}

function mapItemView(item: ShoppingItemRecord): ItemView {
  return {
    itemId: item.itemId,
    foodId: item.foodId,
    enteredName: item.enteredName,
    categoryId: item.categoryId,
    quantity: item.quantity,
    conversionId: item.conversionId,
    unitId: item.unitId,
    purchaseState: item.isPurchased ? 'PURCHASED' : 'UNPURCHASED',
    sourcePlanId: item.sourcePlanId,
    needDate: item.needDate,
    assignedTo: item.assignedTo,
    version: item.version,
    lotId: item.lotId
  };
}

const ITEM_SELECT_COLUMNS = `
  si.item_id,
  si.list_id,
  si.food_id,
  si.entered_name,
  si.category_override_id,
  COALESCE(
    si.category_override_id,
    sf.category_id,
    (SELECT fc.category_id FROM food_category fc WHERE fc.code = 'OTHER' LIMIT 1)
  ) AS category_id,
  si.quantity::text AS quantity,
  si.conversion_id,
  uc.from_unit_id AS unit_id,
  uc.to_unit_id AS standard_unit_id,
  si.source_plan_id,
  si.need_date::text AS need_date,
  si.assigned_to,
  si.is_hidden,
  si.version_no,
  pl.lot_id
`;

const ITEM_JOINS = `
  FROM shopping_item si
  JOIN unit_conversion uc ON uc.conversion_id = si.conversion_id
  LEFT JOIN standard_food sf ON sf.food_id = si.food_id
  LEFT JOIN purchase_line pl ON pl.item_id = si.item_id
`;

export class PostgresShoppingRepository implements ShoppingRepository {
  constructor(private readonly pool: Pool) {}

  async lockDataScopes(tx: TxContext, scopeIds: readonly Id[]): Promise<void> {
    const uniqueSorted = Array.from(new Set(scopeIds)).sort();
    if (uniqueSorted.length === 0) {
      return;
    }
    const client = getPgClient(tx);
    await client.query(
      `SELECT scope_id
       FROM data_scope
       WHERE scope_id = ANY($1::uuid[])
       ORDER BY scope_id ASC
       FOR UPDATE`,
      [uniqueSorted]
    );
  }

  async listLists(
    scopeId: Id,
    filter: ListFilter,
    page: PageQuery,
    capturedAt: Instant,
    tx?: TxContext
  ): Promise<Page<ListSummary>> {
    const db = resolveQueryable(this.pool, tx);
    const conditions: string[] = ['sl.scope_id = $1', 'sl.is_hidden = FALSE'];
    const params: unknown[] = [scopeId];

    if (filter.periodType !== undefined) {
      params.push(filter.periodType);
      conditions.push(`sl.period_type = $${params.length}`);
    }
    if (filter.status !== undefined) {
      params.push(filter.status);
      conditions.push(`sl.status = $${params.length}`);
    }
    if (filter.fromDate !== undefined) {
      params.push(filter.fromDate);
      conditions.push(`sl.end_date >= $${params.length}::date`);
    }
    if (filter.toDate !== undefined) {
      params.push(filter.toDate);
      conditions.push(`sl.start_date <= $${params.length}::date`);
    }

    const whereClause = conditions.join(' AND ');

    const countRes = await db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM shopping_list sl
       WHERE ${whereClause}`,
      params
    );
    const total = Number(countRes.rows[0]?.total ?? '0');

    const offset = (page.page - 1) * page.pageSize;
    const listParams = [...params, page.pageSize, offset];
    const rowsRes = await db.query<ShoppingListRow>(
      `SELECT
         sl.list_id,
         sl.scope_id,
         sl.created_by,
         sl.name,
         sl.period_type,
         sl.start_date::text AS start_date,
         sl.end_date::text AS end_date,
         sl.status,
         sl.is_hidden,
         sl.version_no
       FROM shopping_list sl
       WHERE ${whereClause}
       ORDER BY sl.start_date DESC, sl.created_at DESC, sl.list_id ASC
       LIMIT $${listParams.length - 1}
       OFFSET $${listParams.length}`,
      listParams
    );

    return {
      items: rowsRes.rows.map(mapListSummaryRow),
      page: page.page,
      pageSize: page.pageSize,
      total,
      capturedAt
    };
  }

  async findListView(
    scopeId: Id,
    listId: Id,
    filter: ItemFilter,
    capturedAt: Instant,
    tx?: TxContext
  ): Promise<ShoppingListView | null> {
    const db = resolveQueryable(this.pool, tx);
    const listRes = await db.query<ShoppingListRow>(
      `SELECT
         sl.list_id,
         sl.scope_id,
         sl.created_by,
         sl.name,
         sl.period_type,
         sl.start_date::text AS start_date,
         sl.end_date::text AS end_date,
         sl.status,
         sl.is_hidden,
         sl.version_no
       FROM shopping_list sl
       WHERE sl.list_id = $1
         AND sl.scope_id = $2
         AND sl.is_hidden = FALSE
       LIMIT 1`,
      [listId, scopeId]
    );
    const listRow = listRes.rows[0];
    if (!listRow) {
      return null;
    }

    const conditions: string[] = ['si.list_id = $1', 'si.is_hidden = FALSE'];
    const params: unknown[] = [listId];

    if (filter.categoryId !== undefined) {
      params.push(filter.categoryId);
      conditions.push(
        `COALESCE(si.category_override_id, sf.category_id, (SELECT fc.category_id FROM food_category fc WHERE fc.code = 'OTHER' LIMIT 1)) = $${params.length}`
      );
    }
    if (filter.assignedTo !== undefined) {
      params.push(filter.assignedTo);
      conditions.push(`si.assigned_to = $${params.length}`);
    }
    if (filter.purchaseState === 'PURCHASED') {
      conditions.push('pl.item_id IS NOT NULL');
    } else if (filter.purchaseState === 'UNPURCHASED') {
      conditions.push('pl.item_id IS NULL');
    }

    const itemsRes = await db.query<ShoppingItemRow>(
      `SELECT ${ITEM_SELECT_COLUMNS}
       ${ITEM_JOINS}
       WHERE ${conditions.join(' AND ')}
       ORDER BY si.created_at ASC, si.item_id ASC`,
      params
    );

    const list = mapListRow(listRow);
    return {
      listId: list.listId,
      scopeId: list.scopeId,
      name: list.name,
      periodType: list.periodType,
      startDate: list.startDate,
      endDate: list.endDate,
      status: list.status,
      version: list.version,
      capturedAt,
      items: itemsRes.rows.map((row) => mapItemView(mapItemRow(row)))
    };
  }

  async findListById(listId: Id, tx?: TxContext): Promise<ShoppingListRecord | null> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<ShoppingListRow>(
      `SELECT
         sl.list_id,
         sl.scope_id,
         sl.created_by,
         sl.name,
         sl.period_type,
         sl.start_date::text AS start_date,
         sl.end_date::text AS end_date,
         sl.status,
         sl.is_hidden,
         sl.version_no
       FROM shopping_list sl
       WHERE sl.list_id = $1
       LIMIT 1`,
      [listId]
    );
    const row = res.rows[0];
    return row ? mapListRow(row) : null;
  }

  async lockListForUpdate(tx: TxContext, listId: Id): Promise<ShoppingListRecord | null> {
    const client = getPgClient(tx);
    const res = await client.query<ShoppingListRow>(
      `SELECT
         sl.list_id,
         sl.scope_id,
         sl.created_by,
         sl.name,
         sl.period_type,
         sl.start_date::text AS start_date,
         sl.end_date::text AS end_date,
         sl.status,
         sl.is_hidden,
         sl.version_no
       FROM shopping_list sl
       WHERE sl.list_id = $1
       FOR UPDATE`,
      [listId]
    );
    const row = res.rows[0];
    return row ? mapListRow(row) : null;
  }

  async lockItemForUpdate(
    tx: TxContext,
    listId: Id,
    itemId: Id
  ): Promise<ShoppingItemRecord | null> {
    const client = getPgClient(tx);
    const res = await client.query<ShoppingItemRow>(
      `SELECT ${ITEM_SELECT_COLUMNS}
       ${ITEM_JOINS}
       WHERE si.list_id = $1
         AND si.item_id = $2
       FOR UPDATE OF si`,
      [listId, itemId]
    );
    const row = res.rows[0];
    return row ? mapItemRow(row) : null;
  }

  async lockAllListItemsForUpdate(tx: TxContext, listId: Id): Promise<ShoppingItemRecord[]> {
    const client = getPgClient(tx);
    const res = await client.query<ShoppingItemRow>(
      `SELECT ${ITEM_SELECT_COLUMNS}
       ${ITEM_JOINS}
       WHERE si.list_id = $1
       ORDER BY si.item_id ASC
       FOR UPDATE OF si`,
      [listId]
    );
    return res.rows.map(mapItemRow);
  }

  async listOpenUnpurchasedItems(tx: TxContext, listId: Id): Promise<ShoppingItemRecord[]> {
    const client = getPgClient(tx);
    const res = await client.query<ShoppingItemRow>(
      `SELECT ${ITEM_SELECT_COLUMNS}
       ${ITEM_JOINS}
       WHERE si.list_id = $1
         AND si.is_hidden = FALSE
         AND pl.item_id IS NULL
       ORDER BY si.item_id ASC`,
      [listId]
    );
    return res.rows.map(mapItemRow);
  }

  async listPlanSourcedItems(listId: Id, tx?: TxContext): Promise<ShoppingItemRecord[]> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<ShoppingItemRow>(
      `SELECT ${ITEM_SELECT_COLUMNS}
       ${ITEM_JOINS}
       WHERE si.list_id = $1
         AND si.source_plan_id IS NOT NULL
         AND si.is_hidden = FALSE
       ORDER BY si.created_at ASC, si.item_id ASC`,
      [listId]
    );
    return res.rows.map(mapItemRow);
  }

  async hasPurchases(listId: Id, tx?: TxContext): Promise<boolean> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ has_purchases: boolean }>(
      `SELECT (
         EXISTS (SELECT 1 FROM purchase_transaction pt WHERE pt.list_id = $1)
         OR EXISTS (
           SELECT 1
           FROM shopping_item si
           JOIN purchase_line pl ON pl.item_id = si.item_id
           WHERE si.list_id = $1
         )
       ) AS has_purchases`,
      [listId]
    );
    return res.rows[0]?.has_purchases === true;
  }

  async countListStatusItems(tx: TxContext, listId: Id): Promise<ListStatusCounts> {
    const client = getPgClient(tx);
    const res = await client.query<{
      open_unpurchased_count: string;
      purchased_count: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE si.is_hidden = FALSE AND pl.item_id IS NULL)::text AS open_unpurchased_count,
         COUNT(*) FILTER (WHERE pl.item_id IS NOT NULL)::text AS purchased_count
       FROM shopping_item si
       LEFT JOIN purchase_line pl ON pl.item_id = si.item_id
       WHERE si.list_id = $1`,
      [listId]
    );
    return {
      openUnpurchasedCount: Number(res.rows[0]?.open_unpurchased_count ?? '0'),
      purchasedCount: Number(res.rows[0]?.purchased_count ?? '0')
    };
  }

  async insertList(tx: TxContext, list: NewShoppingListRecord): Promise<Version> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `INSERT INTO shopping_list (
         list_id,
         scope_id,
         created_by,
         name,
         period_type,
         start_date,
         end_date,
         status,
         is_hidden,
         created_at,
         version_no
       ) VALUES ($1, $2, $3, $4, $5, $6::date, $7::date, $8, FALSE, $9::timestamptz, 1)
       RETURNING version_no`,
      [
        list.listId,
        list.scopeId,
        list.createdBy,
        list.name,
        list.periodType,
        list.startDate,
        list.endDate,
        list.status,
        list.createdAt
      ]
    );
    return res.rows[0]?.version_no ?? 1;
  }

  async insertItems(tx: TxContext, items: readonly NewShoppingItemRecord[]): Promise<void> {
    if (items.length === 0) {
      return;
    }
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO shopping_item (
         item_id,
         list_id,
         food_id,
         entered_name,
         category_override_id,
         quantity,
         conversion_id,
         source_plan_id,
         need_date,
         assigned_to,
         is_hidden,
         created_at,
         version_no
       )
       SELECT
         u.item_id,
         u.list_id,
         u.food_id,
         u.entered_name,
         u.category_override_id,
         u.quantity,
         u.conversion_id,
         u.source_plan_id,
         u.need_date,
         u.assigned_to,
         FALSE,
         u.created_at,
         1
       FROM UNNEST(
         $1::uuid[],
         $2::uuid[],
         $3::uuid[],
         $4::text[],
         $5::uuid[],
         $6::numeric(18,6)[],
         $7::uuid[],
         $8::uuid[],
         $9::date[],
         $10::uuid[],
         $11::timestamptz[]
       ) AS u(
         item_id,
         list_id,
         food_id,
         entered_name,
         category_override_id,
         quantity,
         conversion_id,
         source_plan_id,
         need_date,
         assigned_to,
         created_at
       )`,
      [
        items.map((i) => i.itemId),
        items.map((i) => i.listId),
        items.map((i) => i.foodId),
        items.map((i) => i.enteredName),
        items.map((i) => i.categoryOverrideId),
        items.map((i) => i.quantity),
        items.map((i) => i.conversionId),
        items.map((i) => i.sourcePlanId),
        items.map((i) => i.needDate),
        items.map((i) => i.assignedTo),
        items.map((i) => i.createdAt)
      ]
    );
  }

  async updateListMetadata(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version,
    name: string,
    periodType: PeriodType,
    startDate: BusinessDate,
    endDate: BusinessDate
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_list
       SET name = $1,
           period_type = $2,
           start_date = $3::date,
           end_date = $4::date,
           version_no = version_no + 1
       WHERE list_id = $5
         AND version_no = $6
         AND is_hidden = FALSE
       RETURNING version_no`,
      [name, periodType, startDate, endDate, listId, expectedVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async hideList(tx: TxContext, listId: Id, expectedVersion: Version): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_list
       SET is_hidden = TRUE,
           version_no = version_no + 1
       WHERE list_id = $1
         AND version_no = $2
         AND is_hidden = FALSE
       RETURNING version_no`,
      [listId, expectedVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async updateItem(
    tx: TxContext,
    update: UpdateShoppingItemRecord,
    expectedItemVersion: Version
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_item
       SET food_id = $1,
           entered_name = $2,
           category_override_id = $3,
           quantity = $4::numeric(18,6),
           conversion_id = $5,
           version_no = version_no + 1
       WHERE item_id = $6
         AND version_no = $7
         AND is_hidden = FALSE
       RETURNING version_no`,
      [
        update.foodId,
        update.enteredName,
        update.categoryOverrideId,
        update.quantity,
        update.conversionId,
        update.itemId,
        expectedItemVersion
      ]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async hideItem(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_item
       SET is_hidden = TRUE,
           version_no = version_no + 1
       WHERE item_id = $1
         AND version_no = $2
         AND is_hidden = FALSE
       RETURNING version_no`,
      [itemId, expectedItemVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async updateItemAssignee(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version,
    assigneeId: Id | null
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_item
       SET assigned_to = $1,
           version_no = version_no + 1
       WHERE item_id = $2
         AND version_no = $3
         AND is_hidden = FALSE
       RETURNING version_no`,
      [assigneeId, itemId, expectedItemVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async updateListStatusAndBumpVersion(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version,
    status: ListStatus
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_list
       SET status = $1,
           version_no = version_no + 1
       WHERE list_id = $2
         AND version_no = $3
         AND is_hidden = FALSE
       RETURNING version_no`,
      [status, listId, expectedVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async bumpListVersion(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_list
       SET version_no = version_no + 1
       WHERE list_id = $1
         AND version_no = $2
         AND is_hidden = FALSE
       RETURNING version_no`,
      [listId, expectedVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async detachAndClearItemsForScopeChange(
    tx: TxContext,
    updates: readonly {
      readonly itemId: Id;
      readonly detachPlanSource: boolean;
      readonly clearAssignee: boolean;
    }[]
  ): Promise<void> {
    const client = getPgClient(tx);
    for (const u of updates) {
      if (!u.detachPlanSource && !u.clearAssignee) {
        continue;
      }
      await client.query(
        `UPDATE shopping_item
         SET source_plan_id = CASE WHEN $2 THEN NULL ELSE source_plan_id END,
             need_date = CASE WHEN $2 THEN NULL ELSE need_date END,
             assigned_to = CASE WHEN $3 THEN NULL ELSE assigned_to END,
             version_no = version_no + 1
         WHERE item_id = $1`,
        [u.itemId, u.detachPlanSource, u.clearAssignee]
      );
    }
  }

  async updateListScope(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version,
    targetScopeId: Id
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_list
       SET scope_id = $1,
           version_no = version_no + 1
       WHERE list_id = $2
         AND version_no = $3
         AND is_hidden = FALSE
       RETURNING version_no`,
      [targetScopeId, listId, expectedVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async isActiveGroupMember(tx: TxContext, groupId: Id, accountId: Id): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query<{ is_active: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM group_member gm
         JOIN family_group fg ON fg.group_id = gm.group_id
         JOIN account a ON a.account_id = gm.account_id
         WHERE gm.group_id = $1
           AND gm.account_id = $2
           AND gm.membership_status = 'ACTIVE'
           AND fg.status = 'ACTIVE'
           AND a.status = 'ACTIVE'
       ) AS is_active`,
      [groupId, accountId]
    );
    return res.rows[0]?.is_active === true;
  }

  async listActiveGroupMemberIds(tx: TxContext, groupId: Id): Promise<Set<Id>> {
    const client = getPgClient(tx);
    const res = await client.query<{ account_id: string }>(
      `SELECT gm.account_id
       FROM group_member gm
       JOIN family_group fg ON fg.group_id = gm.group_id
       JOIN account a ON a.account_id = gm.account_id
       WHERE gm.group_id = $1
         AND gm.membership_status = 'ACTIVE'
         AND fg.status = 'ACTIVE'
         AND a.status = 'ACTIVE'`,
      [groupId]
    );
    return new Set(res.rows.map((r) => r.account_id));
  }

  async updateItemQuantityForSplit(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version,
    remainingQuantity: DecimalString
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_item
       SET quantity = $1::numeric(18,6),
           version_no = version_no + 1
       WHERE item_id = $2
         AND version_no = $3
         AND is_hidden = FALSE
       RETURNING version_no`,
      [remainingQuantity, itemId, expectedItemVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async updateItemForFullPurchase(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version,
    actualQuantity: DecimalString,
    conversionId: Id
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_item
       SET quantity = $1::numeric(18,6),
           conversion_id = $2,
           version_no = version_no + 1
       WHERE item_id = $3
         AND version_no = $4
         AND is_hidden = FALSE
       RETURNING version_no`,
      [actualQuantity, conversionId, itemId, expectedItemVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async insertPurchaseTransaction(tx: TxContext, changeId: Id, listId: Id): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO purchase_transaction (change_id, list_id)
       VALUES ($1, $2)`,
      [changeId, listId]
    );
  }

  async insertPurchaseLine(tx: TxContext, itemId: Id, changeId: Id, lotId: Id): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `INSERT INTO purchase_line (item_id, change_id, lot_id)
       VALUES ($1, $2, $3)`,
      [itemId, changeId, lotId]
    );
  }

  async lockListsForUpdate(tx: TxContext, listIds: readonly Id[]): Promise<ShoppingListRecord[]> {
    const uniqueSorted = Array.from(new Set(listIds)).sort();
    if (uniqueSorted.length === 0) {
      return [];
    }
    const client = getPgClient(tx);
    const res = await client.query<ShoppingListRow>(
      `SELECT
         sl.list_id,
         sl.scope_id,
         sl.created_by,
         sl.name,
         sl.period_type,
         sl.start_date::text AS start_date,
         sl.end_date::text AS end_date,
         sl.status,
         sl.is_hidden,
         sl.version_no
       FROM shopping_list sl
       WHERE sl.list_id = ANY($1::uuid[])
       ORDER BY sl.list_id ASC
       FOR UPDATE`,
      [uniqueSorted]
    );
    return res.rows.map(mapListRow);
  }

  async listOpenPlanSourcedItemsInScope(
    scopeId: Id,
    planId: Id,
    tx?: TxContext
  ): Promise<OpenPlanSourceItem[]> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{
      item_id: string;
      list_id: string;
      list_is_hidden: boolean;
      list_version: number;
      food_id: string;
      entered_name: string;
      need_date: string;
      standard_unit_id: string;
      conversion_id: string;
      quantity: string;
      factor: string;
      version_no: number;
    }>(
      `SELECT
         si.item_id,
         si.list_id,
         sl.is_hidden AS list_is_hidden,
         sl.version_no AS list_version,
         si.food_id,
         si.entered_name,
         TO_CHAR(si.need_date, 'YYYY-MM-DD') AS need_date,
         uc.to_unit_id AS standard_unit_id,
         si.conversion_id,
         si.quantity::text AS quantity,
         uc.factor::text AS factor,
         si.version_no
       FROM shopping_item si
       JOIN shopping_list sl ON sl.list_id = si.list_id
       JOIN unit_conversion uc ON uc.conversion_id = si.conversion_id
       LEFT JOIN purchase_line pl ON pl.item_id = si.item_id
       WHERE sl.scope_id = $1
         AND si.source_plan_id = $2
         AND si.is_hidden = FALSE
         AND pl.item_id IS NULL
       ORDER BY si.list_id ASC, si.need_date ASC, si.food_id ASC, uc.to_unit_id ASC, si.item_id ASC`,
      [scopeId, planId]
    );

    return res.rows.map((row) => ({
      itemId: row.item_id,
      listId: row.list_id,
      listIsHidden: row.list_is_hidden,
      listVersion: row.list_version,
      foodId: row.food_id,
      enteredName: row.entered_name,
      needDate: row.need_date as BusinessDate,
      standardUnitId: row.standard_unit_id,
      conversionId: row.conversion_id,
      quantity: formatCanonicalDecimal(new ExactDecimal(row.quantity)),
      standardQuantity: formatCanonicalDecimal(
        new ExactDecimal(row.quantity).mul(new ExactDecimal(row.factor))
      ),
      version: row.version_no
    }));
  }

  async listOpenManualItemsInList(listId: Id, tx?: TxContext): Promise<ManualItemHint[]> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{
      item_id: string;
      list_id: string;
      food_id: string;
      entered_name: string;
      standard_unit_id: string;
      quantity: string;
      factor: string;
    }>(
      `SELECT
         si.item_id,
         si.list_id,
         si.food_id,
         si.entered_name,
         uc.to_unit_id AS standard_unit_id,
         si.quantity::text AS quantity,
         uc.factor::text AS factor
       FROM shopping_item si
       JOIN unit_conversion uc ON uc.conversion_id = si.conversion_id
       LEFT JOIN purchase_line pl ON pl.item_id = si.item_id
       WHERE si.list_id = $1
         AND si.source_plan_id IS NULL
         AND si.food_id IS NOT NULL
         AND si.is_hidden = FALSE
         AND pl.item_id IS NULL
       ORDER BY si.food_id ASC, uc.to_unit_id ASC, si.item_id ASC`,
      [listId]
    );

    return res.rows.map((row) => ({
      itemId: row.item_id,
      listId: row.list_id,
      foodId: row.food_id,
      enteredName: row.entered_name,
      standardUnitId: row.standard_unit_id,
      standardQuantity: formatCanonicalDecimal(
        new ExactDecimal(row.quantity).mul(new ExactDecimal(row.factor))
      )
    }));
  }

  async updatePlanSourcedItem(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version,
    quantity: DecimalString,
    conversionId: Id,
    enteredName: string
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_item
       SET quantity = $1::numeric(18,6),
           conversion_id = $2,
           entered_name = $3,
           version_no = version_no + 1
       WHERE item_id = $4
         AND version_no = $5
         AND is_hidden = FALSE
         AND NOT EXISTS (
           SELECT 1 FROM purchase_line pl WHERE pl.item_id = shopping_item.item_id
         )
       RETURNING version_no`,
      [quantity, conversionId, enteredName, itemId, expectedItemVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async hideUnpurchasedItem(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_item
       SET is_hidden = TRUE,
           version_no = version_no + 1
       WHERE item_id = $1
         AND version_no = $2
         AND is_hidden = FALSE
         AND NOT EXISTS (
           SELECT 1 FROM purchase_line pl WHERE pl.item_id = shopping_item.item_id
         )
       RETURNING version_no`,
      [itemId, expectedItemVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async updateListStatusAndBumpVersionAllowHidden(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version,
    status: ListStatus
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE shopping_list
       SET status = $1,
           version_no = version_no + 1
       WHERE list_id = $2
         AND version_no = $3
       RETURNING version_no`,
      [status, listId, expectedVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }
}

export class PostgresAssignmentNotificationAdapter implements AssignmentNotificationPort {
  async notifyAssigned(tx: TxContext, input: AssignmentNotificationInput): Promise<Id> {
    const client = getPgClient(tx);
    const notificationId = crypto.randomUUID();
    const title = `Bạn được phân công mua "${input.enteredName}"`;
    const body = `Mặt hàng "${input.enteredName}" trong danh sách "${input.listName}" đã được phân công cho bạn.`;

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
       ) VALUES ($1, 'ASSIGNMENT', $2, $3, NULL, $4, $5, $6::timestamptz)`,
      [
        notificationId,
        title.slice(0, 200),
        body,
        input.itemId,
        input.itemVersion,
        input.createdAt
      ]
    );

    await client.query(
      `INSERT INTO notification_recipient (
         notification_id,
         account_id,
         read_at
       ) VALUES ($1, $2, NULL)`,
      [notificationId, input.recipientAccountId]
    );

    return notificationId;
  }
}
