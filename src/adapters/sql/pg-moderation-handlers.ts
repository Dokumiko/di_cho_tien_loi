import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Caller, Clock, Version } from '../../contracts/common.js';
import type { ModerationTargetType } from '../../contracts/content-flag.js';
import { AppError } from '../../contracts/errors.js';
import type {
  ModerationStandardRef,
  ModerationTargetHandler,
  ModerationTargetRef,
  SafeSnippet
} from '../../contracts/moderation.js';
import type { TxContext } from '../../contracts/tx.js';
import { getPgClient, resolveQueryable } from './pg-tx-manager.js';

/**
 * PostgreSQL implementations of the 5 ModerationTargetHandler contracts
 * (TKCT-BT-1.0, CD-05, Sequence/TV5 SQ-14d, CSDL §5.6, DB-T18).
 *
 * Security & immutability invariants:
 * - No dynamic SQL table interpolation from targetType.
 * - `loadSnippet` returns only the flagged text snippet (never raw profile/inventory).
 * - `SHOPPING_ITEM`: only unpurchased items; never alters quantity or cross-dimension unit.
 * - `USER_CONSTRAINT`: maps to active DIETARY_RULE, increments `user_profile.version_no`,
 *   clears `constraints_confirmed_at` when content changes, enforces HARD for ALLERGEN.
 * - `RECIPE_VERSION`: only creates a new revision for the SAME owner/origin (never publishes
 *   private recipes into the public CURATED library).
 * - `INVENTORY_LOT`: never mutates food/unit/quantity of lots that have ledger movements.
 * - `FAMILY_GROUP`: no catalog standardization target — only APPROVED or REJECTED.
 */

class ShoppingItemModerationHandler implements ModerationTargetHandler {
  readonly targetType: ModerationTargetType = 'SHOPPING_ITEM';
  readonly suggestionKind = 'FOOD' as const;

  constructor(private readonly pool: Pool) {}

  async loadSnippet(
    _admin: Caller,
    targetRef: ModerationTargetRef,
    tx?: TxContext
  ): Promise<SafeSnippet> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ entered_name: string; version_no: number }>(
      `SELECT entered_name, version_no
       FROM shopping_item
       WHERE item_id = $1`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return {
        snippet: targetRef.fallbackRawValue,
        currentTargetVersion: null,
        exists: false
      };
    }
    return {
      snippet: row.entered_name,
      currentTargetVersion: row.version_no,
      exists: true
    };
  }

  async validateTarget(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    // Read parent list_id first without locking child so we strictly follow DATA_SCOPE -> SHOPPING_LIST -> SHOPPING_ITEM (CSDL §8.1)
    const lookupRes = await client.query<{ list_id: string }>(
      `SELECT list_id
       FROM shopping_item
       WHERE item_id = $1`,
      [targetRef.targetId]
    );
    const parentListId = lookupRes.rows[0]?.list_id;
    if (!parentListId) {
      return false;
    }

    // Lock parent list BEFORE child item
    await client.query(`SELECT list_id FROM shopping_list WHERE list_id = $1 FOR UPDATE`, [
      parentListId
    ]);

    const res = await client.query<{
      item_id: string;
      list_id: string;
      version_no: number;
      is_purchased: boolean;
    }>(
      `SELECT
         si.item_id,
         si.list_id,
         si.version_no,
         EXISTS (SELECT 1 FROM purchase_line pl WHERE pl.item_id = si.item_id) AS is_purchased
       FROM shopping_item si
       WHERE si.item_id = $1
       FOR UPDATE`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row || row.version_no !== expectedTargetVersion) {
      return false;
    }
    return true;
  }

  async applyStandardization(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    standard: ModerationStandardRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);

    const itemRes = await client.query<{
      item_id: string;
      list_id: string;
      version_no: number;
      conversion_id: string;
      from_dimension_code: string;
      to_unit_id: string;
      source_plan_id: string | null;
      need_date: string | null;
      is_hidden: boolean;
      is_purchased: boolean;
    }>(
      `SELECT
         si.item_id,
         si.list_id,
         si.version_no,
         si.conversion_id,
         fu.dimension_code AS from_dimension_code,
         uc.to_unit_id,
         si.source_plan_id,
         TO_CHAR(si.need_date, 'YYYY-MM-DD') AS need_date,
         si.is_hidden,
         EXISTS (SELECT 1 FROM purchase_line pl WHERE pl.item_id = si.item_id) AS is_purchased
       FROM shopping_item si
       JOIN unit_conversion uc ON uc.conversion_id = si.conversion_id
       JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
       WHERE si.item_id = $1
       FOR UPDATE OF si`,
      [targetRef.targetId]
    );
    const item = itemRes.rows[0];
    if (!item || item.version_no !== expectedTargetVersion || item.is_hidden) {
      return false;
    }
    if (item.is_purchased) {
      throw AppError.validationFailed(
        'Dòng mua sắm đã chốt mua không thể chuẩn hóa trực tiếp.',
        [{ field: 'targetId', code: 'ITEM_ALREADY_PURCHASED', message: 'Dòng đã mua bất biến.' }],
        'ITEM_ALREADY_PURCHASED'
      );
    }

    if (standard.type === 'FOOD') {
      // Prevent duplicate open (unpurchased, visible) item with same (food_id, source_plan_id, need_date, standard_unit_id)
      const dupRes = await client.query<{ item_id: string }>(
        `SELECT other.item_id
         FROM shopping_item other
         JOIN unit_conversion other_uc ON other_uc.conversion_id = other.conversion_id
         WHERE other.list_id = $1
           AND other.item_id <> $2
           AND other.is_hidden = FALSE
           AND other.food_id = $3
           AND other.source_plan_id IS NOT DISTINCT FROM $4
           AND other.need_date IS NOT DISTINCT FROM $5::date
           AND other_uc.to_unit_id = $6
           AND NOT EXISTS (SELECT 1 FROM purchase_line pl WHERE pl.item_id = other.item_id)
         LIMIT 1`,
        [
          item.list_id,
          item.item_id,
          standard.id,
          item.source_plan_id,
          item.need_date,
          item.to_unit_id
        ]
      );
      if (dupRes.rows.length > 0) {
        throw AppError.conflict(
          'TARGET_CHANGED',
          'Danh sách đã có dòng mở cùng thực phẩm chuẩn và đơn vị. Vụ vẫn chờ xử lý.'
        );
      }

      const upd = await client.query(
        `UPDATE shopping_item
         SET food_id = $1,
             version_no = version_no + 1
         WHERE item_id = $2
           AND version_no = $3
           AND NOT EXISTS (SELECT 1 FROM purchase_line pl WHERE pl.item_id = shopping_item.item_id)`,
        [standard.id, item.item_id, expectedTargetVersion]
      );
      if ((upd.rowCount ?? 0) !== 1) {
        return false;
      }
      await client.query(
        `UPDATE shopping_list
         SET version_no = version_no + 1
         WHERE list_id = $1`,
        [item.list_id]
      );
      return true;
    }

    if (standard.type === 'UNIT') {
      const unitRes = await client.query<{ unit_id: string; dimension_code: string; status: string }>(
        `SELECT unit_id, dimension_code, status
         FROM measurement_unit
         WHERE unit_id = $1`,
        [standard.id]
      );
      const unit = unitRes.rows[0];
      if (!unit || unit.status !== 'ACTIVE') {
        throw AppError.validationFailed(
          'Đơn vị chuẩn không tồn tại hoặc đã ngừng sử dụng.',
          [{ field: 'standard', code: 'INVALID_STANDARD', message: 'Đơn vị không hợp lệ.' }],
          'INVALID_STANDARD'
        );
      }
      if (unit.dimension_code !== item.from_dimension_code) {
        throw AppError.validationFailed(
          'Không thể chuẩn hóa sang đơn vị khác đại lượng.',
          [
            {
              field: 'standard',
              code: 'DIMENSION_MISMATCH',
              message: 'Đơn vị chuẩn phải cùng đại lượng với dòng mua sắm.'
            }
          ],
          'DIMENSION_MISMATCH'
        );
      }

      const convRes = await client.query<{ conversion_id: string }>(
        `SELECT conversion_id
         FROM unit_conversion
         WHERE from_unit_id = $1
           AND to_unit_id = $2
           AND enabled = TRUE
         LIMIT 1`,
        [unit.unit_id, item.to_unit_id]
      );
      const conv = convRes.rows[0];
      if (!conv) {
        throw AppError.validationFailed(
          'Không có tỷ lệ quy đổi hiệu lực cho đơn vị chuẩn đã chọn.',
          [
            {
              field: 'standard',
              code: 'CONVERSION_UNAVAILABLE',
              message: 'Thiếu quy đổi hiệu lực sang đơn vị chuẩn.'
            }
          ],
          'CONVERSION_UNAVAILABLE'
        );
      }

      const upd = await client.query(
        `UPDATE shopping_item
         SET conversion_id = $1,
             version_no = version_no + 1
         WHERE item_id = $2
           AND version_no = $3
           AND NOT EXISTS (SELECT 1 FROM purchase_line pl WHERE pl.item_id = shopping_item.item_id)`,
        [conv.conversion_id, item.item_id, expectedTargetVersion]
      );
      if ((upd.rowCount ?? 0) !== 1) {
        return false;
      }
      await client.query(
        `UPDATE shopping_list
         SET version_no = version_no + 1
         WHERE list_id = $1`,
        [item.list_id]
      );
      return true;
    }

    throw AppError.validationFailed(
      'Loại đích chuẩn không tương thích với dòng danh sách mua sắm.',
      [
        {
          field: 'standard',
          code: 'INVALID_STANDARD_TYPE',
          message: 'Chỉ chấp nhận chuẩn hóa FOOD hoặc UNIT cùng đại lượng cho SHOPPING_ITEM.'
        }
      ],
      'INVALID_STANDARD_TYPE'
    );
  }
}

class UserConstraintModerationHandler implements ModerationTargetHandler {
  readonly targetType: ModerationTargetType = 'USER_CONSTRAINT';
  readonly suggestionKind = 'DIETARY_RULE' as const;

  constructor(private readonly pool: Pool) {}

  async loadSnippet(
    _admin: Caller,
    targetRef: ModerationTargetRef,
    tx?: TxContext
  ): Promise<SafeSnippet> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{
      raw_text: string | null;
      rule_name: string | null;
      version_no: number;
    }>(
      `SELECT uc.raw_text, dr.name AS rule_name, uc.version_no
       FROM user_constraint uc
       LEFT JOIN dietary_rule dr ON dr.rule_id = uc.rule_id
       WHERE uc.constraint_id = $1`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return {
        snippet: targetRef.fallbackRawValue,
        currentTargetVersion: null,
        exists: false
      };
    }
    return {
      snippet: row.raw_text ?? row.rule_name ?? targetRef.fallbackRawValue,
      currentTargetVersion: row.version_no,
      exists: true
    };
  }

  async validateTarget(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    // Read account_id first without locking child so we strictly follow USER_PROFILE -> USER_CONSTRAINT (CSDL §8.1 / A06)
    const lookupRes = await client.query<{ account_id: string }>(
      `SELECT account_id
       FROM user_constraint
       WHERE constraint_id = $1`,
      [targetRef.targetId]
    );
    const accountId = lookupRes.rows[0]?.account_id;
    if (!accountId) {
      return false;
    }

    // Lock parent profile BEFORE child constraint
    await client.query(`SELECT account_id FROM user_profile WHERE account_id = $1 FOR UPDATE`, [
      accountId
    ]);

    const res = await client.query<{
      constraint_id: string;
      account_id: string;
      version_no: number;
    }>(
      `SELECT constraint_id, account_id, version_no
       FROM user_constraint
       WHERE constraint_id = $1
       FOR UPDATE`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return false;
    }
    return row.version_no === expectedTargetVersion;
  }

  async applyStandardization(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    standard: ModerationStandardRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    if (standard.type !== 'DIETARY_RULE') {
      throw AppError.validationFailed(
        'Ràng buộc người dùng chỉ có thể chuẩn hóa sang DIETARY_RULE.',
        [
          {
            field: 'standard',
            code: 'INVALID_STANDARD_TYPE',
            message: 'Loại đích chuẩn phải là DIETARY_RULE.'
          }
        ],
        'INVALID_STANDARD_TYPE'
      );
    }

    const client = getPgClient(tx);
    const rowRes = await client.query<{
      constraint_id: string;
      account_id: string;
      rule_id: string | null;
      strength: 'HARD' | 'SOFT';
      version_no: number;
    }>(
      `SELECT constraint_id, account_id, rule_id, strength, version_no
       FROM user_constraint
       WHERE constraint_id = $1
       FOR UPDATE`,
      [targetRef.targetId]
    );
    const row = rowRes.rows[0];
    if (!row || row.version_no !== expectedTargetVersion) {
      return false;
    }

    const ruleRes = await client.query<{ rule_kind: string; status: string }>(
      `SELECT rule_kind, status
       FROM dietary_rule
       WHERE rule_id = $1`,
      [standard.id]
    );
    const rule = ruleRes.rows[0];
    if (!rule || rule.status !== 'ACTIVE') {
      throw AppError.validationFailed(
        'Quy tắc ăn uống không tồn tại hoặc đã ngừng hoạt động.',
        [{ field: 'standard', code: 'INVALID_STANDARD', message: 'Quy tắc không hợp lệ.' }],
        'INVALID_STANDARD'
      );
    }

    // Prevent UQ(account_id, rule_id) conflict with another existing constraint on the same profile
    const dupRes = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM user_constraint
         WHERE account_id = $1
           AND rule_id = $2
           AND constraint_id <> $3
       ) AS exists`,
      [row.account_id, standard.id, row.constraint_id]
    );
    if (dupRes.rows[0]?.exists) {
      throw AppError.validationFailed(
        'Hồ sơ người dùng đã có quy tắc ăn uống này.',
        [
          {
            field: 'standard',
            code: 'DUPLICATE_RULE',
            message: 'Quy tắc này đã tồn tại trong hồ sơ.'
          }
        ],
        'DUPLICATE_RULE'
      );
    }

    // ALLERGEN is strictly HARD per CSDL §5.1
    const nextStrength: 'HARD' | 'SOFT' = rule.rule_kind === 'ALLERGEN' ? 'HARD' : row.strength;

    const upd = await client.query(
      `UPDATE user_constraint
       SET rule_id = $1,
           strength = $2,
           version_no = version_no + 1
       WHERE constraint_id = $3
         AND version_no = $4`,
      [standard.id, nextStrength, row.constraint_id, expectedTargetVersion]
    );
    if ((upd.rowCount ?? 0) !== 1) {
      return false;
    }

    // Increment profile version & clear constraints_confirmed_at since constraint content changed (SQ-14d)
    await client.query(
      `UPDATE user_profile
       SET version_no = version_no + 1,
           constraints_confirmed_at = NULL
       WHERE account_id = $1`,
      [row.account_id]
    );

    return true;
  }
}

class RecipeVersionModerationHandler implements ModerationTargetHandler {
  readonly targetType: ModerationTargetType = 'RECIPE_VERSION';
  readonly suggestionKind = 'DIETARY_RULE' as const;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock
  ) {}

  async loadSnippet(
    _admin: Caller,
    targetRef: ModerationTargetRef,
    tx?: TxContext
  ): Promise<SafeSnippet> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ title: string; recipe_version_no: number }>(
      `SELECT rv.title, r.version_no AS recipe_version_no
       FROM recipe_version rv
       JOIN recipe r ON r.recipe_id = rv.recipe_id
       WHERE rv.recipe_version_id = $1`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return {
        snippet: targetRef.fallbackRawValue,
        currentTargetVersion: null,
        exists: false
      };
    }
    return {
      snippet: row.title,
      currentTargetVersion: row.recipe_version_no,
      exists: true
    };
  }

  async validateTarget(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query<{ recipe_id: string; version_no: number }>(
      `SELECT r.recipe_id, r.version_no
       FROM recipe_version rv
       JOIN recipe r ON r.recipe_id = rv.recipe_id
       WHERE rv.recipe_version_id = $1
       FOR UPDATE OF r`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return false;
    }
    return row.version_no === expectedTargetVersion;
  }

  async applyStandardization(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    standard: ModerationStandardRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    if (standard.type !== 'DIETARY_RULE') {
      throw AppError.validationFailed(
        'Phiên bản công thức chỉ hỗ trợ gắn thêm thẻ quy tắc DIETARY_RULE qua revision mới cùng chủ sở hữu.',
        [
          {
            field: 'standard',
            code: 'INVALID_STANDARD_TYPE',
            message: 'Loại đích chuẩn phải là DIETARY_RULE.'
          }
        ],
        'INVALID_STANDARD_TYPE'
      );
    }

    const client = getPgClient(tx);
    const baseRes = await client.query<{
      recipe_id: string;
      recipe_version_id: string;
      title: string;
      base_servings: string;
      safety_reviewed: boolean;
      recipe_version_no: number;
    }>(
      `SELECT
         r.recipe_id,
         rv.recipe_version_id,
         rv.title,
         rv.base_servings::text AS base_servings,
         rv.safety_reviewed,
         r.version_no AS recipe_version_no
       FROM recipe_version rv
       JOIN recipe r ON r.recipe_id = rv.recipe_id
       WHERE rv.recipe_version_id = $1
       FOR UPDATE OF r`,
      [targetRef.targetId]
    );
    const base = baseRes.rows[0];
    if (!base || base.recipe_version_no !== expectedTargetVersion) {
      return false;
    }

    const maxRevRes = await client.query<{ max_rev: number }>(
      `SELECT COALESCE(MAX(revision_no), 0)::int AS max_rev
       FROM recipe_version
       WHERE recipe_id = $1`,
      [base.recipe_id]
    );
    const nextRevisionNo = (maxRevRes.rows[0]?.max_rev ?? 0) + 1;
    const newVersionId = randomUUID();
    const now = this.clock.nowInstant();

    // Create new immutable revision on the SAME recipe (preserving owner_scope_id and origin — NEVER CURATED!)
    await client.query(
      `INSERT INTO recipe_version (
         recipe_version_id,
         recipe_id,
         revision_no,
         title,
         base_servings,
         safety_reviewed,
         created_at
       ) VALUES ($1, $2, $3, $4, $5::numeric(18,6), $6, $7::timestamptz)`,
      [
        newVersionId,
        base.recipe_id,
        nextRevisionNo,
        base.title,
        base.base_servings,
        base.safety_reviewed,
        now
      ]
    );

    await client.query(
      `INSERT INTO recipe_ingredient (recipe_version_id, ingredient_no, food_id, quantity, conversion_id)
       SELECT $1, ingredient_no, food_id, quantity, conversion_id
       FROM recipe_ingredient
       WHERE recipe_version_id = $2`,
      [newVersionId, base.recipe_version_id]
    );

    await client.query(
      `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
       SELECT $1, step_no, instruction
       FROM recipe_step
       WHERE recipe_version_id = $2`,
      [newVersionId, base.recipe_version_id]
    );

    await client.query(
      `INSERT INTO recipe_rule (recipe_version_id, rule_id, assessment, evidence_note)
       SELECT $1, rule_id, assessment, evidence_note
       FROM recipe_rule
       WHERE recipe_version_id = $2`,
      [newVersionId, base.recipe_version_id]
    );

    await client.query(
      `INSERT INTO recipe_rule (recipe_version_id, rule_id, assessment, evidence_note)
       VALUES ($1, $2, 'INCOMPATIBLE', 'Chuẩn hóa kiểm duyệt')
       ON CONFLICT (recipe_version_id, rule_id) DO NOTHING`,
      [newVersionId, standard.id]
    );

    const upd = await client.query(
      `UPDATE recipe
       SET version_no = version_no + 1
       WHERE recipe_id = $1
         AND version_no = $2`,
      [base.recipe_id, expectedTargetVersion]
    );
    return (upd.rowCount ?? 0) === 1;
  }
}

class InventoryLotModerationHandler implements ModerationTargetHandler {
  readonly targetType: ModerationTargetType = 'INVENTORY_LOT';
  readonly suggestionKind = 'FOOD' as const;

  constructor(private readonly pool: Pool) {}

  async loadSnippet(
    _admin: Caller,
    targetRef: ModerationTargetRef,
    tx?: TxContext
  ): Promise<SafeSnippet> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ entered_name: string; version_no: number }>(
      `SELECT entered_name, version_no
       FROM inventory_lot
       WHERE lot_id = $1`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return {
        snippet: targetRef.fallbackRawValue,
        currentTargetVersion: null,
        exists: false
      };
    }
    return {
      snippet: row.entered_name,
      currentTargetVersion: row.version_no,
      exists: true
    };
  }

  async validateTarget(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query<{ lot_id: string; version_no: number }>(
      `SELECT lot_id, version_no
       FROM inventory_lot
       WHERE lot_id = $1
       FOR UPDATE`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return false;
    }
    return row.version_no === expectedTargetVersion;
  }

  async applyStandardization(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    standard: ModerationStandardRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query<{
      lot_id: string;
      version_no: number;
      has_ledger: boolean;
    }>(
      `SELECT
         l.lot_id,
         l.version_no,
         EXISTS (SELECT 1 FROM inventory_movement m WHERE m.lot_id = l.lot_id) AS has_ledger
       FROM inventory_lot l
       WHERE l.lot_id = $1
       FOR UPDATE OF l`,
      [targetRef.targetId]
    );
    const lot = res.rows[0];
    if (!lot || lot.version_no !== expectedTargetVersion) {
      return false;
    }

    // CSDL §5.3 & SQ-14d: never alter food/unit/quantity of a lot that has ledger movements
    if (lot.has_ledger) {
      throw AppError.validationFailed(
        'Không thể chuẩn hóa thực phẩm hoặc đơn vị của lô kho đã có sổ biến động. Chủ phạm vi cần đối soát qua UC-07.',
        [
          {
            field: 'targetId',
            code: 'LOT_LEDGER_IMMUTABLE',
            message: 'Lô kho đã có biến động không cho phép sửa định danh hoặc đơn vị từ kiểm duyệt.'
          }
        ],
        'LOT_LEDGER_IMMUTABLE'
      );
    }

    if (standard.type === 'UNIT') {
      throw AppError.validationFailed(
        'Không thể thay đổi đơn vị của lô kho từ kiểm duyệt.',
        [{ field: 'standard', code: 'DIMENSION_MISMATCH', message: 'Đơn vị lô kho bất biến.' }],
        'DIMENSION_MISMATCH'
      );
    }

    if (standard.type !== 'FOOD') {
      throw AppError.validationFailed(
        'Loại đích chuẩn không tương thích với lô kho.',
        [
          {
            field: 'standard',
            code: 'INVALID_STANDARD_TYPE',
            message: 'Không hỗ trợ chuẩn hóa loại này cho lô kho.'
          }
        ],
        'INVALID_STANDARD_TYPE'
      );
    }

    const upd = await client.query(
      `UPDATE inventory_lot
       SET food_id = $1,
           version_no = version_no + 1
       WHERE lot_id = $2
         AND version_no = $3
         AND NOT EXISTS (SELECT 1 FROM inventory_movement m WHERE m.lot_id = inventory_lot.lot_id)`,
      [standard.id, lot.lot_id, expectedTargetVersion]
    );
    return (upd.rowCount ?? 0) === 1;
  }
}

class FamilyGroupModerationHandler implements ModerationTargetHandler {
  readonly targetType: ModerationTargetType = 'FAMILY_GROUP';
  readonly suggestionKind = null;

  constructor(private readonly pool: Pool) {}

  async loadSnippet(
    _admin: Caller,
    targetRef: ModerationTargetRef,
    tx?: TxContext
  ): Promise<SafeSnippet> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ name: string; version_no: number }>(
      `SELECT name, version_no
       FROM family_group
       WHERE group_id = $1`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return {
        snippet: targetRef.fallbackRawValue,
        currentTargetVersion: null,
        exists: false
      };
    }
    return {
      snippet: row.name,
      currentTargetVersion: row.version_no,
      exists: true
    };
  }

  async validateTarget(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    expectedTargetVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query<{ group_id: string; version_no: number }>(
      `SELECT group_id, version_no
       FROM family_group
       WHERE group_id = $1
       FOR UPDATE`,
      [targetRef.targetId]
    );
    const row = res.rows[0];
    if (!row) {
      return false;
    }
    return row.version_no === expectedTargetVersion;
  }

  async applyStandardization(): Promise<boolean> {
    // SQ-14d: FAMILY_GROUP has no catalog standard target; only APPROVED or REJECTED
    throw AppError.validationFailed(
      'Nhóm gia đình không có đích chuẩn hóa danh mục; chỉ hỗ trợ Duyệt hoặc Từ chối.',
      [
        {
          field: 'decision',
          code: 'STANDARDIZATION_NOT_SUPPORTED',
          message: 'Không thể áp dụng STANDARDIZED cho FAMILY_GROUP.'
        }
      ],
      'STANDARDIZATION_NOT_SUPPORTED'
    );
  }
}

export function createPostgresModerationTargetHandlers(
  pool: Pool,
  clock: Clock
): readonly ModerationTargetHandler[] {
  return [
    new ShoppingItemModerationHandler(pool),
    new UserConstraintModerationHandler(pool),
    new RecipeVersionModerationHandler(pool, clock),
    new InventoryLotModerationHandler(pool),
    new FamilyGroupModerationHandler(pool)
  ];
}
