import type { IAccessGuard } from '../../contracts/access.js';
import type { Caller, Clock, Id, Page } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  InboxEntry,
  InboxFilter,
  NotificationRepository,
  NotificationTarget,
  ReadResult
} from '../../contracts/inbox.js';
import type { TransactionManager } from '../../contracts/tx.js';

/**
 * InboxService (control) for UC-07 A8, UC-04 A1/A2, UC-05 A5, INT-01
 * (TKCT-BT-1.0, SQ-07a, API/stock.md #n01–#n03).
 *
 * - N01 `listInbox`: filters by current target authorization BEFORE counting total & paginating.
 * - N02 `markNotificationRead`: verifies recipient + current target access, writes `read_at`
 *   write-once without touching inventory lots or versions.
 * - N03 `openNotification`: verifies recipient + current target access, returns `NotificationTarget`
 *   without marking the notification read.
 */

const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';

export class InboxService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly notificationRepo: NotificationRepository,
    private readonly accessGuard: IAccessGuard,
    private readonly clock: Clock
  ) {}

  async listInbox(caller: Caller, filter: InboxFilter): Promise<Page<InboxEntry>> {
    await this.accessGuard.verifyActiveUser(caller);

    const { items, total } = await this.notificationRepo.listAuthorizedPage(
      caller.accountId,
      filter
    );

    return {
      items: [...items],
      page: filter.page.page,
      pageSize: filter.page.pageSize,
      total,
      capturedAt: this.clock.nowInstant()
    };
  }

  async markNotificationRead(caller: Caller, notificationId: Id): Promise<ReadResult> {
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorizeNotification(caller, { notificationId }, tx);

      const result = await this.notificationRepo.markReadWriteOnce(
        notificationId,
        caller.accountId,
        this.clock.now(),
        tx
      );
      if (!result) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      return result;
    });
  }

  async openNotification(caller: Caller, notificationId: Id): Promise<NotificationTarget> {
    return this.accessGuard.resolveAuthorizedNotificationTarget(caller, notificationId);
  }
}
