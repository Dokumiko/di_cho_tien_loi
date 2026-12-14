/**
 * Safe DOM & XSS-encoding utilities for client screens (TKCT-BT-1.0 §6).
 * Never injects raw HTML strings from user input or server payloads.
 */

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

export const SVG_NS = 'http://www.w3.org/2000/svg';

export function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

export function clearChildren(node: HTMLElement): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export type ChildNodeInput = Node | string | null | undefined | false;
export type SvgChildInput = Node | string | number | null | undefined | false;

export interface ElementOptions {
  readonly className?: string;
  readonly id?: string;
  readonly attrs?: Readonly<Record<string, string | boolean | undefined>>;
  readonly dataset?: Readonly<Record<string, string>>;
  readonly on?: Readonly<Record<string, (event: Event) => void>>;
}

export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElementOptions = {},
  ...children: ChildNodeInput[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (options.id) {
    element.id = options.id;
  }
  if (options.className) {
    element.className = options.className;
  }
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value === undefined || value === false) {
        continue;
      }
      if (value === true) {
        element.setAttribute(key, '');
      } else {
        element.setAttribute(key, value);
      }
    }
  }
  if (options.dataset) {
    for (const [key, value] of Object.entries(options.dataset)) {
      element.dataset[key] = value;
    }
  }
  if (options.on) {
    for (const [eventName, handler] of Object.entries(options.on)) {
      element.addEventListener(eventName, handler);
    }
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (typeof child === 'string') {
      element.appendChild(document.createTextNode(child));
    } else {
      element.appendChild(child);
    }
  }

  return element;
}

export function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Readonly<Record<string, string | number | boolean | null | undefined>> = {},
  ...children: SvgChildInput[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (value === true) {
      element.setAttribute(key, '');
    } else {
      element.setAttribute(key, String(value));
    }
  }

  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      element.appendChild(document.createTextNode(String(child)));
    } else {
      element.appendChild(child);
    }
  }

  return element;
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return Array.from(container.querySelectorAll<HTMLElement>(selector));
}

function trapTabKey(event: KeyboardEvent, container: HTMLElement): void {
  if (event.key !== 'Tab') {
    return;
  }
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (!first || !last) {
    return;
  }
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    focusElement(last);
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    focusElement(first);
  }
}

export type BannerKind = 'info' | 'success' | 'warn' | 'error';

export interface BannerOptions {
  readonly title?: string;
  readonly icon?: Node;
  readonly action?: Node;
}

function createBannerIconSvg(kind: BannerKind): SVGSVGElement {
  const svg = createSvgEl('svg', {
    class: 'icon-svg icon-svg--md',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  });
  if (kind === 'error') {
    svg.appendChild(createSvgEl('circle', { cx: '12', cy: '12', r: '9' }));
    svg.appendChild(createSvgEl('line', { x1: '12', y1: '8', x2: '12', y2: '12' }));
    svg.appendChild(createSvgEl('line', { x1: '12', y1: '16', x2: '12.01', y2: '16' }));
  } else if (kind === 'warn') {
    svg.appendChild(
      createSvgEl('path', {
        d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z'
      })
    );
    svg.appendChild(createSvgEl('line', { x1: '12', y1: '9', x2: '12', y2: '13' }));
    svg.appendChild(createSvgEl('line', { x1: '12', y1: '17', x2: '12.01', y2: '17' }));
  } else if (kind === 'success') {
    svg.appendChild(createSvgEl('circle', { cx: '12', cy: '12', r: '9' }));
    svg.appendChild(createSvgEl('path', { d: 'm9 12 2 2 4-4' }));
  } else {
    svg.appendChild(createSvgEl('circle', { cx: '12', cy: '12', r: '9' }));
    svg.appendChild(createSvgEl('line', { x1: '12', y1: '16', x2: '12', y2: '12' }));
    svg.appendChild(createSvgEl('line', { x1: '12', y1: '8', x2: '12.01', y2: '8' }));
  }
  return svg;
}

export function createBanner(
  kind: BannerKind,
  message: string,
  options?: BannerOptions
): HTMLElement {
  const className =
    kind === 'error'
      ? 'banner banner--error'
      : kind === 'warn'
        ? 'banner banner--warn'
        : kind === 'success'
          ? 'banner banner--success'
          : 'banner banner--info';

  const content = createEl(
    'div',
    { className: 'banner__content' },
    options?.title ? createEl('div', { className: 'banner__title' }, options.title) : null,
    createEl('div', {}, message)
  );

  const main = createEl(
    'div',
    { className: 'banner__main' },
    options?.icon ?? createBannerIconSvg(kind),
    content
  );

  return createEl(
    'div',
    {
      className,
      attrs: {
        role: kind === 'error' || kind === 'warn' ? 'alert' : 'status',
        'aria-live': kind === 'error' ? 'assertive' : 'polite',
        tabindex: '-1'
      }
    },
    main,
    options?.action ?? null
  );
}

export function focusElement(el: HTMLElement | null | undefined): void {
  if (!el) {
    return;
  }
  if (typeof el.focus === 'function') {
    el.focus();
  }
}

function createCloseIconSvg(): SVGSVGElement {
  return createSvgEl(
    'svg',
    {
      class: 'icon-svg icon-svg--sm',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.75',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    },
    createSvgEl('line', { x1: '18', y1: '6', x2: '6', y2: '18' }),
    createSvgEl('line', { x1: '6', y1: '6', x2: '18', y2: '18' })
  );
}

export interface ConfirmDialogOptions {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly danger?: boolean;
  readonly triggerEl?: HTMLElement | null;
  readonly onConfirm: () => Promise<void> | void;
  readonly onCancel?: () => void;
}

export function openConfirmDialog(options: ConfirmDialogOptions): () => void {
  const triggerEl =
    options.triggerEl ??
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  let closed = false;
  let submitting = false;

  const confirmBtn = createEl(
    'button',
    {
      className: options.danger ? 'btn btn--danger control danger' : 'btn btn--primary control primary',
      attrs: { type: 'button' }
    },
    options.confirmLabel
  );

  const cancelBtn = createEl(
    'button',
    {
      className: 'btn control',
      attrs: { type: 'button' }
    },
    options.cancelLabel ?? 'Hủy'
  );

  const closeIconBtn = createEl(
    'button',
    {
      className: 'dialog__close',
      attrs: { type: 'button', 'aria-label': 'Đóng hộp thoại' }
    },
    createCloseIconSvg()
  );

  const titleId = `dialog-title-${Math.random().toString(36).slice(2, 9)}`;
  const descId = `dialog-desc-${Math.random().toString(36).slice(2, 9)}`;

  const dialog = createEl(
    'div',
    {
      className: 'dialog',
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
        'aria-describedby': descId
      }
    },
    createEl(
      'div',
      { className: 'dialog__head' },
      createEl('h2', { id: titleId }, options.title),
      closeIconBtn
    ),
    createEl('p', { id: descId, className: 'dialog__desc' }, options.message),
    createEl('div', { className: 'actions dialog__actions' }, cancelBtn, confirmBtn)
  );

  const backdrop = createEl('div', { className: 'dialog-backdrop' }, dialog);

  const close = (restoreFocus: boolean): void => {
    if (closed) {
      return;
    }
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) {
      backdrop.parentNode.removeChild(backdrop);
    }
    if (restoreFocus) {
      focusElement(triggerEl);
    }
  };

  const handleCancel = (): void => {
    if (submitting) {
      return;
    }
    close(true);
    options.onCancel?.();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleCancel();
      return;
    }
    trapTabKey(event, dialog);
  };

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      handleCancel();
    }
  });
  closeIconBtn.addEventListener('click', handleCancel);
  cancelBtn.addEventListener('click', handleCancel);
  confirmBtn.addEventListener('click', async () => {
    if (submitting) {
      return;
    }
    submitting = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    closeIconBtn.disabled = true;
    try {
      await options.onConfirm();
      close(true);
    } finally {
      submitting = false;
      if (!closed) {
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        closeIconBtn.disabled = false;
      }
    }
  });

  document.addEventListener('keydown', onKeyDown);
  document.body.appendChild(backdrop);
  focusElement(cancelBtn);

  return () => close(false);
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export interface ModalDialogHandle {
  readonly body: HTMLElement;
  readonly close: (restoreFocus?: boolean) => void;
  readonly setBusy: (busy: boolean) => void;
}

export interface ModalDialogOptions {
  readonly title: string;
  readonly triggerEl?: HTMLElement | null;
  readonly initialFocusSelector?: string;
  readonly onCancel?: () => void;
}

export function openModalDialog(options: ModalDialogOptions): ModalDialogHandle {
  const triggerEl =
    options.triggerEl ??
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  let closed = false;
  let busy = false;

  const titleId = `modal-title-${Math.random().toString(36).slice(2, 9)}`;
  const body = createEl('div', { className: 'dialog__body' });

  const closeIconBtn = createEl(
    'button',
    {
      className: 'dialog__close',
      attrs: { type: 'button', 'aria-label': 'Đóng hộp thoại' }
    },
    createCloseIconSvg()
  );

  const dialog = createEl(
    'div',
    {
      className: 'dialog',
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId
      }
    },
    createEl(
      'div',
      { className: 'dialog__head' },
      createEl('h2', { id: titleId }, options.title),
      closeIconBtn
    ),
    body
  );

  const backdrop = createEl('div', { className: 'dialog-backdrop' }, dialog);

  const close = (restoreFocus = true): void => {
    if (closed) {
      return;
    }
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    if (backdrop.parentNode) {
      backdrop.parentNode.removeChild(backdrop);
    }
    if (restoreFocus) {
      focusElement(triggerEl);
    }
  };

  const handleDismiss = (): void => {
    if (busy) {
      return;
    }
    close(true);
    options.onCancel?.();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      handleDismiss();
      return;
    }
    trapTabKey(event, dialog);
  };

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      handleDismiss();
    }
  });
  closeIconBtn.addEventListener('click', handleDismiss);

  document.addEventListener('keydown', onKeyDown);
  document.body.appendChild(backdrop);

  if (options.initialFocusSelector) {
    const target = dialog.querySelector<HTMLElement>(options.initialFocusSelector);
    if (target) {
      focusElement(target);
    }
  }

  return {
    body,
    close,
    setBusy: (nextBusy: boolean) => {
      busy = nextBusy;
      closeIconBtn.disabled = nextBusy;
    }
  };
}
