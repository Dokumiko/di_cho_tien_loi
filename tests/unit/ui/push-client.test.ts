import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiHttpError, type ApiClient } from '../../../src/presentation/web/client/api-client.js';
import {
  createPushSetting,
  registerServiceWorker,
  resetPushClientStateForTest,
  urlBase64ToUint8Array
} from '../../../src/presentation/web/client/push-client.js';

class FakeText {
  constructor(public textContent: string) {}
}

class FakeEl {
  readonly tagName: string;
  id = '';
  className = '';
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly children: Array<FakeEl | FakeText> = [];
  readonly listeners = new Map<string, Array<(e: Event) => void>>();
  disabled = false;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get firstChild(): FakeEl | FakeText | null {
    return this.children[0] ?? null;
  }

  get textContent(): string {
    return this.children.map((c) => c.textContent).join('');
  }

  appendChild<T extends FakeEl | FakeText>(child: T): T {
    this.children.push(child);
    return child;
  }

  removeChild<T extends FakeEl | FakeText>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'disabled') this.disabled = true;
  }

  addEventListener(type: string, fn: (e: Event) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  click(): void {
    for (const fn of this.listeners.get('click') ?? []) {
      fn({ preventDefault: () => undefined } as unknown as Event);
    }
  }

  findButtons(): FakeEl[] {
    const found: FakeEl[] = [];
    const walk = (node: FakeEl): void => {
      if (node.tagName === 'BUTTON') found.push(node);
      for (const c of node.children) {
        if (c instanceof FakeEl) walk(c);
      }
    };
    walk(this);
    return found;
  }
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 15));
}

function installFakeDom(): void {
  const doc = {
    createElement: (tag: string) => new FakeEl(tag),
    createElementNS: (_ns: string, tag: string) => new FakeEl(tag),
    createTextNode: (text: string) => new FakeText(text),
    body: new FakeEl('body')
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', {
    PushManager: class {},
    Notification: { permission: 'granted', requestPermission: vi.fn(async () => 'granted') },
    matchMedia: () => ({ matches: false }),
    location: { hash: '' }
  });
  vi.stubGlobal('Notification', (globalThis as unknown as { window: { Notification: unknown } }).window.Notification);
}

const KEY_OLD = 'AQIDBAUGBwg';
const KEY_NEW = 'CQoLDA0ODxA';

function makeFakeSub(endpoint: string, keyBase64Url: string) {
  const unsubscribe = vi.fn(async () => true);
  return {
    endpoint,
    options: {
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyBase64Url).buffer
    },
    unsubscribe,
    toJSON: () => ({ endpoint, keys: { p256dh: 'p256', auth: 'auth' } })
  };
}

function switchOf(row: FakeEl): FakeEl {
  return row.findButtons().find((b) => b.attributes.get('role') === 'switch')!;
}

// v4 (T07, AC-08b): bật/tắt nhắc hạn là công tắc trong Tài khoản thay cho thẻ ở màn Thông báo;
// kỳ vọng đổi theo câu chữ mới, các bước vòng đời giữ nguyên.
describe('push-client.ts lifecycle ([BT-R04], AC-08b)', () => {
  afterEach(() => {
    resetPushClientStateForTest();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('init(): detects VAPID public key rotation, unsubscribes stale subscription, and transitions to off', async () => {
    installFakeDom();
    const staleSub = makeFakeSub('https://fcm.googleapis.com/fcm/send/old', KEY_OLD);
    const reg = {
      active: {},
      pushManager: {
        getSubscription: vi.fn(async () => staleSub),
        subscribe: vi.fn()
      }
    };
    vi.stubGlobal('navigator', {
      userAgent: 'Chrome',
      platform: 'Win32',
      maxTouchPoints: 0,
      serviceWorker: {
        register: vi.fn(async () => reg),
        getRegistration: vi.fn(async () => reg),
        ready: Promise.resolve(reg),
        addEventListener: vi.fn()
      }
    });

    const api = {
      getPushPublicKey: vi.fn(async () => ({ publicKey: KEY_NEW })),
      subscribePush: vi.fn(async () => undefined),
      unsubscribePush: vi.fn(async () => undefined)
    } as unknown as ApiClient;

    registerServiceWorker();
    const card = createPushSetting(api) as unknown as FakeEl;
    await flushMicrotasks();

    expect(staleSub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(api.unsubscribePush).toHaveBeenCalledWith(staleSub.endpoint);
    expect(api.subscribePush).not.toHaveBeenCalled();
    expect(switchOf(card).attributes.get('aria-checked')).toBe('false');
    expect(card.textContent).toContain('Nhắc hạn trên máy này vừa tắt do app được cập nhật');
  });

  it('enable(): unsubscribes mismatched VAPID key and subscribes fresh subscription with new key', async () => {
    installFakeDom();
    (globalThis as unknown as { Notification: { permission: string; requestPermission: () => Promise<string> } }).Notification.permission = 'default';
    const staleSub = makeFakeSub('https://fcm.googleapis.com/fcm/send/old', KEY_OLD);
    const freshSub = makeFakeSub('https://fcm.googleapis.com/fcm/send/new', KEY_NEW);
    const reg = {
      active: {},
      pushManager: {
        getSubscription: vi.fn(async () => staleSub),
        subscribe: vi.fn(async () => freshSub)
      }
    };
    vi.stubGlobal('navigator', {
      userAgent: 'Chrome',
      platform: 'Win32',
      maxTouchPoints: 0,
      serviceWorker: {
        register: vi.fn(async () => reg),
        getRegistration: vi.fn(async () => reg),
        ready: Promise.resolve(reg),
        addEventListener: vi.fn()
      }
    });

    const api = {
      getPushPublicKey: vi.fn(async () => ({ publicKey: KEY_NEW })),
      subscribePush: vi.fn(async () => undefined),
      unsubscribePush: vi.fn(async () => undefined)
    } as unknown as ApiClient;

    registerServiceWorker();
    const card = createPushSetting(api) as unknown as FakeEl;
    await flushMicrotasks();

    switchOf(card).click();
    await flushMicrotasks();

    expect(staleSub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(reg.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(api.subscribePush).toHaveBeenCalledWith(freshSub.toJSON());
    expect(switchOf(card).attributes.get('aria-checked')).toBe('true');
    expect(card.textContent).toContain('Đã bật. Nhắc hạn sẽ hiện trên máy này.');
  });

  it('init(): does NOT set state=on when api.subscribePush fails; shows error banner and off state', async () => {
    installFakeDom();
    const matchingSub = makeFakeSub('https://fcm.googleapis.com/fcm/send/ok', KEY_NEW);
    const reg = {
      active: {},
      pushManager: {
        getSubscription: vi.fn(async () => matchingSub),
        subscribe: vi.fn()
      }
    };
    vi.stubGlobal('navigator', {
      userAgent: 'Chrome',
      platform: 'Win32',
      maxTouchPoints: 0,
      serviceWorker: {
        register: vi.fn(async () => reg),
        getRegistration: vi.fn(async () => reg),
        ready: Promise.resolve(reg),
        addEventListener: vi.fn()
      }
    });

    const api = {
      getPushPublicKey: vi.fn(async () => ({ publicKey: KEY_NEW })),
      subscribePush: vi.fn(async () => {
        throw new ApiHttpError(503, {
          code: 'PUSH_NOT_CONFIGURED',
          message: 'Máy chủ chưa bật thông báo đẩy.'
        });
      }),
      unsubscribePush: vi.fn(async () => undefined)
    } as unknown as ApiClient;

    registerServiceWorker();
    const card = createPushSetting(api) as unknown as FakeEl;
    await flushMicrotasks();

    expect(switchOf(card).attributes.get('aria-checked')).toBe('false');
    // AC-12: không hiện lời của máy chủ, chỉ câu đời thường.
    expect(card.textContent).toContain('Chưa bật được nhắc hạn trên máy này. Thử lại sau.');
  });

  it('init(): does NOT hang forever when serviceWorker.register() fails', async () => {
    installFakeDom();
    const neverResolvingReady = new Promise<ServiceWorkerRegistration>(() => undefined);
    vi.stubGlobal('navigator', {
      userAgent: 'Chrome',
      platform: 'Win32',
      maxTouchPoints: 0,
      serviceWorker: {
        register: vi.fn(async () => {
          throw new Error('SW blocked');
        }),
        getRegistration: vi.fn(async () => undefined),
        ready: neverResolvingReady,
        addEventListener: vi.fn()
      }
    });

    const api = {
      getPushPublicKey: vi.fn(async () => ({ publicKey: KEY_NEW })),
      subscribePush: vi.fn(async () => undefined),
      unsubscribePush: vi.fn(async () => undefined)
    } as unknown as ApiClient;

    registerServiceWorker();
    const card = createPushSetting(api) as unknown as FakeEl;
    await flushMicrotasks();

    expect(card.textContent).not.toContain('Đang kiểm tra trình duyệt');
    expect(switchOf(card).attributes.get('aria-checked')).toBe('false');
    expect(card.textContent).toContain('Chưa khởi động được phần chạy nền của app');
  });
});

// ---------------------------------------------------------------------------
// T07 sửa sau review: tắt, bị chặn, xin quyền ngay trong lượt bấm (AC-08b)
// ---------------------------------------------------------------------------

type FakeNotification = { permission: string; requestPermission: ReturnType<typeof vi.fn> };

function setupPush(opts: { permission: string; sub: ReturnType<typeof makeFakeSub> | null }) {
  installFakeDom();
  const notification = (globalThis as unknown as { Notification: FakeNotification }).Notification;
  notification.permission = opts.permission;
  let current = opts.sub;
  const reg = {
    active: {},
    pushManager: {
      getSubscription: vi.fn(async () => current),
      subscribe: vi.fn(async () => makeFakeSub('https://fcm.googleapis.com/fcm/send/new', KEY_NEW))
    }
  };
  vi.stubGlobal('navigator', {
    userAgent: 'Chrome',
    platform: 'Win32',
    maxTouchPoints: 0,
    serviceWorker: {
      register: vi.fn(async () => reg),
      getRegistration: vi.fn(async () => reg),
      ready: Promise.resolve(reg),
      addEventListener: vi.fn()
    }
  });
  const api = {
    getPushPublicKey: vi.fn(async () => ({ publicKey: KEY_NEW })),
    subscribePush: vi.fn(async () => undefined),
    unsubscribePush: vi.fn(async () => undefined)
  } as unknown as ApiClient & { unsubscribePush: ReturnType<typeof vi.fn> };
  registerServiceWorker();
  return { api, notification, reg, setSub: (s: ReturnType<typeof makeFakeSub> | null) => (current = s) };
}

describe('push-client.ts công tắc nhắc hạn (AC-08b, T07 sửa sau review)', () => {
  afterEach(() => {
    resetPushClientStateForTest();
    vi.unstubAllGlobals();
  });

  it('AC-08b: tắt công tắc gỡ đăng ký ở máy chủ và trên máy, rồi vẽ theo trạng thái thật của trình duyệt', async () => {
    const sub = makeFakeSub('https://fcm.googleapis.com/fcm/send/ok', KEY_NEW);
    const { api, setSub } = setupPush({ permission: 'granted', sub });
    sub.unsubscribe.mockImplementation(async () => {
      setSub(null);
      return true;
    });
    const row = createPushSetting(api) as unknown as FakeEl;
    await flushMicrotasks();
    expect(switchOf(row).attributes.get('aria-checked')).toBe('true');
    switchOf(row).click();
    await flushMicrotasks();
    expect(api.unsubscribePush).toHaveBeenCalledWith('https://fcm.googleapis.com/fcm/send/ok');
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(switchOf(row).attributes.get('aria-checked')).toBe('false');
    expect(row.textContent).toContain('Đã tắt nhắc hạn trên máy này.');
  });

  it('AC-08b: trình duyệt chưa gỡ được đăng ký thì công tắc vẫn bật và báo chưa tắt được', async () => {
    const sub = makeFakeSub('https://fcm.googleapis.com/fcm/send/ok', KEY_NEW);
    sub.unsubscribe.mockImplementation(async () => {
      throw new Error('blocked');
    });
    const { api } = setupPush({ permission: 'granted', sub });
    const row = createPushSetting(api) as unknown as FakeEl;
    await flushMicrotasks();
    switchOf(row).click();
    await flushMicrotasks();
    expect(switchOf(row).attributes.get('aria-checked')).toBe('true');
    expect(row.textContent).toContain('Chưa tắt được nhắc hạn trên máy này');
  });

  it('AC-08b: người dùng đã chặn thông báo thì không có công tắc, chỉ hướng dẫn mở lại trong Cài đặt', async () => {
    const { api } = setupPush({ permission: 'denied', sub: null });
    const row = createPushSetting(api) as unknown as FakeEl;
    await flushMicrotasks();
    expect(row.findButtons().some((b) => b.attributes.get('role') === 'switch')).toBe(false);
    expect(row.textContent).toContain('Bạn đã chặn thông báo');
  });

  it('AC-08b: bật công tắc xin quyền ngay trong lượt bấm (iPhone chỉ hỏi quyền khi người dùng chạm); từ chối thì về trạng thái bị chặn', async () => {
    const { api, notification } = setupPush({ permission: 'default', sub: null });
    notification.requestPermission.mockImplementation(async () => 'denied');
    const row = createPushSetting(api) as unknown as FakeEl;
    await flushMicrotasks();
    switchOf(row).click();
    expect(notification.requestPermission).toHaveBeenCalledTimes(1);
    await flushMicrotasks();
    expect(row.textContent).toContain('Bạn đã chặn thông báo');
  });
});
