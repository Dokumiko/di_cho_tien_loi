/**
 * UI-08 · Kho thực phẩm (UC-07: I01–I05, I11, K01).
 * - Lọc/tìm không dấu (q, categoryId, location, state, expiryFrom, expiryTo).
 * - Hiển thị từng lô riêng biệt (tuyệt đối không gộp lô cùng tên).
 * - Kệ cảnh báo "Cần chú ý hôm nay" với nút dẫn sang gợi ý món ăn (UI-14).
 * - Nhấp thẻ lô mở Slide-Over Drawer chi tiết lô (I02), hướng dẫn bảo quản tham khảo (I03: referenceOnly=true),
 *   lịch sử biến động (I11), sửa hạn/vị trí (I05: expectedVersion, confirmExpired + reasonNote khi quá hạn).
 * - Thêm lô thủ công (I04: bắt buộc foodId ACTIVE + Idempotency-Key).
 * - Chuyển sang UI-09 để ghi biến động (USE / DISCARD / CORRECTION).
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  generateIdempotencyKey,
  type CatalogOptionDto,
  type ChangeReceiptDto,
  type LotDetailViewDto,
  type LotStateDto,
  type LotViewDto,
  type StorageGuideDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createMeterBar,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder,
  pickCategoryIcon,
  formatQtyWithUnit
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  openModalDialog
} from './dom-safe.js';
import { createIcon } from './icons.js';
import { ROUTES } from './router.js';
import { validatePositiveDecimalInput } from './ui-05-lists.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function lotStateLabel(state: LotStateDto): string {
  switch (state) {
    case 'VALID':
      return 'Còn hạn';
    case 'EXPIRING':
      return 'Sắp hết hạn';
    case 'EXPIRED':
      return 'Đã hết hạn';
    case 'USED_UP':
      return 'Đã dùng hết';
    case 'DISCARDED':
      return 'Đã loại bỏ';
  }
}

export function lotStateBadgeClass(state: LotStateDto): string {
  switch (state) {
    case 'VALID':
      return 'badge badge--ok';
    case 'EXPIRING':
      return 'badge badge--warn';
    case 'EXPIRED':
      return 'badge badge--hard';
    case 'USED_UP':
    case 'DISCARDED':
      return 'badge badge--muted';
  }
}

export function validateManualLotDraft(input: {
  readonly foodId: string;
  readonly enteredName: string;
  readonly quantity: string;
  readonly conversionId: string;
  readonly expiryDate: string;
  readonly storageLocation: string;
}): { readonly valid: boolean; readonly fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  if (!input.foodId) {
    fieldErrors.foodId = 'Nhập lô thủ công bắt buộc chọn thực phẩm chuẩn ACTIVE.';
  }
  if (!input.enteredName.trim()) {
    fieldErrors.enteredName = 'Vui lòng nhập tên hiển thị.';
  }
  const qtyErr = validatePositiveDecimalInput(input.quantity);
  if (qtyErr) {
    fieldErrors.quantity = qtyErr;
  }
  if (!input.conversionId) {
    fieldErrors.conversionId = 'Vui lòng chọn đơn vị quy đổi.';
  }
  if (!ISO_DATE_REGEX.test(input.expiryDate.trim())) {
    fieldErrors.expiryDate = 'Vui lòng nhập hạn sử dụng (YYYY-MM-DD).';
  }
  const loc = input.storageLocation.trim();
  if (!loc || loc.length > 200) {
    fieldErrors.storageLocation = 'Vui lòng nhập vị trí bảo quản (1–200 ký tự).';
  }
  return { valid: Object.keys(fieldErrors).length === 0, fieldErrors };
}

function lotCardToneClass(state: LotStateDto): string {
  switch (state) {
    case 'EXPIRED':
      return 'produce-card--danger';
    case 'EXPIRING':
      return 'produce-card--warn';
    case 'VALID':
      return 'produce-card--ok';
    default:
      return '';
  }
}

function buildFefoMeter(lot: LotViewDto): HTMLElement {
  if (lot.state === 'EXPIRED') {
    return createMeterBar({
      expired: true,
      tone: 'danger',
      label: 'Hạn dùng',
      valueText: `Quá hạn (${lot.expiryDate})`
    });
  }
  if (lot.state === 'USED_UP' || lot.state === 'DISCARDED') {
    return createMeterBar({
      percent: 0,
      tone: 'info',
      label: 'Trạng thái lô',
      valueText: lotStateLabel(lot.state)
    });
  }

  const today = new Date();
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const expiryMs = Date.parse(`${lot.expiryDate}T00:00:00Z`);
  const diffDays = Number.isFinite(expiryMs)
    ? Math.round((expiryMs - todayUtc) / 86_400_000)
    : null;

  if (lot.state === 'EXPIRING') {
    const pct = diffDays !== null ? Math.max(12, Math.min(40, diffDays * 12)) : 28;
    const text =
      diffDays === null
        ? lot.expiryDate
        : diffDays <= 0
          ? 'Hết hạn hôm nay'
          : `Còn ${diffDays} ngày`;
    return createMeterBar({
      percent: pct,
      tone: 'warn',
      label: 'Hạn dùng',
      valueText: text
    });
  }

  const pct = diffDays !== null ? Math.max(45, Math.min(100, Math.round((diffDays / 14) * 100))) : 80;
  const text = diffDays !== null && diffDays > 0 ? `Còn ${diffDays} ngày` : lot.expiryDate;
  return createMeterBar({
    percent: pct,
    tone: 'ok',
    label: 'Hạn dùng',
    valueText: text
  });
}

// Ba nút lọc nhanh hay dùng; các trạng thái còn lại nằm trong ô "Trạng thái" của phần "Lọc".
const QUICK_STATES: readonly ('' | LotStateDto)[] = ['', 'EXPIRING', 'EXPIRED'];

const STATE_CHIPS: readonly { readonly value: '' | LotStateDto; readonly label: string }[] = [
  { value: '', label: 'Tất cả' },
  { value: 'VALID', label: 'Còn hạn' },
  { value: 'EXPIRING', label: 'Sắp hết hạn' },
  { value: 'EXPIRED', label: 'Đã hết hạn' },
  { value: 'USED_UP', label: 'Đã dùng hết' },
  { value: 'DISCARDED', label: 'Đã loại bỏ' }
];

export interface Ui08InventoryOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly initialLotId?: string | null;
  readonly onOpenStockChange: (lotId?: string, tab?: 'USE' | 'DISCARD' | 'CORRECTION') => void;
}

export function mountUi08Inventory(options: Ui08InventoryOptions): () => void {
  const { container, api, scopeId, scopeLabel, initialLotId, onOpenStockChange } = options;

  let disposed = false;
  let loading = true;
  let loadError: string | null = null;
  let lots: readonly LotViewDto[] = [];
  let currentPage = 1;
  let pageSize = 50;
  let totalLots = 0;

  // Filter state
  let filterQ = '';
  let filterCategoryId = '';
  let filterLocation = '';
  let filterState: '' | LotStateDto = '';
  let filterExpiryFrom = '';
  let filterExpiryTo = '';

  // Catalog options
  let foods: readonly CatalogOptionDto[] = [];
  let categories: readonly CatalogOptionDto[] = [];
  let conversions: readonly CatalogOptionDto[] = [];

  // Selected lot detail (Slide-Over Drawer)
  let selectedLotId: string | null = initialLotId ?? null;
  let drawerTriggerEl: HTMLElement | null = null;
  let detailLoading = false;
  let selectedLot: LotDetailViewDto | null = null;
  let selectedGuide: StorageGuideDto | null = null;
  let selectedChanges: readonly ChangeReceiptDto[] = [];
  let changesPage = 1;
  let changesPageSize = 20;
  let changesTotal = 0;

  // Edit metadata form (I05)
  let editingMeta = false;
  let editExpiryDate = '';
  let editLocation = '';
  let editConfirmExpired = false;
  let editReasonNote = '';
  let editSubmitting = false;

  let banner: { readonly kind: 'info' | 'success' | 'warn' | 'error'; readonly message: string } | null =
    null;
  let activeDialogClose: (() => void) | null = null;

  // Số điều kiện lọc nằm trong phần "Lọc" (không tính ô tìm và nút lọc nhanh).
  const advancedFilterCount = (): number =>
    [filterCategoryId, filterLocation.trim(), filterExpiryFrom, filterExpiryTo].filter(Boolean).length +
    (QUICK_STATES.includes(filterState) ? 0 : 1);
  let filtersOpen = false;

  const hasActiveFilters = (): boolean =>
    Boolean(
      filterQ.trim() ||
        filterCategoryId ||
        filterLocation.trim() ||
        filterState ||
        filterExpiryFrom ||
        filterExpiryTo
    );

  const conversionLabel = (convId: string): string =>
    conversions.find((c) => c.id === convId)?.label ?? '';

  const categoryLabel = (catId: string): string =>
    categories.find((c) => c.id === catId)?.label ?? 'Khác';

  const closeDrawer = (restoreFocus = true): void => {
    selectedLotId = null;
    selectedLot = null;
    selectedGuide = null;
    selectedChanges = [];
    editingMeta = false;
    const trigger = drawerTriggerEl;
    drawerTriggerEl = null;
    render();
    if (restoreFocus && trigger) {
      focusElement(trigger);
    }
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && selectedLotId && !activeDialogClose) {
      e.preventDefault();
      closeDrawer(true);
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onKeyDown);
  }

  const loadCatalog = async (): Promise<void> => {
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
      render();
    } catch {
      // Non-fatal
    }
  };

  const loadLots = async (targetPage = currentPage): Promise<void> => {
    currentPage = targetPage;
    loading = true;
    loadError = null;
    render();
    try {
      const page = await api.listLots(scopeId, {
        q: filterQ || undefined,
        categoryId: filterCategoryId || undefined,
        location: filterLocation || undefined,
        state: filterState || undefined,
        expiryFrom: filterExpiryFrom || undefined,
        expiryTo: filterExpiryTo || undefined,
        page: currentPage,
        pageSize
      });
      if (disposed) {
        return;
      }
      lots = page.items;
      currentPage = page.page;
      pageSize = page.pageSize;
      totalLots = page.total;
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        loadError = error.message;
      } else {
        loadError = 'Không tải được dữ liệu kho.';
      }
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  };

  const loadLotChangesPage = async (lotId: string, nextPage: number): Promise<void> => {
    try {
      const res = await api.listLotChanges(scopeId, lotId, {
        page: nextPage,
        pageSize: changesPageSize
      });
      if (disposed || selectedLotId !== lotId) {
        return;
      }
      selectedChanges = res.items;
      changesPage = res.page;
      changesPageSize = res.pageSize;
      changesTotal = res.total;
      render();
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
        render();
      }
    }
  };

  const loadLotDetail = async (lotId: string, triggerEl?: HTMLElement | null): Promise<void> => {
    selectedLotId = lotId;
    if (triggerEl !== undefined) {
      drawerTriggerEl = triggerEl;
    }
    detailLoading = true;
    editingMeta = false;
    changesPage = 1;
    changesTotal = 0;
    render();
    try {
      const [lot, guide, changesRes] = await Promise.all([
        api.getLot(scopeId, lotId),
        api.getStorageGuide(scopeId, lotId),
        api.listLotChanges(scopeId, lotId, { page: 1, pageSize: changesPageSize })
      ]);
      if (disposed) {
        return;
      }
      selectedLot = lot;
      selectedGuide = guide;
      selectedChanges = changesRes.items;
      changesPage = changesRes.page;
      changesPageSize = changesRes.pageSize;
      changesTotal = changesRes.total;
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
      }
      selectedLot = null;
      selectedGuide = null;
      selectedChanges = [];
    } finally {
      if (!disposed) {
        detailLoading = false;
        render();
      }
    }
  };

  const handleSaveLotMeta = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (!selectedLot || editSubmitting) {
      return;
    }
    if (!ISO_DATE_REGEX.test(editExpiryDate.trim()) || !editLocation.trim()) {
      banner = { kind: 'error', message: 'Vui lòng nhập hạn sử dụng và vị trí bảo quản hợp lệ.' };
      render();
      return;
    }
    editSubmitting = true;
    render();
    try {
      const updated = await api.editLot(scopeId, selectedLot.lotId, {
        expectedVersion: selectedLot.version,
        expiryDate: editExpiryDate.trim(),
        storageLocation: editLocation.trim(),
        confirmExpired: editConfirmExpired,
        reasonNote: editReasonNote.trim() || null
      });
      if (disposed) {
        return;
      }
      selectedLot = updated;
      editingMeta = false;
      banner = { kind: 'success', message: 'Đã cập nhật hạn sử dụng / vị trí bảo quản.' };
      await loadLots();
      await loadLotDetail(updated.lotId);
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError) {
        if (error.code === 'EXPIRED_CONFIRMATION_REQUIRED') {
          editConfirmExpired = true;
          banner = {
            kind: 'warn',
            message: 'Hạn sử dụng nằm trong quá khứ. Vui lòng xác nhận quá hạn và nhập lý do đối soát.'
          };
        } else if (error.status === 409) {
          banner = { kind: 'error', message: `${error.message} Đã tải lại phiên bản mới của lô.` };
          await loadLotDetail(selectedLot.lotId);
        } else {
          banner = { kind: 'error', message: error.message };
        }
      } else if (error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
      }
    } finally {
      if (!disposed) {
        editSubmitting = false;
        render();
      }
    }
  };

  const openAddManualLotDialog = (triggerEl: HTMLElement): void => {
    const modal = openModalDialog({ title: 'Thêm lô thủ công (I04)', triggerEl });
    activeDialogClose = () => {
      modal.close(false);
      activeDialogClose = null;
    };

    let foodId = foods[0]?.id ?? '';
    let enteredName = foods[0]?.label ?? '';
    let quantity = '';
    let conversionId = conversions[0]?.id ?? '';
    let expiryDate = '';
    let storageLocation = 'Ngăn mát';
    let confirmExpired = false;
    let reasonNote = '';
    let submitting = false;
    let idempotencyKey = generateIdempotencyKey('manual-lot');
    let modalErrors: Record<string, string> = {};
    let modalBanner: { readonly kind: 'warn' | 'error'; readonly message: string } | null = null;

    const handleSubmit = async (e: Event): Promise<void> => {
      e.preventDefault();
      if (submitting) {
        return;
      }
      const check = validateManualLotDraft({
        foodId,
        enteredName,
        quantity,
        conversionId,
        expiryDate,
        storageLocation
      });
      if (!check.valid) {
        modalErrors = check.fieldErrors;
        modalBanner = { kind: 'error', message: 'Vui lòng kiểm tra lại thông tin lô nhập.' };
        renderModal();
        return;
      }

      submitting = true;
      modal.setBusy(true);
      modalErrors = {};
      modalBanner = null;
      renderModal();

      try {
        const res = await api.addLot(
          scopeId,
          {
            foodId,
            enteredName: enteredName.trim(),
            quantity: quantity.trim(),
            conversionId,
            expiryDate: expiryDate.trim(),
            storageLocation: storageLocation.trim(),
            confirmExpired,
            reasonNote: reasonNote.trim() || null
          },
          idempotencyKey
        );
        const createdLotId = res.data.lines[0]?.lotId;
        modal.close(true);
        activeDialogClose = null;
        banner = {
          kind: 'success',
          message: res.replayed
            ? 'Yêu cầu thêm lô đã được ghi nhận trước đó (phát lại an toàn).'
            : 'Đã thêm lô mới vào kho.'
        };
        await loadLots();
        if (createdLotId) {
          await loadLotDetail(createdLotId);
        }
      } catch (error) {
        if (error instanceof ApiNetworkError) {
          modalBanner = {
            kind: 'warn',
            message: 'Chưa nhận được xác nhận từ máy chủ. Bạn có thể nhấn lưu lại cùng yêu cầu.'
          };
        } else if (error instanceof ApiHttpError) {
          if (error.code === 'EXPIRED_CONFIRMATION_REQUIRED') {
            confirmExpired = true;
            modalBanner = {
              kind: 'warn',
              message: 'Hạn dùng trong quá khứ: cần đánh dấu xác nhận quá hạn và ghi rõ lý do đối soát.'
            };
          } else {
            const nextErr: Record<string, string> = {};
            for (const fe of error.fieldErrors) {
              nextErr[fe.field] = fe.message;
            }
            modalErrors = nextErr;
            modalBanner = { kind: 'error', message: error.message };
          }
          if (error.status === 422) {
            idempotencyKey = generateIdempotencyKey('manual-lot');
          }
        }
      } finally {
        submitting = false;
        modal.setBusy(false);
        renderModal();
      }
    };

    const renderModal = (): void => {
      clearChildren(modal.body);
      if (modalBanner) {
        modal.body.appendChild(createBanner(modalBanner.kind, modalBanner.message));
      }
      const form = createEl('form', {
        className: 'stack-md',
        attrs: { novalidate: true },
        on: { submit: (e) => void handleSubmit(e) }
      });

      form.appendChild(
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Thực phẩm chuẩn (bắt buộc)'),
            createEl(
              'select',
              {
                className: 'input',
                on: {
                  change: (e) => {
                    foodId = (e.target as HTMLSelectElement).value;
                    const matched = foods.find((f) => f.id === foodId);
                    if (matched) {
                      enteredName = matched.label;
                    }
                    renderModal();
                  }
                }
              },
              createEl('option', { attrs: { value: '' } }, '— Chọn thực phẩm chuẩn —'),
              ...foods.map((f) =>
                createEl('option', { attrs: { value: f.id, selected: foodId === f.id } }, f.label)
              )
            ),
            modalErrors.foodId ? createEl('span', { className: 'field-error' }, modalErrors.foodId) : null
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Tên hiển thị'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'text', value: enteredName },
              on: { input: (e) => { enteredName = (e.target as HTMLInputElement).value; } }
            }),
            modalErrors.enteredName
              ? createEl('span', { className: 'field-error' }, modalErrors.enteredName)
              : null
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Số lượng'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'text', inputmode: 'decimal', value: quantity, placeholder: 'Ví dụ: 500' },
              on: { input: (e) => { quantity = (e.target as HTMLInputElement).value; } }
            }),
            modalErrors.quantity
              ? createEl('span', { className: 'field-error' }, modalErrors.quantity)
              : null
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Đơn vị'),
            createEl(
              'select',
              {
                className: 'input',
                on: { change: (e) => { conversionId = (e.target as HTMLSelectElement).value; } }
              },
              ...conversions.map((c) =>
                createEl('option', { attrs: { value: c.id, selected: conversionId === c.id } }, c.label)
              )
            )
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Hạn sử dụng'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'date', value: expiryDate },
              on: { change: (e) => { expiryDate = (e.target as HTMLInputElement).value; } }
            }),
            modalErrors.expiryDate
              ? createEl('span', { className: 'field-error' }, modalErrors.expiryDate)
              : null
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Vị trí bảo quản'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'text', value: storageLocation },
              on: { input: (e) => { storageLocation = (e.target as HTMLInputElement).value; } }
            }),
            modalErrors.storageLocation
              ? createEl('span', { className: 'field-error' }, modalErrors.storageLocation)
              : null
          )
        )
      );

      form.appendChild(
        createEl(
          'label',
          { className: 'checkbox-row' },
          createEl('input', {
            attrs: { type: 'checkbox', checked: confirmExpired },
            on: {
              change: (e) => {
                confirmExpired = (e.target as HTMLInputElement).checked;
                renderModal();
              }
            }
          }),
          createEl('span', {}, 'Xác nhận nhập lô đã quá hạn (đối soát tồn kho)')
        )
      );

      if (confirmExpired) {
        form.appendChild(
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Lý do đối soát (bắt buộc khi quá hạn)'),
            createEl('input', {
              className: 'input',
              attrs: { type: 'text', value: reasonNote, placeholder: 'Ví dụ: Kiểm kê phát hiện lô cũ' },
              on: { input: (e) => { reasonNote = (e.target as HTMLInputElement).value; } }
            })
          )
        );
      }

      form.appendChild(
        createEl(
          'div',
          { className: 'actions dialog__actions' },
          createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button', disabled: submitting },
              on: {
                click: () => {
                  modal.close(true);
                  activeDialogClose = null;
                }
              }
            },
            'Hủy'
          ),
          createEl(
            'button',
            { className: 'btn btn--primary', attrs: { type: 'submit', disabled: submitting } },
            createIcon('check-circle', 'sm'),
            submitting ? 'Đang lưu…' : 'Lưu lô vào kho'
          )
        )
      );

      modal.body.appendChild(form);
    };

    renderModal();
  };

  const renderDrawer = (): HTMLElement | null => {
    if (!selectedLotId) {
      return null;
    }

    const closeBtn = createEl(
      'button',
      {
        className: 'dialog__close',
        attrs: { type: 'button', 'aria-label': 'Đóng chi tiết lô' },
        on: { click: () => closeDrawer(true) }
      },
      createIcon('x', 'md')
    );

    const panel = createEl('aside', {
      className: 'drawer-panel',
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Chi tiết lô thực phẩm' },
      on: {
        click: (e) => {
          e.stopPropagation();
        }
      }
    });

    panel.appendChild(
      createEl(
        'div',
        { className: 'drawer-head' },
        createEl(
          'div',
          {},
          createEl('h2', {}, selectedLot ? selectedLot.enteredName : 'Chi tiết lô'),
          selectedLot
            ? createEl('span', { className: 'field-hint mono' }, `Lô #${selectedLot.lotId.slice(0, 8)} · v${selectedLot.version}`)
            : null
        ),
        closeBtn
      )
    );

    if (detailLoading) {
      panel.appendChild(createSkeletonPlaceholder('Đang tải chi tiết lô…', 4));
    } else if (!selectedLot) {
      panel.appendChild(
        createEmptyState({
          icon: 'package',
          title: 'Không tìm thấy thông tin lô',
          description: 'Lô có thể đã thay đổi hoặc ngoài phạm vi hiện tại.'
        })
      );
    } else {
      const lot = selectedLot;
      panel.appendChild(
        createEl(
          'div',
          { className: 'meta-line' },
          createEl('span', { className: lotStateBadgeClass(lot.state) }, lotStateLabel(lot.state)),
          createEl('span', { className: 'field-hint tabular' }, `Ngày nghiệp vụ: ${lot.businessDate}`)
        )
      );

      panel.appendChild(
        createEl(
          'div',
          { className: 'detail-kv' },
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Số dư hiện tại'),
            createEl(
              'span',
              { className: 'detail-kv__val tabular' },
              formatQtyWithUnit(lot.quantity, conversionLabel(lot.conversionId))
            )
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Hạn sử dụng'),
            createEl('span', { className: 'detail-kv__val tabular' }, lot.expiryDate)
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Vị trí bảo quản'),
            createEl('span', { className: 'detail-kv__val' }, lot.storageLocation)
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Mốc đọc'),
            createEl('span', { className: 'detail-kv__val tabular' }, lot.capturedAt)
          )
        )
      );

      panel.appendChild(buildFefoMeter(lot));

      if (selectedGuide) {
        panel.appendChild(
          createEl(
            'div',
            { className: 'guide-box' },
            createEl(
              'div',
              { className: 'guide-box__head' },
              createEl(
                'span',
                { className: 'guide-box__title' },
                createIcon('info', 'sm'),
                'Hướng dẫn bảo quản'
              ),
              createBadge('Chỉ tham khảo — không tự đổi hạn sử dụng', 'info')
            ),
            createEl(
              'p',
              { className: 'guide-box__text' },
              selectedGuide.text ?? 'Chưa có hướng dẫn bảo quản cụ thể cho thực phẩm này.'
            )
          )
        );
      }

      panel.appendChild(
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: { click: () => onOpenStockChange(lot.lotId, 'USE') }
            },
            createIcon('sliders', 'sm'),
            'Ghi biến động'
          ),
          createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  editingMeta = !editingMeta;
                  if (editingMeta) {
                    editExpiryDate = lot.expiryDate;
                    editLocation = lot.storageLocation;
                    editConfirmExpired = false;
                    editReasonNote = '';
                  }
                  render();
                }
              }
            },
            editingMeta ? 'Đóng sửa hạn/vị trí' : 'Sửa hạn / vị trí'
          )
        )
      );

      if (editingMeta) {
        const editForm = createEl('form', {
          className: 'subpanel',
          on: { submit: (e) => void handleSaveLotMeta(e) }
        });
        editForm.appendChild(createEl('h3', {}, 'Sửa hạn sử dụng & vị trí (I05)'));
        editForm.appendChild(
          createEl(
            'div',
            { className: 'fields' },
            createEl(
              'div',
              { className: 'field-group' },
              createEl('label', {}, 'Hạn sử dụng mới'),
              createEl('input', {
                className: 'input',
                attrs: { type: 'date', value: editExpiryDate },
                on: { change: (e) => { editExpiryDate = (e.target as HTMLInputElement).value; } }
              })
            ),
            createEl(
              'div',
              { className: 'field-group' },
              createEl('label', {}, 'Vị trí bảo quản mới'),
              createEl('input', {
                className: 'input',
                attrs: { type: 'text', value: editLocation },
                on: { input: (e) => { editLocation = (e.target as HTMLInputElement).value; } }
              })
            )
          )
        );
        editForm.appendChild(
          createEl(
            'label',
            { className: 'checkbox-row' },
            createEl('input', {
              attrs: { type: 'checkbox', checked: editConfirmExpired },
              on: {
                change: (e) => {
                  editConfirmExpired = (e.target as HTMLInputElement).checked;
                  render();
                }
              }
            }),
            createEl('span', {}, 'Xác nhận đặt hạn quá khứ (nếu đối soát)')
          )
        );
        if (editConfirmExpired) {
          editForm.appendChild(
            createEl(
              'div',
              { className: 'field-group' },
              createEl('label', {}, 'Lý do đối soát'),
              createEl('input', {
                className: 'input',
                attrs: { type: 'text', value: editReasonNote },
                on: { input: (e) => { editReasonNote = (e.target as HTMLInputElement).value; } }
              })
            )
          );
        }
        editForm.appendChild(
          createEl(
            'div',
            { className: 'actions' },
            createEl(
              'button',
              { className: 'btn btn--primary', attrs: { type: 'submit', disabled: editSubmitting } },
              editSubmitting ? 'Đang lưu…' : 'Lưu thông tin lô'
            )
          )
        );
        panel.appendChild(editForm);
      }

      // History timeline (I11)
      const historyBlock = createEl('div', { className: 'stack-md' });
      historyBlock.appendChild(
        createEl(
          'div',
          { className: 'card__head' },
          createEl('h3', {}, `Lịch sử biến động (${changesTotal || selectedChanges.length})`),
          createBadge('I11', 'muted')
        )
      );

      if (selectedChanges.length === 0) {
        historyBlock.appendChild(createEl('p', { className: 'muted' }, 'Chưa có lịch sử biến động.'));
      } else {
        const listEl = createEl('ul', { className: 'timeline' });
        for (const ch of selectedChanges) {
          const line = ch.lines.find((l) => l.lotId === lot.lotId) ?? ch.lines[0];
          listEl.appendChild(
            createEl(
              'li',
              { className: 'timeline__item' },
              createEl(
                'span',
                {},
                createEl('strong', {}, ch.type),
                line ? ` · ${line.quantityDelta}` : ''
              ),
              createEl('span', { className: 'timeline__time' }, ch.committedAt)
            )
          );
        }
        historyBlock.appendChild(listEl);
        const historyPagination = createPaginationBar({
          page: changesPage,
          pageSize: changesPageSize,
          total: changesTotal,
          onPageChange: (nextPage) => {
            void loadLotChangesPage(lot.lotId, nextPage);
          }
        });
        if (historyPagination) {
          historyBlock.appendChild(historyPagination);
        }
      }
      panel.appendChild(historyBlock);
    }

    return createEl(
      'div',
      {
        className: 'drawer-backdrop',
        on: {
          click: () => closeDrawer(true)
        }
      },
      panel
    );
  };

  const render = (): void => {
    clearChildren(container);
    const root = createEl('div', { className: 'stack-lg' });

    root.appendChild(
      createPageHeader({
        title: 'Kho thực phẩm',
        subtitle: 'Đồ trong tủ, món sắp hết hạn được dùng trước.',
        scopeLabel,
        actions: [
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: { click: (e) => openAddManualLotDialog(e.currentTarget as HTMLElement) }
            },
            createIcon('plus', 'sm'),
            'Thêm lô thủ công'
          ),
          createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button' },
              on: { click: () => onOpenStockChange(selectedLotId ?? undefined, 'USE') }
            },
            createIcon('sliders', 'sm'),
            'Ghi biến động kho'
          )
        ]
      })
    );

    if (banner) {
      root.appendChild(createBanner(banner.kind, banner.message));
    }

    // Urgent shelf for EXPIRING / EXPIRED lots
    const expiringLots = lots.filter((l) => l.state === 'EXPIRING');
    const expiredLots = lots.filter((l) => l.state === 'EXPIRED');
    const urgentCount = expiringLots.length + expiredLots.length;

    if (!loading && urgentCount > 0) {
      const parts: string[] = [];
      if (expiringLots.length > 0) {
        parts.push(`${expiringLots.length} lô sắp hết hạn`);
      }
      if (expiredLots.length > 0) {
        parts.push(`${expiredLots.length} lô đã hết hạn`);
      }
      root.appendChild(
        createEl(
          'div',
          { className: 'urgent-shelf' },
          createEl(
            'div',
            { className: 'urgent-shelf__text' },
            createEl('span', { className: 'urgent-shelf__title' }, 'Cần chú ý hôm nay'),
            createEl(
              'span',
              { className: 'urgent-shelf__sub' },
              `Hiện có ${parts.join(' và ')}. Ưu tiên chế biến đồ sắp hạn hoặc xử lý lô quá hạn.`
            )
          ),
          createEl(
            'a',
            {
              className: 'btn btn--culinary',
              attrs: { href: ROUTES['ui-14'].hash }
            },
            createIcon('sparkles', 'sm'),
            'Xem món gợi ý từ đồ sắp hạn'
          )
        )
      );
    }

    // Filter toolbar & state chips
    const searchForm = createEl('form', {
      className: 'stack-md',
      on: {
        submit: (e) => {
          e.preventDefault();
          void loadLots(1);
        }
      }
    });

    const toolbar = createEl(
      'div',
      { className: 'fridge-toolbar' },
      createEl(
        'div',
        { className: 'search-wrap' },
        createEl('span', { className: 'search-wrap__icon' }, createIcon('search', 'sm')),
        createEl('input', {
          id: 'ui08-q',
          className: 'input',
          attrs: {
            type: 'search',
            value: filterQ,
            placeholder: 'Tìm thực phẩm không dấu (ví dụ: ca chua)…',
            'aria-label': 'Tìm thực phẩm trong kho'
          },
          on: { input: (e) => { filterQ = (e.target as HTMLInputElement).value; } }
        })
      ),
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          { className: 'btn btn--primary btn--sm', attrs: { type: 'submit', disabled: loading } },
          createIcon('search', 'sm'),
          'Tìm'
        ),
        hasActiveFilters()
          ? createEl(
              'button',
              {
                className: 'btn btn--sm',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    filterQ = '';
                    filterCategoryId = '';
                    filterLocation = '';
                    filterState = '';
                    filterExpiryFrom = '';
                    filterExpiryTo = '';
                    void loadLots(1);
                  }
                }
              },
              createIcon('x', 'sm'),
              'Xóa bộ lọc'
            )
          : null
      )
    );

    const chipRow = createEl(
      'div',
      { className: 'chip-row', attrs: { role: 'group', 'aria-label': 'Lọc nhanh theo trạng thái lô' } },
      ...STATE_CHIPS.filter((chip) => QUICK_STATES.includes(chip.value)).map((chip) =>
        createEl(
          'button',
          {
            className: 'chip-btn',
            attrs: {
              type: 'button',
              'aria-pressed': filterState === chip.value ? 'true' : 'false'
            },
            on: {
              click: () => {
                filterState = chip.value;
                void loadLots(1);
              }
            }
          },
          chip.label
        )
      )
    );

    const advancedFilters = createEl(
      'div',
      { className: 'fields' },
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui08-state' } }, 'Trạng thái'),
        createEl(
          'select',
          {
            id: 'ui08-state',
            className: 'input',
            on: {
              change: (e) => {
                filterState = (e.target as HTMLSelectElement).value as '' | LotStateDto;
                void loadLots(1);
              }
            }
          },
          ...STATE_CHIPS.map((chip) =>
            createEl('option', { attrs: { value: chip.value, selected: filterState === chip.value } }, chip.label)
          )
        )
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui08-cat' } }, 'Danh mục'),
        createEl(
          'select',
          {
            id: 'ui08-cat',
            className: 'input',
            on: {
              change: (e) => {
                filterCategoryId = (e.target as HTMLSelectElement).value;
                void loadLots(1);
              }
            }
          },
          createEl('option', { attrs: { value: '', selected: filterCategoryId === '' } }, 'Tất cả danh mục'),
          ...categories.map((c) =>
            createEl('option', { attrs: { value: c.id, selected: filterCategoryId === c.id } }, c.label)
          )
        )
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui08-loc' } }, 'Vị trí bảo quản'),
        createEl('input', {
          id: 'ui08-loc',
          className: 'input',
          attrs: { type: 'text', value: filterLocation, placeholder: 'Ngăn mát, tủ đông…' },
          on: { input: (e) => { filterLocation = (e.target as HTMLInputElement).value; } }
        })
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui08-exp-from' } }, 'Hạn từ'),
        createEl('input', {
          id: 'ui08-exp-from',
          className: 'input',
          attrs: { type: 'date', value: filterExpiryFrom },
          on: { change: (e) => { filterExpiryFrom = (e.target as HTMLInputElement).value; void loadLots(1); } }
        })
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui08-exp-to' } }, 'Hạn đến'),
        createEl('input', {
          id: 'ui08-exp-to',
          className: 'input',
          attrs: { type: 'date', value: filterExpiryTo },
          on: { change: (e) => { filterExpiryTo = (e.target as HTMLInputElement).value; void loadLots(1); } }
        })
      )
    );

    const filterCount = advancedFilterCount();
    searchForm.appendChild(toolbar);
    searchForm.appendChild(chipRow);
    chipRow.appendChild(
      createEl(
        'details',
        {
          className: 'filter-details',
          attrs: { open: filtersOpen || filterCount > 0 ? true : undefined },
          on: {
            toggle: (e) => {
              filtersOpen = (e.currentTarget as HTMLDetailsElement).open;
            }
          }
        },
        createEl(
          'summary',
          { className: 'btn btn--sm' },
          createIcon('sliders', 'sm'),
          filterCount > 0 ? `Lọc (${filterCount})` : 'Lọc thêm'
        ),
        advancedFilters
      )
    );

    root.appendChild(
      createCard({
        body: searchForm
      })
    );

    // Produce Grid — strictly 1 card per lot (never merging same-name lots)
    if (loading) {
      root.appendChild(createSkeletonPlaceholder('Đang tải danh sách lô trong kho…', 5));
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
                { className: 'btn btn--primary', attrs: { type: 'button' }, on: { click: () => void loadLots() } },
                createIcon('refresh', 'sm'),
                'Thử tải lại'
              )
            )
          ]
        })
      );
    } else if (lots.length === 0) {
      root.appendChild(
        createEmptyState({
          icon: 'package',
          title: hasActiveFilters() ? 'Không tìm thấy lô phù hợp bộ lọc' : 'Kho thực phẩm đang trống',
          description: hasActiveFilters()
            ? 'Thử xóa bộ lọc hoặc đổi từ khóa tìm kiếm.'
            : 'Bạn có thể mua hàng từ danh sách để tự động nhập kho hoặc thêm lô thủ công ngay bây giờ.',
          action: createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: { click: (e) => openAddManualLotDialog(e.currentTarget as HTMLElement) }
            },
            createIcon('plus', 'sm'),
            'Thêm lô đầu tiên'
          )
        })
      );
    } else {
      const produceGrid = createEl('div', { className: 'produce-grid' });
      for (const lot of lots) {
        const catName = categoryLabel(lot.categoryId);
        const { icon, toneClass } = pickCategoryIcon(catName);
        const toneCls = lotCardToneClass(lot.state);
        const selectedCls = selectedLotId === lot.lotId ? ' produce-card--selected' : '';

        const cardBtn = createEl(
          'button',
          {
            className: `produce-card ${toneCls}${selectedCls}`.trim(),
            attrs: { type: 'button', 'aria-expanded': selectedLotId === lot.lotId ? 'true' : 'false' },
            on: { click: (e) => void loadLotDetail(lot.lotId, e.currentTarget as HTMLElement) }
          },
          createEl(
            'div',
            { className: 'produce-card__head' },
            createEl('span', { className: `produce-icon ${toneClass}` }, createIcon(icon, 'md')),
            createEl('span', { className: lotStateBadgeClass(lot.state) }, lotStateLabel(lot.state))
          ),
          createEl(
            'div',
            {},
            createEl('div', { className: 'produce-card__title' }, lot.enteredName),
            createEl('div', { className: 'field-hint mono' }, `Lô #${lot.lotId.slice(0, 6)} · ${catName}`)
          ),
          createEl(
            'div',
            { className: 'produce-card__qty-row' },
            createEl(
              'span',
              { className: 'produce-card__qty' },
              formatQtyWithUnit(lot.quantity, conversionLabel(lot.conversionId))
            ),
            createEl('span', { className: 'produce-card__zone' }, lot.storageLocation)
          ),
          buildFefoMeter(lot),
          createEl(
            'div',
            { className: 'produce-card__foot' },
            createEl('span', { className: 'tabular' }, `Hạn: ${lot.expiryDate}`),
            createEl('span', {}, 'Chi tiết →')
          )
        );

        produceGrid.appendChild(cardBtn);
      }

      root.appendChild(produceGrid);
      const lotsPagination = createPaginationBar({
        page: currentPage,
        pageSize,
        total: totalLots,
        disabled: loading,
        onPageChange: (nextPage) => {
          void loadLots(nextPage);
        }
      });
      if (lotsPagination) {
        root.appendChild(lotsPagination);
      }
    }

    container.appendChild(root);

    const drawer = renderDrawer();
    if (drawer) {
      container.appendChild(drawer);
    }
  };

  render();
  void loadCatalog();
  void loadLots();
  if (initialLotId) {
    void loadLotDetail(initialLotId);
  }

  return () => {
    disposed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', onKeyDown);
    }
    if (activeDialogClose) {
      activeDialogClose();
      activeDialogClose = null;
    }
  };
}
