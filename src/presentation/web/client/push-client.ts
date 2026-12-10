/**
 * PWA & Web Push on the client:
 * - registerServiceWorker(): called once at boot; makes the app installable and receives pushes.
 * - createPushCard(api): "Thông báo trên điện thoại" card shown on UI-10.
 * - disablePushOnThisDevice(api): best-effort cleanup on logout so the next person using this
 *   browser does not receive the previous account's reminders.
 *
 * iPhone/iPad (iOS/iPadOS 16.4+): Push API exists only inside a web app opened from the Home
 * Screen, never in a Safari tab, and permission must be requested inside a user tap.
 */

import { ApiHttpError, type ApiClient } from './api-client.js';
import { createCard } from './components.js';
import { clearChildren, createBanner, createEl } from './dom-safe.js';

type PushState =
  | 'loading'
  | 'unsupported'
  | 'ios-install'
  | 'server-off'
  | 'denied'
  | 'off'
  | 'on';

const SW_READY_TIMEOUT_MS = 5_000;

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let swMessageListenerBound = false;

export function resetPushClientStateForTest(): void {
  swRegistrationPromise = null;
  swMessageListenerBound = false;
}

export function registerServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  swRegistrationPromise = navigator.serviceWorker
    .register('/sw.js')
    .then((reg) => reg)
    .catch(() => null);
  if (!swMessageListenerBound && typeof navigator.serviceWorker.addEventListener === 'function') {
    swMessageListenerBound = true;
    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null;
      if (data?.type === 'open-route' && typeof data.url === 'string' && data.url.startsWith('#/')) {
        window.location.hash = data.url;
      }
    });
  }
}

function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

// Older Safari only accepts the VAPID key as bytes, not as the base64url string.
export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const binary = atob(
    (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  );
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function hasMatchingApplicationServerKey(
  sub: PushSubscription,
  expectedPublicKeyBase64Url: string
): boolean {
  const raw = sub.options?.applicationServerKey;
  if (!raw) {
    return false;
  }
  const actual =
    raw instanceof Uint8Array
      ? raw
      : ArrayBuffer.isView(raw)
        ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
        : new Uint8Array(raw);
  const expected = urlBase64ToUint8Array(expectedPublicKeyBase64Url);
  if (actual.byteLength !== expected.byteLength) {
    return false;
  }
  for (let i = 0; i < actual.byteLength; i += 1) {
    if (actual[i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

async function resolveServiceWorkerRegistration(
  timeoutMs: number = SW_READY_TIMEOUT_MS
): Promise<ServiceWorkerRegistration> {
  if (swRegistrationPromise !== null) {
    const registered = await swRegistrationPromise;
    if (!registered) {
      throw new Error('SW_REGISTER_FAILED');
    }
  }
  if (typeof navigator.serviceWorker.getRegistration === 'function') {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing && existing.active) {
      return existing;
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('SW_READY_TIMEOUT')), timeoutMs);
      })
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await resolveServiceWorkerRegistration();
  return reg.pushManager.getSubscription();
}

export async function disablePushOnThisDevice(api: ApiClient): Promise<void> {
  if (typeof navigator === 'undefined' || !pushSupported()) {
    return;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) {
      return;
    }
    await api.unsubscribePush(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe();
  } catch {
    // Logout must never be blocked by push cleanup.
  }
}

export function createPushCard(api: ApiClient): HTMLElement {
  const body = createEl('div', { className: 'stack' });
  const card = createCard({
    title: 'Thông báo trên điện thoại',
    subtitle: 'Nhận nhắc hạn sử dụng ngay trên màn hình khóa, kể cả khi không mở ứng dụng.',
    body
  });

  let state: PushState = 'loading';
  let publicKey: string | null = null;
  let busy = false;
  let message: { kind: 'success' | 'error' | 'info'; text: string } | null = null;

  const button = (label: string, primary: boolean, onClick: () => void): HTMLElement =>
    createEl(
      'button',
      {
        className: primary ? 'btn btn--primary' : 'btn',
        attrs: { type: 'button', disabled: busy ? 'true' : undefined },
        on: { click: onClick }
      },
      label
    );

  const render = (): void => {
    clearChildren(body);
    if (message) {
      body.appendChild(createBanner(message.kind, message.text));
    }
    switch (state) {
      case 'loading':
        body.appendChild(createEl('p', { className: 'muted' }, 'Đang kiểm tra trình duyệt…'));
        break;
      case 'ios-install':
        body.appendChild(
          createEl(
            'ol',
            {},
            createEl('li', {}, 'Mở trang này bằng Safari (iOS/iPadOS 16.4 trở lên).'),
            createEl('li', {}, 'Bấm nút Chia sẻ, chọn "Thêm vào Màn hình chính".'),
            createEl('li', {}, 'Mở ứng dụng "Đi chợ" từ biểu tượng mới, đăng nhập rồi quay lại trang này.')
          )
        );
        break;
      case 'unsupported':
        body.appendChild(
          createEl(
            'p',
            { className: 'muted' },
            'Trình duyệt này không hỗ trợ thông báo đẩy. Hãy dùng Chrome, Edge, Firefox hoặc Safari bản mới.'
          )
        );
        break;
      case 'server-off':
        body.appendChild(
          createEl(
            'p',
            { className: 'muted' },
            'Máy chủ chưa bật thông báo đẩy. Nhắc hạn vẫn có trong hộp thư bên dưới.'
          )
        );
        break;
      case 'denied':
        body.appendChild(
          createEl(
            'p',
            { className: 'muted' },
            'Bạn đã chặn thông báo cho ứng dụng này. Mở cài đặt trình duyệt (iPhone: Cài đặt → Thông báo → Đi chợ) để cho phép lại.'
          )
        );
        break;
      case 'off':
        body.appendChild(button('Bật thông báo trên thiết bị này', true, enable));
        break;
      case 'on':
        body.appendChild(createEl('p', {}, 'Thiết bị này đang nhận nhắc hạn sử dụng.'));
        body.appendChild(button('Tắt trên thiết bị này', false, () => void disable()));
        break;
    }
  };

  // Must run synchronously inside the click: iOS only shows the permission prompt for a user gesture.
  const enable = (): void => {
    if (busy || !publicKey) {
      return;
    }
    busy = true;
    message = null;
    render();
    const key = publicKey;
    void Notification.requestPermission()
      .then(async (permission) => {
        if (permission !== 'granted') {
          state = permission === 'denied' ? 'denied' : 'off';
          return;
        }
        const reg = await resolveServiceWorkerRegistration();
        let sub = await reg.pushManager.getSubscription();
        if (sub && !hasMatchingApplicationServerKey(sub, key)) {
          await api.unsubscribePush(sub.endpoint).catch(() => undefined);
          await sub.unsubscribe();
          sub = null;
        }
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(key)
          });
        }
        await api.subscribePush(sub.toJSON());
        state = 'on';
        message = { kind: 'success', text: 'Đã bật. Nhắc hạn sẽ hiện trên thiết bị này.' };
      })
      .catch((error: unknown) => {
        state = 'off';
        message = {
          kind: 'error',
          text:
            error instanceof ApiHttpError
              ? error.message
              : 'Không bật được thông báo. Hãy thử lại hoặc kiểm tra kết nối.'
        };
      })
      .finally(() => {
        busy = false;
        render();
      });
  };

  const disable = async (): Promise<void> => {
    busy = true;
    render();
    await disablePushOnThisDevice(api);
    busy = false;
    state = 'off';
    message = { kind: 'info', text: 'Đã tắt thông báo đẩy trên thiết bị này.' };
    render();
  };

  const init = async (): Promise<void> => {
    if (!pushSupported()) {
      state = isIos() && !isStandalone() ? 'ios-install' : 'unsupported';
      return;
    }
    try {
      publicKey = (await api.getPushPublicKey()).publicKey;
    } catch {
      publicKey = null;
    }
    if (!publicKey) {
      state = 'server-off';
      return;
    }
    if (Notification.permission === 'denied') {
      state = 'denied';
      return;
    }
    let sub: PushSubscription | null = null;
    if (Notification.permission === 'granted') {
      try {
        sub = await currentSubscription();
      } catch {
        state = 'off';
        message = {
          kind: 'error',
          text: 'Không khởi tạo được trình chạy nền cho thông báo. Hãy tải lại trang hoặc thử lại.'
        };
        return;
      }
    }
    if (sub) {
      if (!hasMatchingApplicationServerKey(sub, publicKey)) {
        await api.unsubscribePush(sub.endpoint).catch(() => undefined);
        await sub.unsubscribe().catch(() => undefined);
        state = 'off';
        message = {
          kind: 'info',
          text: 'Khóa thông báo của máy chủ đã đổi. Hãy bấm bật lại thông báo trên thiết bị này.'
        };
        return;
      }
      // Re-bind to whoever is logged in now (the same browser may have been used by another account).
      try {
        await api.subscribePush(sub.toJSON());
        state = 'on';
      } catch (error: unknown) {
        state = 'off';
        message = {
          kind: 'error',
          text:
            error instanceof ApiHttpError
              ? error.message
              : 'Không đồng bộ được đăng ký thông báo với máy chủ. Hãy bấm bật lại.'
        };
      }
    } else {
      state = 'off';
    }
  };

  render();
  void init().finally(render);
  return card;
}
