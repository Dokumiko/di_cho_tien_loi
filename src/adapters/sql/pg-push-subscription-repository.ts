import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Id } from '../../contracts/common.js';
import {
  MAX_SUBSCRIPTIONS_PER_ACCOUNT,
  type PushSubscriptionInput,
  type PushSubscriptionRepository,
  type StoredPushSubscription
} from '../../contracts/push.js';

interface PushSubscriptionRow {
  readonly push_subscription_id: string;
  readonly account_id: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

/**
 * PostgreSQL persistence adapter for `PUSH_SUBSCRIPTION` (migration 003, `[BT-R04]`).
 * Enforces a per-account cap (`maxSubscriptionsPerAccount`) by trimming oldest records on save.
 */
export class PostgresPushSubscriptionRepository implements PushSubscriptionRepository {
  private readonly maxSubscriptionsPerAccount: number;

  constructor(
    private readonly pool: Pool,
    maxSubscriptionsPerAccount: number = MAX_SUBSCRIPTIONS_PER_ACCOUNT
  ) {
    this.maxSubscriptionsPerAccount = Math.max(1, maxSubscriptionsPerAccount);
  }

  async save(accountId: Id, sub: PushSubscriptionInput): Promise<void> {
    await this.pool.query(
      `INSERT INTO push_subscription (push_subscription_id, account_id, endpoint, p256dh, auth, created_at)
       VALUES ($1, $2, $3, $4, $5, clock_timestamp())
       ON CONFLICT (endpoint) DO UPDATE
         SET account_id = EXCLUDED.account_id,
             p256dh = EXCLUDED.p256dh,
             auth = EXCLUDED.auth,
             created_at = clock_timestamp()`,
      [randomUUID(), accountId, sub.endpoint, sub.p256dh, sub.auth]
    );
    await this.pool.query(
      `DELETE FROM push_subscription
       WHERE push_subscription_id IN (
         SELECT push_subscription_id
         FROM push_subscription
         WHERE account_id = $1
         ORDER BY created_at DESC, push_subscription_id DESC
         OFFSET $2
       )`,
      [accountId, this.maxSubscriptionsPerAccount]
    );
  }

  async remove(accountId: Id, endpoint: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM push_subscription WHERE account_id = $1 AND endpoint = $2`,
      [accountId, endpoint]
    );
  }

  async listByAccounts(accountIds: readonly Id[]): Promise<readonly StoredPushSubscription[]> {
    if (accountIds.length === 0) {
      return [];
    }
    const res = await this.pool.query<PushSubscriptionRow>(
      `SELECT push_subscription_id, account_id, endpoint, p256dh, auth
       FROM push_subscription
       WHERE account_id = ANY($1::uuid[])`,
      [accountIds]
    );
    return res.rows.map((row) => ({
      subscriptionId: row.push_subscription_id,
      accountId: row.account_id,
      endpoint: row.endpoint,
      p256dh: row.p256dh,
      auth: row.auth
    }));
  }

  async markSuccess(subscriptionId: Id): Promise<void> {
    await this.pool.query(
      `UPDATE push_subscription SET last_success_at = NOW() WHERE push_subscription_id = $1`,
      [subscriptionId]
    );
  }

  async deleteById(subscriptionId: Id): Promise<void> {
    await this.pool.query(
      `DELETE FROM push_subscription WHERE push_subscription_id = $1`,
      [subscriptionId]
    );
  }
}
