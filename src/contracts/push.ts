import type { Id } from './common.js';

/**
 * Web Push (PWA) contracts. A subscription is what the browser's PushManager returns;
 * the server only stores it and later POSTs encrypted messages to `endpoint`.
 */

export interface PushSubscriptionInput {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** Same-origin hash route the notification opens, e.g. `#/inbox`. */
  readonly url: string;
  /** Same tag replaces an older notification instead of stacking (daily expiry digest, or one lot). */
  readonly tag?: string;
}

export interface PushSubscriptionStore {
  /** Upsert by endpoint: a browser re-subscribing under another account is re-bound to it. */
  save(accountId: Id, subscription: PushSubscriptionInput): Promise<void>;
  remove(accountId: Id, endpoint: string): Promise<void>;
}

/**
 * Best-effort delivery to every stored subscription of the given accounts.
 * Must never throw: the inbox notification is the source of truth, push is a courtesy copy.
 */
export interface PushNotifier {
  notifyAccounts(accountIds: readonly Id[], message: PushMessage): Promise<void>;
}
