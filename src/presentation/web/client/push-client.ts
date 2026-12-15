/**
 * PWA & Web Push on the client:
 * - registerServiceWorker(): called once at boot; makes the app installable and receives pushes.
 * - createPushSetting(api): công tắc "Nhắc hạn trên máy này" ở Tài khoản (AC-08b).
 * - disablePushOnThisDevice(api): best-effort cleanup on logout so the next person using this
 *   browser does not receive the previous account's reminders.
 *
 * iPhone/iPad (iOS/iPadOS 16.4+): Push API exists only inside a web app opened from the Home
 * Screen, never in a Safari tab, and permission must be requested inside a user tap.
 */

import type { ApiClient } from './api-client.js';
import { clearChildren, createEl } from './dom-safe.js';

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

export function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandalone(): boolean {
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

/** Gỡ đăng ký nhắc hạn của máy này. Trả `true` khi trình duyệt không còn đăng ký nào; không bao giờ ném lỗi. */
export async function disablePushOnThisDevice(api: ApiClient): Promise<boolean> {
  if (typeof navigator === 'undefined' || !pushSupported()) {
    return true;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) {
      return true;
    }
    await api.unsubscribePush(sub.endpoint).catch(() => undefined);
    return await sub.unsubscribe();
  } catch {
    // Logout must never be blocked by push cleanup.
    return false;
  }
}

export interface PushSettingOptions {
  /** iPhone/iPad chưa cài app: mở hướng dẫn cài (install-app.ts). */
  readonly onInstall?: () => void;
}

const PUSH_TITLE = 'Nhắc hạn trên máy này';

const PUSH_STATE_TEXT: Readonly<Record<PushState, string>> = {
  loading: 'Đang kiểm tra trình duyệt…',
  'ios-install': 'Trên iPhone, cần cài app lên màn hình chính trước rồi mới bật được nhắc hạn.',
  unsupported: 'Trình duyệt này chưa hiện được nhắc hạn trên máy. Nhắc hạn vẫn có ở chuông.',
  'server-off': 'App chưa mở nhắc hạn trên điện thoại. Nhắc hạn vẫn có ở chuông.',
  denied: 'Bạn đã chặn thông báo. Mở Cài đặt của máy (iPhone: Cài đặt › Thông báo › Đi chợ) để cho phép lại.',
  off: 'Đang tắt. Bật để nhận nhắc hạn ngay trên máy này.',
  on: 'Đang bật. Máy này nhận nhắc hạn sử dụng.'
};

/**
 * Dòng công tắc "Nhắc hạn trên máy này" (Tài khoản, AC-08b): xin quyền khi bật, hiện đúng trạng thái,
 * iPhone chưa cài app thì có nút cài trước. Trả về `li` để đặt trong `ul.list`.
 */
export function createPushSetting(api: ApiClient, options: PushSettingOptions = {}): HTMLElement {
  const row = createEl('li');

  let state: PushState = 'loading';
  let publicKey: string | null = null;
  let busy = false;
  let message: string | null = null;

  const render = (): void => {
    clearChildren(row);
    let control: HTMLElement | null = null;
    if (state === 'off' || state === 'on') {
      control = createEl('button', {
        className: 'switch',
        attrs: {
          type: 'button',
          role: 'switch',
          'aria-checked': state === 'on' ? 'true' : 'false',
          'aria-label': PUSH_TITLE,
          disabled: busy ? 'true' : undefined
        },
        on: { click: () => (state === 'on' ? void disable() : enable()) }
      });
    } else if (state === 'ios-install' && options.onInstall) {
      const onInstall = options.onInstall;
      control = createEl(
        'button',
        { className: 'btn btn--secondary btn--sm', attrs: { type: 'button' }, on: { click: () => onInstall() } },
        'Cài app'
      );
    }
    row.appendChild(
      createEl(
        'div',
        { className: 'switchrow' },
        createEl(
          'span',
          { className: 'row__main' },
          createEl('span', { className: 'row__title' }, PUSH_TITLE),
          createEl('span', { className: 'row__meta', attrs: { 'aria-live': 'polite' } }, message ?? PUSH_STATE_TEXT[state])
        ),
        control
      )
    );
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
        message = 'Đã bật. Nhắc hạn sẽ hiện trên máy này.';
      })
      .catch(() => {
        state = 'off';
        message = 'Chưa bật được nhắc hạn trên máy này. Thử lại sau.';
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
    // Vẽ theo trạng thái thật của trình duyệt, không tin kết quả gỡ.
    const still = await currentSubscription().catch(() => null);
    busy = false;
    state = still ? 'on' : 'off';
    message = still ? 'Chưa tắt được nhắc hạn trên máy này. Thử lại sau.' : 'Đã tắt nhắc hạn trên máy này.';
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
        message = 'Chưa khởi động được phần chạy nền của app. Tải lại trang rồi thử lại.';
        return;
      }
    }
    if (sub) {
      if (!hasMatchingApplicationServerKey(sub, publicKey)) {
        await api.unsubscribePush(sub.endpoint).catch(() => undefined);
        await sub.unsubscribe().catch(() => undefined);
        state = 'off';
        message = 'Nhắc hạn trên máy này vừa tắt do app được cập nhật. Bật lại để tiếp tục nhận.';
        return;
      }
      // Re-bind to whoever is logged in now (the same browser may have been used by another account).
      try {
        await api.subscribePush(sub.toJSON());
        state = 'on';
      } catch {
        state = 'off';
        message = 'Chưa bật được nhắc hạn trên máy này. Thử lại sau.';
      }
    } else {
      state = 'off';
    }
  };

  render();
  void init().finally(render);
  return row;
}
