/**
 * UI-06 · Một danh sách đi chợ (UC-05 S02, S04–S10, S00 [BT-R03]; mockup-v4 list-detail/list-mine/list-draft).
 * - Mỗi món Chưa mua là một dòng: ô tích, tên, số lượng, dòng phụ "Giao cho …"; gom theo danh mục.
 * - Dấu tích lưu trên máy (localStorage theo listId, Q-C3 = A); bỏ khi món đã cất hoặc server báo Đã mua.
 * - Chạm tên → bảng chi tiết mặt hàng (≥ 1024px là khung phải): sửa, giao cho, ẩn.
 * - Menu ⋯: Sửa tên và ngày, Chia sẻ sang nhóm khác (xem trước BT-R03), Ẩn danh sách.
 * - Tự làm mới mỗi 2 giây (dừng khi ở màn Cất vào tủ); xung đột phiên bản (BR-12) thì báo nhẹ và tải lại.
 * - "Cất vào tủ (n món)" mở màn Cất vào tủ (UI-07).
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CatalogOptionDto,
  type MemberViewDto,
  type PeriodTypeDto,
  type PurchaseCommandDto,
  type ScopeChangePreviewDto,
  type ScopeOptionDto,
  type ShoppingItemViewDto,
  type ShoppingListViewDto
} from './api-client.js';
import {
  DEFAULT_UI_LIST_POLL_INTERVAL_MS,
  getClientRuntimeConfig
} from './client-config.js';
import { UNSURE_RELOAD_TEXT, formatQtyWithUnit } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { createIcon } from './icons.js';
import { vnBusinessDate } from './home-today.js';
import {
  createButton,
  createChipRow,
  createList,
  createListRow,
  closeOpenSheets,
  createMoreButton,
  openConfirmSheet,
  openSheet
} from './ui-kit.js';
import { createUnitField } from './unit-field.js';
import {
  PERIOD_CHOICES,
  buildQuickItem,
  createChoices,
  createErrBox,
  createField,
  createSelect,
  createTextInput,
  errorText,
  formatListWhen,
  formatQtyFor,
  listStatusLabel,
  periodEndDate,
  showErr,
  validatePositiveDecimalInput,
  validateShoppingPeriod
} from './ui-05-lists.js';
import { PurchaseSubmissionController, mountStowScreen, type StowPendingHooks } from './ui-07-purchase-dialog.js';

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


// ---------------------------------------------------------------------------
// Dấu tích ở chợ: lưu trên máy theo danh sách (AC-03b)
// ---------------------------------------------------------------------------

export type TickStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Khoá dấu tích theo tài khoản + danh sách (hai người dùng chung máy không thấy dấu của nhau). */
export function tickStorageKey(accountId: string | null, listId: string): string {
  return `dctl:ticks:${accountId ?? '-'}:${listId}`;
}

/** Khoá lưu yêu cầu cất bị mất phản hồi (BR-03), theo tài khoản + danh sách. */
export function pendingStowKey(accountId: string | null, listId: string): string {
  return `dctl:stow-pending:${accountId ?? '-'}:${listId}`;
}

function readJson(storage: TickStorage | null, key: string): unknown {
  try {
    return JSON.parse(storage?.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function writeJson(storage: TickStorage | null, key: string, value: unknown[]): void {
  try {
    if (value.length === 0) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Hết chỗ hoặc bị chặn: chỉ còn trong phiên này.
  }
}

export function readTicks(storage: TickStorage | null, key: string): Set<string> {
  const parsed = readJson(storage, key);
  return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
}

export interface PendingStow {
  readonly itemId: string;
  readonly key: string;
  readonly payload: PurchaseCommandDto;
}

export function readPendingStows(storage: TickStorage | null, key: string): PendingStow[] {
  const parsed = readJson(storage, key);
  return Array.isArray(parsed)
    ? parsed.filter(
        (p): p is PendingStow =>
          typeof p === 'object' && p !== null && typeof p.itemId === 'string' && typeof p.key === 'string' && typeof p.payload === 'object'
      )
    : [];
}

/** Chỉ giữ dấu tích của món còn Chưa mua trên server (món đã cất ở máy khác thì bỏ). */
export function reconcileTicks(ticks: ReadonlySet<string>, list: ShoppingListViewDto): Set<string> {
  const open = new Set(list.items.filter((i) => i.purchaseState === 'UNPURCHASED').map((i) => i.itemId));
  return new Set([...ticks].filter((id) => open.has(id)));
}

function browserStorage(): TickStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function isVersionConflict(error: unknown): boolean {
  return error instanceof ApiHttpError && error.status === 409;
}

export interface Ui06ListDetailOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly isGroupScope: boolean;
  readonly availableScopes: readonly ScopeOptionDto[];
  readonly listId: string;
  /** Người đang đăng nhập: dòng phụ "Giao cho bạn" và chip "Phần của tôi". */
  readonly currentAccountId?: string | null;
  /** Nơi lưu dấu tích; bỏ trống thì dùng localStorage. */
  readonly storage?: TickStorage | null;
  readonly today?: string;
  readonly pollIntervalMs?: number;
  readonly onBackToLists: () => void;
  readonly onOpenLot: (lotId: string) => void;
  readonly onScopeChanged: (newScopeId: string) => void;
  /** Cất xong mọi món: chuyển sang Tủ lạnh kèm câu báo. Không có thì ở lại danh sách và báo tại chỗ. */
  readonly onStowed?: (message: string) => void;
}

export function mountUi06ListDetail(options: Ui06ListDetailOptions): () => void {
  const {
    container,
    api,
    scopeId,
    isGroupScope,
    availableScopes,
    listId,
    pollIntervalMs = getClientRuntimeConfig().uiListPollIntervalMs,
    onBackToLists,
    onOpenLot,
    onScopeChanged
  } = options;
  const me = options.currentAccountId ?? null;
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const today = options.today ?? vnBusinessDate(new Date());

  let disposed = false;
  let list: ShoppingListViewDto | null = null;
  let loadError: string | null = null;
  let stale = false;
  let filter: 'all' | 'mine' = 'all';
  const ticksKey = tickStorageKey(me, listId);
  const pendingKey = pendingStowKey(me, listId);
  let ticks = readTicks(storage, ticksKey);
  let gone = false;
  let flash: string | null = null;
  let mode: 'list' | 'stow' = 'list';
  let disposeStow: (() => void) | null = null;
  let addDraft = '';
  let adding = false;
  let categories: readonly CatalogOptionDto[] = [];
  let conversions: readonly CatalogOptionDto[] = [];
  let foods: readonly CatalogOptionDto[] = [];
  let members: readonly MemberViewDto[] = [];
  /**
   * Khoá chống lặp của từng món (BR-03). Món mất phản hồi được lưu trên máy và nạp lại khi mở màn,
   * để tải lại trang rồi cất lại vẫn gửi đúng khoá cũ (mua thiếu thì món gốc vẫn Chưa mua trên server).
   */
  const pending = new Map(readPendingStows(storage, pendingKey).map((p) => [p.itemId, p]));
  const controllers = new Map<string, PurchaseSubmissionController>(
    [...pending.values()].map((p) => [p.itemId, PurchaseSubmissionController.restore(api, p.key, p.payload)])
  );
  const persistPending = (): void => writeJson(storage, pendingKey, [...pending.values()]);
  const pendingHooks: StowPendingHooks = {
    beforeSubmit: (itemId, key, payload) => {
      pending.set(itemId, { itemId, key, payload });
      persistPending();
    },
    settled: (itemId) => {
      if (pending.delete(itemId)) persistPending();
    }
  };
  // Vùng cập nhật tại chỗ khi tích (không vẽ lại cả màn để giữ focus trên ô vừa tích).
  let doneSumEl: HTMLElement | null = null;
  let barSlot: HTMLElement | null = null;

  const categoryLabel = (id: string): string => categories.find((c) => c.id === id)?.label ?? 'Khác';
  const qtyText = (item: ShoppingItemViewDto): string => formatQtyFor(item.quantity, item.conversionId, conversions);
  const assigneeText = (assignedTo: string | null): string | null => {
    if (!assignedTo) return null;
    if (assignedTo === me) return 'Giao cho bạn';
    const name = members.find((m) => m.accountId === assignedTo)?.displayName;
    return name ? `Giao cho ${name}` : 'Giao cho một người trong nhóm';
  };
  const openItems = (): ShoppingItemViewDto[] => list?.items.filter((i) => i.purchaseState === 'UNPURCHASED') ?? [];
  const isMine = (i: ShoppingItemViewDto): boolean => i.assignedTo === null || i.assignedTo === me;
  const viewItems = (): ShoppingItemViewDto[] => (filter === 'mine' ? openItems().filter(isMine) : openItems());

  const saveTicks = (): void => writeJson(storage, ticksKey, [...ticks]);

  const applyList = (latest: ShoppingListViewDto): void => {
    list = latest;
    const next = reconcileTicks(ticks, latest);
    if (next.size !== ticks.size) {
      ticks = next;
      saveTicks();
    }
    // Món chờ xác nhận mà server đã thấy Đã mua (mua đủ) thì không cần gửi lại nữa.
    const open = new Set(latest.items.filter((i) => i.purchaseState === 'UNPURCHASED').map((i) => i.itemId));
    let dropped = false;
    for (const id of [...controllers.keys()]) {
      if (!open.has(id)) controllers.delete(id);
    }
    for (const id of [...pending.keys()]) {
      if (!open.has(id)) dropped = pending.delete(id) || dropped;
    }
    if (dropped) persistPending();
  };

  /** Danh sách đã bị ẩn hoặc không còn quyền xem: dọn dữ liệu trên máy, báo và cho quay lại. */
  const markGone = (): void => {
    gone = true;
    poller.stop();
    ticks = new Set();
    controllers.clear();
    pending.clear();
    saveTicks();
    persistPending();
    render();
  };

  const isGoneError = (error: unknown): boolean =>
    error instanceof ApiHttpError && (error.status === 404 || error.status === 403);

  const reload = async (): Promise<void> => {
    try {
      applyList(await api.getShoppingList(scopeId, listId));
      loadError = null;
      stale = false;
    } catch (error) {
      if (isGoneError(error)) return markGone();
      if (!list) loadError = errorText(error, 'Không tải được danh sách.');
      else stale = true;
    }
    render();
  };

  /** Ghi một thay đổi; xung đột phiên bản thì báo nhẹ, tải lại và coi như xong (đóng bảng). */
  const write = async (
    conflictName: string | null,
    action: () => Promise<unknown>,
    okMessage: string
  ): Promise<string | null> => {
    try {
      await action();
      flash = okMessage;
    } catch (error) {
      if (!isVersionConflict(error)) return errorText(error, 'Chưa lưu được. Thử lại sau.');
      flash = conflictName
        ? `${conflictName} vừa được người khác sửa. Dòng này đã cập nhật theo bản mới.`
        : 'Danh sách vừa được người khác sửa. Đã tải bản mới.';
    }
    await reload();
    return null;
  };

  /** Bảng xác nhận: `run` trả câu lỗi thì giữ bảng, trả null thì đóng. */
  const confirmSheet = (title: string, lead: string, confirmLabel: string, run: () => Promise<string | null>): void => {
    openConfirmSheet({
      title,
      lead,
      confirm: confirmLabel,
      run: async () => {
        const error = await run();
        return error ? { done: false, error } : { done: true };
      }
    });
  };

  const openItemSheet = (item: ShoppingItemViewDto): void => {
    const name = createTextInput('item-name', item.enteredName, { maxlength: '120' });
    const qty = createTextInput('item-qty', formatQtyWithUnit(item.quantity), { inputmode: 'decimal' });
    const unit = createUnitField({
      id: 'item-conv',
      api,
      scopeId,
      units: conversions,
      value: item.conversionId,
      onUnitsChanged: (next) => {
        conversions = next;
      }
    });
    const conv = unit.select;
    const assignee = isGroupScope
      ? createSelect(
          'item-assignee',
          [
            { value: '', label: 'Chưa giao ai' },
            ...members.map((m) => ({
              value: m.accountId,
              label: m.accountId === me ? `Bạn (${m.displayName})` : m.displayName
            }))
          ],
          item.assignedTo ?? ''
        )
      : null;
    const err = createErrBox();
    let busy = false;

    const save = async (): Promise<void> => {
      if (busy || !list) return;
      const nextName = name.value.trim();
      const nextQty = qty.value.trim();
      const nextConv = conv.value || item.conversionId;
      const nextAssignee = assignee ? assignee.value || null : item.assignedTo;
      if (!nextName) return showErr(err, 'Nhập tên món.');
      const qtyErr = validatePositiveDecimalInput(nextQty);
      if (qtyErr) return showErr(err, qtyErr);
      const itemChanged =
        nextName !== item.enteredName || Number(nextQty) !== Number(item.quantity) || nextConv !== item.conversionId;
      const assignChanged = nextAssignee !== item.assignedTo;
      if (!itemChanged && !assignChanged) return handle.close();
      busy = true;
      const message = await write(
        item.enteredName,
        async () => {
          let current = list!;
          let target = item;
          if (itemChanged) {
            await api.updateShoppingItem(scopeId, listId, item.itemId, {
              expectedListVersion: current.version,
              expectedItemVersion: target.version,
              foodId: item.foodId,
              enteredName: nextName,
              categoryOverrideId: null,
              quantity: nextQty,
              conversionId: nextConv
            });
            if (assignChanged) {
              current = await api.getShoppingList(scopeId, listId);
              target = current.items.find((i) => i.itemId === item.itemId) ?? target;
            }
          }
          if (assignChanged) {
            await api.assignShoppingItem(scopeId, listId, item.itemId, {
              expectedListVersion: current.version,
              expectedItemVersion: target.version,
              assigneeId: nextAssignee
            });
          }
        },
        'Đã lưu.'
      );
      busy = false;
      if (message) showErr(err, message);
      else handle.close();
    };

    const hide = (): void => {
      handle.close();
      confirmSheet('Ẩn món này?', `${item.enteredName} sẽ không hiện trong danh sách nữa.`, 'Ẩn món', () =>
        write(
          item.enteredName,
          () =>
            api.hideShoppingItem(scopeId, listId, item.itemId, {
              expectedListVersion: list!.version,
              expectedItemVersion: item.version,
              confirmed: true
            }),
          'Đã ẩn món khỏi danh sách.'
        )
      );
    };

    const hideBtn = createButton('Ẩn món này', { kind: 'text', block: true, onClick: hide });
    hideBtn.classList.add('btn--danger-text');
    const handle = openSheet({
      title: item.enteredName,
      variant: 'pane',
      body: [
        createField('item-name', 'Tên món', name),
        createEl('div', { className: 'pair' }, createField('item-qty', 'Số lượng', qty), unit.field),
        unit.panel,
        assignee ? createField('item-assignee', 'Ai mua', assignee) : null,
        err
      ],
      foot: [createButton('Lưu', { kind: 'primary', block: true, onClick: () => void save() }), hideBtn]
    });
  };

  const openEditListSheet = (): void => {
    if (!list) return;
    let periodType: PeriodTypeDto = list.periodType;
    const name = createTextInput('edit-name', list.name, { maxlength: '120' });
    const date = createEl('input', { id: 'edit-date', className: 'input', attrs: { type: 'date' } });
    date.value = list.startDate;
    const err = createErrBox();
    const save = async (): Promise<void> => {
      const startDate = date.value.trim();
      const endDate = periodEndDate(periodType, startDate);
      if (!name.value.trim()) return showErr(err, 'Nhập tên danh sách.');
      if (validateShoppingPeriod(periodType, startDate, endDate)) return showErr(err, 'Chọn ngày đi chợ.');
      const message = await write(
        null,
        () =>
          api.updateShoppingList(scopeId, listId, {
            expectedListVersion: list!.version,
            name: name.value.trim(),
            periodType,
            startDate,
            endDate
          }),
        'Đã lưu.'
      );
      if (message) showErr(err, message);
      else handle.close();
    };
    const handle = openSheet({
      title: 'Sửa danh sách',
      body: [
        createField('edit-name', 'Tên danh sách', name),
        createChoices('edit-period', 'Đi chợ cho', PERIOD_CHOICES, periodType, (v) => {
          periodType = v as PeriodTypeDto;
        }),
        createField('edit-date', 'Ngày đi chợ', date),
        err
      ],
      foot: [
        createButton('Lưu', { kind: 'primary', block: true, onClick: () => void save() }),
        createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
      ]
    });
  };

  const otherScopes = (): ScopeOptionDto[] => availableScopes.filter((s) => s.scopeId !== scopeId);

  const openShareSheet = (): void => {
    const targets = otherScopes();
    if (!list || targets.length === 0) return;
    let target = targets[0]!.scopeId;
    let preview: ScopeChangePreviewDto | null = null;
    let busy = false;
    const previewSlot = createEl('div', { className: 'shop__preview' });
    const detach = createEl('input', { id: 'share-detach', attrs: { type: 'checkbox' } });
    const err = createErrBox();

    const loadPreview = async (): Promise<void> => {
      preview = null;
      showErr(err, null);
      previewSlot.replaceChildren(createEl('p', { className: 'shop__muted' }, 'Đang kiểm tra…'));
      try {
        const result = await api.previewShoppingListScopeChange(scopeId, listId, { targetScopeId: target });
        if (disposed) return;
        preview = result;
        detach.checked = false;
        previewSlot.replaceChildren(
          ...(result.detachItems.length === 0
            ? [createEl('p', { className: 'shop__muted' }, 'Không có món nào bị ảnh hưởng.')]
            : [
                createEl('p', {}, 'Các món này sẽ không còn gắn với thực đơn cũ:'),
                createEl('ul', { className: 'shop__detach' }, ...result.detachItems.map((d) => createEl('li', {}, d.enteredName))),
                createEl('label', { className: 'check' }, detach, createEl('span', {}, 'Tôi đồng ý tách các món này khỏi thực đơn.'))
              ])
        );
      } catch (error) {
        previewSlot.replaceChildren();
        showErr(err, errorText(error, 'Chưa kiểm tra được. Thử lại sau.'));
      }
    };

    const share = async (): Promise<void> => {
      if (busy) return;
      if (!preview) return showErr(err, 'Đang kiểm tra món bị ảnh hưởng, đợi một chút.');
      const needsDetach = preview.detachItems.length > 0;
      if (needsDetach && !detach.checked) return showErr(err, 'Tích ô xác nhận tách món khỏi thực đơn trước khi chia sẻ.');
      busy = true;
      try {
        const moved = await api.changeShoppingListScope(scopeId, listId, {
          expectedListVersion: preview.version,
          targetScopeId: target,
          confirmDetachPlanSources: needsDetach
        });
        poller.stop();
        handle.close();
        onScopeChanged(moved.scopeId);
      } catch (error) {
        showErr(err, errorText(error, 'Chưa chia sẻ được. Thử lại sau.'));
        if (isVersionConflict(error)) void loadPreview();
      } finally {
        busy = false;
      }
    };

    const handle = openSheet({
      title: 'Chia sẻ sang nhóm khác',
      body: [
        createEl(
          'fieldset',
          { className: 'field' },
          createEl('legend', { className: 'label' }, 'Ai xem được'),
          createEl(
            'div',
            { className: 'choices choices--stack' },
            ...targets.map((s) => {
              const input = createEl('input', {
                attrs: { type: 'radio', name: 'share-scope', value: s.scopeId },
                on: {
                  change: () => {
                    target = s.scopeId;
                    void loadPreview();
                  }
                }
              });
              input.checked = s.scopeId === target;
              return createEl('label', { className: 'choice' }, input, createEl('span', {}, s.label));
            })
          )
        ),
        createEl('p', { className: 'shop__muted' }, 'Người trong nhóm mới sẽ thấy và tích được danh sách này.'),
        previewSlot,
        err
      ],
      foot: [
        createButton('Chia sẻ', { kind: 'primary', block: true, onClick: () => void share() }),
        createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
      ]
    });
    void loadPreview();
  };

  const openHideListSheet = (): void => {
    confirmSheet(
      'Ẩn danh sách này?',
      'Danh sách sẽ không hiện ở Đi chợ nữa. Món đã cất vào tủ vẫn giữ nguyên.',
      'Ẩn danh sách',
      async () => {
        try {
          await api.hideShoppingList(scopeId, listId, { expectedListVersion: list!.version, confirmed: true });
          poller.stop();
          onBackToLists();
          return null;
        } catch (error) {
          if (isVersionConflict(error)) void reload();
          return errorText(error, 'Chưa ẩn được danh sách. Thử lại sau.');
        }
      }
    );
  };

  const addQuick = async (): Promise<void> => {
    const input = buildQuickItem(addDraft, foods, conversions);
    if (!input || !list || adding) return;
    if (!input.conversionId) {
      flash = 'Chưa tải xong đơn vị đo. Thử lại sau giây lát.';
      return render();
    }
    const add = (): Promise<unknown> => api.addShoppingItem(scopeId, listId, { ...input, expectedListVersion: list!.version });
    // Khoá ô thêm tới khi tải lại xong, để không gửi lại trước khi thấy danh sách mới.
    adding = true;
    try {
      try {
        await add();
      } catch (error) {
        if (!isVersionConflict(error)) throw error;
        // Người nhà vừa sửa danh sách: thêm món không đụng dòng nào, tải bản mới rồi thêm lại.
        applyList(await api.getShoppingList(scopeId, listId));
        await add();
      }
      addDraft = '';
      flash = `Đã thêm ${input.enteredName}.`;
    } catch (error) {
      if (error instanceof ApiNetworkError) {
        // Thêm món không có khoá chống lặp: bỏ chữ đã gõ, tải lại để người dùng thấy món đã vào chưa.
        addDraft = '';
        flash = UNSURE_RELOAD_TEXT;
      } else {
        flash = errorText(error, 'Chưa thêm được món. Thử lại sau.');
      }
    }
    try {
      await reload();
    } finally {
      adding = false;
    }
  };

  const groupedItems = (items: readonly ShoppingItemViewDto[]): [string, ShoppingItemViewDto[]][] => {
    const groups = new Map<string, ShoppingItemViewDto[]>();
    for (const item of items) {
      const key = categoryLabel(item.categoryId);
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    return [...groups.entries()];
  };

  const leaveStow = (message?: string): void => {
    disposeStow?.();
    disposeStow = null;
    mode = 'list';
    if (message) flash = message;
    render();
  };

  const openStow = (): void => {
    if (!list) return;
    const ordered = groupedItems(openItems())
      .flatMap(([, items]) => items.map((i) => i.itemId))
      .filter((id) => ticks.has(id));
    mode = 'stow';
    closeOpenSheets();
    clearChildren(container);
    disposeStow = mountStowScreen({
      container,
      api,
      scopeId,
      list,
      itemIds: ordered,
      categoryLabel,
      conversions,
      onUnitsChanged: (next) => {
        conversions = next;
      },
      today,
      controllers,
      pending: pendingHooks,
      onBatchDone: (result) => {
        // Mua thiếu: món gốc vẫn Chưa mua trên server nhưng đã cất phần mua được, nên bỏ dấu tích.
        for (const id of result.stowed) ticks.delete(id);
        saveTicks();
        applyList(result.list);
      },
      onCancel: () => leaveStow(),
      onAllStowed: (message) => {
        leaveStow(message);
        options.onStowed?.(message);
      }
    });
  };

  const toggleTick = (itemId: string, on: boolean): void => {
    if (on) ticks.add(itemId);
    else ticks.delete(itemId);
    saveTicks();
    renderSummary();
  };

  const itemRow = (item: ShoppingItemViewDto): HTMLLIElement => {
    const qty = qtyText(item);
    const meta = assigneeText(item.assignedTo);
    const tick = createEl('input', {
      className: 'tick',
      attrs: { type: 'checkbox', 'aria-label': `Đã lấy ${item.enteredName}, ${qty}` },
      on: { change: () => toggleTick(item.itemId, tick.checked) }
    });
    tick.checked = ticks.has(item.itemId);
    return createEl(
      'li',
      { className: 'item' },
      tick,
      createEl(
        'button',
        { className: 'item__body', attrs: { type: 'button' }, on: { click: () => openItemSheet(item) } },
        createEl(
          'span',
          { className: 'item__main' },
          createEl('span', { className: 'item__name' }, item.enteredName),
          meta ? createEl('span', { className: 'item__meta' }, meta) : null
        ),
        createEl('span', { className: 'item__qty' }, qty),
        createIcon('chevron-right', { size: 'md', className: 'chev' })
      )
    );
  };

  /** Cập nhật "Đã lấy x/y" và thanh "Cất vào tủ (n món)" tại chỗ. */
  const renderSummary = (): void => {
    const shown = viewItems();
    if (doneSumEl) {
      doneSumEl.textContent = `Đã lấy ${shown.filter((i) => ticks.has(i.itemId)).length}/${shown.length} món.`;
    }
    barSlot?.replaceChildren(
      ...(ticks.size === 0
        ? []
        : [
            createEl(
              'div',
              { className: 'actionbar' },
              createButton(`Cất vào tủ (${ticks.size} món)`, { kind: 'primary', block: true, onClick: openStow }),
              createEl('p', { className: 'actionbar__note' }, 'Dấu tích lưu trên máy này cho tới khi cất vào tủ.')
            )
          ])
    );
  };

  const setFilter = (next: 'all' | 'mine'): void => {
    filter = next;
    render();
  };

  const renderAddRow = (): HTMLElement => {
    const input = createTextInput('ui06-add', addDraft, { placeholder: 'Gõ tên món, ví dụ: hành tím', autocomplete: 'off' });
    input.addEventListener('input', () => {
      addDraft = input.value;
    });
    return createEl(
      'form',
      {
        className: 'addrow',
        attrs: { novalidate: true },
        on: {
          submit: (event) => {
            event.preventDefault();
            addDraft = input.value;
            void addQuick();
          }
        }
      },
      createField('ui06-add', 'Thêm món', input),
      createButton('Thêm', { kind: 'secondary', type: 'submit' })
    );
  };

  function render(): void {
    if (disposed || mode !== 'list') return;
    clearChildren(container);
    doneSumEl = null;
    barSlot = null;
    const root = createEl('div', { className: 'shop' });
    container.appendChild(root);

    if (gone) {
      root.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, 'Danh sách không còn. Có thể đã bị ẩn hoặc chuyển sang nhóm khác.'));
      root.appendChild(createButton('Quay lại Đi chợ', { kind: 'secondary', onClick: onBackToLists }));
      return;
    }

    if (!list) {
      root.appendChild(
        loadError
          ? createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, loadError)
          : createEl('p', { className: 'shop__muted', attrs: { role: 'status' } }, 'Đang tải danh sách…')
      );
      if (loadError) root.appendChild(createButton('Thử lại', { kind: 'secondary', onClick: () => void reload() }));
      return;
    }

    const open = openItems();
    const purchased = list.items.filter((i) => i.purchaseState === 'PURCHASED');
    const menu = createMoreButton('Thao tác danh sách', 'Danh sách', () => [
      { label: 'Sửa tên và ngày', onSelect: openEditListSheet },
      ...(otherScopes().length > 0 ? [{ label: 'Chia sẻ sang nhóm khác', onSelect: openShareSheet }] : []),
      { label: 'Ẩn danh sách', danger: true, onSelect: openHideListSheet }
    ]);
    root.appendChild(
      createEl(
        'div',
        { className: 'head' },
        createEl('div', { className: 'head__top' }, createEl('h1', { attrs: { tabindex: '-1' } }, list.name), menu),
        createEl(
          'p',
          { className: 'head__date' },
          `${formatListWhen(list.periodType, list.startDate, list.endDate)}. ${listStatusLabel(list.status)}, ${open.length} món cần mua.`
        )
      )
    );
    root.appendChild(
      createEl(
        'div',
        { className: 'flash-slot', attrs: { role: 'status' } },
        flash ? createEl('div', { className: 'flash' }, createEl('p', {}, flash)) : null
      )
    );
    if (stale) {
      root.appendChild(createEl('p', { className: 'shop__muted' }, 'Mất kết nối tạm thời, danh sách có thể chưa mới nhất.'));
    }
    if (isGroupScope && open.length > 0) {
      root.appendChild(
        createChipRow(
          [
            { label: `Tất cả (${open.length})`, current: filter === 'all', onSelect: () => setFilter('all') },
            { label: `Phần của tôi (${open.filter(isMine).length})`, current: filter === 'mine', onSelect: () => setFilter('mine') }
          ],
          'Lọc món'
        )
      );
    }

    for (const [cat, items] of groupedItems(viewItems())) {
      root.appendChild(
        createEl('section', { className: 'cat' }, createEl('h2', {}, cat), createEl('ul', { className: 'list' }, ...items.map(itemRow)))
      );
    }
    if (open.length === 0) {
      root.appendChild(createEl('p', { className: 'shop__muted' }, 'Không còn món nào cần mua.'));
    } else {
      doneSumEl = createEl('p', { className: 'done-sum' });
      root.appendChild(doneSumEl);
    }
    if (filter === 'mine') {
      root.appendChild(createEl('p', { className: 'shop__muted' }, 'Phần của tôi gồm món giao cho bạn và món chưa giao ai.'));
    }
    root.appendChild(renderAddRow());

    if (purchased.length > 0) {
      root.appendChild(
        createEl(
          'details',
          { className: 'more' },
          createEl('summary', {}, `Đã cất vào tủ (${purchased.length})`),
          createList(
            purchased.map((i) =>
              createListRow({
                title: i.enteredName,
                value: qtyText(i),
                onClick: i.lotId ? () => onOpenLot(i.lotId!) : undefined
              })
            ),
            'Món đã cất vào tủ'
          )
        )
      );
    }

    barSlot = createEl('div', { className: 'actionbar-slot' });
    root.appendChild(barSlot);
    renderSummary();
  }

  const poller = new ShoppingListPoller({
    intervalMs: pollIntervalMs,
    fetchList: () => api.getShoppingList(scopeId, listId),
    isHidden: () => typeof document !== 'undefined' && document.hidden,
    // Bảng sửa nằm ngoài vùng danh sách nên làm mới không đè chữ đang gõ; lưu trùng thì BR-12 xử lý ở `write`.
    // Chỉ tạm dừng khi đang ở màn Cất vào tủ.
    isFormDirty: () => mode === 'stow',
    getCurrentVersion: () => list?.version ?? null,
    onData: (latest) => {
      if (disposed) return;
      const changed = !list || list.version !== latest.version || stale;
      stale = false;
      applyList(latest);
      if (changed) render();
    },
    onConflictDuringEdit: () => undefined,
    onStale: () => {
      if (disposed || stale) return;
      stale = true;
      render();
    },
    onStoppedByAuth: (status) => {
      // 401 do shell xử lý (đăng nhập lại); 403/404 là danh sách không còn.
      if (status !== 401 && !disposed) markGone();
    }
  });

  const onVisibilityChange = (): void => {
    if (typeof document === 'undefined' || disposed) return;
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

  const loadAux = async (): Promise<void> => {
    try {
      const [foodPage, catPage, convPage] = await Promise.all([
        api.lookupActiveOptions({ kind: 'FOOD', pageSize: 100 }),
        api.lookupActiveOptions({ kind: 'CATEGORY', pageSize: 100 }),
        api.lookupActiveOptions({ kind: 'CONVERSION', scopeId, pageSize: 100 })
      ]);
      foods = foodPage.items;
      categories = catPage.items;
      conversions = convPage.items;
      if (isGroupScope) {
        const page = await api.listGroupMembers(scopeId, { pageSize: 100 }).catch(() => null);
        members = page?.items.filter((m) => m.membershipStatus === 'ACTIVE') ?? [];
      }
    } catch {
      // Không có danh mục thì vẫn hiện danh sách (nhóm "Khác", số không đơn vị).
    }
    render();
  };

  render();
  void loadAux();
  void reload().then(() => {
    if (!disposed) poller.start();
  });

  return () => {
    disposed = true;
    poller.stop();
    disposeStow?.();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}
