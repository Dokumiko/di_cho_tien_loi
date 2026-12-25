/**
 * UI-10 · Thông báo (N01–N03; mockup-v4 notifications.html; AC-08b, AC-12).
 * - Danh sách gọn gom theo ngày (giờ Việt Nam); dòng chưa đọc có chấm.
 * - Nhắc hạn có nút "Dọn tủ ngay": kiểm quyền (N03) rồi mở chế độ dọn tủ của đúng nhóm trong thông báo.
 *   Chỉ nhắc hạn mới nhất chưa đọc là nút chính, còn lại là nút viền (một nút chính mỗi màn).
 * - Chạm dòng khác: N03 kiểm quyền hiện tại rồi mới mở đích. Mở không tự đánh dấu đã đọc;
 *   "Đọc hết" đánh dấu đọc (N02) các thông báo chưa đọc đang hiện.
 * - Chỉ có câu đời thường, không lời máy chủ, không mã nội bộ, không ngày ISO.
 */

import {
  ApiHttpError,
  type ApiClient,
  type InboxEntryDto,
  type NotificationTargetDto,
  type NotificationTypeDto
} from './api-client.js';
import { clearChildren, createEl } from './dom-safe.js';
import { vnBusinessDate } from './home-today.js';
import { createButton, createChipRow, createDot, createList, createListRow, phrases } from './ui-kit.js';
import { formatDdMm } from './ui-09-stock-change.js';

export interface MountUi10Options {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly onOpenLot: (scopeId: string, lotId: string) => Promise<void> | void;
  readonly onOpenListItem: (scopeId: string, listId: string, itemId: string) => Promise<void> | void;
  readonly onOpenInvitation: () => Promise<void> | void;
  /** "Dọn tủ ngay": đổi sang nhóm của thông báo rồi mở chế độ dọn tủ; lỗi thì ném ra. */
  readonly onOpenClean: (scopeId: string) => Promise<void> | void;
  /** Tên nhóm theo mã nhóm (để ghi nhắc hạn thuộc nhóm nào); không biết thì trả null. */
  readonly scopeName?: (scopeId: string) => string | null;
  /** Số chưa đọc vừa đổi ("Đọc hết") — thanh đầu cập nhật chuông. */
  readonly onUnreadChanged?: () => void;
  /** Phiên hết hạn (401) ở lệnh gọi bỏ qua móc xác thực chung. */
  readonly onUnauthorized?: () => void;
  /** Giờ hiện tại (test); mặc định đồng hồ máy. */
  readonly now?: () => Date;
}

const PAGE_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const GONE_TEXT = 'Thông báo này không còn mở được: món hoặc danh sách đã thay đổi, hoặc bạn không còn ở nhóm đó.';

type Filter = 'ALL' | 'UNREAD' | NotificationTypeDto;

const FILTERS: readonly { readonly id: Filter; readonly label: string }[] = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'UNREAD', label: 'Chưa đọc' },
  { id: 'EXPIRY', label: 'Nhắc hạn' },
  { id: 'ASSIGNMENT', label: 'Đi chợ' },
  { id: 'INVITATION', label: 'Lời mời' }
];

const TYPE_WORD: Readonly<Record<NotificationTypeDto, string>> = {
  EXPIRY: 'nhắc hạn',
  ASSIGNMENT: 'đi chợ',
  INVITATION: 'lời mời'
};

/** "09:05" theo giờ Việt Nam. */
function vnTime(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? new Date(ms + VN_OFFSET_MS).toISOString().slice(11, 16) : '';
}

export interface InboxDayGroup {
  readonly label: string;
  readonly entries: readonly InboxEntryDto[];
}

/** Gom thông báo theo ngày (giờ Việt Nam), giữ thứ tự máy chủ trả: "Hôm nay", "Hôm qua", rồi "dd/mm". */
export function groupInboxByDay(entries: readonly InboxEntryDto[], now: Date): InboxDayGroup[] {
  const today = vnBusinessDate(now);
  const yesterday = vnBusinessDate(new Date(now.getTime() - DAY_MS));
  const groups: { label: string; entries: InboxEntryDto[] }[] = [];
  for (const entry of entries) {
    const ms = Date.parse(entry.createdAt);
    const day = Number.isFinite(ms) ? vnBusinessDate(new Date(ms)) : today;
    const label = day === today ? 'Hôm nay' : day === yesterday ? 'Hôm qua' : formatDdMm(day, today);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}

export function mountUi10Inbox(options: MountUi10Options): () => void {
  const { container, api } = options;
  const now = options.now ?? (() => new Date());
  let disposed = false;
  let filter: Filter = 'ALL';
  let entries: InboxEntryDto[] = [];
  let total = 0;
  let page = 1;
  let loading = true;
  let busy = false;
  let loadFailed = false;
  let error: string | null = null;
  // Lần tải mới nhất; kết quả của lần tải cũ (đổi chip nhanh) bị bỏ.
  let seq = 0;

  const render = (): void => {
    if (disposed) return;
    clearChildren(container);
    const unread = entries.filter((e) => e.readAt === null);
    const root = createEl('div', { className: 'inbox' });

    root.appendChild(
      createEl(
        'div',
        { className: 'inbox__bar' },
        createChipRow(
          FILTERS.map((f) => ({
            label: f.label,
            current: f.id === filter,
            onSelect: () => {
              if (f.id === filter) return;
              filter = f.id;
              void load(1);
            }
          })),
          'Lọc thông báo'
        ),
        unread.length > 0
          ? createButton('Đọc hết', { kind: 'text', small: true, onClick: () => void markAllRead() })
          : null
      )
    );
    if (error) root.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, error));

    if (loading && entries.length === 0) {
      root.appendChild(createEl('p', { className: 'hint', attrs: { role: 'status' } }, 'Đang tải thông báo…'));
    } else if (loadFailed) {
      root.appendChild(
        createButton('Thử tải lại', { kind: 'secondary', block: true, onClick: () => void load(1) })
      );
    } else if (entries.length === 0) {
      root.appendChild(
        createEl(
          'p',
          { className: 'note' },
          filter === 'ALL'
            ? 'Chưa có thông báo. Khi có đồ sắp hết hạn, món được giao đi chợ hoặc lời mời vào nhóm, thông báo sẽ hiện ở đây.'
            : 'Không có thông báo nào ở mục này.'
        )
      );
    } else {
      // Nút chính: nhắc hạn mới nhất chưa đọc (danh sách máy chủ trả mới nhất trước).
      const primaryId = entries.find((e) => e.type === 'EXPIRY' && e.readAt === null)?.notificationId ?? null;
      for (const group of groupInboxByDay(entries, now())) {
        root.appendChild(
          createEl(
            'section',
            { className: 'sec' },
            createEl('h2', {}, group.label),
            createList(group.entries.map((e) => renderEntry(e, e.notificationId === primaryId)))
          )
        );
      }
      if (entries.length < total) {
        root.appendChild(
          createButton(loading ? 'Đang tải…' : 'Xem thêm', {
            kind: 'text',
            block: true,
            onClick: () => void load(page + 1)
          })
        );
      }
    }

    root.appendChild(
      createEl(
        'p',
        { className: 'note' },
        'Trên điện thoại, nhắc hạn còn hiện ở khay thông báo của máy. Chạm vào đó sẽ mở màn này. Bật hoặc tắt ở Tài khoản.'
      )
    );
    container.appendChild(root);
  };

  const renderEntry = (entry: InboxEntryDto, primary: boolean): HTMLLIElement => {
    const unread = entry.readAt === null;
    const time = vnTime(entry.createdAt);
    if (entry.type === 'EXPIRY') {
      // Không hiện thân thông báo của máy chủ (có "lô", "kho", ngày ISO — AC-12); tiêu đề đã đủ tên món và hạn.
      const group = entry.target.scopeId ? options.scopeName?.(entry.target.scopeId) : null;
      return createEl(
        'li',
        { className: unread ? 'noti noti--new' : 'noti' },
        createEl('p', { className: 'noti__time' }, `${time}, nhắc hạn${group ? `, ${group}` : ''}${unread ? ', chưa đọc' : ''}`),
        createEl('p', { className: 'noti__title' }, ...phrases(entry.title)),
        createButton('Dọn tủ ngay', {
          kind: primary ? 'primary' : 'secondary',
          block: true,
          onClick: () => void openClean(entry)
        })
      );
    }
    return createListRow({
      title: entry.title,
      meta: `${unread ? 'Chưa đọc. ' : ''}${time}, ${TYPE_WORD[entry.type]}${entry.body ? `. ${entry.body}` : ''}`,
      lead: unread ? createDot('later') : undefined,
      onClick: () => void openEntry(entry)
    });
  };

  const load = async (nextPage: number): Promise<void> => {
    const mine = ++seq;
    loading = true;
    error = null;
    if (nextPage === 1) entries = [];
    render();
    try {
      const result = await api.listInbox({
        type: filter === 'ALL' || filter === 'UNREAD' ? undefined : filter,
        unreadOnly: filter === 'UNREAD' ? true : undefined,
        page: nextPage,
        pageSize: PAGE_SIZE
      });
      if (disposed || mine !== seq) return;
      entries = nextPage === 1 ? [...result.items] : [...entries, ...result.items];
      total = result.total;
      page = nextPage;
      loadFailed = false;
    } catch {
      if (disposed || mine !== seq) return;
      loadFailed = entries.length === 0;
      error = 'Chưa tải được thông báo. Kiểm tra mạng rồi thử lại.';
    } finally {
      if (mine === seq) {
        loading = false;
        render();
      }
    }
  };

  const markAllRead = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    error = null;
    for (const entry of entries.filter((e) => e.readAt === null)) {
      try {
        const result = await api.markNotificationRead(entry.notificationId, { skipGlobalAuthHooks: true });
        entries = entries.map((e) => (e.notificationId === entry.notificationId ? { ...e, readAt: result.readAt } : e));
      } catch (err) {
        // 404: thông báo không còn (đã mất quyền) — bỏ qua, lần tải sau sẽ mất khỏi danh sách.
        if (!(err instanceof ApiHttpError && err.status === 404)) {
          error = 'Chưa đánh dấu đọc được hết. Thử lại sau.';
          break;
        }
      }
    }
    busy = false;
    if (disposed) return;
    options.onUnreadChanged?.();
    if (filter === 'UNREAD' && !error) {
      void load(1);
      return;
    }
    render();
  };

  /** Lỗi khi mở: 401 → đăng nhập lại; 403/404 = đích không còn hoặc đã mất quyền → tải lại danh sách. */
  const handleOpenError = (err: unknown, fallback: string): void => {
    if (err instanceof ApiHttpError && err.status === 401) {
      options.onUnauthorized?.();
      return;
    }
    if (err instanceof ApiHttpError && (err.status === 404 || err.status === 403)) {
      void load(1).then(() => {
        error ??= GONE_TEXT;
        render();
      });
      return;
    }
    error = fallback;
    render();
  };

  const openClean = async (entry: InboxEntryDto): Promise<void> => {
    if (busy) return;
    busy = true;
    error = null;
    try {
      const target = await api.openNotification(entry.notificationId, { skipGlobalAuthHooks: true });
      if (disposed) return;
      if (!target.scopeId) throw new Error('Thiếu nhóm của nhắc hạn');
      await options.onOpenClean(target.scopeId);
    } catch (err) {
      if (!disposed) handleOpenError(err, 'Chưa mở được tủ của nhóm này. Thử lại sau ít phút.');
    } finally {
      busy = false;
    }
  };

  const verifyAndOpen = async (target: NotificationTargetDto): Promise<void> => {
    if (target.kind === 'LOT') {
      if (!target.scopeId) throw new Error('Thiếu nhóm của món');
      await api.getLot(target.scopeId, target.objectId, { skipGlobalAuthHooks: true });
      await options.onOpenLot(target.scopeId, target.objectId);
      return;
    }
    if (target.kind === 'ITEM') {
      if (!target.scopeId || !target.listId) throw new Error('Thiếu danh sách của món');
      await api.getShoppingList(target.scopeId, target.listId, {}, { skipGlobalAuthHooks: true });
      await options.onOpenListItem(target.scopeId, target.listId, target.objectId);
      return;
    }
    await api.listMyInvitations({ page: 1, pageSize: 20 });
    await options.onOpenInvitation();
  };

  const openEntry = async (entry: InboxEntryDto): Promise<void> => {
    if (busy) return;
    busy = true;
    error = null;
    try {
      const target = await api.openNotification(entry.notificationId, { skipGlobalAuthHooks: true });
      if (disposed) return;
      await verifyAndOpen(target);
    } catch (err) {
      if (!disposed) handleOpenError(err, 'Chưa mở được thông báo. Thử lại sau ít phút.');
    } finally {
      busy = false;
    }
  };

  void load(1);

  return () => {
    disposed = true;
  };
}
