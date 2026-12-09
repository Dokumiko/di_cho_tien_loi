import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import webpush from 'web-push';
import type { Id } from '../../contracts/common.js';
import type {
  PushMessage,
  PushNotifier,
  PushSubscriptionInput,
  PushSubscriptionStore
} from '../../contracts/push.js';

export interface VapidConfig {
  readonly publicKey: string;
  readonly privateKey: string;
  /** `mailto:` or `https:` contact the push service can reach if this server misbehaves. */
  readonly subject: string;
}

export interface WebPushGatewayOptions {
  readonly sendTimeoutMs?: number;
  readonly onError?: (error: unknown) => void;
  /** Test seam; defaults to the real `web-push` sender. */
  readonly send?: typeof webpush.sendNotification;
}

/** Push service answers meaning "this subscription is gone": delete it. */
const GONE_STATUSES = new Set([404, 410]);
/** Message only matters until the next daily scan; drop it if the phone stays offline longer. */
const PUSH_TTL_SECONDS = 24 * 60 * 60;

/**
 * Stores PUSH_SUBSCRIPTION rows and delivers Web Push (RFC 8030/8291, VAPID RFC 8292)
 * through `web-push`. Works for Chrome/Android (FCM), Firefox and iOS 16.4+ home-screen apps
 * (Apple Web Push), all through the same standard protocol; no Firebase or Apple account needed.
 */
export class WebPushGateway implements PushNotifier, PushSubscriptionStore {
  private readonly send: typeof webpush.sendNotification;
  private readonly sendTimeoutMs: number;

  constructor(
    private readonly pool: Pool,
    private readonly vapid: VapidConfig,
    private readonly options: WebPushGatewayOptions = {}
  ) {
    this.send = options.send ?? webpush.sendNotification.bind(webpush);
    this.sendTimeoutMs = options.sendTimeoutMs ?? 5_000;
  }

  async save(accountId: Id, sub: PushSubscriptionInput): Promise<void> {
    await this.pool.query(
      `INSERT INTO push_subscription (push_subscription_id, account_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE
         SET account_id = EXCLUDED.account_id,
             p256dh = EXCLUDED.p256dh,
             auth = EXCLUDED.auth,
             created_at = NOW()`,
      [randomUUID(), accountId, sub.endpoint, sub.p256dh, sub.auth]
    );
  }

  async remove(accountId: Id, endpoint: string): Promise<void> {
    await this.pool.query(
      `DELETE FROM push_subscription WHERE account_id = $1 AND endpoint = $2`,
      [accountId, endpoint]
    );
  }

  async notifyAccounts(accountIds: readonly Id[], message: PushMessage): Promise<void> {
    if (accountIds.length === 0) {
      return;
    }
    try {
      const res = await this.pool.query<{
        push_subscription_id: string;
        endpoint: string;
        p256dh: string;
        auth: string;
      }>(
        `SELECT push_subscription_id, endpoint, p256dh, auth
         FROM push_subscription
         WHERE account_id = ANY($1::uuid[])`,
        [accountIds]
      );
      const payload = JSON.stringify(message);
      // ponytail: one parallel burst per reminder; add a send queue if a scope ever has hundreds of devices.
      await Promise.all(
        res.rows.map(async (row) => {
          try {
            await this.send(
              { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
              payload,
              {
                vapidDetails: this.vapid,
                TTL: PUSH_TTL_SECONDS,
                urgency: 'normal',
                timeout: this.sendTimeoutMs,
                ...(message.tag ? { topic: toTopic(message.tag) } : {})
              }
            );
            await this.pool.query(
              `UPDATE push_subscription SET last_success_at = NOW() WHERE push_subscription_id = $1`,
              [row.push_subscription_id]
            );
          } catch (error) {
            const status = (error as { statusCode?: unknown }).statusCode;
            if (typeof status === 'number' && GONE_STATUSES.has(status)) {
              await this.pool.query(
                `DELETE FROM push_subscription WHERE push_subscription_id = $1`,
                [row.push_subscription_id]
              );
              return;
            }
            this.options.onError?.(error);
          }
        })
      );
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}

/**
 * RFC 8030 Topic header (max 32 URL-safe chars): a newer undelivered message with the same topic
 * replaces the older one at the push service. Keep the tail so a UUID tag stays unique.
 */
function toTopic(tag: string): string {
  return tag.replace(/[^A-Za-z0-9]/g, '').slice(-32);
}
