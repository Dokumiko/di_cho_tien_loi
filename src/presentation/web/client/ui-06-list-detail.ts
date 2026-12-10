/**
 * UI-06 · Chi tiết danh sách mua sắm (UC-05: S02, S04–S10, S00 [BT-R03], I10; mở UI-07 cho S11).
 * - Polling S02 mỗi UI_LIST_POLL_INTERVAL_MS = 2000 ms khi tab hiển thị, chỉ 1 request bay.
 * - Dừng khi ẩn tab (visibilitychange) hoặc nhận 401/403/404.
 * - Không ghi đè form đang sửa; hiện banner cảnh báo xung đột khi có version mới.
 * - Nhóm mặt hàng Chưa mua theo danh mục, phần Đã mua liên kết mở lô kho / xem chứng từ I10.
 * - Hộp chia sẻ / chuyển phạm vi gọi S00 xem trước phần tách nguồn trước khi xác nhận S09.
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CatalogOptionDto,
  type ListStatusDto,
  type MemberViewDto,
  type PeriodTypeDto,
  type ScopeChangePreviewDto,
  type ScopeOptionDto,
  type ShoppingItemViewDto,
  type ShoppingListViewDto
} from './api-client.js';
import {
  DEFAULT_UI_LIST_POLL_INTERVAL_MS,
  getClientRuntimeConfig
} from './client-config.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createMeterBar,
  createPageHeader,
  createSkeletonPlaceholder,
  type SemanticTone,
  pickCategoryIcon,
  formatQtyWithUnit,
  formatDateTime,
  createMobileMoreToggle
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  openConfirmDialog,
  openModalDialog
} from './dom-safe.js';
import { createIcon } from './icons.js';
import {
  formatPeriodRange,
  listStatusLabel,
  periodTypeLabel,
  validatePositiveDecimalInput,
  validateShoppingPeriod
} from './ui-05-lists.js';
import { openUi07PurchaseDialog } from './ui-07-purchase-dialog.js';

export const UI_LIST_POLL_INTERVAL_MS = DEFAULT_UI_LIST_POLL_INTERVAL_MS;

export interface ShoppingListPollerOptions {
  readonly intervalMs?: number;
  readonly fetchList: () => Promise<ShoppingListViewDto>;
  readonly isHidden?: () => boolean;
  readonly isFormDirty?: () => boolean;
  readonly getCurrentVersion?: () => number | null;
  readonly onData: (list: ShoppingListViewDto) => void;
  readonly onConflictDuringEdit: (incoming: ShoppingListViewDto) => void;
  readonly onStale: (error: Error) => void;
  readonly onStoppedByAuth: (status: 401 | 403 | 404, error: ApiHttpError) => void;
}

/**
 * Deterministic, testable poller for UI-06 (Q6/Q7: 2000ms, 1 in-flight, stops on hidden or 401/403/404).
 */
export class ShoppingListPoller {
  private timerId: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private stopped = false;
  private readonly intervalMs: number;

  constructor(private readonly options: ShoppingListPollerOptions) {
    this.intervalMs = options.intervalMs ?? getClientRuntimeConfig().uiListPollIntervalMs;
  }

  get isRunning(): boolean {
    return !this.stopped && this.timerId !== null;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  get isInFlight(): boolean {
    return this.inFlight;
  }

  start(): void {
    if (this.stopped || this.timerId !== null) {
      return;
    }
    this.timerId = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
  }

  pause(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  stop(): void {
    this.stopped = true;
    this.pause();
  }

  async tick(): Promise<void> {
    if (this.stopped || this.inFlight) {
      return;
    }
    if (this.options.isHidden?.()) {
      return;
    }
    this.inFlight = true;
    try {
      const latest = await this.options.fetchList();
      if (this.stopped) {
        return;
      }
      const currentVer = this.options.getCurrentVersion?.() ?? null;
      if (this.options.isFormDirty?.()) {
        if (currentVer !== null && latest.version !== currentVer) {
          this.options.onConflictDuringEdit(latest);
        }
        return;
      }
      this.options.onData(latest);
    } catch (error) {
      if (this.stopped) {
        return;
      }
      if (
        error instanceof ApiHttpError &&
        (error.status === 401 || error.status === 403 || error.status === 404)
      ) {
        this.stop();
        this.options.onStoppedByAuth(error.status, error);
        return;
      }
      if (error instanceof Error) {
        this.options.onStale(error);
      }
    } finally {
      this.inFlight = false;
    }
  }
}

function listStatusTone(status: ListStatusDto): SemanticTone {
  switch (status) {
    case 'DRAFT':
      return 'info';
    case 'SHOPPING':
      return 'warn';
    case 'COMPLETED':
      return 'ok';
  }
}

export interface Ui06ListDetailOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly isGroupScope: boolean;
  readonly availableScopes: readonly ScopeOptionDto[];
  readonly listId: string;
  readonly pollIntervalMs?: number;
  readonly onBackToLists: () => void;
  readonly onOpenLot: (lotId: string) => void;
  readonly onScopeChanged: (newScopeId: string) => void;
}

export function mountUi06ListDetail(options: Ui06ListDetailOptions): () => void {
  const {
    container,
    api,
    scopeId,
    scopeLabel,
    isGroupScope,
    availableScopes,
    listId,
    pollIntervalMs = getClientRuntimeConfig().uiListPollIntervalMs,
    onBackToLists,
    onOpenLot,
    onScopeChanged
  } = options;

  let disposed = false;
  let loading = true;
  let loadError: string | null = null;
  let staleWarning = false;
  let conflictList: ShoppingListViewDto | null = null;
  let list: ShoppingListViewDto | null = null;
  let banner: { readonly kind: 'info' | 'success' | 'warn' | 'error'; readonly message: string } | null =
    null;

  let foods: readonly CatalogOptionDto[] = [];
  let categories: readonly CatalogOptionDto[] = [];
  let conversions: readonly CatalogOptionDto[] = [];
  let members: readonly MemberViewDto[] = [];
  const lastPurchaseChangeByLot = new Map<string, string>();

  // Dirty form tracking so polling never overwrites active forms
  let editingListMeta = false;
  let metaName = '';
  let metaPeriodType: PeriodTypeDto = 'DAY';
  let metaStartDate = '';
  let metaEndDate = '';

  let addingItem = false;
  let addFoodId = '';
  let addEnteredName = '';
  let addCategoryOverrideId = '';
  let addQuantity = '';
  let addConversionId = '';

  let editingItemId: string | null = null;
  let editFoodId = '';
  let editEnteredName = '';
  let editCategoryOverrideId = '';
  let editQuantity = '';
  let editConversionId = '';

  let activeDialogClose: (() => void) | null = null;

  // Dòng/khối đang mở "⋯" trên điện thoại; giữ qua các lần vẽ lại khi đồng bộ.
  const openMobileMenus = new Set<string>();
  const mobileToggle = (key: string, label: string, ariaLabel: string): HTMLButtonElement =>
    createMobileMoreToggle(label, ariaLabel, openMobileMenus.has(key), (open) => {
      if (open) {
        openMobileMenus.add(key);
      } else {
        openMobileMenus.delete(key);
      }
    });
  const collapsibleClass = (key: string): string =>
    openMobileMenus.has(key) ? 'mobile-collapsible is-open' : 'mobile-collapsible';

  const handleHideList = (triggerEl: HTMLElement): void => {
    if (!list) {
      return;
    }
    const current = list;
    openConfirmDialog({
      title: `Ẩn danh sách “${current.name}”?`,
      message: 'Danh sách sẽ được ẩn khỏi danh mục làm việc; lịch sử mua và lô kho đã nhập vẫn được giữ.',
      confirmLabel: 'Xác nhận ẩn',
      danger: true,
      triggerEl,
      onConfirm: async () => {
        try {
          await api.hideShoppingList(scopeId, current.listId, {
            expectedListVersion: current.version,
            confirmed: true
          });
          onBackToLists();
        } catch (error) {
          if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
            banner = { kind: 'error', message: error.message };
            render();
            if (error instanceof ApiHttpError && error.status === 409) {
              void loadListOnce();
            }
          }
        }
      }
    });
  };

  const isAnyFormOpen = (): boolean =>
    editingListMeta || addingItem || editingItemId !== null;

  const categoryLabel = (categoryId: string): string =>
    categories.find((c) => c.id === categoryId)?.label ?? 'Khác';

  const conversionLabel = (convId: string): string =>
    conversions.find((c) => c.id === convId)?.label ?? '';

  const memberName = (accountId: string | null): string => {
    if (!accountId) {
      return 'Chưa phân công';
    }
    return members.find((m) => m.accountId === accountId)?.displayName ?? accountId.slice(0, 8);
  };

  const loadAuxData = async (): Promise<void> => {
    try {
      const [foodPage, catPage, convPage] = await Promise.all([
        api.lookupActiveOptions({ kind: 'FOOD', pageSize: 100 }),
        api.lookupActiveOptions({ kind: 'CATEGORY', pageSize: 100 }),
        api.lookupActiveOptions({ kind: 'CONVERSION', pageSize: 100 })
      ]);
      if (disposed) {
        return;
      }
      foods = foodPage.items;
      categories = catPage.items;
      conversions = convPage.items;
      if (!addConversionId && conversions[0]) {
        addConversionId = conversions[0].id;
      }
      if (isGroupScope) {
        try {
          const memberPage = await api.listGroupMembers(scopeId, { pageSize: 100 });
          if (!disposed) {
            members = memberPage.items.filter((m) => m.membershipStatus === 'ACTIVE');
          }
        } catch {
          // Ignore member lookup failure; server enforces S10
        }
      }
      render();
    } catch {
      // Non-fatal
    }
  };

  const loadListOnce = async (): Promise<void> => {
    loading = true;
    loadError = null;
    render();
    try {
      const loaded = await api.getShoppingList(scopeId, listId);
      if (disposed) {
        return;
      }
      list = loaded;
      staleWarning = false;
      conflictList = null;
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        loadError = error.message;
      } else {
        loadError = 'Không tải được chi tiết danh sách.';
      }
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  };

  const poller = new ShoppingListPoller({
    intervalMs: pollIntervalMs,
    fetchList: () => api.getShoppingList(scopeId, listId),
    isHidden: () => typeof document !== 'undefined' && document.hidden,
    isFormDirty: isAnyFormOpen,
    getCurrentVersion: () => list?.version ?? null,
    onData: (latest) => {
      if (disposed) {
        return;
      }
      staleWarning = false;
      if (!list || list.version !== latest.version || list.capturedAt !== latest.capturedAt) {
        list = latest;
        render();
      }
    },
    onConflictDuringEdit: (incoming) => {
      if (disposed) {
        return;
      }
      conflictList = incoming;
      staleWarning = false;
      render();
    },
    onStale: () => {
      if (disposed) {
        return;
      }
      if (!staleWarning) {
        staleWarning = true;
        render();
      }
    },
    onStoppedByAuth: () => {
      // Global auth hooks handle 401/403/404 (UF-05); poller already stopped
    }
  });

  const onVisibilityChange = (): void => {
    if (typeof document === 'undefined' || disposed) {
      return;
    }
    if (document.hidden) {
      poller.pause();
    } else if (!poller.isStopped) {
      poller.start();
      void poller.tick();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const openScopeChangeDialog = (triggerEl: HTMLElement): void => {
    if (!list) {
      return;
    }
    const otherScopes = availableScopes.filter((s) => s.scopeId !== scopeId);
    if (otherScopes.length === 0) {
      banner = { kind: 'info', message: 'Bạn chưa có phạm vi đích khác để chuyển danh sách.' };
      render();
      return;
    }

    const modal = openModalDialog({
      title: 'Chia sẻ / chuyển phạm vi danh sách',
      triggerEl
    });
    activeDialogClose = () => modal.close(false);

    let targetScopeId = otherScopes[0]!.scopeId;
    let preview: ScopeChangePreviewDto | null = null;
    let confirmDetach = false;
    let busy = false;
    let modalError: string | null = null;

    const loadPreview = async (): Promise<void> => {
      if (!list) {
        return;
      }
      busy = true;
      modalError = null;
      preview = null;
      confirmDetach = false;
      renderModal();
      try {
        preview = await api.previewShoppingListScopeChange(scopeId, list.listId, {
          targetScopeId
        });
      } catch (error) {
        if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
          modalError = error.message;
        }
      } finally {
        busy = false;
        renderModal();
      }
    };

    const handleConfirmMove = async (): Promise<void> => {
      if (!list || !preview || busy) {
        return;
      }
      busy = true;
      modal.setBusy(true);
      modalError = null;
      renderModal();
      try {
        const moved = await api.changeShoppingListScope(scopeId, list.listId, {
          expectedListVersion: preview.version,
          targetScopeId,
          confirmDetachPlanSources: preview.detachItems.length > 0 ? confirmDetach : false
        });
        poller.stop();
        modal.close(false);
        onScopeChanged(moved.scopeId);
      } catch (error) {
        if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
          modalError = error.message;
        }
      } finally {
        busy = false;
        modal.setBusy(false);
        renderModal();
      }
    };

    const renderModal = (): void => {
      clearChildren(modal.body);
      const select = createEl(
        'select',
        {
          id: 'ui06-target-scope',
          className: 'input',
          attrs: { disabled: busy },
          on: {
            change: (e) => {
              targetScopeId = (e.target as HTMLSelectElement).value;
              void loadPreview();
            }
          }
        },
        ...otherScopes.map((s) =>
          createEl('option', { attrs: { value: s.scopeId, selected: s.scopeId === targetScopeId } }, s.label)
        )
      );

      modal.body.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui06-target-scope' } }, 'Phạm vi đích'),
          select
        )
      );

      if (modalError) {
        modal.body.appendChild(createBanner('error', modalError));
      }

      if (busy && !preview) {
        modal.body.appendChild(
          createSkeletonPlaceholder('Đang kiểm tra tác động chuyển phạm vi (S00)…', 2)
        );
      } else if (preview) {
        if (preview.detachItems.length > 0) {
          const ul = createEl('ul', { className: 'detach-list' });
          for (const d of preview.detachItems) {
            ul.appendChild(
              createEl(
                'li',
                {},
                createEl('strong', {}, d.enteredName),
                ` · ${formatQtyWithUnit(d.quantity)}`
              )
            );
          }
          modal.body.appendChild(
            createEl(
              'div',
              { className: 'diff-box' },
              createEl(
                'div',
                { className: 'card__head' },
                createEl('strong', {}, `Các dòng sẽ tách liên kết kế hoạch (${preview.detachItems.length})`),
                createBadge(`Phiên bản v${preview.version}`, 'warn')
              ),
              createEl('p', {}, 'Dữ liệu mặt hàng vẫn giữ nguyên trên danh sách nhưng không còn gắn với kế hoạch cũ:'),
              ul
            )
          );
          const cb = createEl('input', {
            id: 'ui06-confirm-detach',
            attrs: { type: 'checkbox', checked: confirmDetach, disabled: busy },
            on: {
              change: (e) => {
                confirmDetach = (e.target as HTMLInputElement).checked;
                renderModal();
              }
            }
          });
          modal.body.appendChild(
            createEl(
              'label',
              { className: 'checkbox-row', attrs: { for: 'ui06-confirm-detach' } },
              cb,
              createEl('span', {}, 'Tôi xác nhận tách liên kết kế hoạch của các dòng trên.')
            )
          );
        } else {
          modal.body.appendChild(
            createEl('p', { className: 'note' }, 'Không có dòng nào cần tách nguồn kế hoạch. Có thể chuyển phạm vi ngay.')
          );
        }
      }

      const canSubmit =
        Boolean(preview) &&
        !busy &&
        (preview!.detachItems.length === 0 || confirmDetach);

      modal.body.appendChild(
        createEl(
          'div',
          { className: 'actions dialog__actions' },
          createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button', disabled: busy },
              on: { click: () => modal.close(true) }
            },
            'Hủy'
          ),
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button', disabled: !canSubmit },
              on: { click: () => void handleConfirmMove() }
            },
            busy ? 'Đang chuyển…' : 'Xác nhận chuyển phạm vi'
          )
        )
      );
    };

    renderModal();
    void loadPreview();
  };

  const handleSaveListMeta = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (!list) {
      return;
    }
    const periodErr = validateShoppingPeriod(metaPeriodType, metaStartDate, metaEndDate);
    if (!metaName.trim() || periodErr) {
      banner = { kind: 'error', message: periodErr ?? 'Tên danh sách không được để trống.' };
      render();
      return;
    }
    try {
      await api.updateShoppingList(scopeId, list.listId, {
        expectedListVersion: list.version,
        name: metaName.trim(),
        periodType: metaPeriodType,
        startDate: metaStartDate,
        endDate: metaEndDate
      });
      editingListMeta = false;
      banner = { kind: 'success', message: 'Đã cập nhật thông tin danh sách.' };
      await loadListOnce();
    } catch (error) {
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
        if (error instanceof ApiHttpError && error.status === 409) {
          conflictList = await api.getShoppingList(scopeId, list.listId).catch(() => null);
        }
        render();
      }
    }
  };

  const handleAddItemSubmit = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (!list) {
      return;
    }
    const qtyErr = validatePositiveDecimalInput(addQuantity);
    if (!addEnteredName.trim() || qtyErr || !addConversionId) {
      banner = { kind: 'error', message: qtyErr ?? 'Vui lòng nhập đầy đủ tên mặt hàng và đơn vị.' };
      render();
      return;
    }
    try {
      await api.addShoppingItem(scopeId, list.listId, {
        expectedListVersion: list.version,
        foodId: addFoodId || null,
        enteredName: addEnteredName.trim(),
        categoryOverrideId: addCategoryOverrideId || null,
        quantity: addQuantity.trim(),
        conversionId: addConversionId
      });
      addingItem = false;
      addFoodId = '';
      addEnteredName = '';
      addCategoryOverrideId = '';
      addQuantity = '';
      banner = { kind: 'success', message: 'Đã thêm mặt hàng vào danh sách.' };
      await loadListOnce();
    } catch (error) {
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
        render();
      }
    }
  };

  const handleEditItemSubmit = async (event: Event, item: ShoppingItemViewDto): Promise<void> => {
    event.preventDefault();
    if (!list) {
      return;
    }
    const qtyErr = validatePositiveDecimalInput(editQuantity);
    if (!editEnteredName.trim() || qtyErr || !editConversionId) {
      banner = { kind: 'error', message: qtyErr ?? 'Vui lòng nhập đầy đủ thông tin mặt hàng.' };
      render();
      return;
    }
    try {
      await api.updateShoppingItem(scopeId, list.listId, item.itemId, {
        expectedListVersion: list.version,
        expectedItemVersion: item.version,
        foodId: editFoodId || null,
        enteredName: editEnteredName.trim(),
        categoryOverrideId: editCategoryOverrideId || null,
        quantity: editQuantity.trim(),
        conversionId: editConversionId
      });
      editingItemId = null;
      banner = { kind: 'success', message: 'Đã cập nhật mặt hàng.' };
      await loadListOnce();
    } catch (error) {
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
        render();
      }
    }
  };

  const handleHideItem = (item: ShoppingItemViewDto, triggerEl: HTMLElement): void => {
    if (!list) {
      return;
    }
    openConfirmDialog({
      title: `Ẩn mặt hàng “${item.enteredName}”?`,
      message: 'Mặt hàng chưa mua này sẽ được ẩn khỏi danh sách.',
      confirmLabel: 'Xác nhận ẩn',
      danger: true,
      triggerEl,
      onConfirm: async () => {
        if (!list) {
          return;
        }
        try {
          await api.hideShoppingItem(scopeId, list.listId, item.itemId, {
            expectedListVersion: list.version,
            expectedItemVersion: item.version,
            confirmed: true
          });
          banner = { kind: 'success', message: `Đã ẩn mặt hàng “${item.enteredName}”.` };
          await loadListOnce();
        } catch (error) {
          if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
            banner = { kind: 'error', message: error.message };
            render();
            if (error instanceof ApiHttpError && error.status === 409) {
              void loadListOnce();
            }
          }
        }
      }
    });
  };

  const handleAssignItem = async (item: ShoppingItemViewDto, assigneeId: string | null): Promise<void> => {
    if (!list) {
      return;
    }
    try {
      await api.assignShoppingItem(scopeId, list.listId, item.itemId, {
        expectedListVersion: list.version,
        expectedItemVersion: item.version,
        assigneeId
      });
      banner = { kind: 'success', message: 'Đã cập nhật phân công mặt hàng.' };
      await loadListOnce();
    } catch (error) {
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
        render();
      }
    }
  };

  const handleInspectReceipt = async (changeId: string, triggerEl: HTMLElement): Promise<void> => {
    try {
      const receipt = await api.getStockChange(scopeId, changeId);
      const modal = openModalDialog({ title: 'Chứng từ nhập kho (I10)', triggerEl });
      activeDialogClose = () => modal.close(false);
      modal.body.appendChild(
        createEl(
          'div',
          { className: 'detail-kv' },
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Mã chứng từ'),
            createEl('span', { className: 'detail-kv__val mono' }, receipt.changeId)
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Loại biến động'),
            createEl('span', { className: 'detail-kv__val' }, receipt.type)
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Thời điểm ghi nhận'),
            createEl('span', { className: 'detail-kv__val tabular' }, receipt.committedAt)
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Số dòng lô'),
            createEl('span', { className: 'detail-kv__val tabular' }, String(receipt.lines.length))
          )
        )
      );
      const listEl = createEl('ul', { className: 'timeline' });
      for (const line of receipt.lines) {
        listEl.appendChild(
          createEl(
            'li',
            { className: 'timeline__item' },
            createEl('span', { className: 'mono' }, `Lô ${line.lotId}`),
            createEl('span', { className: 'tabular' }, `Biến động ${line.quantityDelta} (v${line.lotVersionAfter})`)
          )
        );
      }
      modal.body.appendChild(listEl);
      modal.body.appendChild(
        createEl(
          'div',
          { className: 'actions dialog__actions' },
          receipt.lines[0]
            ? createEl(
                'button',
                {
                  className: 'btn',
                  attrs: { type: 'button' },
                  on: {
                    click: () => {
                      modal.close(false);
                      onOpenLot(receipt.lines[0]!.lotId);
                    }
                  }
                },
                createIcon('package', 'sm'),
                'Mở lô trong kho'
              )
            : null,
          createEl(
            'button',
            { className: 'btn btn--primary', attrs: { type: 'button' }, on: { click: () => modal.close(true) } },
            'Đóng'
          )
        )
      );
    } catch (error) {
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
        render();
      }
    }
  };

  const render = (): void => {
    clearChildren(container);
    const root = createEl('div', { className: 'stack-lg' });

    root.appendChild(
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          { className: 'btn btn--sm', attrs: { type: 'button' }, on: { click: onBackToLists } },
          createIcon('arrow-left', 'sm'),
          'Danh sách mua sắm'
        )
      )
    );

    if (loading && !list) {
      root.appendChild(createSkeletonPlaceholder('Đang tải chi tiết danh sách…', 5));
      container.appendChild(root);
      return;
    }

    if (loadError && !list) {
      root.appendChild(
        createCard({
          body: [
            createBanner('error', loadError),
            createEl(
              'div',
              { className: 'actions' },
              createEl(
                'button',
                { className: 'btn btn--primary', attrs: { type: 'button' }, on: { click: () => void loadListOnce() } },
                createIcon('refresh', 'sm'),
                'Thử tải lại'
              )
            )
          ]
        })
      );
      container.appendChild(root);
      return;
    }

    if (!list) {
      return;
    }

    const unpurchased = list.items.filter((i) => i.purchaseState === 'UNPURCHASED');
    const purchased = list.items.filter((i) => i.purchaseState === 'PURCHASED');
    const totalCount = list.items.length;

    root.appendChild(
      createPageHeader({
        title: list.name,
        subtitle: `${periodTypeLabel(list.periodType)} · ${formatPeriodRange(list.startDate, list.endDate)}`,
        scopeLabel,
        actions: [
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  addingItem = !addingItem;
                  render();
                }
              }
            },
            createIcon(addingItem ? 'x' : 'plus', 'sm'),
            addingItem ? 'Đóng thêm mặt hàng' : 'Thêm mặt hàng'
          ),
          createEl(
            'button',
            {
              className: 'btn mobile-extra',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  if (!list) {
                    return;
                  }
                  editingListMeta = !editingListMeta;
                  if (editingListMeta) {
                    metaName = list.name;
                    metaPeriodType = list.periodType;
                    metaStartDate = list.startDate;
                    metaEndDate = list.endDate;
                  }
                  render();
                }
              }
            },
            createIcon('sliders', 'sm'),
            editingListMeta ? 'Đóng sửa danh sách' : 'Sửa tên / kỳ'
          ),
          createEl(
            'button',
            {
              className: 'btn mobile-extra',
              attrs: { type: 'button' },
              on: { click: (e) => openScopeChangeDialog(e.currentTarget as HTMLElement) }
            },
            createIcon('users', 'sm'),
            'Chia sẻ / chuyển phạm vi'
          ),
          // Trên máy tính nút Ẩn nằm ở bảng Danh sách mua; điện thoại không có nút đó nên đặt ở đây.
          createEl(
            'button',
            {
              className: 'btn mobile-only mobile-extra',
              attrs: { type: 'button' },
              on: { click: (e) => handleHideList(e.currentTarget as HTMLElement) }
            },
            'Ẩn danh sách'
          ),
          mobileToggle('header', 'Tùy chọn', 'Tùy chọn danh sách')
        ]
      })
    );
    root.querySelector('.page-header__actions')?.classList.add(...collapsibleClass('header').split(' '));

    // Sync status & shopping progress bar
    const syncStateBadge = staleWarning
      ? createBadge('Mất kết nối tạm thời · dữ liệu có thể cũ', 'warn', 'alert-triangle')
      : isAnyFormOpen()
        ? createBadge('Đang sửa · tạm giữ form không ghi đè', 'info', 'info')
        : createBadge('Đã đồng bộ', 'ok', 'refresh');

    const progressMeter = createMeterBar({
      value: purchased.length,
      max: Math.max(1, totalCount),
      tone: totalCount > 0 && purchased.length === totalCount ? 'ok' : 'warn',
      label: 'Tiến độ mua sắm',
      valueText: `${purchased.length}/${totalCount} mặt hàng đã mua`
    });

    root.appendChild(
      createCard({
        className: 'sync-card',
        body: [
          createEl(
            'div',
            { className: 'sync-bar' },
            createEl(
              'div',
              { className: 'meta-line' },
              createBadge(listStatusLabel(list.status), listStatusTone(list.status)),
              syncStateBadge
            ),
            createEl(
              'div',
              { className: 'meta-line tabular' },
              createIcon('clock', 'sm'),
              createEl('span', {}, `Cập nhật: ${formatDateTime(list.capturedAt)}`)
            )
          ),
          progressMeter
        ]
      })
    );

    if (staleWarning) {
      root.appendChild(
        createBanner('warn', 'Mất kết nối tạm thời — dữ liệu hiển thị có thể cũ. Hệ thống sẽ tự làm mới khi có mạng.')
      );
    }

    if (conflictList) {
      const box = createEl(
        'div',
        { className: 'diff-box', attrs: { role: 'alert' } },
        createEl(
          'p',
          {},
          `Danh sách đã thay đổi (phiên bản mới v${conflictList.version}). Xem bản mới trước khi lưu — biểu mẫu bạn đang mở chưa bị ghi đè.`
        ),
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  list = conflictList;
                  conflictList = null;
                  editingListMeta = false;
                  editingItemId = null;
                  render();
                }
              }
            },
            createIcon('refresh', 'sm'),
            'Áp dụng bản mới nhất'
          )
        )
      );
      root.appendChild(box);
    }

    if (banner) {
      root.appendChild(createBanner(banner.kind, banner.message));
    }

    // Edit list metadata form
    if (editingListMeta) {
      const metaForm = createEl('form', {
        className: 'stack-md',
        on: { submit: (e) => void handleSaveListMeta(e) }
      });
      metaForm.appendChild(
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Tên danh sách'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'text', value: metaName },
              on: { input: (e) => { metaName = (e.target as HTMLInputElement).value; } }
            })
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Loại kỳ'),
            createEl(
              'select',
              {
                className: 'input',
                on: {
                  change: (e) => {
                    metaPeriodType = (e.target as HTMLSelectElement).value as PeriodTypeDto;
                    if (metaPeriodType === 'DAY') {
                      metaEndDate = metaStartDate;
                    }
                    render();
                  }
                }
              },
              createEl('option', { attrs: { value: 'DAY', selected: metaPeriodType === 'DAY' } }, 'Ngày'),
              createEl('option', { attrs: { value: 'WEEK', selected: metaPeriodType === 'WEEK' } }, 'Tuần')
            )
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Từ ngày'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'date', value: metaStartDate },
              on: { change: (e) => { metaStartDate = (e.target as HTMLInputElement).value; } }
            })
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Đến ngày'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'date', value: metaEndDate },
              on: { change: (e) => { metaEndDate = (e.target as HTMLInputElement).value; } }
            })
          )
        )
      );
      metaForm.appendChild(
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            { className: 'btn', attrs: { type: 'button' }, on: { click: () => { editingListMeta = false; render(); } } },
            'Hủy'
          ),
          createEl('button', { className: 'btn btn--primary', attrs: { type: 'submit' } }, 'Lưu thay đổi')
        )
      );
      root.appendChild(
        createCard({
          title: 'Cập nhật thông tin danh sách',
          body: metaForm
        })
      );
    }

    // Add item form
    if (addingItem) {
      const addForm = createEl('form', {
        className: 'stack-md',
        on: { submit: (e) => void handleAddItemSubmit(e) }
      });
      addForm.appendChild(
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Thực phẩm chuẩn'),
            createEl(
              'select',
              {
                className: 'input',
                on: {
                  change: (e) => {
                    addFoodId = (e.target as HTMLSelectElement).value;
                    const matched = foods.find((f) => f.id === addFoodId);
                    if (matched) {
                      addEnteredName = matched.label;
                    }
                    render();
                  }
                }
              },
              createEl('option', { attrs: { value: '' } }, '— Nhập tự do (nhóm Khác) —'),
              ...foods.map((f) =>
                createEl('option', { attrs: { value: f.id, selected: addFoodId === f.id } }, f.label)
              )
            )
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Tên mặt hàng'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'text', value: addEnteredName, placeholder: 'Ví dụ: Cà chua bi' },
              on: { input: (e) => { addEnteredName = (e.target as HTMLInputElement).value; } }
            })
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Số lượng'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'text', inputmode: 'decimal', value: addQuantity, placeholder: 'Ví dụ: 500' },
              on: { input: (e) => { addQuantity = (e.target as HTMLInputElement).value; } }
            })
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Đơn vị'),
            createEl(
              'select',
              {
                className: 'input',
                on: { change: (e) => { addConversionId = (e.target as HTMLSelectElement).value; } }
              },
              ...conversions.map((c) =>
                createEl('option', { attrs: { value: c.id, selected: addConversionId === c.id } }, c.label)
              )
            )
          )
        )
      );
      addForm.appendChild(
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            { className: 'btn', attrs: { type: 'button' }, on: { click: () => { addingItem = false; render(); } } },
            'Hủy'
          ),
          createEl('button', { className: 'btn btn--primary', attrs: { type: 'submit' } }, 'Lưu mặt hàng')
        )
      );
      root.appendChild(
        createCard({
          title: 'Thêm mặt hàng mới',
          body: addForm
        })
      );
    }

    // Section 1: Unpurchased items grouped by category
    const unpurchasedBody: HTMLElement[] = [];
    if (unpurchased.length === 0) {
      unpurchasedBody.push(
        createEmptyState({
          icon: 'check-circle',
          title: 'Tất cả mặt hàng đã được mua',
          description: 'Danh sách hiện không còn mặt hàng nào cần mua thêm.'
        })
      );
    } else {
      const grouped = new Map<string, ShoppingItemViewDto[]>();
      for (const item of unpurchased) {
        const key = item.categoryId;
        const arr = grouped.get(key) ?? [];
        arr.push(item);
        grouped.set(key, arr);
      }

      for (const [catId, catItems] of grouped.entries()) {
        const catName = categoryLabel(catId);
        const { icon, toneClass } = pickCategoryIcon(catName);

        const groupHead = createEl(
          'div',
          { className: 'category-group-head' },
          createEl('span', { className: `category-group-icon ${toneClass}` }, createIcon(icon, 'sm')),
          createEl('h3', {}, catName),
          createBadge(`${catItems.length} món`, 'muted')
        );

        const tbody = createEl('tbody');

        for (const item of catItems) {
          if (editingItemId === item.itemId) {
            const editRowForm = createEl('form', {
              className: 'subpanel',
              on: { submit: (e) => void handleEditItemSubmit(e, item) }
            });
            editRowForm.appendChild(
              createEl(
                'div',
                { className: 'fields' },
                createEl(
                  'div',
                  { className: 'field-group' },
                  createEl('label', {}, 'Tên'),
                  createEl('input', {
                    className: 'input',
                    attrs: { type: 'text', value: editEnteredName },
                    on: { input: (e) => { editEnteredName = (e.target as HTMLInputElement).value; } }
                  })
                ),
                createEl(
                  'div',
                  { className: 'field-group' },
                  createEl('label', {}, 'Số lượng'),
                  createEl('input', {
                    className: 'input',
                    attrs: { type: 'text', inputmode: 'decimal', value: editQuantity },
                    on: { input: (e) => { editQuantity = (e.target as HTMLInputElement).value; } }
                  })
                ),
                createEl(
                  'div',
                  { className: 'field-group' },
                  createEl('label', {}, 'Đơn vị'),
                  createEl(
                    'select',
                    {
                      className: 'input',
                      on: { change: (e) => { editConversionId = (e.target as HTMLSelectElement).value; } }
                    },
                    ...conversions.map((c) =>
                      createEl('option', { attrs: { value: c.id, selected: editConversionId === c.id } }, c.label)
                    )
                  )
                )
              )
            );
            editRowForm.appendChild(
              createEl(
                'div',
                { className: 'actions' },
                createEl(
                  'button',
                  { className: 'btn btn--sm', attrs: { type: 'button' }, on: { click: () => { editingItemId = null; render(); } } },
                  'Hủy'
                ),
                createEl('button', { className: 'btn btn--primary btn--sm', attrs: { type: 'submit' } }, 'Lưu')
              )
            );
            tbody.appendChild(
              createEl('tr', {}, createEl('td', { attrs: { colspan: '4' } }, editRowForm))
            );
            continue;
          }

          const assigneeCell = isGroupScope
            ? createEl(
                'select',
                {
                  className: 'input',
                  attrs: { 'aria-label': `Phân công ${item.enteredName}` },
                  on: {
                    change: (e) => {
                      const val = (e.target as HTMLSelectElement).value;
                      void handleAssignItem(item, val || null);
                    }
                  }
                },
                createEl('option', { attrs: { value: '', selected: item.assignedTo === null } }, 'Chưa phân công'),
                ...members.map((m) =>
                  createEl(
                    'option',
                    { attrs: { value: m.accountId, selected: item.assignedTo === m.accountId } },
                    m.displayName
                  )
                )
              )
            : createEl('span', { className: 'muted' }, memberName(item.assignedTo));

          const buyBtn = createEl(
            'button',
            {
              className: 'btn btn--primary btn--sm',
              attrs: { type: 'button' },
              on: {
                click: (e) => {
                  if (!list) {
                    return;
                  }
                  activeDialogClose = openUi07PurchaseDialog({
                    api,
                    scopeId,
                    scopeLabel,
                    listId: list.listId,
                    listVersion: list.version,
                    item,
                    conversions,
                    triggerEl: e.currentTarget as HTMLElement,
                    onCommitted: (receipt) => {
                      const lotLine = receipt.lines[0];
                      if (lotLine) {
                        lastPurchaseChangeByLot.set(lotLine.lotId, receipt.changeId);
                      }
                      void loadListOnce();
                    },
                    onOpenLot,
                    onConflictReload: () => {
                      banner = {
                        kind: 'warn',
                        message:
                          'Danh sách vừa được người khác cập nhật. Đã tải lại; hãy kiểm tra rồi bấm mua lại.'
                      };
                      void loadListOnce();
                    }
                  });
                }
              }
            },
            createIcon('check-circle', 'sm'),
            'Xác nhận mua'
          );

          const editBtn = createEl(
            'button',
            {
              className: 'btn btn--sm mobile-extra',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  editingItemId = item.itemId;
                  editFoodId = item.foodId ?? '';
                  editEnteredName = item.enteredName;
                  editCategoryOverrideId = '';
                  editQuantity = item.quantity;
                  editConversionId = item.conversionId;
                  render();
                }
              }
            },
            'Sửa'
          );

          const hideBtn = createEl(
            'button',
            {
              className: 'btn btn--sm mobile-extra',
              attrs: { type: 'button' },
              on: { click: (e) => handleHideItem(item, e.currentTarget as HTMLElement) }
            },
            'Ẩn'
          );

          tbody.appendChild(
            createEl(
              'tr',
              { className: collapsibleClass(item.itemId) },
              createEl(
                'td',
                { className: 'shop-row__name', attrs: { 'data-label': 'Mặt hàng' } },
                createEl('strong', {}, item.enteredName),
                item.sourcePlanId
                  ? createEl('div', { className: 'field-hint' }, 'Từ kế hoạch bữa ăn')
                  : null
              ),
              createEl(
                'td',
                { attrs: { 'data-label': 'Lượng còn cần' }, className: 'tabular shop-row__qty' },
                formatQtyWithUnit(item.quantity, conversionLabel(item.conversionId))
              ),
              createEl('td', { className: 'mobile-extra', attrs: { 'data-label': 'Phân công' } }, assigneeCell),
              createEl(
                'td',
                { className: 'shop-row__actions', attrs: { 'data-label': 'Thao tác' } },
                createEl(
                  'div',
                  { className: 'actions' },
                  buyBtn,
                  editBtn,
                  hideBtn,
                  mobileToggle(item.itemId, '⋯', `Thêm thao tác cho ${item.enteredName}`)
                )
              )
            )
          );
        }

        unpurchasedBody.push(
          createEl(
            'div',
            { className: 'category-group' },
            groupHead,
            createEl(
              'table',
              { className: 'data-table shop-table' },
              createEl(
                'thead',
                {},
                createEl(
                  'tr',
                  {},
                  createEl('th', { attrs: { scope: 'col' } }, 'Mặt hàng'),
                  createEl('th', { attrs: { scope: 'col' } }, 'Lượng còn cần'),
                  createEl('th', { attrs: { scope: 'col' } }, 'Phân công'),
                  createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
                )
              ),
              tbody
            )
          )
        );
      }
    }

    root.appendChild(
      createCard({
        className: 'shop-card',
        title: `Chưa mua (${unpurchased.length})`,
        subtitle: 'Mặt hàng được gom theo nhóm thực phẩm để tiện nhặt khi đi chợ.',
        headerRight: createBadge(`${unpurchased.length} còn lại`, unpurchased.length > 0 ? 'warn' : 'ok'),
        body: unpurchasedBody
      })
    );

    // Section 2: Purchased items
    const purchasedBody: HTMLElement[] = [];
    if (purchased.length === 0) {
      purchasedBody.push(
        createEl('p', { className: 'empty-state' }, 'Chưa có mặt hàng nào được xác nhận mua trong danh sách này.')
      );
    } else {
      const tbody = createEl('tbody');
      for (const item of purchased) {
        const changeId = item.lotId ? lastPurchaseChangeByLot.get(item.lotId) : undefined;
        tbody.appendChild(
          createEl(
            'tr',
            {},
            createEl(
              'td',
              { className: 'shop-row__name', attrs: { 'data-label': 'Mặt hàng' } },
              createEl(
                'div',
                { className: 'meta-line' },
                createEl('strong', {}, item.enteredName),
                createBadge('Đã mua', 'ok', 'check-circle')
              )
            ),
            createEl(
              'td',
              { attrs: { 'data-label': 'Lượng đã mua' }, className: 'tabular shop-row__qty' },
              formatQtyWithUnit(item.quantity, conversionLabel(item.conversionId))
            ),
            createEl(
              'td',
              { className: 'shop-row__actions', attrs: { 'data-label': 'Kho & chứng từ' } },
              createEl(
                'div',
                { className: 'actions' },
                item.lotId
                  ? createEl(
                      'button',
                      {
                        className: 'btn btn--sm',
                        attrs: { type: 'button' },
                        on: { click: () => onOpenLot(item.lotId!) }
                      },
                      createIcon('package', 'sm'),
                      'Mở lô trong kho'
                    )
                  : null,
                changeId
                  ? createEl(
                      'button',
                      {
                        className: 'btn btn--sm',
                        attrs: { type: 'button' },
                        on: { click: (e) => void handleInspectReceipt(changeId, e.currentTarget as HTMLElement) }
                      },
                      createIcon('info', 'sm'),
                      'Xem chứng từ'
                    )
                  : null
              )
            )
          )
        );
      }
      purchasedBody.push(
        createEl(
          'table',
          { className: 'data-table shop-table' },
          createEl(
            'thead',
            {},
            createEl(
              'tr',
              {},
              createEl('th', { attrs: { scope: 'col' } }, 'Mặt hàng'),
              createEl('th', { attrs: { scope: 'col' } }, 'Lượng đã mua'),
              createEl('th', { attrs: { scope: 'col' } }, 'Kho & chứng từ')
            )
          ),
          tbody
        )
      );
    }

    root.appendChild(
      createCard({
        className: 'shop-card',
        title: `Đã mua (${purchased.length})`,
        subtitle: 'Mỗi lần xác nhận mua sẽ nhập đúng 1 lô vào kho của phạm vi hiện tại.',
        headerRight: createBadge(`${purchased.length} đã nhập kho`, 'ok'),
        body: purchasedBody
      })
    );

    container.appendChild(root);
  };

  render();
  void loadAuxData();
  void loadListOnce().then(() => {
    if (!disposed) {
      poller.start();
    }
  });

  return () => {
    disposed = true;
    poller.stop();
    if (activeDialogClose) {
      activeDialogClose();
      activeDialogClose = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}
