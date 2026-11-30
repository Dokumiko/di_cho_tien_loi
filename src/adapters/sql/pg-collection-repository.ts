import type { Pool } from 'pg';
import type { Id, Instant, PageQuery, Version } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  CollectionItem,
  CollectionRepository,
  FlagView,
  PopularMarkRecord,
  RecipeStatus
} from '../../contracts/recipes.js';
import type { TxContext } from '../../contracts/tx.js';
import type { PgQueryable } from './catalog-lock.js';
import { getPgClient, resolveQueryable } from './pg-tx-manager.js';

/**
 * PostgreSQL CollectionRepository adapter for UC-12 (TKCT-BT-1.0, CSDL §5.4, SQ-12, DB-T14).
 * Manages `recipe_favorite` (keyed by account, guarded by `user_profile.version_no`) and
 * `recipe_popular_mark` (keyed by `(scope_id, recipe_id)`, guarded by its own `version_no`).
 */

type Queryable = PgQueryable;

const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.';

interface CollectionRow {
  recipe_id: string;
  recipe_version_id: string;
  title: string;
  status: RecipeStatus;
  version_no: number;
}

export class PostgresCollectionRepository implements CollectionRepository {
  constructor(private readonly pool: Pool) {}

  private queryable(tx?: TxContext): Queryable {
    return resolveQueryable(this.pool, tx);
  }

  async findPersonalScopeId(accountId: Id, tx?: TxContext): Promise<Id | null> {
    const db = this.queryable(tx);
    const res = await db.query<{ scope_id: string }>(
      `SELECT scope_id
       FROM data_scope
       WHERE scope_type = 'PERSONAL'
         AND personal_owner_id = $1
       LIMIT 1`,
      [accountId]
    );
    return res.rows[0]?.scope_id ?? null;
  }

  async lockAccountAndProfile(
    tx: TxContext,
    accountId: Id
  ): Promise<{ readonly accountId: Id; readonly profileVersion: Version } | null> {
    const client = getPgClient(tx);

    // Deadlock-free order: account (FOR SHARE) -> user_profile (FOR UPDATE)
    const accRes = await client.query<{ account_id: string }>(
      `SELECT account_id
       FROM account
       WHERE account_id = $1
       FOR SHARE`,
      [accountId]
    );
    if (accRes.rows.length === 0) {
      return null;
    }

    const profRes = await client.query<{ version_no: number }>(
      `SELECT version_no
       FROM user_profile
       WHERE account_id = $1
       FOR UPDATE`,
      [accountId]
    );
    const row = profRes.rows[0];
    if (!row) {
      return null;
    }

    return {
      accountId,
      profileVersion: row.version_no
    };
  }

  async lockScope(tx: TxContext, scopeId: Id): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query<{ scope_id: string }>(
      `SELECT scope_id
       FROM data_scope
       WHERE scope_id = $1
       FOR UPDATE`,
      [scopeId]
    );
    return res.rows.length > 0;
  }

  async getProfileVersion(accountId: Id, tx?: TxContext): Promise<Version | null> {
    const db = this.queryable(tx);
    const res = await db.query<{ version_no: number }>(
      `SELECT version_no
       FROM user_profile
       WHERE account_id = $1`,
      [accountId]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async isFavorite(accountId: Id, recipeId: Id, tx?: TxContext): Promise<boolean> {
    const db = this.queryable(tx);
    const res = await db.query<{ exists_flag: number }>(
      `SELECT 1 AS exists_flag
       FROM recipe_favorite
       WHERE account_id = $1 AND recipe_id = $2
       LIMIT 1`,
      [accountId, recipeId]
    );
    return res.rows.length > 0;
  }

  async setFavorite(
    tx: TxContext,
    accountId: Id,
    recipeId: Id,
    desired: boolean,
    at: Instant
  ): Promise<{ readonly changed: boolean; readonly profileVersion: Version }> {
    const client = getPgClient(tx);
    const currentlyMarked = await this.isFavorite(accountId, recipeId, tx);

    if (currentlyMarked === desired) {
      const currentVersion = await this.getProfileVersion(accountId, tx);
      if (currentVersion === null) {
        throw AppError.notFound('Không tìm thấy hồ sơ người dùng.');
      }
      return { changed: false, profileVersion: currentVersion };
    }

    if (desired) {
      await client.query(
        `INSERT INTO recipe_favorite (account_id, recipe_id, created_at)
         VALUES ($1, $2, $3::timestamptz)
         ON CONFLICT (account_id, recipe_id) DO NOTHING`,
        [accountId, recipeId, at]
      );
    } else {
      await client.query(
        `DELETE FROM recipe_favorite
         WHERE account_id = $1 AND recipe_id = $2`,
        [accountId, recipeId]
      );
    }

    const bumped = await client.query<{ version_no: number }>(
      `UPDATE user_profile
       SET version_no = version_no + 1
       WHERE account_id = $1
       RETURNING version_no`,
      [accountId]
    );
    const nextVersion = bumped.rows[0]?.version_no;
    if (nextVersion === undefined) {
      throw AppError.notFound('Không tìm thấy hồ sơ người dùng.');
    }

    return {
      changed: true,
      profileVersion: nextVersion
    };
  }

  async findPopularMark(
    scopeId: Id,
    recipeId: Id,
    tx?: TxContext,
    forUpdate = false
  ): Promise<PopularMarkRecord | null> {
    const db = this.queryable(tx);
    const lockClause = forUpdate ? ' FOR UPDATE' : '';
    const res = await db.query<{
      scope_id: string;
      recipe_id: string;
      is_marked: boolean;
      version_no: number;
    }>(
      `SELECT scope_id, recipe_id, is_marked, version_no
       FROM recipe_popular_mark
       WHERE scope_id = $1 AND recipe_id = $2${lockClause}`,
      [scopeId, recipeId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      scopeId: row.scope_id,
      recipeId: row.recipe_id,
      isMarked: row.is_marked,
      version: row.version_no
    };
  }

  async setPopular(
    tx: TxContext,
    scopeId: Id,
    recipeId: Id,
    markedBy: Id,
    desired: boolean,
    expectedVersion: Version | null
  ): Promise<{ readonly changed: boolean; readonly flag: FlagView }> {
    const client = getPgClient(tx);

    if (expectedVersion === null) {
      if (!desired) {
        return {
          changed: false,
          flag: {
            recipeId,
            marked: false,
            version: null
          }
        };
      }

      const inserted = await client.query<{ version_no: number }>(
        `INSERT INTO recipe_popular_mark (scope_id, recipe_id, is_marked, marked_by, version_no)
         VALUES ($1, $2, TRUE, $3, 1)
         RETURNING version_no`,
        [scopeId, recipeId, markedBy]
      );
      const version = inserted.rows[0]?.version_no ?? 1;
      return {
        changed: true,
        flag: {
          recipeId,
          marked: true,
          version
        }
      };
    }

    // Row already exists: keep row even when setting is_marked = FALSE so version is never reset (SQ-12)
    const updated = await client.query<{ version_no: number }>(
      `UPDATE recipe_popular_mark
       SET is_marked = $3,
           marked_by = $4,
           version_no = version_no + 1
       WHERE scope_id = $1
         AND recipe_id = $2
         AND version_no = $5
       RETURNING version_no`,
      [scopeId, recipeId, desired, markedBy, expectedVersion]
    );

    const nextVersion = updated.rows[0]?.version_no;
    if (nextVersion === undefined) {
      throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
    }

    return {
      changed: true,
      flag: {
        recipeId,
        marked: desired,
        version: nextVersion
      }
    };
  }

  async listFavorites(
    accountId: Id,
    personalScopeId: Id,
    page: PageQuery,
    tx?: TxContext
  ): Promise<{ readonly items: CollectionItem[]; readonly total: number }> {
    const db = this.queryable(tx);
    const offset = (page.page - 1) * page.pageSize;

    const countRes = await db.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM recipe_favorite rf
       JOIN recipe r ON r.recipe_id = rf.recipe_id
       WHERE rf.account_id = $1
         AND (r.origin = 'CURATED' AND r.owner_scope_id IS NULL OR r.owner_scope_id = $2)`,
      [accountId, personalScopeId]
    );
    const total = countRes.rows[0]?.total ?? 0;
    if (total === 0) {
      return { items: [], total: 0 };
    }

    const rowsRes = await db.query<CollectionRow>(
      `SELECT
         r.recipe_id,
         rv.recipe_version_id,
         rv.title,
         r.status,
         up.version_no
       FROM recipe_favorite rf
       JOIN recipe r ON r.recipe_id = rf.recipe_id
       JOIN user_profile up ON up.account_id = rf.account_id
       JOIN LATERAL (
         SELECT rv_inner.recipe_version_id, rv_inner.title
         FROM recipe_version rv_inner
         WHERE rv_inner.recipe_id = r.recipe_id
         ORDER BY rv_inner.revision_no DESC
         LIMIT 1
       ) rv ON TRUE
       WHERE rf.account_id = $1
         AND (r.origin = 'CURATED' AND r.owner_scope_id IS NULL OR r.owner_scope_id = $2)
       ORDER BY rf.created_at DESC, r.recipe_id ASC
       LIMIT $3 OFFSET $4`,
      [accountId, personalScopeId, page.pageSize, offset]
    );

    const items: CollectionItem[] = rowsRes.rows.map((row) => ({
      recipeId: row.recipe_id,
      recipeVersionId: row.recipe_version_id,
      title: row.title,
      status: row.status,
      marked: true,
      version: row.version_no
    }));

    return { items, total };
  }

  async listPopular(
    scopeId: Id,
    page: PageQuery,
    tx?: TxContext
  ): Promise<{ readonly items: CollectionItem[]; readonly total: number }> {
    const db = this.queryable(tx);
    const offset = (page.page - 1) * page.pageSize;

    const countRes = await db.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM recipe_popular_mark rpm
       JOIN recipe r ON r.recipe_id = rpm.recipe_id
       WHERE rpm.scope_id = $1
         AND rpm.is_marked = TRUE
         AND (r.origin = 'CURATED' AND r.owner_scope_id IS NULL OR r.owner_scope_id = $1)`,
      [scopeId]
    );
    const total = countRes.rows[0]?.total ?? 0;
    if (total === 0) {
      return { items: [], total: 0 };
    }

    const rowsRes = await db.query<CollectionRow>(
      `SELECT
         r.recipe_id,
         rv.recipe_version_id,
         rv.title,
         r.status,
         rpm.version_no
       FROM recipe_popular_mark rpm
       JOIN recipe r ON r.recipe_id = rpm.recipe_id
       JOIN LATERAL (
         SELECT rv_inner.recipe_version_id, rv_inner.title
         FROM recipe_version rv_inner
         WHERE rv_inner.recipe_id = r.recipe_id
         ORDER BY rv_inner.revision_no DESC
         LIMIT 1
       ) rv ON TRUE
       WHERE rpm.scope_id = $1
         AND rpm.is_marked = TRUE
         AND (r.origin = 'CURATED' AND r.owner_scope_id IS NULL OR r.owner_scope_id = $1)
       ORDER BY r.recipe_id ASC
       LIMIT $2 OFFSET $3`,
      [scopeId, page.pageSize, offset]
    );

    const items: CollectionItem[] = rowsRes.rows.map((row) => ({
      recipeId: row.recipe_id,
      recipeVersionId: row.recipe_version_id,
      title: row.title,
      status: row.status,
      marked: true,
      version: row.version_no
    }));

    return { items, total };
  }
}
