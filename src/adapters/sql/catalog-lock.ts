import type { PoolClient } from 'pg';

/**
 * Transaction-scoped advisory lock for the shared `catalog` resource (TKCT-BT-1.0, H4 & §3).
 *
 * - Admin catalog/safety mutations take an exclusive lock (`pg_advisory_xact_lock`)
 *   before locking scopes/targets.
 * - Consumers (post-check, publish validation, plan resolution) take a shared lock
 *   (`pg_advisory_xact_lock_shared`) inside their read/write transaction and never
 *   hold it while waiting on external AI/HTTP providers.
 */
export const CATALOG_ADVISORY_LOCK_KEY = 420_261_125;

export type PgQueryable = Pick<PoolClient, 'query'>;

export async function acquireCatalogWriteLock(client: PgQueryable): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock($1)', [CATALOG_ADVISORY_LOCK_KEY]);
}

export async function acquireCatalogSharedLock(client: PgQueryable): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock_shared($1)', [CATALOG_ADVISORY_LOCK_KEY]);
}

export async function tryAcquireCatalogWriteLock(client: PgQueryable): Promise<boolean> {
  const res = await client.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_xact_lock($1) AS acquired',
    [CATALOG_ADVISORY_LOCK_KEY]
  );
  return Boolean(res.rows[0]?.acquired);
}

export async function tryAcquireCatalogSharedLock(client: PgQueryable): Promise<boolean> {
  const res = await client.query<{ acquired: boolean }>(
    'SELECT pg_try_advisory_xact_lock_shared($1) AS acquired',
    [CATALOG_ADVISORY_LOCK_KEY]
  );
  return Boolean(res.rows[0]?.acquired);
}
