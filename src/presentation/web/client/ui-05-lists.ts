/**
 * UI-05 · Danh sách mua sắm (UC-05: S01, S03, S05, K01).
 * - Lọc danh sách theo kỳ (DAY/WEEK), trạng thái (DRAFT/SHOPPING/COMPLETED), khoảng ngày.
 * - Tạo danh sách mới (kỳ ngày cùng ngày, kỳ tuần 1–7 ngày, >= 1 mặt hàng, lượng > 0).
 * - Ẩn danh sách sau hộp xác nhận (giữ lịch sử).
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CatalogOptionDto,
  type CreateListRequestDto,
  type FoodInputDto,
  type ListStatusDto,
  type ListSummaryDto,
  type PeriodTypeDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createKpiGrid,
  createMeterBar,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder,
  createStatCard,
  type SemanticTone
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  openConfirmDialog
} from './dom-safe.js';
import { createIcon } from './icons.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_INPUT_REGEX = /^\d+(?:\.\d{1,12})?$/;

export function listStatusLabel(status: ListStatusDto): string {
  switch (status) {
    case 'DRAFT':
      return 'Nháp';
    case 'SHOPPING':
      return 'Đang mua';
    case 'COMPLETED':
      return 'Hoàn thành';
  }
}

export function periodTypeLabel(periodType: PeriodTypeDto): string {
  return periodType === 'DAY' ? 'Ngày' : 'Tuần';
}

export function formatPeriodRange(startDate: string, endDate: string): string {
  return startDate === endDate ? startDate : `${startDate} → ${endDate}`;
}

export function validatePositiveDecimalInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'Vui lòng nhập số lượng dương.';
  }
  if (!DECIMAL_INPUT_REGEX.test(trimmed)) {
    return 'Số lượng phải là số thập phân dương, tối đa 12 chữ số lẻ (không dùng dạng mũ).';
  }
  if (Number(trimmed) <= 0) {
    return 'Số lượng phải lớn hơn 0.';
  }
  return null;
}

export function validateShoppingPeriod(
  periodType: PeriodTypeDto,
  startDate: string,
  endDate: string
): string | null {
  if (!ISO_DATE_REGEX.test(startDate) || !ISO_DATE_REGEX.test(endDate)) {
    return 'Ngày bắt đầu và kết thúc phải đúng định dạng YYYY-MM-DD.';
  }
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return 'Ngày không hợp lệ.';
  }
  const diffDays = Math.round((endMs - startMs) / 86_400_000) + 1;
  if (periodType === 'DAY') {
    if (startDate !== endDate) {
      return 'Kỳ ngày phải có ngày bắt đầu trùng ngày kết thúc.';
    }
    return null;
  }
  if (diffDays < 1 || diffDays > 7) {
    return 'Kỳ tuần phải kéo dài từ 1 đến 7 ngày.';
  }
  return null;
}

export function validateCreateListDraft(input: {
  readonly name: string;
  readonly periodType: PeriodTypeDto;
  readonly startDate: string;
  readonly endDate: string;
  readonly items: readonly {
    readonly enteredName: string;
    readonly quantity: string;
    readonly conversionId: string;
  }[];
}): { readonly valid: boolean; readonly fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  const trimmedName = input.name.trim();
  if (!trimmedName || trimmedName.length > 120) {
    fieldErrors.name = 'Tên danh sách phải từ 1 đến 120 ký tự.';
  }
  const periodErr = validateShoppingPeriod(input.periodType, input.startDate, input.endDate);
  if (periodErr) {
    fieldErrors.endDate = periodErr;
  }
  if (input.items.length === 0) {
    fieldErrors.items = 'Danh sách cần ít nhất 1 mặt hàng.';
  }
  input.items.forEach((item, idx) => {
    if (!item.enteredName.trim()) {
      fieldErrors[`items[${idx}].enteredName`] = 'Vui lòng nhập hoặc chọn tên thực phẩm.';
    }
    const qtyErr = validatePositiveDecimalInput(item.quantity);
    if (qtyErr) {
      fieldErrors[`items[${idx}].quantity`] = qtyErr;
    }
    if (!item.conversionId) {
      fieldErrors[`items[${idx}].conversionId`] = 'Vui lòng chọn đơn vị quy đổi.';
    }
  });
  return { valid: Object.keys(fieldErrors).length === 0, fieldErrors };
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

function listStatusMeterSpec(status: ListStatusDto): {
  readonly percent: number;
  readonly tone: 'ok' | 'warn' | 'info';
  readonly valueText: string;
} {
  switch (status) {
    case 'DRAFT':
      return { percent: 15, tone: 'info', valueText: 'Nháp' };
    case 'SHOPPING':
      return { percent: 60, tone: 'warn', valueText: 'Đang mua' };
    case 'COMPLETED':
      return { percent: 100, tone: 'ok', valueText: 'Hoàn thành' };
  }
}

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface Ui05ListsOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly onOpenList: (listId: string) => void;
}

interface DraftItemRow {
  foodId: string;
  enteredName: string;
  categoryOverrideId: string;
  quantity: string;
  conversionId: string;
}

export function mountUi05Lists(options: Ui05ListsOptions): () => void {
  const { container, api, scopeId, scopeLabel, onOpenList } = options;
  let disposed = false;
  let loading = false;
  let lists: readonly ListSummaryDto[] = [];
  let currentPage = 1;
  let pageSize = 50;
  let totalLists = 0;
  let loadError: string | null = null;

  let filterPeriod: '' | PeriodTypeDto = '';
  let filterStatus: '' | ListStatusDto = '';
  let filterFrom = '';
  let filterTo = '';

  let foods: readonly CatalogOptionDto[] = [];
  let categories: readonly CatalogOptionDto[] = [];
  let conversions: readonly CatalogOptionDto[] = [];

  let showCreateForm = false;
  let submitting = false;
  let formName = '';
  let formPeriodType: PeriodTypeDto = 'DAY';
  let formStartDate = todayIsoDate();
  let formEndDate = todayIsoDate();
  let draftItems: DraftItemRow[] = [
    { foodId: '', enteredName: '', categoryOverrideId: '', quantity: '', conversionId: '' }
  ];
  let formErrors: Record<string, string> = {};
  let banner: { readonly kind: 'info' | 'success' | 'warn' | 'error'; readonly message: string } | null =
    null;

  const activeFilterCount = (): number =>
    [filterPeriod, filterStatus, filterFrom, filterTo].filter(Boolean).length;
  const hasActiveFilters = (): boolean => activeFilterCount() > 0;
  // Bộ lọc gập mặc định; tự mở khi đang lọc. Giữ trạng thái vì màn vẽ lại sau mỗi lần tải.
  let filtersOpen = false;

  const loadCatalogOptions = async (): Promise<void> => {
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
      if (draftItems[0] && !draftItems[0].conversionId && conversions[0]) {
        draftItems[0].conversionId = conversions[0].id;
      }
      render();
    } catch {
      // Non-fatal; user can retry when opening create form
    }
  };

  const loadLists = async (targetPage = currentPage): Promise<void> => {
    currentPage = targetPage;
    loading = true;
    loadError = null;
    render();
    try {
      const page = await api.listShoppingLists(scopeId, {
        periodType: filterPeriod || undefined,
        status: filterStatus || undefined,
        fromDate: filterFrom || undefined,
        toDate: filterTo || undefined,
        page: currentPage,
        pageSize
      });
      if (disposed) {
        return;
      }
      lists = page.items;
      currentPage = page.page;
      pageSize = page.pageSize;
      totalLists = page.total;
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        loadError = error.message;
      } else {
        loadError = 'Không tải được danh sách mua sắm.';
      }
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  };

  const handleHideList = (list: ListSummaryDto, triggerEl: HTMLElement): void => {
    openConfirmDialog({
      title: `Ẩn danh sách “${list.name}”?`,
      message: 'Danh sách sẽ được ẩn khỏi danh mục làm việc; lịch sử mua và lô kho đã nhập vẫn được giữ.',
      confirmLabel: 'Xác nhận ẩn',
      danger: true,
      triggerEl,
      onConfirm: async () => {
        try {
          await api.hideShoppingList(scopeId, list.listId, {
            expectedListVersion: list.version,
            confirmed: true
          });
          banner = { kind: 'success', message: `Đã ẩn danh sách “${list.name}”.` };
          await loadLists();
        } catch (error) {
          if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
            banner = { kind: 'error', message: error.message };
            if (error instanceof ApiHttpError && error.status === 409) {
              await loadLists();
            } else {
              render();
            }
          }
        }
      }
    });
  };

  const handleCreateSubmit = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    const validation = validateCreateListDraft({
      name: formName,
      periodType: formPeriodType,
      startDate: formStartDate,
      endDate: formEndDate,
      items: draftItems
    });
    if (!validation.valid) {
      formErrors = validation.fieldErrors;
      banner = { kind: 'error', message: 'Vui lòng kiểm tra lại các trường bị lỗi.' };
      render();
      return;
    }

    submitting = true;
    formErrors = {};
    banner = null;
    render();

    const payload: CreateListRequestDto = {
      name: formName.trim(),
      periodType: formPeriodType,
      startDate: formStartDate,
      endDate: formEndDate,
      items: draftItems.map(
        (row): FoodInputDto => ({
          foodId: row.foodId || null,
          enteredName: row.enteredName.trim(),
          categoryOverrideId: row.categoryOverrideId || null,
          quantity: row.quantity.trim(),
          conversionId: row.conversionId
        })
      )
    };

    try {
      const created = await api.createShoppingList(scopeId, payload);
      if (disposed) {
        return;
      }
      showCreateForm = false;
      formName = '';
      draftItems = [
        {
          foodId: '',
          enteredName: '',
          categoryOverrideId: '',
          quantity: '',
          conversionId: conversions[0]?.id ?? ''
        }
      ];
      banner = { kind: 'success', message: 'Đã tạo danh sách mua sắm mới.' };
      await loadLists();
      onOpenList(created.listId);
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError) {
        const nextErrors: Record<string, string> = {};
        for (const fe of error.fieldErrors) {
          nextErrors[fe.field] = fe.message;
        }
        formErrors = nextErrors;
        banner = { kind: 'error', message: error.message };
      } else if (error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
      }
    } finally {
      if (!disposed) {
        submitting = false;
        render();
      }
    }
  };

  const openCreateForm = (): void => {
    showCreateForm = true;
    render();
    focusElement(container.querySelector<HTMLElement>('#ui05-create-name'));
  };

  const renderCreateForm = (): HTMLElement => {
    const form = createEl('form', {
      className: 'stack-md',
      attrs: { novalidate: true },
      on: { submit: (e) => void handleCreateSubmit(e) }
    });

    const nameInput = createEl('input', {
      id: 'ui05-create-name',
      className: 'input',
      attrs: {
        type: 'text',
        value: formName,
        placeholder: 'Ví dụ: Chợ cuối tuần',
        'aria-invalid': formErrors.name ? 'true' : undefined
      },
      on: {
        input: (e) => {
          formName = (e.target as HTMLInputElement).value;
        }
      }
    });

    const periodSelect = createEl(
      'select',
      {
        id: 'ui05-create-period',
        className: 'input',
        on: {
          change: (e) => {
            formPeriodType = (e.target as HTMLSelectElement).value as PeriodTypeDto;
            if (formPeriodType === 'DAY') {
              formEndDate = formStartDate;
            }
            render();
          }
        }
      },
      createEl('option', { attrs: { value: 'DAY', selected: formPeriodType === 'DAY' } }, 'Kỳ ngày'),
      createEl('option', { attrs: { value: 'WEEK', selected: formPeriodType === 'WEEK' } }, 'Kỳ tuần (1–7 ngày)')
    );

    const startInput = createEl('input', {
      id: 'ui05-create-start',
      className: 'input',
      attrs: { type: 'date', value: formStartDate },
      on: {
        change: (e) => {
          formStartDate = (e.target as HTMLInputElement).value;
          if (formPeriodType === 'DAY') {
            formEndDate = formStartDate;
            render();
          }
        }
      }
    });

    const endInput = createEl('input', {
      id: 'ui05-create-end',
      className: 'input',
      attrs: {
        type: 'date',
        value: formEndDate,
        'aria-invalid': formErrors.endDate ? 'true' : undefined
      },
      on: {
        change: (e) => {
          formEndDate = (e.target as HTMLInputElement).value;
        }
      }
    });

    form.appendChild(
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui05-create-name' } }, 'Tên danh sách'),
          nameInput,
          formErrors.name ? createEl('span', { className: 'field-error' }, formErrors.name) : null
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui05-create-period' } }, 'Loại kỳ'),
          periodSelect
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui05-create-start' } }, 'Từ ngày'),
          startInput
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui05-create-end' } }, 'Đến ngày'),
          endInput,
          formErrors.endDate ? createEl('span', { className: 'field-error' }, formErrors.endDate) : null
        )
      )
    );

    form.appendChild(
      createEl(
        'div',
        { className: 'card__head' },
        createEl('h3', {}, `Mặt hàng cần mua (${draftItems.length} dòng)`),
        createBadge('Tối thiểu 1 mặt hàng', 'info')
      )
    );
    if (formErrors.items) {
      form.appendChild(createEl('p', { className: 'field-error' }, formErrors.items));
    }

    draftItems.forEach((row, idx) => {
      const foodSelect = createEl(
        'select',
        {
          className: 'input',
          attrs: { 'aria-label': `Thực phẩm chuẩn dòng ${idx + 1}` },
          on: {
            change: (e) => {
              const selectedId = (e.target as HTMLSelectElement).value;
              row.foodId = selectedId;
              const matched = foods.find((f) => f.id === selectedId);
              if (matched) {
                row.enteredName = matched.label;
              }
              render();
            }
          }
        },
        createEl('option', { attrs: { value: '' } }, '— Nhập tự do (nhóm Khác) —'),
        ...foods.map((f) =>
          createEl('option', { attrs: { value: f.id, selected: row.foodId === f.id } }, f.label)
        )
      );

      const enteredNameInput = createEl('input', {
        className: 'input',
        attrs: {
          type: 'text',
          value: row.enteredName,
          placeholder: 'Tên mặt hàng',
          'aria-invalid': formErrors[`items[${idx}].enteredName`] ? 'true' : undefined
        },
        on: {
          input: (e) => {
            row.enteredName = (e.target as HTMLInputElement).value;
          }
        }
      });

      const qtyInput = createEl('input', {
        className: 'input',
        attrs: {
          type: 'text',
          inputmode: 'decimal',
          value: row.quantity,
          placeholder: 'Ví dụ: 500',
          'aria-invalid': formErrors[`items[${idx}].quantity`] ? 'true' : undefined
        },
        on: {
          input: (e) => {
            row.quantity = (e.target as HTMLInputElement).value;
          }
        }
      });

      const convSelect = createEl(
        'select',
        {
          className: 'input',
          attrs: {
            'aria-label': `Đơn vị dòng ${idx + 1}`,
            'aria-invalid': formErrors[`items[${idx}].conversionId`] ? 'true' : undefined
          },
          on: {
            change: (e) => {
              row.conversionId = (e.target as HTMLSelectElement).value;
            }
          }
        },
        createEl('option', { attrs: { value: '' } }, '— Chọn đơn vị —'),
        ...conversions.map((c) =>
          createEl(
            'option',
            { attrs: { value: c.id, selected: row.conversionId === c.id } },
            c.label
          )
        )
      );

      const catSelect = createEl(
        'select',
        {
          className: 'input',
          attrs: { 'aria-label': `Nhóm thực phẩm dòng ${idx + 1}` },
          on: {
            change: (e) => {
              row.categoryOverrideId = (e.target as HTMLSelectElement).value;
            }
          }
        },
        createEl('option', { attrs: { value: '' } }, 'Mặc định theo thực phẩm'),
        ...categories.map((cat) =>
          createEl(
            'option',
            { attrs: { value: cat.id, selected: row.categoryOverrideId === cat.id } },
            cat.label
          )
        )
      );

      const card = createEl(
        'div',
        { className: 'item-row-card' },
        createEl(
          'div',
          { className: 'fields' },
          createEl('div', { className: 'field-group' }, createEl('label', {}, 'Thực phẩm chuẩn'), foodSelect),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Tên hiển thị'),
            enteredNameInput,
            formErrors[`items[${idx}].enteredName`]
              ? createEl('span', { className: 'field-error' }, formErrors[`items[${idx}].enteredName`])
              : null
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Số lượng'),
            qtyInput,
            formErrors[`items[${idx}].quantity`]
              ? createEl('span', { className: 'field-error' }, formErrors[`items[${idx}].quantity`])
              : null
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', {}, 'Đơn vị quy đổi'),
            convSelect,
            formErrors[`items[${idx}].conversionId`]
              ? createEl('span', { className: 'field-error' }, formErrors[`items[${idx}].conversionId`])
              : null
          ),
          createEl('div', { className: 'field-group' }, createEl('label', {}, 'Ghi đè danh mục (tùy chọn)'), catSelect)
        ),
        draftItems.length > 1
          ? createEl(
              'div',
              { className: 'actions' },
              createEl(
                'button',
                {
                  className: 'btn btn--sm',
                  attrs: { type: 'button' },
                  on: {
                    click: () => {
                      draftItems = draftItems.filter((_, i) => i !== idx);
                      render();
                    }
                  }
                },
                createIcon('trash', 'sm'),
                'Xóa dòng này'
              )
            )
          : null
      );
      form.appendChild(card);
    });

    form.appendChild(
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button', disabled: submitting },
            on: {
              click: () => {
                draftItems = [
                  ...draftItems,
                  {
                    foodId: '',
                    enteredName: '',
                    categoryOverrideId: '',
                    quantity: '',
                    conversionId: conversions[0]?.id ?? ''
                  }
                ];
                render();
              }
            }
          },
          createIcon('plus', 'sm'),
          'Thêm dòng mặt hàng'
        ),
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button', disabled: submitting },
            on: {
              click: () => {
                showCreateForm = false;
                formErrors = {};
                render();
              }
            }
          },
          'Hủy'
        ),
        createEl(
          'button',
          {
            className: 'btn btn--primary',
            attrs: { type: 'submit', disabled: submitting }
          },
          createIcon('check-circle', 'sm'),
          submitting ? 'Đang tạo…' : 'Lưu danh sách'
        )
      )
    );

    return createCard({
      title: 'Tạo danh sách mua sắm mới',
      subtitle: 'Kỳ ngày trùng ngày bắt đầu và kết thúc; kỳ tuần kéo dài 1–7 ngày.',
      body: form
    });
  };

  const render = (): void => {
    clearChildren(container);

    const root = createEl('div', { className: 'stack-lg' });

    const createToggleBtn = createEl(
      'button',
      {
        className: 'btn btn--primary',
        attrs: { type: 'button' },
        on: {
          click: () => {
            if (showCreateForm) {
              showCreateForm = false;
              render();
            } else {
              openCreateForm();
            }
          }
        }
      },
      createIcon(showCreateForm ? 'x' : 'plus', 'sm'),
      showCreateForm ? 'Đóng biểu mẫu tạo' : 'Tạo danh sách mới'
    );

    const reloadBtn = createEl(
      'button',
      {
        className: 'btn btn-reload',
        attrs: { type: 'button', disabled: loading },
        on: { click: () => void loadLists() }
      },
      createIcon('refresh', 'sm'),
      'Tải lại'
    );

    root.appendChild(
      createPageHeader({
        title: 'Danh sách mua sắm',
        subtitle: 'Lập và theo dõi danh sách đi chợ theo ngày hoặc tuần, mua xong nhập thẳng vào kho.',
        scopeLabel,
        actions: [createToggleBtn, reloadBtn]
      })
    );

    if (banner) {
      root.appendChild(createBanner(banner.kind, banner.message));
    }

    // KPI summary by status
    const draftCount = lists.filter((l) => l.status === 'DRAFT').length;
    const shoppingCount = lists.filter((l) => l.status === 'SHOPPING').length;
    const completedCount = lists.filter((l) => l.status === 'COMPLETED').length;

    root.appendChild(
      createKpiGrid([
        createStatCard({
          label: 'Nháp',
          value: String(draftCount),
          hint: 'Chưa bắt đầu mua',
          tone: 'info',
          icon: 'calendar'
        }),
        createStatCard({
          label: 'Đang mua',
          value: String(shoppingCount),
          hint: 'Đang đi chợ đồng bộ',
          tone: 'warn',
          icon: 'shopping-bag'
        }),
        createStatCard({
          label: 'Hoàn thành',
          value: String(completedCount),
          hint: 'Đã mua đủ mặt hàng',
          tone: 'ok',
          icon: 'check-circle'
        })
      ])
    );

    // Create form (if toggled open)
    if (showCreateForm) {
      root.appendChild(renderCreateForm());
    }

    // Filter card
    const periodFilterEl = createEl(
      'select',
      {
        id: 'ui05-filter-period',
        className: 'input',
        on: {
          change: (e) => {
            filterPeriod = (e.target as HTMLSelectElement).value as '' | PeriodTypeDto;
            void loadLists(1);
          }
        }
      },
      createEl('option', { attrs: { value: '', selected: filterPeriod === '' } }, 'Tất cả kỳ'),
      createEl('option', { attrs: { value: 'DAY', selected: filterPeriod === 'DAY' } }, 'Ngày'),
      createEl('option', { attrs: { value: 'WEEK', selected: filterPeriod === 'WEEK' } }, 'Tuần')
    );

    const statusFilterEl = createEl(
      'select',
      {
        id: 'ui05-filter-status',
        className: 'input',
        on: {
          change: (e) => {
            filterStatus = (e.target as HTMLSelectElement).value as '' | ListStatusDto;
            void loadLists(1);
          }
        }
      },
      createEl('option', { attrs: { value: '', selected: filterStatus === '' } }, 'Tất cả trạng thái'),
      createEl('option', { attrs: { value: 'DRAFT', selected: filterStatus === 'DRAFT' } }, 'Nháp'),
      createEl('option', { attrs: { value: 'SHOPPING', selected: filterStatus === 'SHOPPING' } }, 'Đang mua'),
      createEl('option', { attrs: { value: 'COMPLETED', selected: filterStatus === 'COMPLETED' } }, 'Hoàn thành')
    );

    const fromInput = createEl('input', {
      id: 'ui05-filter-from',
      className: 'input',
      attrs: { type: 'date', value: filterFrom },
      on: {
        change: (e) => {
          filterFrom = (e.target as HTMLInputElement).value;
          void loadLists(1);
        }
      }
    });

    const toInput = createEl('input', {
      id: 'ui05-filter-to',
      className: 'input',
      attrs: { type: 'date', value: filterTo },
      on: {
        change: (e) => {
          filterTo = (e.target as HTMLInputElement).value;
          void loadLists(1);
        }
      }
    });

    const clearFilterBtn = hasActiveFilters()
      ? createEl(
          'button',
          {
            className: 'btn btn--sm',
            attrs: { type: 'button' },
            on: {
              click: () => {
                filterPeriod = '';
                filterStatus = '';
                filterFrom = '';
                filterTo = '';
                void loadLists(1);
              }
            }
          },
          createIcon('x', 'sm'),
          'Xóa bộ lọc'
        )
      : null;

    const filterCount = activeFilterCount();
    root.appendChild(
      createEl(
        'details',
        {
          className: 'card filter-details',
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
          filterCount > 0 ? `Lọc (${filterCount})` : 'Lọc'
        ),
        createEl(
          'div',
          { className: 'fields' },
          createEl('div', { className: 'field-group' }, createEl('label', { attrs: { for: 'ui05-filter-period' } }, 'Kỳ'), periodFilterEl),
          createEl('div', { className: 'field-group' }, createEl('label', { attrs: { for: 'ui05-filter-status' } }, 'Trạng thái'), statusFilterEl),
          createEl('div', { className: 'field-group' }, createEl('label', { attrs: { for: 'ui05-filter-from' } }, 'Từ ngày'), fromInput),
          createEl('div', { className: 'field-group' }, createEl('label', { attrs: { for: 'ui05-filter-to' } }, 'Đến ngày'), toInput)
        ),
        clearFilterBtn
      )
    );

    // Main list area
    if (loading) {
      root.appendChild(createSkeletonPlaceholder('Đang tải danh sách mua sắm…', 4));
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
                { className: 'btn btn--primary', attrs: { type: 'button' }, on: { click: () => void loadLists() } },
                createIcon('refresh', 'sm'),
                'Thử tải lại'
              )
            )
          ]
        })
      );
    } else if (lists.length === 0) {
      const emptyAction = hasActiveFilters()
        ? createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  filterPeriod = '';
                  filterStatus = '';
                  filterFrom = '';
                  filterTo = '';
                  void loadLists();
                }
              }
            },
            'Xóa bộ lọc để xem tất cả'
          )
        : createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: { click: () => openCreateForm() }
            },
            createIcon('plus', 'sm'),
            'Tạo danh sách đầu tiên'
          );

      root.appendChild(
        createEmptyState({
          icon: 'shopping-bag',
          title: hasActiveFilters()
            ? 'Không có danh sách phù hợp bộ lọc'
            : 'Chưa có danh sách mua sắm nào',
          description: hasActiveFilters()
            ? 'Hãy thử đổi khoảng ngày, loại kỳ hoặc xóa bộ lọc hiện tại.'
            : 'Tạo danh sách đi chợ theo ngày hoặc tuần để cả nhà cùng đánh dấu khi mua.',
          action: emptyAction
        })
      );
    } else {
      const tbody = createEl('tbody');
      // Danh sách đang đi chợ lên đầu (sort ổn định, giữ thứ tự server cho phần còn lại).
      const ordered = [...lists].sort(
        (a, b) => Number(b.status === 'SHOPPING') - Number(a.status === 'SHOPPING')
      );
      for (const item of ordered) {
        const meterSpec = listStatusMeterSpec(item.status);
        const openBtn = createEl(
          'button',
          {
            className: 'btn btn--primary btn--sm',
            attrs: { type: 'button' },
            on: { click: () => onOpenList(item.listId) }
          },
          'Mở chi tiết'
        );
        const hideBtn = createEl(
          'button',
          {
            className: 'btn btn--sm',
            attrs: { type: 'button' },
            on: { click: (e) => handleHideList(item, e.currentTarget as HTMLElement) }
          },
          'Ẩn'
        );

        tbody.appendChild(
          createEl(
            'tr',
            {
              className: 'list-row',
              attrs: { tabindex: '0' },
              on: {
                // Điện thoại: chạm cả thẻ để mở (nút "Mở chi tiết" bị ẩn ở màn hẹp).
                click: (e) => {
                  if (!(e.target as HTMLElement).closest('button') && window.matchMedia('(max-width: 600px)').matches) {
                    onOpenList(item.listId);
                  }
                },
                keydown: (e) => {
                  const ke = e as KeyboardEvent;
                  if (
                    (ke.key === 'Enter' || ke.key === ' ') &&
                    ke.target === ke.currentTarget &&
                    window.matchMedia('(max-width: 600px)').matches
                  ) {
                    ke.preventDefault();
                    onOpenList(item.listId);
                  }
                }
              }
            },
            createEl(
              'td',
              { className: 'list-row__name', attrs: { 'data-label': 'Danh sách' } },
              createEl(
                'div',
                { className: 'list-title-cell' },
                createEl('strong', {}, item.name)
              )
            ),
            createEl(
              'td',
              { className: 'list-row__period', attrs: { 'data-label': 'Kỳ' } },
              createEl(
                'div',
                { className: 'list-period-cell' },
                createBadge(periodTypeLabel(item.periodType), 'muted'),
                createEl('span', { className: 'tabular' }, formatPeriodRange(item.startDate, item.endDate))
              )
            ),
            createEl(
              'td',
              { className: 'list-row__status', attrs: { 'data-label': 'Trạng thái' } },
              createEl(
                'div',
                { className: 'list-progress-cell' },
                createBadge(listStatusLabel(item.status), listStatusTone(item.status)),
                createMeterBar({
                  percent: meterSpec.percent,
                  tone: meterSpec.tone,
                  label: 'Giai đoạn',
                  valueText: meterSpec.valueText
                })
              )
            ),
            createEl(
              'td',
              { className: 'desktop-only', attrs: { 'data-label': 'Thao tác' } },
              createEl('div', { className: 'actions' }, openBtn, hideBtn)
            )
          )
        );
      }

      root.appendChild(
        createCard({
          title: `Danh sách hiện có (${totalLists || lists.length})`,
          body: createEl(
            'table',
            { className: 'data-table list-table' },
            createEl(
              'thead',
              {},
              createEl(
                'tr',
                {},
                createEl('th', { attrs: { scope: 'col' } }, 'Danh sách'),
                createEl('th', { attrs: { scope: 'col' } }, 'Kỳ'),
                createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái & tiến độ'),
                createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
              )
            ),
            tbody
          ),
          footer: createPaginationBar({
            page: currentPage,
            pageSize,
            total: totalLists,
            disabled: loading,
            onPageChange: (nextPage) => {
              void loadLists(nextPage);
            }
          })
        })
      );
    }

    container.appendChild(root);
  };

  render();
  void loadCatalogOptions();
  void loadLists();

  return () => {
    disposed = true;
  };
}
