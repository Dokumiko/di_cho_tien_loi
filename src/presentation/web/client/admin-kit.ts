/**
 * Bộ dựng chung cho các màn admin v4 (mockup-v4 admin-*.html, T08):
 * đầu trang một nút viền, tab loại dữ liệu cuộn ngang, ô tìm + lọc thu gọn, bảng dòng phẳng
 * (≤ 600px thành danh sách), khung chi tiết (≥ 1024px là cột phải, nhỏ hơn là bảng phủ màn).
 * Không hiện lời của máy chủ (AC-12). Chỉ dựng DOM bằng createEl/textContent (CSP).
 */

import { ApiHttpError } from './api-client.js';
import { plainErrorText } from './components.js';
import {
  clearChildren,
  createEl,
  focusElement,
  openModalDialog,
  type ChildNodeInput,
  type ModalDialogHandle
} from './dom-safe.js';
import { createButton, createIconButton } from './ui-kit.js';

// ---------------------------------------------------------------------------
// Câu báo lỗi
// ---------------------------------------------------------------------------

/** Câu báo lỗi đời thường; null khi là 401 (shell tự đưa về Đăng nhập). */
export function adminErrorText(error: unknown, fallback: string): string | null {
  if (error instanceof ApiHttpError && error.status === 401) return null;
  return plainErrorText(error, fallback, {
    status: {
      409: 'Dữ liệu vừa được sửa ở nơi khác. Đã tải bản mới, hãy xem lại rồi làm tiếp.',
      422: `${fallback} Kiểm tra lại các ô đã nhập.`
    }
  });
}

// ---------------------------------------------------------------------------
// Thời gian dd/mm theo giờ Việt Nam
// ---------------------------------------------------------------------------

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** "dd/mm" (thêm năm khi khác năm nay), có giờ "dd/mm, HH:mm" nếu withTime. */
export function formatAdminTime(iso: string | null | undefined, withTime = true, now = new Date()): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms + VN_OFFSET_MS);
  const nowVn = new Date(now.getTime() + VN_OFFSET_MS);
  let out = `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
  if (d.getUTCFullYear() !== nowVn.getUTCFullYear()) out += `/${d.getUTCFullYear()}`;
  if (withTime) out += `, ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
  return out;
}

// ---------------------------------------------------------------------------
// Báo trạng thái đầu trang
// ---------------------------------------------------------------------------

export type AdminFlashKind = 'success' | 'info' | 'warn' | 'error';

export function showAdminFlash(slot: HTMLElement, kind: AdminFlashKind, message: string, action?: HTMLElement): void {
  clearChildren(slot);
  const isProblem = kind === 'error' || kind === 'warn';
  const box = createEl(
    'div',
    {
      className: kind === 'error' ? 'errbox' : kind === 'warn' ? 'notice' : 'flash',
      attrs: { role: isProblem ? 'alert' : 'status', tabindex: '-1' }
    },
    createEl('p', {}, message),
    action ?? null
  );
  slot.appendChild(box);
  if (isProblem) focusElement(box);
}

// ---------------------------------------------------------------------------
// Khung trang
// ---------------------------------------------------------------------------

export interface AdminDetailOpenOptions {
  readonly title: string;
  readonly body: readonly ChildNodeInput[];
  readonly foot?: readonly ChildNodeInput[];
  readonly onClose?: () => void;
}

export interface AdminDetail {
  readonly el: HTMLElement;
  /** Mở (hoặc thay nội dung khi đang mở). */
  open(options: AdminDetailOpenOptions): void;
  close(): void;
  isOpen(): boolean;
}

let detailSeq = 0;

function createAdminDetail(emptyText: string): AdminDetail {
  detailSeq += 1;
  const titleId = `adm-detail-title-${detailSeq}`;
  const el = createEl('section', { className: 'adm-detail', attrs: { 'aria-labelledby': titleId } });
  let opened = false;
  let trigger: HTMLElement | null = null;
  let onClose: (() => void) | undefined;

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && opened) {
      event.preventDefault();
      api.close();
    }
  };

  const renderEmpty = (): void => {
    clearChildren(el);
    el.appendChild(createEl('p', { className: 'adm-detail__empty', id: titleId }, emptyText));
  };

  const api: AdminDetail = {
    el,
    open(options) {
      if (!opened) {
        const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
        trigger = active && active !== (document.body as unknown) ? active : null;
        document.addEventListener('keydown', onKey);
      }
      opened = true;
      onClose = options.onClose;
      clearChildren(el);
      el.classList.add('is-open');
      const heading = createEl('h2', { id: titleId, attrs: { tabindex: '-1' } }, options.title);
      el.appendChild(
        createEl(
          'div',
          { className: 'adm-detail__head' },
          heading,
          createIconButton({ icon: 'x', label: 'Đóng', onClick: () => api.close() })
        )
      );
      el.appendChild(createEl('div', { className: 'adm-detail__body' }, ...options.body));
      if (options.foot && options.foot.length > 0) {
        el.appendChild(createEl('div', { className: 'btns adm-detail__foot' }, ...options.foot));
      }
      focusElement(heading);
    },
    close() {
      if (!opened) return;
      opened = false;
      document.removeEventListener('keydown', onKey);
      el.classList.remove('is-open');
      renderEmpty();
      const cb = onClose;
      onClose = undefined;
      cb?.();
      if (trigger) focusElement(trigger);
      trigger = null;
    },
    isOpen: () => opened
  };
  renderEmpty();
  return api;
}

export interface AdminPageOptions {
  readonly title: string;
  readonly note?: string;
  readonly action?: HTMLElement | null;
  readonly emptyDetail: string;
}

export interface AdminPage {
  readonly root: HTMLElement;
  readonly head: HTMLElement;
  readonly flash: HTMLElement;
  readonly tabs: HTMLElement;
  readonly tools: HTMLElement;
  /** Vùng trên danh sách (vd số liệu ở Giám sát). */
  readonly top: HTMLElement;
  readonly list: HTMLElement;
  readonly detail: AdminDetail;
  /** Đổi dòng ghi chú cạnh tiêu đề. */
  setNote(text: string): void;
  dispose(): void;
}

export function createAdminPage(options: AdminPageOptions): AdminPage {
  const note = createEl('p', { className: 'adm__note' }, options.note ?? '');
  const head = createEl(
    'div',
    { className: 'adm__head' },
    createEl('div', { className: 'adm__title' }, createEl('h1', {}, options.title), note),
    options.action ?? null
  );
  const flash = createEl('div', { className: 'adm__flash', attrs: { 'aria-live': 'polite' } });
  const tabs = createEl('div', { className: 'adm__tabslot' });
  const tools = createEl('div', { className: 'adm__toolslot' });
  const top = createEl('div', { className: 'adm__top' });
  const list = createEl('div', { className: 'adm__list' });
  const detail = createAdminDetail(options.emptyDetail);
  const root = createEl(
    'div',
    { className: 'adm' },
    head,
    flash,
    tabs,
    tools,
    top,
    createEl('div', { className: 'adm__body' }, list, detail.el)
  );
  return {
    root,
    head,
    flash,
    tabs,
    tools,
    top,
    list,
    detail,
    setNote: (text) => {
      note.textContent = text;
    },
    dispose: () => detail.close()
  };
}

// ---------------------------------------------------------------------------
// Tab loại dữ liệu (một dòng, cuộn ngang)
// ---------------------------------------------------------------------------

export interface AdminTabDef<T extends string> {
  readonly id: T;
  readonly label: string;
}

export function createAdminTabs<T extends string>(
  tabs: readonly AdminTabDef<T>[],
  current: T,
  ariaLabel: string,
  onSelect: (id: T) => void
): HTMLElement {
  const nav = createEl(
    'nav',
    { className: 'adm__tabs', attrs: { 'aria-label': ariaLabel } },
    ...tabs.map((tab) =>
      createEl(
        'button',
        {
          className: 'adm__tab',
          attrs: { type: 'button', 'aria-current': tab.id === current ? 'page' : undefined },
          on: { click: () => onSelect(tab.id) }
        },
        tab.label
      )
    )
  );
  // Dải tab cuộn ngang trên điện thoại: đưa tab đang mở vào tầm nhìn sau khi gắn vào màn.
  queueMicrotask(() => {
    const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
    if (active) nav.scrollLeft = active.offsetLeft - nav.offsetLeft;
  });
  return nav;
}

// ---------------------------------------------------------------------------
// Ô tìm + lọc thu gọn (Enter để tìm, đổi lọc là áp ngay; không có nút)
// ---------------------------------------------------------------------------

export interface AdminFilterDef {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

export interface AdminToolsOptions {
  readonly search?: { readonly id: string; readonly placeholder: string; readonly value: string };
  readonly filters: readonly AdminFilterDef[];
  readonly onApply: (values: { readonly q: string; readonly filters: readonly string[] }) => void;
}

export function createAdminTools(options: AdminToolsOptions): HTMLElement {
  const searchInput = options.search
    ? createEl('input', {
        id: options.search.id,
        className: 'input',
        attrs: { type: 'search', placeholder: options.search.placeholder, value: options.search.value }
      })
    : null;
  const selects = options.filters.map((f) => {
    const sel = createEl(
      'select',
      { id: f.id, className: 'input' },
      ...f.options.map((o) => createEl('option', { attrs: { value: o.value } }, o.label))
    );
    sel.value = f.value;
    return sel;
  });
  const apply = (): void =>
    options.onApply({ q: searchInput ? searchInput.value.trim() : '', filters: selects.map((s) => s.value) });
  for (const sel of selects) sel.addEventListener('change', apply);

  return createEl(
    'form',
    {
      className: 'adm__tools',
      attrs: { role: 'search' },
      on: {
        submit: (event) => {
          event.preventDefault();
          apply();
        }
      }
    },
    searchInput && options.search
      ? createEl(
          'div',
          { className: 'field adm__search' },
          createEl('label', { className: 'label', attrs: { for: options.search.id } }, 'Tìm'),
          searchInput
        )
      : null,
    ...options.filters.map((f, i) =>
      createEl(
        'div',
        { className: 'field' },
        createEl('label', { className: 'label', attrs: { for: f.id } }, f.label),
        selects[i] ?? null
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Bảng dòng phẳng
// ---------------------------------------------------------------------------

export interface AdminColumn {
  readonly label: string;
  /** Cột phụ: ẩn ở khổ điện thoại. */
  readonly minor?: boolean;
}

export interface AdminRow {
  readonly key: string;
  readonly title: string;
  readonly sub?: string;
  /** Ô của các cột sau cột tên (cùng thứ tự columns[1..]). */
  readonly cells: readonly ChildNodeInput[];
  readonly selected?: boolean;
  readonly onOpen: () => void;
}

export interface AdminTableOptions {
  readonly caption: string;
  readonly columns: readonly AdminColumn[];
  readonly rows: readonly AdminRow[];
}

export function createAdminTable(options: AdminTableOptions): HTMLElement {
  const [first, ...rest] = options.columns;
  const thead = createEl(
    'thead',
    {},
    createEl(
      'tr',
      {},
      createEl('th', { attrs: { scope: 'col' } }, first?.label ?? ''),
      ...rest.map((c) =>
        createEl('th', { className: c.minor ? 'adm-minor' : undefined, attrs: { scope: 'col' } }, c.label)
      )
    )
  );
  const tbody = createEl(
    'tbody',
    {},
    ...options.rows.map((row) =>
      createEl(
        'tr',
        { className: row.selected ? 'is-selected' : undefined, dataset: { key: row.key } },
        createEl(
          'th',
          { attrs: { scope: 'row' } },
          createEl(
            'button',
            {
              className: 'adm-table__open',
              attrs: { type: 'button', 'aria-current': row.selected ? 'true' : undefined },
              on: { click: () => row.onOpen() }
            },
            createEl('span', { className: 'adm-table__title' }, row.title),
            row.sub ? createEl('span', { className: 'adm-table__sub' }, row.sub) : null
          )
        ),
        ...rest.map((c, i) =>
          createEl(
            'td',
            { className: c.minor ? 'adm-minor' : undefined, attrs: { 'data-l': c.label } },
            row.cells[i] ?? ''
          )
        )
      )
    )
  );
  return createEl(
    'div',
    { className: 'adm-table' },
    createEl('table', { className: 'tbl' }, createEl('caption', { className: 'sr-only' }, options.caption), thead, tbody)
  );
}

/** Chấm + chữ trạng thái trong ô bảng. */
export function createStatusCell(tone: 'ok' | 'soon' | 'late' | 'later' | 'week', label: string): HTMLElement {
  return createEl(
    'span',
    { className: 'adm-st' },
    createEl('span', { className: `dot dot--${tone}`, attrs: { 'aria-hidden': 'true' } }),
    label
  );
}

/** Danh sách "nhãn: giá trị" trong khung chi tiết. */
export function createFacts(items: readonly (readonly [string, ChildNodeInput])[]): HTMLElement {
  return createEl(
    'dl',
    { className: 'adm-facts' },
    ...items.map(([label, value]) => createEl('div', {}, createEl('dt', {}, label), createEl('dd', {}, value)))
  );
}

/** Ô có nhãn trên (form một cột). */
export function adminField(id: string, label: string, control: HTMLElement, hint?: string): HTMLElement {
  return createEl(
    'div',
    { className: 'field' },
    createEl('label', { className: 'label', attrs: { for: id } }, label),
    control,
    hint ? createEl('p', { className: 'hint' }, hint) : null
  );
}

// ---------------------------------------------------------------------------
// Hộp xác nhận có lý do (ngừng dùng, từ chối, khoá…)
// ---------------------------------------------------------------------------

export interface ReasonDialogOptions {
  readonly id: string;
  readonly title: string;
  readonly message: string;
  readonly label: string;
  readonly confirmLabel: string;
  readonly extra?: readonly ChildNodeInput[];
  readonly triggerEl?: HTMLElement | null;
  /** Kiểm lý do trước khi gửi; mặc định chỉ bắt buộc có chữ. */
  readonly validate?: (reason: string) => string | null;
  /** Trả true để đóng hộp; false giữ hộp (lỗi đã báo qua showError). */
  readonly onConfirm: (reason: string, showError: (message: string) => void) => Promise<boolean>;
}

export function openReasonDialog(options: ReasonDialogOptions): ModalDialogHandle {
  const modal = openModalDialog({ title: options.title, triggerEl: options.triggerEl });
  const errorSlot = createEl('div');
  const reasonInput = createEl('textarea', {
    id: options.id,
    className: 'input',
    attrs: { rows: '3', required: true }
  });
  const showError = (message: string): void => {
    clearChildren(errorSlot);
    errorSlot.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, message));
  };
  const cancelBtn = createButton('Huỷ', { kind: 'text', block: true, onClick: () => modal.close(true) });
  const confirmBtn = createButton(options.confirmLabel, {
    kind: 'danger',
    block: true,
    onClick: () => {
      const reason = reasonInput.value.trim();
      const err = options.validate ? options.validate(reasonInput.value) : reason ? null : 'Nhập lý do trước đã.';
      if (err) {
        showError(err);
        focusElement(reasonInput);
        return;
      }
      clearChildren(errorSlot);
      modal.setBusy(true);
      confirmBtn.disabled = true;
      cancelBtn.disabled = true;
      void options
        .onConfirm(reason, showError)
        .then((done) => {
          if (done) modal.close(true);
        })
        .finally(() => {
          modal.setBusy(false);
          confirmBtn.disabled = false;
          cancelBtn.disabled = false;
        });
    }
  });
  modal.body.appendChild(
    createEl(
      'div',
      { className: 'form' },
      createEl('p', { className: 'lead' }, options.message),
      ...(options.extra ?? []),
      errorSlot,
      adminField(options.id, options.label, reasonInput),
      createEl('div', { className: 'btns' }, confirmBtn, cancelBtn)
    )
  );
  focusElement(reasonInput);
  return modal;
}

/** Câu báo danh sách trống (thay thẻ "empty state" cũ). */
export function createEmptyRow(text: string): HTMLElement {
  return createEl('p', { className: 'adm__empty' }, text);
}
