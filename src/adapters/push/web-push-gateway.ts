import webpush from 'web-push';
import type { Id } from '../../contracts/common.js';
import type {
  PushMessage,
  PushNotifier,
  PushSubscriptionRepository,
  StoredPushSubscription
} from '../../contracts/push.js';

export interface VapidConfig {
  readonly publicKey: string;
  readonly privateKey: string;
  /** `mailto:` or `https:` contact the push service can reach if this server misbehaves. */
  readonly subject: string;
}

export interface WebPushGatewayOptions {
  readonly sendTimeoutMs?: number;
  readonly maxConcurrency?: number;
  readonly onError?: (error: unknown) => void;
  /** Test seam; defaults to the real `web-push` sender. */
  readonly send?: typeof webpush.sendNotification;
}

/** Push service answers meaning "this subscription is gone": delete it. */
const GONE_STATUSES = new Set([404, 410]);
/** Message only matters until the next daily scan; drop it if the phone stays offline longer. */
const PUSH_TTL_SECONDS = 24 * 60 * 60;
const DEFAULT_MAX_CONCURRENCY = 10;

/**
 * Formats an unknown push error into a safe summary without endpoint URLs, headers, or bodies.
 */
export function formatSafeWebPushError(error: unknown): {
  readonly name: string;
  readonly statusCode?: number;
  readonly message: string;
} {
  if (error !== null && typeof error === 'object') {
    const rec = error as { name?: unknown; statusCode?: unknown; message?: unknown };
    const name = typeof rec.name === 'string' && rec.name.trim().length > 0 ? rec.name.trim() : 'Error';
    const statusCode = typeof rec.statusCode === 'number' ? rec.statusCode : undefined;
    const rawMessage =
      typeof rec.message === 'string' && rec.message.trim().length > 0
        ? rec.message.trim()
        : 'Web push delivery failed';
    const message = rawMessage.replace(/https?:\/\/\S+/gi, '[redacted-url]');
    return statusCode !== undefined ? { name, statusCode, message } : { name, message };
  }
  return { name: 'Error', message: 'Web push delivery failed' };
}

/**
 * Delivers Web Push (RFC 8030/8291, VAPID RFC 8292) through `web-push`.
 * Works for Chrome/Android (FCM), Firefox and iOS 16.4+ home-screen apps (Apple Web Push),
 * all through the same standard protocol; no Firebase or Apple account needed.
 */
export class WebPushGateway implements PushNotifier {
  private readonly send: typeof webpush.sendNotification;
  private readonly sendTimeoutMs: number;
  private readonly maxConcurrency: number;

  constructor(
    private readonly repo: PushSubscriptionRepository,
    private readonly vapid: VapidConfig,
    private readonly options: WebPushGatewayOptions = {}
  ) {
    this.send = options.send ?? webpush.sendNotification.bind(webpush);
    this.sendTimeoutMs = options.sendTimeoutMs ?? 5_000;
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY);
  }

  async notifyAccounts(accountIds: readonly Id[], message: PushMessage): Promise<void> {
    if (accountIds.length === 0) {
      return;
    }
    try {
      const subscriptions = await this.repo.listByAccounts(accountIds);
      if (subscriptions.length === 0) {
        return;
      }
      const payload = JSON.stringify(message);
      const workerCount = Math.min(this.maxConcurrency, subscriptions.length);
      let nextIndex = 0;

      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (nextIndex < subscriptions.length) {
            const sub = subscriptions[nextIndex++]!;
            await this.deliverOne(sub, payload, message.tag);
          }
        })
      );
    } catch (error) {
      this.options.onError?.(error);
    }
  }

  private async deliverOne(
    sub: StoredPushSubscription,
    payload: string,
    tag: string | undefined
  ): Promise<void> {
    try {
      await this.send(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
        {
          vapidDetails: this.vapid,
          TTL: PUSH_TTL_SECONDS,
          urgency: 'normal',
          timeout: this.sendTimeoutMs,
          ...(tag ? { topic: toTopic(tag) } : {})
        }
      );
      await this.repo.markSuccess(sub.subscriptionId);
    } catch (error) {
      const status =
        error !== null && typeof error === 'object' && 'statusCode' in error
          ? (error as { statusCode?: unknown }).statusCode
          : undefined;
      if (typeof status === 'number' && GONE_STATUSES.has(status)) {
        await this.repo.deleteById(sub.subscriptionId);
        return;
      }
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
