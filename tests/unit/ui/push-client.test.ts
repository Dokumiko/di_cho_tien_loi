import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiHttpError, type ApiClient } from '../../../src/presentation/web/client/api-client.js';
import {
  createPushCard,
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

describe('push-client.ts lifecycle ([BT-R04])', () => {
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
    const card = createPushCard(api) as unknown as FakeEl;
    await flushMicrotasks();

    expect(staleSub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(api.unsubscribePush).toHaveBeenCalledWith(staleSub.endpoint);
    expect(api.subscribePush).not.toHaveBeenCalled();
    expect(card.textContent).toContain('Bật thông báo trên thiết bị này');
    expect(card.textContent).toContain('Khóa thông báo của máy chủ đã đổi');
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
    const card = createPushCard(api) as unknown as FakeEl;
    await flushMicrotasks();

    const enableBtn = card.findButtons()[0]!;
    enableBtn.click();
    await flushMicrotasks();

    expect(staleSub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(reg.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(api.subscribePush).toHaveBeenCalledWith(freshSub.toJSON());
    expect(card.textContent).toContain('Thiết bị này đang nhận nhắc hạn sử dụng.');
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
    const card = createPushCard(api) as unknown as FakeEl;
    await flushMicrotasks();

    expect(card.textContent).not.toContain('Thiết bị này đang nhận nhắc hạn sử dụng.');
    expect(card.textContent).toContain('Bật thông báo trên thiết bị này');
    expect(card.textContent).toContain('Máy chủ chưa bật thông báo đẩy.');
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
    const card = createPushCard(api) as unknown as FakeEl;
    await flushMicrotasks();

    expect(card.textContent).not.toContain('Đang kiểm tra trình duyệt');
    expect(card.textContent).toContain('Bật thông báo trên thiết bị này');
    expect(card.textContent).toContain('Không khởi tạo được trình chạy nền');
  });
});
