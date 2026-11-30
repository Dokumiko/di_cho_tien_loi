import type { NotificationTargetKind } from './access.js';
import type { Id, Instant, PageQuery } from './common.js';
import type { TxContext } from './tx.js';

/**
 * Inbox & Notification contracts for N01–N03 (TKCT-BT-1.0, API/stock.md #n01–#n03, TV2 §6.2–6.3).
 */

export type NotificationType = 'EXPIRY' | 'ASSIGNMENT' | 'INVITATION';

export interface NotificationTarget {
  readonly kind: NotificationTargetKind;
  readonly objectId: Id;
  readonly scopeId: Id | null;
  readonly listId: Id | null;
}

export interface InboxEntry {
  readonly notificationId: Id;
  readonly type: NotificationType;
  readonly title: string;
  readonly body: string;
  readonly createdAt: Instant;
  readonly readAt: Instant | null;
  readonly target: NotificationTarget;
}

export interface ReadResult {
  readonly notificationId: Id;
  readonly readAt: Instant;
}

export interface InboxFilter {
  readonly type?: NotificationType;
  readonly unreadOnly?: boolean;
  readonly page: PageQuery;
}

export interface AuthorizedInboxPageResult {
  readonly items: readonly InboxEntry[];
  readonly total: number;
}

export interface NotificationRepository {
  listAuthorizedPage(
    accountId: Id,
    filter: InboxFilter,
    tx?: TxContext
  ): Promise<AuthorizedInboxPageResult>;

  markReadWriteOnce(
    notificationId: Id,
    accountId: Id,
    readAt: Date,
    tx: TxContext
  ): Promise<ReadResult | null>;
}
