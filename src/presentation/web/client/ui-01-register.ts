/**
 * UI-01 Đăng ký (UC-01, A01) theo design/mockup-v4/register.html.
 * - 201 → về Đăng nhập (không tự đăng nhập), kèm lời báo đã tạo tài khoản.
 * - 409/422 → lỗi cạnh từng ô; giữ tên, tên đăng nhập, email; xoá hai ô mật khẩu.
 * - Quy tắc mật khẩu 8–72 byte UTF-8 vẫn do máy chủ quyết; màn chỉ nói bằng lời thường (AC-12).
 */

import { ApiHttpError, type ApiClient, type RegisterRequestDto } from './api-client.js';
import {
  commonAuthErrorMessage,
  createAuthBrand,
  createAuthMessage,
  createPasswordInput
} from './auth-ui.js';
import { clearChildren, createEl, focusElement, utf8ByteLength, type BannerKind } from './dom-safe.js';
import { ROUTES } from './router.js';
import { createButton } from './ui-kit.js';

const MIN_PASSWORD_BYTES = 8;
const MAX_PASSWORD_BYTES = 72;

/** Lời báo mật khẩu chưa hợp lệ; chữ có dấu tốn nhiều byte hơn nên "quá dài" không nêu con số. */
export function passwordProblem(password: string): string | null {
  const bytes = utf8ByteLength(password);
  if (bytes < MIN_PASSWORD_BYTES) return 'Mật khẩu cần ít nhất 8 ký tự.';
  if (bytes > MAX_PASSWORD_BYTES) return 'Mật khẩu dài quá. Hãy rút ngắn lại (chữ có dấu được tính dài hơn).';
  return null;
}

export interface RegisterFieldValidationResult {
  readonly valid: boolean;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function validateRegisterForm(input: RegisterRequestDto): RegisterFieldValidationResult {
  const errors: Record<string, string> = {};

  if (input.displayName.trim().length === 0) {
    errors.displayName = 'Nhập họ và tên.';
  }
  if (input.username.trim().length < 3) {
    errors.username = 'Tên đăng nhập cần ít nhất 3 ký tự.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    errors.email = 'Email chưa đúng, ví dụ: minhanh@gmail.com.';
  }
  const pwProblem = passwordProblem(input.password);
  if (pwProblem) {
    errors.password = pwProblem;
  }
  if (input.confirmPassword !== input.password) {
    errors.confirmPassword = 'Hai mật khẩu chưa giống nhau.';
  }

  return { valid: Object.keys(errors).length === 0, fieldErrors: errors };
}

export interface Ui01MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly initialNotice?: { readonly kind: BannerKind; readonly message: string } | null;
  readonly onRegistered: (message: string) => void;
}

type Field = 'displayName' | 'username' | 'email' | 'password' | 'confirmPassword';

export function mountUi01Register(options: Ui01MountOptions): () => void {
  const { container, api } = options;
  clearChildren(container);

  const statusSlot = createEl('div', { className: 'auth__status' });
  if (options.initialNotice) {
    statusSlot.appendChild(createAuthMessage(options.initialNotice.kind, options.initialNotice.message));
  }

  const textInput = (id: string, name: Field, type: string, autocomplete: string, placeholder?: string): HTMLInputElement =>
    createEl('input', {
      id,
      className: 'input',
      attrs: { type, name, autocomplete, placeholder, required: true }
    });

  const password = createPasswordInput({
    id: 'reg-password',
    name: 'password',
    autocomplete: 'new-password',
    spokenName: 'mật khẩu'
  });
  const confirm = createPasswordInput({
    id: 'reg-confirm-password',
    name: 'confirmPassword',
    autocomplete: 'new-password',
    spokenName: 'mật khẩu nhập lại'
  });

  const inputs: Record<Field, HTMLInputElement> = {
    displayName: textInput('reg-display-name', 'displayName', 'text', 'name', 'Ví dụ: Nguyễn Minh Anh'),
    username: textInput('reg-username', 'username', 'text', 'username'),
    email: textInput('reg-email', 'email', 'email', 'email'),
    password: password.input,
    confirmPassword: confirm.input
  };
  inputs.username.setAttribute('autocapitalize', 'none');

  const errorSlot = (f: Field): HTMLElement => createEl('div', { id: `err-reg-${f}`, className: 'field-error' });
  const errorSlots: Record<Field, HTMLElement> = {
    displayName: errorSlot('displayName'),
    username: errorSlot('username'),
    email: errorSlot('email'),
    password: errorSlot('password'),
    confirmPassword: errorSlot('confirmPassword')
  };

  const submitBtn = createButton('Tạo tài khoản', { kind: 'primary', block: true, type: 'submit' });

  function field(name: Field, label: string, control: HTMLElement, hint?: string): HTMLElement {
    return createEl(
      'div',
      { className: 'field' },
      createEl('label', { className: 'label', attrs: { for: inputs[name].id } }, label),
      control,
      hint ? createEl('p', { className: 'hint' }, hint) : null,
      errorSlots[name]
    );
  }

  function clearFieldErrors(): void {
    for (const f of Object.keys(inputs) as Field[]) {
      errorSlots[f].textContent = '';
      inputs[f].removeAttribute('aria-invalid');
      inputs[f].removeAttribute('aria-describedby');
    }
  }

  function applyFieldErrors(errors: Readonly<Record<string, string>>): void {
    let first: HTMLInputElement | null = null;
    for (const [f, text] of Object.entries(errors)) {
      const input = inputs[f as Field];
      if (!input) continue;
      errorSlots[f as Field].textContent = text;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', errorSlots[f as Field].id);
      first ??= input;
    }
    focusElement(first);
  }

  function showMessage(text: string): HTMLElement {
    clearChildren(statusSlot);
    const box = createAuthMessage('error', text);
    statusSlot.appendChild(box);
    return box;
  }

  function clearPasswords(): void {
    password.clear();
    confirm.clear();
  }

  let submitting = false;

  async function handleSubmit(): Promise<void> {
    if (submitting) {
      return;
    }
    clearChildren(statusSlot);
    clearFieldErrors();

    const payload: RegisterRequestDto = {
      displayName: inputs.displayName.value,
      username: inputs.username.value,
      email: inputs.email.value,
      password: inputs.password.value,
      confirmPassword: inputs.confirmPassword.value
    };

    const validation = validateRegisterForm(payload);
    if (!validation.valid) {
      clearPasswords();
      applyFieldErrors(validation.fieldErrors);
      return;
    }

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Đang tạo tài khoản…';
    try {
      await api.register(payload);
      clearPasswords();
      options.onRegistered('Đã tạo tài khoản. Đăng nhập để bắt đầu.');
    } catch (error) {
      clearPasswords();
      const common = commonAuthErrorMessage(error);
      if (common === null && error instanceof ApiHttpError && error.fieldErrors.length > 0) {
        const mapped: Record<string, string> = {};
        for (const fe of error.fieldErrors) {
          // Lời của máy chủ cho mật khẩu nói "bytes UTF-8": thay bằng lời thường theo đúng mật khẩu đã gửi.
          mapped[fe.field] ??=
            fe.field === 'password'
              ? passwordProblem(payload.password) ?? 'Mật khẩu chưa dùng được, hãy thử mật khẩu khác.'
              : fe.message;
        }
        showMessage('Kiểm tra lại các ô được báo bên dưới.');
        applyFieldErrors(mapped);
      } else {
        focusElement(showMessage(common ?? 'Chưa tạo được tài khoản lúc này. Thử lại sau ít phút.'));
      }
    } finally {
      submitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Tạo tài khoản';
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
    field('displayName', 'Họ và tên', inputs.displayName),
    field('username', 'Tên đăng nhập', inputs.username, 'Người nhà dùng tên này để mời bạn vào nhóm.'),
    field('email', 'Email', inputs.email),
    field('password', 'Mật khẩu', password.row, 'Ít nhất 8 ký tự.'),
    field('confirmPassword', 'Nhập lại mật khẩu', confirm.row),
    submitBtn
  );

  container.appendChild(
    createEl(
      'div',
      { className: 'auth' },
      createAuthBrand(),
      createEl('h1', { className: 'pitch' }, 'Tạo tài khoản'),
      statusSlot,
      form,
      createEl(
        'p',
        { className: 'alt' },
        'Đã có tài khoản? ',
        createEl('a', { attrs: { href: ROUTES['ui-02'].hash } }, 'Đăng nhập')
      )
    )
  );

  return () => {
    clearPasswords();
  };
}
