/**
 * UI-02 Đăng nhập (TKCT-BT-1.0, UC-02, A02-A04).
 * - Full-Bleed Sunlit Split-Screen layout matching approved Showcase.
 * - Never pre-fills credentials and never retains password after submit/error.
 * - Generic error on 401; respects Retry-After countdown on 429.
 */

import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type SessionViewDto
} from './api-client.js';
import { createAuthSplitLayout } from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  type BannerKind
} from './dom-safe.js';
import { createIcon } from './icons.js';

export interface Ui02MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly initialNotice?: { readonly kind: BannerKind; readonly message: string } | null;
  readonly onLoggedIn: (session: SessionViewDto) => void;
  readonly onNavigateRegister: () => void;
}

function noticeIcon(kind: BannerKind): SVGSVGElement {
  switch (kind) {
    case 'error':
      return createIcon('alert-circle', 'md');
    case 'warn':
      return createIcon('alert-triangle', 'md');
    case 'success':
      return createIcon('check-circle', 'md');
    default:
      return createIcon('info', 'md');
  }
}

export function mountUi02Login(options: Ui02MountOptions): () => void {
  const { container, api } = options;
  clearChildren(container);

  const statusSlot = createEl('div');
  if (options.initialNotice) {
    statusSlot.appendChild(
      createBanner(options.initialNotice.kind, options.initialNotice.message, {
        icon: noticeIcon(options.initialNotice.kind)
      })
    );
  }

  const identifierInput = createEl('input', {
    id: 'login-identifier',
    className: 'input',
    attrs: {
      type: 'text',
      name: 'identifier',
      autocomplete: 'username',
      placeholder: 'Ví dụ: minh.anh@example.com',
      required: true
    }
  });

  const passwordInput = createEl('input', {
    id: 'login-password',
    className: 'input',
    attrs: {
      type: 'password',
      name: 'password',
      autocomplete: 'current-password',
      placeholder: 'Nhập mật khẩu của bạn',
      required: true
    }
  });

  let passwordVisible = false;
  const togglePwBtn = createEl(
    'button',
    {
      className: 'btn btn--sm',
      attrs: {
        type: 'button',
        'aria-pressed': 'false',
        'aria-label': 'Hiện mật khẩu'
      }
    },
    createIcon('eye', 'sm'),
    'Hiện'
  );
  togglePwBtn.addEventListener('click', () => {
    passwordVisible = !passwordVisible;
    passwordInput.type = passwordVisible ? 'text' : 'password';
    togglePwBtn.setAttribute('aria-pressed', String(passwordVisible));
    togglePwBtn.setAttribute('aria-label', passwordVisible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    clearChildren(togglePwBtn);
    togglePwBtn.appendChild(createIcon(passwordVisible ? 'eye-off' : 'eye', 'sm'));
    togglePwBtn.appendChild(document.createTextNode(passwordVisible ? 'Ẩn' : 'Hiện'));
  });

  const identifierError = createEl('div', {
    id: 'err-login-identifier',
    className: 'field-error'
  });
  const passwordError = createEl('div', {
    id: 'err-login-password',
    className: 'field-error'
  });

  const submitBtn = createEl(
    'button',
    { className: 'btn btn--primary btn--full', attrs: { type: 'submit' } },
    'Đăng nhập'
  );

  const registerLinkBtn = createEl(
    'button',
    {
      className: 'btn btn--sm',
      attrs: { type: 'button' },
      on: { click: () => options.onNavigateRegister() }
    },
    'Tạo tài khoản mới'
  );

  let submitting = false;
  let cooldownTimer: ReturnType<typeof setInterval> | null = null;
  let cooldownRemaining = 0;

  function clearCooldown(): void {
    if (cooldownTimer !== null) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
    cooldownRemaining = 0;
  }

  function startCooldown(seconds: number): void {
    clearCooldown();
    cooldownRemaining = Math.max(1, Math.ceil(seconds));
    const updateLabel = (): void => {
      if (cooldownRemaining <= 0) {
        clearCooldown();
        submitBtn.disabled = false;
        submitBtn.textContent = 'Đăng nhập';
        return;
      }
      submitBtn.disabled = true;
      submitBtn.textContent = `Chờ ${cooldownRemaining}s…`;
    };
    updateLabel();
    cooldownTimer = setInterval(() => {
      cooldownRemaining -= 1;
      updateLabel();
    }, 1000);
  }

  function clearFieldErrors(): void {
    identifierError.textContent = '';
    passwordError.textContent = '';
    identifierInput.removeAttribute('aria-invalid');
    identifierInput.removeAttribute('aria-describedby');
    passwordInput.removeAttribute('aria-invalid');
    passwordInput.removeAttribute('aria-describedby');
  }

  async function handleSubmit(): Promise<void> {
    if (submitting || cooldownRemaining > 0) {
      return;
    }

    clearChildren(statusSlot);
    clearFieldErrors();

    const identifier = identifierInput.value.trim();
    const password = passwordInput.value;
    // Never retain password in DOM after submission attempt
    passwordInput.value = '';

    let hasError = false;
    if (identifier.length === 0) {
      identifierError.textContent = 'Vui lòng nhập email hoặc tên đăng nhập.';
      identifierInput.setAttribute('aria-invalid', 'true');
      identifierInput.setAttribute('aria-describedby', 'err-login-identifier');
      hasError = true;
    }
    if (password.length === 0) {
      passwordError.textContent = 'Vui lòng nhập mật khẩu.';
      passwordInput.setAttribute('aria-invalid', 'true');
      passwordInput.setAttribute('aria-describedby', 'err-login-password');
      hasError = true;
    }

    if (hasError) {
      focusElement(identifier.length === 0 ? identifierInput : passwordInput);
      return;
    }

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Đang đăng nhập…';

    try {
      const session = await api.login({ identifier, password });
      options.onLoggedIn(session);
    } catch (error) {
      if (error instanceof ApiHttpError) {
        if (error.status === 429) {
          const waitSec = error.retryAfterSec ?? 60;
          const banner = createBanner(
            'warn',
            `${error.message} Vui lòng chờ ${waitSec} giây.`,
            {
              title: 'Tạm giới hạn đăng nhập',
              icon: createIcon('clock', 'md')
            }
          );
          statusSlot.appendChild(banner);
          focusElement(banner);
          startCooldown(waitSec);
          return;
        }
        const message =
          error.status === 401
            ? 'Thông tin đăng nhập không đúng hoặc tài khoản không khả dụng.'
            : error.message;
        const banner = createBanner('error', message, {
          title: 'Đăng nhập chưa thành công',
          icon: createIcon('alert-circle', 'md')
        });
        statusSlot.appendChild(banner);
        focusElement(banner);
      } else if (error instanceof ApiNetworkError) {
        const banner = createBanner('error', error.message, {
          icon: createIcon('alert-circle', 'md')
        });
        statusSlot.appendChild(banner);
        focusElement(banner);
      } else {
        const banner = createBanner('error', 'Không thể đăng nhập vào lúc này.', {
          icon: createIcon('alert-circle', 'md')
        });
        statusSlot.appendChild(banner);
        focusElement(banner);
      }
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
      createEl('label', { attrs: { for: 'login-identifier' } }, 'Email hoặc tên đăng nhập'),
      identifierInput,
      identifierError
    ),
    createEl(
      'div',
      { className: 'field-group' },
      createEl('label', { attrs: { for: 'login-password' } }, 'Mật khẩu'),
      createEl('div', { className: 'password-row' }, passwordInput, togglePwBtn),
      createEl(
        'span',
        { className: 'field-hint' },
        'Vì an toàn tài khoản, mật khẩu luôn được xóa khỏi ô nhập sau mỗi lần gửi.'
      ),
      passwordError
    ),
    submitBtn
  );

  container.appendChild(
    createAuthSplitLayout({
      headline: 'Đi chợ thảnh thơi, bếp nhà luôn tươi.',
      lead: 'Cùng cả nhà chia sẻ danh sách mua sắm, theo dõi hạn dùng từng lô thực phẩm trong tủ lạnh và chọn món nấu an toàn dị ứng mỗi ngày.',
      formContent: [
        createEl(
          'div',
          {},
          createEl('h2', {}, 'Đăng nhập'),
          createEl(
            'p',
            { className: 'card__sub' },
            'Vào không gian Cá nhân, Nhóm gia đình còn quyền hoặc khu Quản trị.'
          )
        ),
        statusSlot,
        form,
        createEl(
          'div',
          { className: 'auth-footer-links' },
          createEl('span', {}, 'Chưa có tài khoản?'),
          registerLinkBtn
        )
      ]
    })
  );

  return () => {
    clearCooldown();
    passwordInput.value = '';
  };
}
