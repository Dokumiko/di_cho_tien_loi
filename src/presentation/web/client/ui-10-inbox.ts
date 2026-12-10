/**
 * UI-10 · Thông báo (N01–N03, UF-02).
 * - Lọc theo loại (EXPIRY | ASSIGNMENT | INVITATION) và trạng thái chưa đọc (unreadOnly).
 * - Đánh dấu đã đọc tại chỗ (N02, write-once readAt).
 * - Mở đích (N03) luôn kiểm quyền hiện tại ở server rồi mới tải I02/S02/A13 và điều hướng.
 * - Mở không tự đánh dấu đã đọc; 404 dọn nội dung cũ và tải lại inbox.
 * - Không có nút chạy nhắc hạn nội bộ INT-01.
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type InboxEntryDto,
  type NotificationTargetDto,
  type NotificationTypeDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder,
  type SemanticTone
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl
} from './dom-safe.js';
import { createIcon, type IconName } from './icons.js';
import { createPushCard } from './push-client.js';

export interface MountUi10Options {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly onOpenLot: (scopeId: string, lotId: string) => Promise<void> | void;
  readonly onOpenListItem: (scopeId: string, listId: string, itemId: string) => Promise<void> | void;
  readonly onOpenInvitation: () => Promise<void> | void;
}

function typeLabel(type: NotificationTypeDto): string {
  switch (type) {
    case 'EXPIRY':
      return 'Nhắc hạn';
    case 'ASSIGNMENT':
      return 'Phân công';
    case 'INVITATION':
      return 'Lời mời';
  }
}

function typeVisual(type: NotificationTypeDto): { readonly icon: IconName; readonly tone: SemanticTone } {
  switch (type) {
    case 'EXPIRY':
      return { icon: 'clock', tone: 'warn' };
    case 'ASSIGNMENT':
      return { icon: 'shopping-bag', tone: 'family' };
    case 'INVITATION':
      return { icon: 'mail', tone: 'info' };
  }
}

function formatInstant(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString('vi-VN', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function mountUi10Inbox(options: MountUi10Options): () => void {
  const { container, api } = options;
  let disposed = false;
  let typeFilter: '' | NotificationTypeDto = '';
  let unreadOnly = false;
  let page = 1;
  let loading = false;
  let busyId: string | null = null;
  let entries: InboxEntryDto[] = [];
  let total = 0;
  let notice: { readonly kind: 'info' | 'warn' | 'error' | 'success'; readonly message: string } | null =
    null;
  let loadError: string | null = null;
  // Created once: it keeps its own state across inbox re-renders.
  const pushCard = createPushCard(api);

  const render = (): void => {
    if (disposed) {
      return;
    }
    clearChildren(container);

    const root = createEl('div', { className: 'stack-lg' });

    const reloadBtn = createEl(
      'button',
      {
        className: 'btn btn-reload',
        attrs: { type: 'button', disabled: loading ? 'true' : undefined },
        on: {
          click: () => {
            void loadInbox();
          }
        }
      },
      createIcon('refresh', 'sm'),
      'Tải lại'
    );

    root.appendChild(
      createPageHeader({
        title: 'Thông báo',
        subtitle: 'Mở đúng đối tượng theo quyền hiện tại; mở thông báo không tự đánh dấu đã đọc.',
        actions: [reloadBtn],
        note: 'Không có nút chạy nhắc hạn.'
      })
    );

    if (notice) {
      root.appendChild(createBanner(notice.kind, notice.message));
    }
    root.appendChild(pushCard);

    const typeSelect = createEl(
      'select',
      {
        className: 'input',
        attrs: { id: 'inbox-type-filter', 'aria-label': 'Lọc theo loại thông báo' }
      },
      createEl('option', { attrs: { value: '' } }, 'Tất cả loại'),
      createEl('option', { attrs: { value: 'EXPIRY' } }, 'Nhắc hạn'),
      createEl('option', { attrs: { value: 'ASSIGNMENT' } }, 'Phân công'),
      createEl('option', { attrs: { value: 'INVITATION' } }, 'Lời mời')
    ) as HTMLSelectElement;
    typeSelect.value = typeFilter;
    typeSelect.addEventListener('change', () => {
      typeFilter = typeSelect.value as '' | NotificationTypeDto;
      page = 1;
      void loadInbox();
    });

    const unreadSelect = createEl(
      'select',
      {
        className: 'input',
        attrs: { id: 'inbox-unread-filter', 'aria-label': 'Lọc trạng thái đọc' }
      },
      createEl('option', { attrs: { value: 'all' } }, 'Tất cả'),
      createEl('option', { attrs: { value: 'unread' } }, 'Chỉ chưa đọc')
    ) as HTMLSelectElement;
    unreadSelect.value = unreadOnly ? 'unread' : 'all';
    unreadSelect.addEventListener('change', () => {
      unreadOnly = unreadSelect.value === 'unread';
      page = 1;
      void loadInbox();
    });

    const hasFilter = typeFilter !== '' || unreadOnly;

    root.appendChild(
      createCard({
        title: 'Bộ lọc hộp thư',
        headerRight: hasFilter
          ? createEl(
              'button',
              {
                className: 'btn btn--sm',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    typeFilter = '';
                    unreadOnly = false;
                    page = 1;
                    void loadInbox();
                  }
                }
              },
              createIcon('x', 'sm'),
              'Xóa bộ lọc'
            )
          : null,
        body: createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'inbox-type-filter' } }, 'Loại thông báo'),
            typeSelect
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'inbox-unread-filter' } }, 'Trạng thái đọc'),
            unreadSelect
          )
        )
      })
    );

    if (loading && entries.length === 0) {
      root.appendChild(createSkeletonPlaceholder('Đang tải hộp thư thông báo…', 4));
    } else if (loadError) {
      root.appendChild(
        createCard({
          body: [
            createBanner('error', loadError),
            createEl(
              'div',
              { className: 'actions' },
              createEl(
                'button',
                {
                  className: 'btn btn--primary',
                  attrs: { type: 'button' },
                  on: { click: () => void loadInbox() }
                },
                createIcon('refresh', 'sm'),
                'Thử tải lại'
              )
            )
          ]
        })
      );
    } else if (entries.length === 0) {
      root.appendChild(
        createEmptyState({
          icon: 'bell',
          title: hasFilter ? 'Không có thông báo phù hợp bộ lọc' : 'Chưa có thông báo nào',
          description: hasFilter
            ? 'Hãy thử đổi loại thông báo hoặc chuyển sang xem tất cả.'
            : 'Khi có thực phẩm sắp hết hạn, phân công đi chợ hoặc lời mời nhóm, thông báo sẽ hiển thị tại đây.',
          action: hasFilter
            ? createEl(
                'button',
                {
                  className: 'btn',
                  attrs: { type: 'button' },
                  on: {
                    click: () => {
                      typeFilter = '';
                      unreadOnly = false;
                      page = 1;
                      void loadInbox();
                    }
                  }
                },
                'Xóa bộ lọc'
              )
            : null
        })
      );
    } else {
      const unreadCount = entries.filter((e) => e.readAt === null).length;
      const listEl = createEl('div', { className: 'inbox-list' });

      for (const entry of entries) {
        const isBusy = busyId === entry.notificationId;
        const isUnread = entry.readAt === null;
        const { icon, tone } = typeVisual(entry.type);

        const itemEl = createEl(
          'article',
          { className: isUnread ? 'inbox-item inbox-item--unread' : 'inbox-item inbox-item--read' },
          createEl(
            'div',
            { className: 'inbox-item__main' },
            createEl(
              'div',
              { className: 'inbox-item__head' },
              isUnread
                ? createEl('span', { className: 'inbox-dot', attrs: { 'aria-hidden': 'true' } })
                : null,
              createBadge(typeLabel(entry.type), tone, icon),
              createBadge(isUnread ? 'Chưa đọc' : 'Đã đọc', isUnread ? 'culinary' : 'muted'),
              createEl('span', { className: 'inbox-item__time tabular' }, formatInstant(entry.createdAt))
            ),
            createEl('h3', { className: 'inbox-item__title' }, entry.title),
            createEl('p', { className: 'inbox-item__body' }, entry.body)
          ),
          createEl(
            'div',
            { className: 'actions inbox-item__actions' },
            createEl(
              'button',
              {
                className: 'btn btn--primary btn--sm',
                attrs: { type: 'button', disabled: isBusy ? 'true' : undefined },
                on: {
                  click: () => {
                    void handleOpen(entry);
                  }
                }
              },
              isBusy ? 'Đang mở…' : 'Mở'
            ),
            isUnread
              ? createEl(
                  'button',
                  {
                    className: 'btn btn--sm',
                    attrs: { type: 'button', disabled: isBusy ? 'true' : undefined },
                    on: {
                      click: () => {
                        void handleMarkRead(entry);
                      }
                    }
                  },
                  createIcon('check-circle', 'sm'),
                  'Đánh dấu đã đọc'
                )
              : null
          )
        );
        listEl.appendChild(itemEl);
      }

      root.appendChild(
        createCard({
          title: `Hộp thư (${entries.length} / ${total})`,
          headerRight:
            unreadCount > 0
              ? createBadge(`${unreadCount} chưa đọc`, 'culinary', 'bell')
              : createBadge('Đã đọc hết', 'ok', 'check-circle'),
          body: listEl,
          footer: createPaginationBar({
            page,
            pageSize: 20,
            total,
            disabled: loading,
            onPageChange: (nextPage) => {
              page = nextPage;
              void loadInbox();
            }
          })
        })
      );
    }

    container.appendChild(root);
  };

  const loadInbox = async (): Promise<void> => {
    loading = true;
    loadError = null;
    render();
    try {
      const result = await api.listInbox({
        type: typeFilter || undefined,
        unreadOnly: unreadOnly ? true : undefined,
        page,
        pageSize: 20
      });
      if (disposed) {
        return;
      }
      entries = [...result.items];
      total = result.total;
    } catch (error) {
      if (disposed) {
        return;
      }
      entries = [];
      total = 0;
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        loadError = error.message;
      } else {
        loadError = 'Không thể tải hộp thư thông báo.';
      }
    } finally {
      loading = false;
      render();
    }
  };

  const handleMarkRead = async (entry: InboxEntryDto): Promise<void> => {
    if (busyId) {
      return;
    }
    busyId = entry.notificationId;
    notice = null;
    render();
    try {
      const result = await api.markNotificationRead(entry.notificationId, {
        skipGlobalAuthHooks: true
      });
      if (disposed) {
        return;
      }
      if (unreadOnly) {
        entries = entries.filter((item) => item.notificationId !== entry.notificationId);
        total = Math.max(0, total - 1);
      } else {
        entries = entries.map((item) =>
          item.notificationId === entry.notificationId
            ? { ...item, readAt: result.readAt }
            : item
        );
      }
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError && error.status === 404) {
        entries = [];
        notice = {
          kind: 'warn',
          message: 'Thông báo không còn hiệu lực hoặc bạn không còn quyền truy cập.'
        };
        busyId = null;
        await loadInbox();
        return;
      }
      if (error instanceof ApiHttpError && error.status === 401) {
        notice = { kind: 'error', message: error.message };
      } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        notice = { kind: 'error', message: error.message };
      } else {
        notice = { kind: 'error', message: 'Không thể đánh dấu đã đọc.' };
      }
    } finally {
      busyId = null;
      render();
    }
  };

  const verifyAndNavigateTarget = async (target: NotificationTargetDto): Promise<void> => {
    if (target.kind === 'LOT') {
      if (!target.scopeId) {
        throw new Error('Missing scopeId for LOT target');
      }
      await api.getLot(target.scopeId, target.objectId, { skipGlobalAuthHooks: true });
      await options.onOpenLot(target.scopeId, target.objectId);
      return;
    }

    if (target.kind === 'ITEM') {
      if (!target.scopeId || !target.listId) {
        throw new Error('Missing scopeId/listId for ITEM target');
      }
      await api.getShoppingList(
        target.scopeId,
        target.listId,
        {},
        { skipGlobalAuthHooks: true }
      );
      await options.onOpenListItem(target.scopeId, target.listId, target.objectId);
      return;
    }

    await api.listMyInvitations({ page: 1, pageSize: 20 });
    await options.onOpenInvitation();
  };

  const handleOpen = async (entry: InboxEntryDto): Promise<void> => {
    if (busyId) {
      return;
    }
    busyId = entry.notificationId;
    notice = null;
    render();
    try {
      const target = await api.openNotification(entry.notificationId, {
        skipGlobalAuthHooks: true
      });
      if (disposed) {
        return;
      }
      await verifyAndNavigateTarget(target);
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError && error.status === 404) {
        entries = [];
        notice = {
          kind: 'warn',
          message: 'Thông báo hoặc đối tượng đích không còn tồn tại hoặc bạn không còn quyền truy cập.'
        };
        busyId = null;
        await loadInbox();
        return;
      }
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        notice = { kind: 'error', message: error.message };
      } else {
        notice = { kind: 'error', message: 'Không thể mở đối tượng thông báo.' };
      }
    } finally {
      busyId = null;
      render();
    }
  };

  void loadInbox();

  return () => {
    disposed = true;
  };
}
