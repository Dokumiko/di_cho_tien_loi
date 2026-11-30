import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { TransactionManager, TxContext } from '../../contracts/tx.js';
import type { PgQueryable } from './catalog-lock.js';

interface PgTxState {
  readonly client: PoolClient;
  closed: boolean;
}

const txStateMap = new WeakMap<TxContext, PgTxState>();

/**
 * Extract the underlying PostgreSQL PoolClient for a live TxContext.
 * Only SQL adapters in `src/adapters/sql` may use this helper.
 */
export function getPgClient(tx: TxContext): PoolClient {
  const state = txStateMap.get(tx);
  if (!state) {
    throw new Error('Invalid TxContext: not created by PostgresTransactionManager.');
  }
  if (state.closed) {
    throw new Error(`TxContext ${tx.id} has already been committed or rolled back.`);
  }
  return state.client;
}

/**
 * Resolve a queryable handle: uses the transaction's PoolClient when `tx` is provided,
 * otherwise falls back to the connection Pool.
 */
export function resolveQueryable(pool: Pool, tx?: TxContext): PgQueryable {
  return tx ? getPgClient(tx) : pool;
}

export class PostgresTransactionManager implements TransactionManager {
  constructor(private readonly pool: Pool) {}

  async begin(): Promise<TxContext> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
    } catch (error) {
      client.release();
      throw error;
    }

    const tx: TxContext = Object.freeze({ id: randomUUID() });
    txStateMap.set(tx, { client, closed: false });
    return tx;
  }

  async commit(tx: TxContext): Promise<void> {
    const state = txStateMap.get(tx);
    if (!state) {
      throw new Error('Invalid TxContext: cannot commit unknown transaction.');
    }
    if (state.closed) {
      throw new Error(`TxContext ${tx.id} is already closed.`);
    }

    state.closed = true;
    try {
      await state.client.query('COMMIT');
    } finally {
      state.client.release();
    }
  }

  async rollback(tx: TxContext): Promise<void> {
    const state = txStateMap.get(tx);
    if (!state) {
      throw new Error('Invalid TxContext: cannot rollback unknown transaction.');
    }
    if (state.closed) {
      return;
    }

    state.closed = true;
    try {
      await state.client.query('ROLLBACK');
    } finally {
      state.client.release();
    }
  }

  async withTransaction<T>(work: (tx: TxContext) => Promise<T>): Promise<T> {
    const tx = await this.begin();
    try {
      const result = await work(tx);
      await this.commit(tx);
      return result;
    } catch (error) {
      try {
        await this.rollback(tx);
      } catch {
        // Preserve the original business/SQL error when rollback also fails.
      }
      throw error;
    }
  }
}
