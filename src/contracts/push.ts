import type { Id } from './common.js';

/**
 * Web Push (PWA) contracts. A subscription is what the browser's PushManager returns;
 * the server only stores it and later POSTs encrypted messages to `endpoint`.
 */

export const MAX_SUBSCRIPTIONS_PER_ACCOUNT = 10;

export interface PushSubscriptionInput {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export interface StoredPushSubscription extends PushSubscriptionInput {
  readonly subscriptionId: Id;
  readonly accountId: Id;
}

export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** Same-origin hash route the notification opens, e.g. `#/notifications`. */
  readonly url: string;
  /** Same tag replaces an older notification instead of stacking (daily expiry digest, retry run, or one lot). */
  readonly tag?: string;
}

export interface PushSubscriptionStore {
  /** Upsert by endpoint: a browser re-subscribing under another account is re-bound to it. */
  save(accountId: Id, subscription: PushSubscriptionInput): Promise<void>;
  remove(accountId: Id, endpoint: string): Promise<void>;
}

export interface PushSubscriptionRepository extends PushSubscriptionStore {
  listByAccounts(accountIds: readonly Id[]): Promise<readonly StoredPushSubscription[]>;
  markSuccess(subscriptionId: Id): Promise<void>;
  deleteById(subscriptionId: Id): Promise<void>;
}

/**
 * Best-effort delivery to every stored subscription of the given accounts.
 * Must never throw: the inbox notification is the source of truth, push is a courtesy copy.
 */
export interface PushNotifier {
  notifyAccounts(accountIds: readonly Id[], message: PushMessage): Promise<void>;
}
