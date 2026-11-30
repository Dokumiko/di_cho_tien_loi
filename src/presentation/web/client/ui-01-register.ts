/**
 * UI-01 Đăng ký (TKCT-BT-1.0, UC-01, A01).
 * - Full-Bleed Sunlit Split-Screen layout matching approved Showcase.
 * - 201 -> navigates to UI-02 without auto-login.
 * - 409/422 -> maps field errors beside fields, keeps displayName/username/email, clears passwords.
 */

import { ApiHttpError, ApiNetworkError, type ApiClient, type RegisterRequestDto } from './api-client.js';
import { createAuthSplitLayout } from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  utf8ByteLength
} from './dom-safe.js';
import { createIcon } from './icons.js';

export interface RegisterFieldValidationResult {
  readonly valid: boolean;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function validateRegisterForm(input: RegisterRequestDto): RegisterFieldValidationResult {
  const errors: Record<string, string> = {};

  if (input.displayName.trim().length === 0) {
    errors.displayName = 'Vui lòng nhập tên hiển thị.';
  }
  if (input.username.trim().length < 3) {
    errors.username = 'Tên đăng nhập tối thiểu 3 ký tự.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
    errors.email = 'Email không đúng định dạng.';
  }

  const pwBytes = utf8ByteLength(input.password);
  if (pwBytes < 8 || pwBytes > 72) {
    errors.password = 'Mật khẩu phải từ 8 đến 72 byte UTF-8.';
  }
  if (input.confirmPassword !== input.password) {
    errors.confirmPassword = 'Mật khẩu nhập lại không khớp.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    fieldErrors: errors
  };
}

export interface Ui01MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly onRegistered: (message: string) => void;
  readonly onNavigateLogin: () => void;
}

function createPasswordToggle(input: HTMLInputElement, fieldLabel: string): HTMLButtonElement {
  let visible = false;
  const btn = createEl(
    'button',
    {
      className: 'btn btn--sm',
      attrs: {
        type: 'button',
        'aria-pressed': 'false',
        'aria-label': `Hiện ${fieldLabel}`
      }
    },
    createIcon('eye', 'sm'),
    'Hiện'
  );

  btn.addEventListener('click', () => {
    visible = !visible;
    input.type = visible ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(visible));
    btn.setAttribute('aria-label', `${visible ? 'Ẩn' : 'Hiện'} ${fieldLabel}`);
    clearChildren(btn);
    btn.appendChild(createIcon(visible ? 'eye-off' : 'eye', 'sm'));
    btn.appendChild(document.createTextNode(visible ? 'Ẩn' : 'Hiện'));
  });

  return btn;
}

export function mountUi01Register(options: Ui01MountOptions): () => void {
  const { container, api } = options;
  clearChildren(container);

  const statusSlot = createEl('div');

  const displayNameInput = createEl('input', {
    id: 'reg-display-name',
    className: 'input',
    attrs: {
      type: 'text',
      name: 'displayName',
      autocomplete: 'name',
      placeholder: 'Ví dụ: Minh Anh',
      required: true
    }
  });
  const usernameInput = createEl('input', {
    id: 'reg-username',
    className: 'input',
    attrs: {
      type: 'text',
      name: 'username',
      autocomplete: 'username',
      placeholder: 'Tối thiểu 3 ký tự',
      required: true
    }
  });
  const emailInput = createEl('input', {
    id: 'reg-email',
    className: 'input',
    attrs: {
      type: 'email',
      name: 'email',
      autocomplete: 'email',
      placeholder: 'minh.anh@example.com',
      required: true
    }
  });
  const passwordInput = createEl('input', {
    id: 'reg-password',
    className: 'input',
    attrs: {
      type: 'password',
      name: 'password',
      autocomplete: 'new-password',
      placeholder: 'Từ 8 đến 72 byte UTF-8',
      required: true
    }
  });
  const confirmPasswordInput = createEl('input', {
    id: 'reg-confirm-password',
    className: 'input',
    attrs: {
      type: 'password',
      name: 'confirmPassword',
      autocomplete: 'new-password',
      placeholder: 'Nhập lại mật khẩu',
      required: true
    }
  });

  const errorSlots: Record<string, HTMLElement> = {
    displayName: createEl('div', { id: 'err-reg-displayName', className: 'field-error' }),
    username: createEl('div', { id: 'err-reg-username', className: 'field-error' }),
    email: createEl('div', { id: 'err-reg-email', className: 'field-error' }),
    password: createEl('div', { id: 'err-reg-password', className: 'field-error' }),
    confirmPassword: createEl('div', { id: 'err-reg-confirmPassword', className: 'field-error' })
  };

  const inputsByField: Record<string, HTMLInputElement> = {
    displayName: displayNameInput,
    username: usernameInput,
    email: emailInput,
    password: passwordInput,
    confirmPassword: confirmPasswordInput
  };

  const submitBtn = createEl(
    'button',
    { className: 'btn btn--primary btn--full', attrs: { type: 'submit' } },
    'Tạo tài khoản'
  );
  const toLoginBtn = createEl(
    'button',
    {
      className: 'btn btn--sm',
      attrs: { type: 'button' },
      on: { click: () => options.onNavigateLogin() }
    },
    'Đăng nhập'
  );

  function clearFieldErrors(): void {
    for (const [field, slot] of Object.entries(errorSlots)) {
      slot.textContent = '';
      inputsByField[field]?.removeAttribute('aria-invalid');
      inputsByField[field]?.removeAttribute('aria-describedby');
    }
  }

  function applyFieldErrors(errors: Readonly<Record<string, string>>): void {
    let firstTarget: HTMLInputElement | null = null;
    for (const [field, message] of Object.entries(errors)) {
      const slot = errorSlots[field];
      const input = inputsByField[field];
      if (slot && input) {
        slot.textContent = message;
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', slot.id);
        if (!firstTarget) {
          firstTarget = input;
        }
      }
    }
    if (firstTarget) {
      focusElement(firstTarget);
    }
  }

  function clearPasswords(): void {
    passwordInput.value = '';
    confirmPasswordInput.value = '';
  }

  const form = createEl(
    'form',
    {
      className: 'auth-form',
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
      { className: 'field-group' },
      createEl('label', { attrs: { for: 'reg-display-name' } }, 'Tên hiển thị'),
      displayNameInput,
      errorSlots.displayName
    ),
    createEl(
      'div',
      { className: 'field-group' },
      createEl('label', { attrs: { for: 'reg-username' } }, 'Tên đăng nhập'),
      usernameInput,
      errorSlots.username
    ),
    createEl(
      'div',
      { className: 'field-group' },
      createEl('label', { attrs: { for: 'reg-email' } }, 'Email'),
      emailInput,
      errorSlots.email
    ),
    createEl(
      'div',
      { className: 'field-group' },
      createEl('label', { attrs: { for: 'reg-password' } }, 'Mật khẩu'),
      createEl(
        'div',
        { className: 'password-row' },
        passwordInput,
        createPasswordToggle(passwordInput, 'mật khẩu')
      ),
      createEl('span', { className: 'field-hint' }, 'Từ 8 đến 72 byte UTF-8. Email và tên đăng nhập chưa được dùng.'),
      errorSlots.password
    ),
    createEl(
      'div',
      { className: 'field-group' },
      createEl('label', { attrs: { for: 'reg-confirm-password' } }, 'Nhập lại mật khẩu'),
      createEl(
        'div',
        { className: 'password-row' },
        confirmPasswordInput,
        createPasswordToggle(confirmPasswordInput, 'mật khẩu nhập lại')
      ),
      errorSlots.confirmPassword
    ),
    submitBtn
  );

  let submitting = false;

  async function handleSubmit(): Promise<void> {
    if (submitting) {
      return;
    }

    clearChildren(statusSlot);
    clearFieldErrors();

    const payload: RegisterRequestDto = {
      displayName: displayNameInput.value,
      username: usernameInput.value,
      email: emailInput.value,
      password: passwordInput.value,
      confirmPassword: confirmPasswordInput.value
    };

    const validation = validateRegisterForm(payload);
    if (!validation.valid) {
      clearPasswords();
      statusSlot.appendChild(
        createBanner('error', 'Vui lòng kiểm tra lại các trường thông tin bên dưới.', {
          icon: createIcon('alert-circle', 'md')
        })
      );
      applyFieldErrors(validation.fieldErrors);
      return;
    }

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Đang tạo tài khoản…';

    try {
      await api.register(payload);
      clearPasswords();
      options.onRegistered('Đăng ký thành công. Vui lòng đăng nhập để sử dụng phạm vi cá nhân.');
    } catch (error) {
      clearPasswords();
      if (error instanceof ApiHttpError) {
        const mapped: Record<string, string> = {};
        for (const fe of error.fieldErrors) {
          if (!mapped[fe.field]) {
            mapped[fe.field] = fe.message;
          }
        }
        const banner = createBanner('error', error.message, {
          icon: createIcon('alert-circle', 'md')
        });
        statusSlot.appendChild(banner);
        if (Object.keys(mapped).length > 0) {
          applyFieldErrors(mapped);
        } else {
          focusElement(banner);
        }
      } else if (error instanceof ApiNetworkError) {
        const banner = createBanner('error', error.message, {
          icon: createIcon('alert-circle', 'md')
        });
        statusSlot.appendChild(banner);
        focusElement(banner);
      } else {
        const banner = createBanner('error', 'Không thể đăng ký vào lúc này.', {
          icon: createIcon('alert-circle', 'md')
        });
        statusSlot.appendChild(banner);
        focusElement(banner);
      }
    } finally {
      submitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Tạo tài khoản';
    }
  }

  container.appendChild(
    createAuthSplitLayout({
      headline: 'Bắt đầu bếp nhà gọn gàng, cả nhà cùng tiện.',
      lead: 'Tạo tài khoản cá nhân để quản lý danh sách đi chợ, theo dõi hạn dùng từng lô thực phẩm và sẵn sàng tham gia nhóm gia đình.',
      formContent: [
        createEl(
          'div',
          {},
          createEl('h2', {}, 'Đăng ký tài khoản'),
          createEl(
            'p',
            { className: 'card__sub' },
            'Sau khi đăng ký, bạn sẽ có phạm vi Cá nhân riêng và đăng nhập để bắt đầu.'
          )
        ),
        statusSlot,
        form,
        createEl(
          'div',
          { className: 'auth-footer-links' },
          createEl('span', {}, 'Đã có tài khoản?'),
          toLoginBtn
        )
      ]
    })
  );

  return () => {
    clearPasswords();
  };
}
