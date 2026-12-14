/**
 * UI-05 · Đi chợ: các danh sách (UC-05, mockup-v4 lists.html).
 * - Danh sách đang mua / đang lập là dòng; "Đã xong (n)" thu gọn.
 * - Một nút chính "Danh sách mới" mở bảng trượt: tên, một ngày / cả tuần, ngày đi chợ, món đầu tiên
 *   (máy chủ bắt buộc danh sách có ít nhất 1 món).
 * Hàm kiểm dữ liệu và thêm nhanh món dùng chung với UI-06.
 */

import {
  ApiClient,
  ApiNetworkError,
  type CatalogOptionDto,
  type FoodInputDto,
  type ListStatusDto,
  type ListSummaryDto,
  type PeriodTypeDto
} from './api-client.js';
import { UNSURE_RELOAD_TEXT, formatQtyWithUnit, plainErrorText, unitSymbol } from './components.js';
import { clearChildren, createEl, focusElement } from './dom-safe.js';
import { addDays, vnBusinessDate } from './home-today.js';
import { createButton, createDot, createErrBox, createList, createListRow, openSheet, showErr } from './ui-kit.js';

export { createErrBox, showErr } from './ui-kit.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_INPUT_REGEX = /^\d+(?:\.\d{1,12})?$/;

export function listStatusLabel(status: ListStatusDto): string {
  switch (status) {
    case 'DRAFT':
      return 'Đang lập';
    case 'SHOPPING':
      return 'Đang mua';
    case 'COMPLETED':
      return 'Đã xong';
  }
}

export function periodTypeLabel(periodType: PeriodTypeDto): string {
  return periodType === 'DAY' ? 'Ngày' : 'Tuần';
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


const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

/** "dd/mm"; thêm "/yyyy" khi khác năm với `today`. */
export function formatShortDate(date: string, today?: string): string {
  const [y, m, d] = date.split('-');
  const short = `${d ?? ''}/${m ?? ''}`;
  return today && today.slice(0, 4) !== y ? `${short}/${y ?? ''}` : short;
}

/** "Thứ Bảy, 19/12" cho danh sách một ngày, "Tuần 14/12 – 20/12" cho cả tuần. */
export function formatListWhen(periodType: PeriodTypeDto, startDate: string, endDate: string): string {
  if (periodType === 'WEEK') {
    return `Tuần ${formatShortDate(startDate)} – ${formatShortDate(endDate)}`;
  }
  const weekday = WEEKDAYS[new Date(`${startDate}T00:00:00Z`).getUTCDay()] ?? '';
  return `${weekday}, ${formatShortDate(startDate)}`;
}

/** Ngày cuối của kỳ: một ngày thì trùng ngày đầu, cả tuần thì 7 ngày. */
export function periodEndDate(periodType: PeriodTypeDto, startDate: string): string {
  return periodType === 'WEEK' ? addDays(startDate, 6) : startDate;
}

/** Đơn vị ngắn của một quy đổi: "Kilogam (kg → g)" → "kg", "Bó (bo)" → "bó"; '' khi không biết. */
export function unitFor(conversionId: string, conversions: readonly CatalogOptionDto[]): string {
  const label = conversions.find((c) => c.id === conversionId)?.label;
  return label ? unitSymbol(label) : '';
}

/** "2 bó", "1.5 kg": bỏ số 0 thừa của API, đơn vị lấy theo quy đổi. */
export function formatQtyFor(quantity: string, conversionId: string, conversions: readonly CatalogOptionDto[]): string {
  return formatQtyWithUnit(quantity, unitFor(conversionId, conversions));
}

/** Lựa chọn đơn vị cho ô chọn: chỉ ký hiệu/tên ngắn, không hiện nhãn quy đổi của máy chủ. */
export function unitOptions(conversions: readonly CatalogOptionDto[]): { readonly value: string; readonly label: string }[] {
  return conversions.map((c) => ({ value: c.id, label: unitSymbol(c.label) }));
}

/** Đơn vị mặc định khi thêm nhanh: đơn vị đếm (bó, quả…) trước, không có thì đơn vị đầu tiên. */
export function pickDefaultConversionId(conversions: readonly CatalogOptionDto[]): string {
  return (conversions.find((c) => c.dimensionCode?.startsWith('COUNT_')) ?? conversions[0])?.id ?? '';
}

/** Món thêm nhanh từ một ô gõ: khớp tên thực phẩm chuẩn (không phân biệt hoa thường), số lượng 1. */
export function buildQuickItem(
  rawName: string,
  foods: readonly CatalogOptionDto[],
  conversions: readonly CatalogOptionDto[]
): FoodInputDto | null {
  const name = rawName.trim();
  if (!name) return null;
  const key = name.toLocaleLowerCase('vi');
  const food = foods.find((f) => f.label.trim().toLocaleLowerCase('vi') === key);
  return {
    foodId: food?.id ?? null,
    enteredName: food?.label ?? name,
    categoryOverrideId: null,
    quantity: '1',
    conversionId: pickDefaultConversionId(conversions)
  };
}

const SHOPPING_ERRORS: Readonly<Record<string, string>> = {
  VERSION_CONFLICT: 'Danh sách vừa được người khác sửa. Tải lại rồi làm lại.',
  IDEMPOTENCY_MISMATCH: 'Món này đã được gửi với nội dung khác. Tải lại danh sách rồi xem lại.'
};

/** Câu báo lỗi cho Đi chợ, Danh sách, Cất vào tủ (AC-12: không hiện lời máy chủ). */
export function errorText(error: unknown, fallback: string): string {
  return plainErrorText(error, fallback, {
    codes: SHOPPING_ERRORS,
    status: {
      403: 'Bạn không còn quyền sửa danh sách của nhóm này.',
      404: 'Danh sách hoặc món này không còn nữa.'
    }
  });
}

export function createField(id: string, label: string, control: HTMLElement): HTMLElement {
  return createEl('div', { className: 'field' }, createEl('label', { className: 'label', attrs: { for: id } }, label), control);
}

export function createTextInput(id: string, value: string, extra: Record<string, string> = {}): HTMLInputElement {
  const input = createEl('input', { id, className: 'input', attrs: { type: 'text', ...extra } });
  input.value = value;
  return input;
}

export function createSelect(
  id: string,
  options: readonly { readonly value: string; readonly label: string }[],
  value: string
): HTMLSelectElement {
  const select = createEl(
    'select',
    { id, className: 'input' },
    ...options.map((o) => createEl('option', { attrs: { value: o.value, selected: o.value === value } }, o.label))
  );
  select.value = value;
  return select;
}

/** Nhóm nút chọn (radio phủ kín ô, cao ≥ 48px). Gọi `onChange` khi chọn. */
export function createChoices(
  name: string,
  legend: string,
  options: readonly { readonly value: string; readonly label: string }[],
  value: string,
  onChange: (value: string) => void
): HTMLElement {
  return createEl(
    'fieldset',
    { className: 'field' },
    createEl('legend', { className: 'label' }, legend),
    createEl(
      'div',
      { className: 'choices' },
      ...options.map((o) => {
        const input = createEl('input', {
          attrs: { type: 'radio', name, value: o.value },
          on: { change: () => onChange(o.value) }
        });
        input.checked = o.value === value;
        return createEl('label', { className: 'choice' }, input, createEl('span', {}, o.label));
      })
    )
  );
}

export const PERIOD_CHOICES = [
  { value: 'DAY', label: 'Một ngày' },
  { value: 'WEEK', label: 'Cả tuần' }
] as const;

export interface Ui05ListsOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  /** Ngày nghiệp vụ hôm nay (YYYY-MM-DD); bỏ trống thì lấy theo giờ Việt Nam. */
  readonly today?: string;
  readonly onOpenList: (listId: string) => void;
}

export function mountUi05Lists(options: Ui05ListsOptions): () => void {
  const { container, api, scopeId, onOpenList } = options;
  const today = options.today ?? vnBusinessDate(new Date());
  let disposed = false;
  let lists: readonly ListSummaryDto[] = [];
  let loadError: string | null = null;
  let loading = true;
  let notice: string | null = null;
  let catalog: Promise<{ foods: readonly CatalogOptionDto[]; conversions: readonly CatalogOptionDto[] }> | null = null;

  const loadCatalog = (): Promise<{ foods: readonly CatalogOptionDto[]; conversions: readonly CatalogOptionDto[] }> => {
    catalog ??= Promise.all([
      api.lookupActiveOptions({ kind: 'FOOD', pageSize: 100 }),
      api.lookupActiveOptions({ kind: 'CONVERSION', pageSize: 100 })
    ]).then(
      ([foods, conversions]) => ({ foods: foods.items, conversions: conversions.items }),
      (error: unknown) => {
        catalog = null;
        throw error;
      }
    );
    return catalog;
  };

  const loadLists = async (): Promise<void> => {
    try {
      const page = await api.listShoppingLists(scopeId, { page: 1, pageSize: 100 });
      if (disposed) return;
      lists = page.items;
      loadError = null;
    } catch (error) {
      if (disposed) return;
      loadError = errorText(error, 'Không tải được danh sách đi chợ.');
    }
    loading = false;
    render();
  };

  const listRow = (list: ListSummaryDto): HTMLLIElement =>
    createListRow({
      title: list.name,
      meta: `${formatListWhen(list.periodType, list.startDate, list.endDate)}. ${listStatusLabel(list.status)}`,
      lead: list.status === 'COMPLETED' ? undefined : createDot(list.status === 'SHOPPING' ? 'soon' : 'later'),
      onClick: () => onOpenList(list.listId)
    });

  const openNewListSheet = (): void => {
    notice = null;
    let periodType: PeriodTypeDto = 'DAY';
    let busy = false;
    const name = createTextInput('new-name', '', { placeholder: 'Ví dụ: Đi chợ cuối tuần', maxlength: '120' });
    const date = createEl('input', { id: 'new-date', className: 'input', attrs: { type: 'date' } });
    date.value = today;
    const first = createTextInput('new-first', '', { placeholder: 'Ví dụ: rau muống' });
    const error = createErrBox();

    const submit = async (): Promise<void> => {
      if (busy) return;
      const startDate = date.value.trim();
      const draft = {
        name: name.value,
        periodType,
        startDate,
        endDate: ISO_DATE_REGEX.test(startDate) ? periodEndDate(periodType, startDate) : startDate
      };
      if (!draft.name.trim()) return showErr(error, 'Nhập tên danh sách.');
      if (!first.value.trim()) return showErr(error, 'Nhập ít nhất một món cần mua.');
      const check = validateCreateListDraft({
        ...draft,
        items: [{ enteredName: first.value, quantity: '1', conversionId: 'chưa-chọn' }]
      });
      if (check.fieldErrors.name) return showErr(error, check.fieldErrors.name);
      if (check.fieldErrors.endDate) return showErr(error, 'Chọn ngày đi chợ.');
      busy = true;
      showErr(error, null);
      try {
        const { foods, conversions } = await loadCatalog();
        const firstItem = buildQuickItem(first.value, foods, conversions);
        if (!firstItem?.conversionId) {
          showErr(error, 'Chưa có đơn vị đo nào để thêm món. Thử lại sau.');
          return;
        }
        const created = await api.createShoppingList(scopeId, { ...draft, name: draft.name.trim(), items: [firstItem] });
        if (disposed) return;
        handle.close();
        onOpenList(created.listId);
      } catch (err) {
        if (disposed) return;
        if (err instanceof ApiNetworkError) {
          // Không có khoá chống lặp: tải lại để người dùng thấy danh sách đã tạo hay chưa rồi mới làm lại.
          handle.close();
          notice = UNSURE_RELOAD_TEXT;
          await loadLists();
          return;
        }
        showErr(error, errorText(err, 'Chưa tạo được danh sách. Thử lại sau.'));
      } finally {
        busy = false;
      }
    };

    const handle = openSheet({
      title: 'Danh sách mới',
      body: [
        createField('new-name', 'Tên danh sách', name),
        createChoices('new-period', 'Đi chợ cho', PERIOD_CHOICES, periodType, (v) => {
          periodType = v as PeriodTypeDto;
        }),
        createField('new-date', 'Ngày đi chợ', date),
        createField('new-first', 'Món đầu tiên', first),
        error
      ],
      foot: [
        createButton('Tạo danh sách', { kind: 'primary', block: true, onClick: () => void submit() }),
        createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
      ]
    });
    focusElement(name);
    void loadCatalog().catch(() => undefined);
  };

  const render = (): void => {
    clearChildren(container);
    const root = createEl('div', { className: 'shop' });
    root.appendChild(createEl('div', { className: 'head' }, createEl('h1', { attrs: { tabindex: '-1' } }, 'Đi chợ')));
    if (notice) root.appendChild(createEl('p', { className: 'notice', attrs: { role: 'status' } }, notice));

    if (loading) {
      root.appendChild(createEl('p', { className: 'shop__muted', attrs: { role: 'status' } }, 'Đang tải danh sách…'));
    } else if (loadError) {
      root.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, loadError));
      root.appendChild(createButton('Thử lại', { kind: 'secondary', onClick: () => void loadLists() }));
    } else {
      const active = lists
        .filter((l) => l.status !== 'COMPLETED')
        .sort((a, b) => Number(b.status === 'SHOPPING') - Number(a.status === 'SHOPPING'));
      const done = lists.filter((l) => l.status === 'COMPLETED');
      if (active.length > 0) {
        root.appendChild(createList(active.map(listRow), 'Danh sách đang dùng'));
      } else {
        root.appendChild(
          createEl('p', { className: 'shop__muted' }, 'Chưa có danh sách nào đang dùng. Tạo danh sách cho ngày hoặc tuần đi chợ.')
        );
      }
      root.appendChild(createButton('Danh sách mới', { kind: 'primary', block: true, onClick: openNewListSheet }));
      if (done.length > 0) {
        root.appendChild(
          createEl(
            'details',
            { className: 'more' },
            createEl('summary', {}, `Đã xong (${done.length})`),
            createList(done.map(listRow), 'Danh sách đã xong')
          )
        );
      }
    }
    container.appendChild(root);
  };

  render();
  void loadLists();

  return () => {
    disposed = true;
  };
}
