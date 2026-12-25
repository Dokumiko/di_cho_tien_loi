/**
 * Thành phần dùng chung của giao diện v4 (mockup-v4, NOTES mục 4):
 * dòng danh sách, nút theo quy ước "một nút chính", hàng chip cuộn ngang,
 * bảng trượt (điện thoại: sát đáy; ≥ 1024px: hộp thoại hoặc khung phải) và menu ⋯.
 * Chỉ dựng DOM bằng createEl/textContent (CSP 'self').
 */

import { createEl, focusElement, type ChildNodeInput } from './dom-safe.js';
import { createIcon, type IconName } from './icons.js';

// ---------------------------------------------------------------------------
// Nút
// ---------------------------------------------------------------------------

/** primary/danger là nút đặc: mỗi màn (mỗi vùng ở máy tính) tối đa một nút như vậy. */
export type ButtonKind = 'primary' | 'secondary' | 'text' | 'danger';

export interface ButtonOptions {
  readonly kind?: ButtonKind;
  readonly block?: boolean;
  readonly small?: boolean;
  readonly icon?: IconName;
  readonly type?: 'button' | 'submit';
  readonly onClick?: (event: Event) => void;
}

export function createButton(label: string, options: ButtonOptions = {}): HTMLButtonElement {
  const cls = ['btn', `btn--${options.kind ?? 'secondary'}`];
  if (options.block) cls.push('btn--block');
  if (options.small) cls.push('btn--sm');
  return createEl(
    'button',
    {
      className: cls.join(' '),
      attrs: { type: options.type ?? 'button' },
      on: options.onClick ? { click: options.onClick } : undefined
    },
    options.icon ? createIcon(options.icon, 'md') : null,
    label
  );
}

/** Đếm nút đặc trong một vùng; test dùng để giữ luật "một nút chính mỗi màn". */
export function countPrimaryButtons(root: ParentNode): number {
  return (
    root.querySelectorAll('.btn--primary').length + root.querySelectorAll('.btn--danger').length
  );
}

export interface IconButtonOptions {
  readonly icon: IconName;
  readonly label: string;
  readonly className?: string;
  readonly onClick?: (event: Event) => void;
}

/** Nút chỉ có icon: luôn có aria-label và title (ui-audit C10). */
export function createIconButton(options: IconButtonOptions): HTMLButtonElement {
  return createEl(
    'button',
    {
      className: options.className ? `iconbtn ${options.className}` : 'iconbtn',
      attrs: { type: 'button', 'aria-label': options.label, title: options.label },
      on: options.onClick ? { click: options.onClick } : undefined
    },
    createIcon(options.icon, 'lg')
  );
}

/** Tách câu theo dấu câu ("Tiếp tục đi chợ: còn 2 món") để dòng gãy ở chỗ nghỉ tự nhiên; chữ giữ nguyên. */
export function phrases(text: string): ChildNodeInput[] {
  const parts = text.split(/(?<=[.?:])\s+|\s+(?=\()/);
  return parts.length < 2
    ? [text]
    : parts.flatMap((part, i) => [i > 0 ? ' ' : null, createEl('span', { className: 'phrase' }, part)]);
}

// ---------------------------------------------------------------------------
// Dòng danh sách: [chấm] [tên + dòng phụ] [giá trị] [›], không có hàng nút
// ---------------------------------------------------------------------------

export type DotTone = 'late' | 'soon' | 'week' | 'ok' | 'later';

export function createDot(tone: DotTone): HTMLElement {
  return createEl('span', { className: `dot dot--${tone}`, attrs: { 'aria-hidden': 'true' } });
}

export interface ListRowOptions {
  readonly title: string;
  readonly meta?: string;
  readonly value?: string;
  readonly valueSub?: ChildNodeInput;
  readonly lead?: ChildNodeInput;
  readonly href?: string;
  readonly onClick?: (event: Event) => void;
  /** 'add': dấu cộng nằm ở cột phải thay mũi tên, để tên thẳng lề với các dòng khác. */
  readonly tone?: 'add' | 'danger';
}

export function createListRow(options: ListRowOptions): HTMLLIElement {
  const interactive = Boolean(options.href || options.onClick);
  const cls = ['row'];
  if (!options.lead) cls.push('row--nolead');
  if (!interactive) cls.push('row--nochev');
  if (options.tone) cls.push(`row--${options.tone}`);

  const parts: ChildNodeInput[] = [
    options.lead ? createEl('span', { className: 'row__lead' }, options.lead) : null,
    createEl(
      'span',
      { className: 'row__main' },
      createEl('span', { className: 'row__title' }, ...phrases(options.title)),
      options.meta ? createEl('span', { className: 'row__meta' }, ...phrases(options.meta)) : null
    ),
    options.value || options.valueSub
      ? createEl(
          'span',
          { className: 'row__value' },
          options.value ? createEl('b', {}, options.value) : null,
          options.valueSub ? createEl('span', {}, options.valueSub) : null
        )
      : null,
    interactive ? createIcon(options.tone === 'add' ? 'plus' : 'chevron-right', { size: 'md', className: 'chev' }) : null
  ];

  let hit: HTMLElement;
  if (options.href) {
    hit = createEl('a', { className: cls.join(' '), attrs: { href: options.href } }, ...parts);
    if (options.onClick) hit.addEventListener('click', options.onClick);
  } else if (options.onClick) {
    hit = createEl(
      'button',
      { className: cls.join(' '), attrs: { type: 'button' }, on: { click: options.onClick } },
      ...parts
    );
  } else {
    hit = createEl('div', { className: cls.join(' ') }, ...parts);
  }
  return createEl('li', {}, hit);
}

export function createList(rows: readonly HTMLLIElement[], ariaLabel?: string): HTMLUListElement {
  return createEl('ul', { className: 'list', attrs: { 'aria-label': ariaLabel } }, ...rows);
}

// ---------------------------------------------------------------------------
// Hàng chip lọc: một dòng, cuộn ngang (spec 7 quy tắc 7)
// ---------------------------------------------------------------------------

export interface ChipDef {
  readonly label: string;
  readonly current?: boolean;
  readonly onSelect: () => void;
}

export function createChipRow(chips: readonly ChipDef[], ariaLabel: string): HTMLElement {
  return createEl(
    'div',
    { className: 'chips', attrs: { role: 'group', 'aria-label': ariaLabel } },
    ...chips.map((chip) =>
      createEl(
        'button',
        {
          className: 'chip',
          attrs: { type: 'button', 'aria-pressed': chip.current ? 'true' : 'false' },
          on: { click: () => chip.onSelect() }
        },
        chip.label
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Bảng trượt
// ---------------------------------------------------------------------------

export interface SheetOptions {
  readonly title: string;
  readonly body: readonly ChildNodeInput[];
  readonly foot?: readonly ChildNodeInput[];
  /** Nút thêm cạnh tiêu đề (vd ⋯). */
  readonly headExtra?: ChildNodeInput;
  /**
   * 'pane': ở ≥ 1024px là cột chi tiết cạnh danh sách (không modal, danh sách vẫn bấm được,
   * mở khung khác thì thay nội dung); dưới 1024px vẫn là bảng trượt modal.
   */
  readonly variant?: 'sheet' | 'pane';
  readonly onClose?: () => void;
}

export interface SheetHandle {
  readonly root: HTMLElement;
  readonly panel: HTMLElement;
  /** true khi đang là bảng modal (có nền mờ, phần sau bị inert). */
  readonly modal: boolean;
  close(): void;
}

interface SheetEntry {
  readonly handle: SheetHandle;
  readonly dismiss: (restoreFocus: boolean) => void;
}

/** Ngăn xếp bảng đang mở: Esc chỉ đóng bảng trên cùng. */
const sheetStack: SheetEntry[] = [];
/** Phần tử do bảng modal đặt inert (không đụng phần tử vốn đã inert từ trước). */
const inertByUs = new Set<Element>();
let sheetSeq = 0;

export const PANE_MEDIA_QUERY = '(min-width: 1024px)';

function isWideScreen(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(PANE_MEDIA_QUERY).matches
      : false;
  } catch {
    return false;
  }
}

/** Đặt / gỡ inert theo bảng modal trên cùng: còn bảng modal thì mọi thứ khác dưới body bị inert. */
function syncInert(): void {
  const topModal = [...sheetStack].reverse().find((e) => e.handle.modal);
  for (const el of Array.from(document.body.children)) {
    const want = topModal !== undefined && el !== topModal.handle.root;
    if (want && !el.hasAttribute('inert')) {
      el.setAttribute('inert', '');
      inertByUs.add(el);
    } else if (!want && inertByUs.has(el)) {
      el.removeAttribute('inert');
      inertByUs.delete(el);
    }
  }
}

function onStackKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  const top = sheetStack[sheetStack.length - 1];
  if (top) {
    event.preventDefault();
    top.handle.close();
  }
}

/** Đóng mọi bảng đang mở (shell gọi khi đổi màn), không trả focus. */
export function closeOpenSheets(): void {
  for (const entry of [...sheetStack].reverse()) {
    entry.dismiss(false);
  }
}

/**
 * Mở bảng trượt. Modal: phần nền được đặt `inert`; Esc (bảng trên cùng), nút đóng và nền mờ đều
 * đóng; đóng xong trả focus về phần tử đã mở. Khung phải (pane, ≥ 1024px): nằm trong lưới `.app`,
 * không modal, chỉ một khung mỗi lúc.
 */
export function openSheet(options: SheetOptions): SheetHandle {
  sheetSeq += 1;
  const titleId = `sheet-title-${sheetSeq}`;
  const trigger = document.activeElement as HTMLElement | null;
  const asPane = options.variant === 'pane' && isWideScreen();

  if (asPane) {
    for (const entry of [...sheetStack]) {
      if (!entry.handle.modal) entry.dismiss(false);
    }
  }

  const closeBtn = createIconButton({ icon: 'x', label: 'Đóng', className: 'sheet__close' });
  const panel = createEl(
    'div',
    { className: 'sheet__panel', attrs: { tabindex: '-1' } },
    asPane ? null : createEl('span', { className: 'sheet__handle', attrs: { 'aria-hidden': 'true' } }),
    createEl(
      'div',
      { className: 'sheet__head' },
      createEl('h2', { id: titleId }, options.title),
      options.headExtra ?? null,
      closeBtn
    ),
    createEl('div', { className: 'sheet__body' }, ...options.body),
    options.foot && options.foot.length > 0
      ? createEl('div', { className: 'sheet__foot' }, ...options.foot)
      : null
  );
  const scrim = asPane
    ? null
    : createEl('div', { className: 'sheet__scrim', attrs: { 'aria-hidden': 'true' } });
  const root = asPane
    ? createEl(
        'aside',
        { className: 'sheet sheet--pane', attrs: { role: 'complementary', 'aria-labelledby': titleId } },
        panel
      )
    : createEl(
        'div',
        {
          className: 'sheet',
          attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId }
        },
        scrim,
        panel
      );

  // Khung phải là cột thứ 3 của lưới .app; không có .app (vd màn khách) thì gắn vào body.
  const grid = asPane ? document.querySelector<HTMLElement>('.app') : null;
  let closed = false;

  const dismiss = (restoreFocus: boolean): void => {
    if (closed) return;
    closed = true;
    const idx = sheetStack.findIndex((e) => e.handle === handle);
    if (idx >= 0) sheetStack.splice(idx, 1);
    if (sheetStack.length === 0) document.removeEventListener('keydown', onStackKeyDown);
    root.remove();
    grid?.classList.remove('has-pane');
    syncInert();
    options.onClose?.();
    if (restoreFocus && trigger && trigger.isConnected !== false) {
      focusElement(trigger);
    }
  };

  const handle: SheetHandle = {
    root,
    panel,
    modal: !asPane,
    close: () => dismiss(true)
  };

  closeBtn.addEventListener('click', () => handle.close());
  scrim?.addEventListener('click', () => handle.close());

  if (grid) {
    grid.appendChild(root);
    grid.classList.add('has-pane');
  } else {
    document.body.appendChild(root);
  }
  if (sheetStack.length === 0) document.addEventListener('keydown', onStackKeyDown);
  sheetStack.push({ handle, dismiss });
  syncInert();
  focusElement(panel);
  return handle;
}

// ---------------------------------------------------------------------------
// Menu ⋯ (một bảng trượt chứa ul.menu, không dùng menu thả xuống nhỏ)
// ---------------------------------------------------------------------------

export interface MenuItem {
  readonly label: string;
  readonly icon?: IconName;
  readonly danger?: boolean;
  readonly onSelect: () => void;
}

export function openMenuSheet(title: string, items: readonly MenuItem[]): SheetHandle {
  const list = createEl('ul', { className: 'menu' });
  const handle = openSheet({ title, body: [list] });
  for (const item of items) {
    list.appendChild(
      createEl(
        'li',
        {},
        createEl(
          'button',
          {
            className: item.danger ? 'menu__item menu__item--danger' : 'menu__item',
            attrs: { type: 'button' },
            on: {
              click: () => {
                handle.close();
                item.onSelect();
              }
            }
          },
          item.icon ? createIcon(item.icon, 'md') : null,
          item.label
        )
      )
    );
  }
  return handle;
}

/** Nút ⋯ mở menu thao tác hiếm dùng (sửa, ẩn, chia sẻ, lịch sử…). */
export function createMoreButton(label: string, title: string, items: () => readonly MenuItem[]): HTMLButtonElement {
  const btn = createIconButton({ icon: 'more-horizontal', label });
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.addEventListener('click', () => {
    openMenuSheet(title, items());
  });
  return btn;
}

// ---------------------------------------------------------------------------
// Ô báo lỗi trong bảng / form
// ---------------------------------------------------------------------------

export function createErrBox(): HTMLElement {
  return createEl('p', { className: 'errbox', attrs: { role: 'alert', hidden: true } });
}

export function showErr(box: HTMLElement, message: string | null): void {
  box.textContent = message ?? '';
  if (message) box.removeAttribute('hidden');
  else box.setAttribute('hidden', '');
}

// ---------------------------------------------------------------------------
// Bảng xác nhận một việc
// ---------------------------------------------------------------------------

/** `done: true` thì đóng bảng (kèm câu báo nếu có); `done: false` thì giữ bảng, hiện `error` nếu có. */
export type ConfirmOutcome =
  | { readonly done: true; readonly message?: string }
  | { readonly done: false; readonly error?: string };

export interface ConfirmSheetOptions {
  readonly title: string;
  readonly lead?: string;
  readonly body?: readonly ChildNodeInput[];
  readonly confirm: string;
  /** Nút đỏ cho việc khó hoàn tác (ẩn, xoá, rời nhóm). */
  readonly danger?: boolean;
  readonly run: () => Promise<ConfirmOutcome>;
  /** Gọi sau khi bảng đóng vì việc đã xong. */
  readonly onDone?: (message: string | undefined) => void;
}

/** Bảng xác nhận: nút chính (hoặc đỏ) + Huỷ; lỗi hiện trong bảng, xong thì đóng và gọi `onDone`. */
export function openConfirmSheet(options: ConfirmSheetOptions): SheetHandle {
  const errBox = createErrBox();
  const btn = createButton(options.confirm, {
    kind: options.danger ? 'danger' : 'primary',
    block: true,
    onClick: () => {
      if (btn.disabled) return;
      btn.disabled = true;
      showErr(errBox, null);
      void options.run().then((outcome) => {
        btn.disabled = false;
        if (outcome.done) {
          handle.close();
          options.onDone?.(outcome.message);
        } else if (outcome.error) {
          showErr(errBox, outcome.error);
        }
      });
    }
  });
  const handle = openSheet({
    title: options.title,
    body: [errBox, options.lead ? createEl('p', { className: 'lead' }, options.lead) : null, ...(options.body ?? [])],
    foot: [btn, createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })]
  });
  return handle;
}
