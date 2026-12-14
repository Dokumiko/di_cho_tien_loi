/**
 * Phần chung của màn Đăng nhập và Đăng ký v4 (design/mockup-v4/login.html, register.html):
 * tên app ở đầu trang, ô mật khẩu có nút hiện/ẩn, khung báo và lời báo lỗi bằng lời thường (AC-12).
 * Chỉ dựng DOM bằng createEl/textContent (CSP 'self').
 */

import { ApiHttpError, ApiNetworkError } from './api-client.js';
import { clearChildren, createEl, type BannerKind } from './dom-safe.js';
import { createIcon } from './icons.js';

export const NETWORK_MESSAGE = 'Không kết nối được. Kiểm tra Wi-Fi hoặc 4G rồi thử lại.';

/**
 * Đăng nhập/đăng ký chạy khi chưa có phiên nên không qua kiểm CSRF; 403 ở đây chỉ còn là
 * máy chủ chặn vì trang được mở bằng một địa chỉ khác địa chỉ của app.
 */
export function isWrongAddressError(error: unknown): boolean {
  return error instanceof ApiHttpError && error.status === 403;
}

export function wrongAddressMessage(): string {
  const host = typeof window !== 'undefined' ? window.location.host : '';
  const current = host ? `, không mở bằng ${host}` : '';
  return `Hãy mở app bằng địa chỉ đã được gửi cho bạn${current}, rồi thử lại.`;
}

/** Lời báo chung cho lỗi không đọc được thành lời riêng; null khi caller tự xử lý. */
export function commonAuthErrorMessage(error: unknown): string | null {
  if (error instanceof ApiNetworkError) return NETWORK_MESSAGE;
  if (isWrongAddressError(error)) return wrongAddressMessage();
  return null;
}

export function createAuthBrand(): HTMLElement {
  return createEl(
    'div',
    { className: 'brand' },
    createEl('span', { className: 'brand__mark' }, createIcon('brand-leaf', 'md')),
    createEl('span', {}, 'Đi chợ tiện lợi')
  );
}

/** Lỗi: khung đỏ nhạt `role=alert`; còn lại: khung thông báo nhẹ `role=status`. */
export function createAuthMessage(kind: BannerKind, text: string): HTMLElement {
  return kind === 'error'
    ? createEl('div', { className: 'errbox', attrs: { role: 'alert', tabindex: '-1' } }, text)
    : createEl('div', { className: 'notice', attrs: { role: 'status', tabindex: '-1' } }, text);
}

export interface PasswordInputOptions {
  readonly id: string;
  readonly name: string;
  readonly autocomplete: 'current-password' | 'new-password';
  /** Tên ô trong nhãn của nút hiện/ẩn, vd "mật khẩu". */
  readonly spokenName: string;
}

/** Ô mật khẩu kèm nút Hiện/Ẩn; `clear()` xoá chữ và đưa ô về chế độ ẩn. */
export function createPasswordInput(options: PasswordInputOptions): {
  readonly input: HTMLInputElement;
  readonly row: HTMLElement;
  readonly clear: () => void;
} {
  const input = createEl('input', {
    id: options.id,
    className: 'input',
    attrs: { type: 'password', name: options.name, autocomplete: options.autocomplete, required: true }
  });
  const toggle = createEl('button', {
    className: 'btn btn--text btn--sm pw-toggle',
    attrs: { type: 'button', 'aria-pressed': 'false', 'aria-label': `Hiện ${options.spokenName}` }
  });
  const paint = (visible: boolean): void => {
    input.type = visible ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.setAttribute('aria-label', `${visible ? 'Ẩn' : 'Hiện'} ${options.spokenName}`);
    clearChildren(toggle);
    toggle.appendChild(createIcon(visible ? 'eye-off' : 'eye', 'md'));
    toggle.appendChild(document.createTextNode(visible ? 'Ẩn' : 'Hiện'));
  };
  paint(false);
  toggle.addEventListener('click', () => paint(input.type === 'password'));
  const clear = (): void => {
    input.value = '';
    paint(false);
  };
  return { input, row: createEl('div', { className: 'password-row' }, input, toggle), clear };
}
