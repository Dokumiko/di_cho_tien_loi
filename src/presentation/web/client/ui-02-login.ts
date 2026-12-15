/**
 * UI-02 Đăng nhập (UC-02, A02) theo design/mockup-v4/login.html, login-expired.html.
 * - Đầu trang: tên app, một câu nói app làm gì, 3 lợi ích có icon; form gọn trong màn đầu 390×844.
 * - Dòng "Cài app lên điện thoại" ngay dưới nút Đăng nhập (spec 7a, AC-15).
 * - Không điền sẵn, không giữ mật khẩu sau mỗi lần gửi.
 * - Lỗi bằng lời thường (AC-12): sai thông tin, mất mạng, mở sai địa chỉ, sai quá số lần (đếm ngược theo Retry-After).
 */

import { ApiHttpError, type ApiClient, type SessionViewDto } from './api-client.js';
import {
  commonAuthErrorMessage,
  createAuthBrand,
  createAuthMessage,
  createPasswordInput
} from './auth-ui.js';
import { clearChildren, createEl, focusElement, type BannerKind } from './dom-safe.js';
import { createIcon, type IconName } from './icons.js';
import { createInstallTextButton } from './install-app.js';
import { ROUTES } from './router.js';
import { createButton } from './ui-kit.js';

export interface Ui02MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly initialNotice?: { readonly kind: BannerKind; readonly message: string } | null;
  readonly onLoggedIn: (session: SessionViewDto) => void;
}

const WRONG_CREDENTIALS = 'Sai tên đăng nhập hoặc mật khẩu. Kiểm tra lại chữ hoa, chữ thường rồi thử lại.';
const GENERIC_FAILURE = 'Chưa đăng nhập được lúc này. Thử lại sau ít phút.';
const DEFAULT_WAIT_SEC = 60;

const PERKS: ReadonlyArray<readonly [IconName, string]> = [
  ['basket', 'Danh sách đi chợ chung cho cả nhà, tích ngay khi đang ở chợ.'],
  ['fridge', 'Nhắc đồ trong tủ lạnh sắp hết hạn, mỗi ngày lúc 17 giờ.'],
  ['meal', 'Gợi ý món nấu từ chính đồ đang có.']
];

function createPitch(): HTMLElement {
  return createEl(
    'div',
    { className: 'sec' },
    createEl('h1', { className: 'pitch' }, 'Đi chợ đúng món, dùng kịp đồ trong tủ.'),
    createEl(
      'ul',
      { className: 'three' },
      ...PERKS.map(([icon, text]) => createEl('li', {}, createIcon(icon, 'md'), createEl('span', {}, text)))
    )
  );
}

export function mountUi02Login(options: Ui02MountOptions): () => void {
  const { container, api } = options;
  clearChildren(container);

  const statusSlot = createEl('div', { className: 'auth__status' });
  if (options.initialNotice) {
    statusSlot.appendChild(createAuthMessage(options.initialNotice.kind, options.initialNotice.message));
  }

  const identifierInput = createEl('input', {
    id: 'login-identifier',
    className: 'input',
    attrs: {
      type: 'text',
      name: 'identifier',
      autocomplete: 'username',
      autocapitalize: 'none',
      placeholder: 'Ví dụ: minhanh',
      required: true
    }
  });
  const password = createPasswordInput({
    id: 'login-password',
    name: 'password',
    autocomplete: 'current-password',
    spokenName: 'mật khẩu'
  });
  const passwordInput = password.input;

  const identifierError = createEl('div', { id: 'err-login-identifier', className: 'field-error' });
  const passwordError = createEl('div', { id: 'err-login-password', className: 'field-error' });
  const submitBtn = createButton('Đăng nhập', { kind: 'primary', block: true, type: 'submit' });

  let submitting = false;
  let cooldownTimer: ReturnType<typeof setInterval> | null = null;
  let cooldownRemaining = 0;

  function showMessage(kind: BannerKind, text: string): HTMLElement {
    clearChildren(statusSlot);
    const box = createAuthMessage(kind, text);
    statusSlot.appendChild(box);
    return box;
  }

  function clearCooldown(): void {
    if (cooldownTimer !== null) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
    cooldownRemaining = 0;
  }

  /** Sai quá số lần: khoá nút và đếm ngược tới khi máy chủ cho thử lại. */
  function startCooldown(seconds: number): void {
    clearCooldown();
    cooldownRemaining = Math.max(1, Math.ceil(seconds));
    const box = showMessage('error', '');
    const paint = (): void => {
      if (cooldownRemaining <= 0) {
        clearCooldown();
        clearChildren(statusSlot);
        submitBtn.disabled = false;
        submitBtn.textContent = 'Đăng nhập';
        return;
      }
      box.textContent = `Bạn đã nhập sai nhiều lần. Thử lại sau ${cooldownRemaining} giây.`;
      submitBtn.disabled = true;
      submitBtn.textContent = `Chờ ${cooldownRemaining} giây`;
    };
    paint();
    focusElement(box);
    cooldownTimer = setInterval(() => {
      cooldownRemaining -= 1;
      paint();
    }, 1000);
  }

  function setFieldError(input: HTMLInputElement, slot: HTMLElement, text: string): void {
    slot.textContent = text;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', slot.id);
  }

  function clearFieldErrors(): void {
    for (const [input, slot] of [
      [identifierInput, identifierError],
      [passwordInput, passwordError]
    ] as const) {
      slot.textContent = '';
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }

  async function handleSubmit(): Promise<void> {
    if (submitting || cooldownRemaining > 0) {
      return;
    }
    clearChildren(statusSlot);
    clearFieldErrors();

    const identifier = identifierInput.value.trim();
    const pw = passwordInput.value;
    // Không giữ mật khẩu trong DOM sau mỗi lần gửi; ô cũng về chế độ ẩn.
    password.clear();

    if (identifier.length === 0 || pw.length === 0) {
      if (identifier.length === 0) setFieldError(identifierInput, identifierError, 'Nhập tên đăng nhập hoặc email.');
      if (pw.length === 0) setFieldError(passwordInput, passwordError, 'Nhập mật khẩu.');
      focusElement(identifier.length === 0 ? identifierInput : passwordInput);
      return;
    }

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Đang đăng nhập…';
    try {
      const session = await api.login({ identifier, password: pw });
      options.onLoggedIn(session);
    } catch (error) {
      if (error instanceof ApiHttpError && error.status === 429) {
        startCooldown(error.retryAfterSec ?? DEFAULT_WAIT_SEC);
        return;
      }
      const text =
        commonAuthErrorMessage(error) ??
        (error instanceof ApiHttpError && error.status === 401 ? WRONG_CREDENTIALS : GENERIC_FAILURE);
      focusElement(showMessage('error', text));
    } finally {
      submitting = false;
      if (cooldownRemaining <= 0) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Đăng nhập';
      }
    }
  }

  const form = createEl(
    'form',
    {
      className: 'form',
      attrs: { novalidate: true },
      on: {
        submit: (event) => {
          event.preventDefault();
          void handleSubmit();
        }
      }
    },
    createEl(
      'div',
      { className: 'field' },
      createEl('label', { className: 'label', attrs: { for: 'login-identifier' } }, 'Tên đăng nhập hoặc email'),
      identifierInput,
      identifierError
    ),
    createEl(
      'div',
      { className: 'field' },
      createEl('label', { className: 'label', attrs: { for: 'login-password' } }, 'Mật khẩu'),
      password.row,
      passwordError
    ),
    submitBtn
  );

  container.appendChild(
    createEl(
      'div',
      { className: 'auth' },
      createAuthBrand(),
      createPitch(),
      statusSlot,
      form,
      createInstallTextButton(),
      createEl(
        'p',
        { className: 'alt' },
        'Chưa có tài khoản? ',
        createEl('a', { attrs: { href: ROUTES['ui-01'].hash } }, 'Tạo tài khoản')
      )
    )
  );

  return () => {
    clearCooldown();
    password.clear();
  };
}
