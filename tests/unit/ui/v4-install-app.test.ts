import { afterEach, describe, expect, it } from 'vitest';
import {
  INSTALL_SNOOZE_MS,
  INSTALL_STRIP_KEY,
  buildInstallGuide,
  createInstallStrip,
  currentInstallMode,
  detectFirefox,
  detectInAppBrowser,
  detectMobile,
  resetInstallStateForTest,
  runInstall,
  startInstallCapture,
  isInstallStripSnoozed,
  resolveInstallMode,
  shouldShowInstallStrip,
  snoozeInstallStrip,
  type InstallEnv
} from '../../../src/presentation/web/client/install-app.js';
import { flushAsync, installFakeDom, type FakeEl, type InstalledDom } from './support/fake-dom.js';

function env(partial: Partial<InstallEnv>): InstallEnv {
  return {
    standalone: false,
    ios: false,
    android: false,
    inAppBrowser: false,
    firefox: false,
    mobile: false,
    hasDeferredPrompt: false,
    ...partial
  };
}

class MemoryStorage {
  readonly data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
}

let dom: InstalledDom | null = null;
afterEach(() => {
  resetInstallStateForTest();
  dom?.cleanup();
  dom = null;
});

describe('Cài app — chọn cách hiện nút (AC-15)', () => {
  it('AC-15: đang chạy dạng đã cài (standalone) thì ẩn, kể cả khi có beforeinstallprompt', () => {
    expect(resolveInstallMode(env({ standalone: true, hasDeferredPrompt: true }))).toBe('hidden');
    expect(resolveInstallMode(env({ standalone: true, ios: true }))).toBe('hidden');
  });

  it('AC-15: Android/Chrome có beforeinstallprompt thì bấm là gọi hộp cài của trình duyệt', () => {
    expect(resolveInstallMode(env({ hasDeferredPrompt: true }))).toBe('prompt');
  });

  it('AC-15: iPhone/iPad mở bảng hướng dẫn 2 bước', () => {
    expect(resolveInstallMode(env({ ios: true }))).toBe('ios');
  });

  it('AC-15: trình duyệt trong Zalo/Facebook hoặc Firefox di động mở bảng "chưa cài được"; Firefox máy tính và Chrome chưa có sự kiện thì ẩn', () => {
    expect(resolveInstallMode(env({ ios: true, inAppBrowser: true, mobile: true }))).toBe('other');
    expect(resolveInstallMode(env({ firefox: true, mobile: true }))).toBe('other');
    expect(resolveInstallMode(env({ firefox: true, mobile: false }))).toBe('other');
    // Không có beforeinstallprompt: vẫn mời, kèm hướng dẫn theo loại máy.
    expect(resolveInstallMode(env({ android: true, mobile: true }))).toBe('android');
    expect(resolveInstallMode(env({ android: true, firefox: true, mobile: true }))).toBe('android');
    expect(resolveInstallMode(env({ mobile: true }))).toBe('android');
    expect(resolveInstallMode(env({}))).toBe('desktop');
    expect(detectInAppBrowser('Mozilla/5.0 (Linux; Android 14) musical_ly_2023')).toBe(true);
  });

  it('AC-15: nhận biết máy cảm ứng / di động', () => {
    expect(detectMobile('Mozilla/5.0 (Windows NT 10.0) Firefox/133.0', 0)).toBe(false);
    expect(detectMobile('Mozilla/5.0 (Windows NT 10.0) Firefox/133.0', 5)).toBe(true);
    expect(detectMobile('Mozilla/5.0 (Android 14; Mobile; rv:133.0) Firefox/133.0', 0)).toBe(true);
  });

  it('AC-15: nhận biết trình duyệt trong app và Firefox theo user agent', () => {
    expect(detectInAppBrowser('Mozilla/5.0 (iPhone) Zalo iOS')).toBe(true);
    expect(detectInAppBrowser('Mozilla/5.0 [FBAN/FBIOS;FBAV/450.0]')).toBe(true);
    expect(detectInAppBrowser('Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36')).toBe(false);
    expect(detectFirefox('Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0')).toBe(true);
    expect(detectFirefox('Mozilla/5.0 (iPhone) FxiOS/133.0')).toBe(true);
    expect(detectFirefox('Mozilla/5.0 Chrome/131.0')).toBe(false);
  });
});

describe('Cài app — dải ở Hôm nay tắt 14 ngày (AC-15)', () => {
  it('AC-15: tắt dải thì không hiện lại trong 14 ngày, sau 14 ngày hiện lại', () => {
    const storage = new MemoryStorage();
    const t0 = Date.UTC(2026, 11, 11, 3, 0, 0);
    expect(INSTALL_SNOOZE_MS).toBe(14 * 24 * 60 * 60 * 1000);
    expect(shouldShowInstallStrip('ios', storage, t0)).toBe(true);

    snoozeInstallStrip(storage, t0);
    expect(storage.getItem(INSTALL_STRIP_KEY)).toBe(String(t0));
    expect(isInstallStripSnoozed(storage, t0 + INSTALL_SNOOZE_MS - 1)).toBe(true);
    expect(shouldShowInstallStrip('ios', storage, t0 + 13 * 24 * 60 * 60 * 1000)).toBe(false);
    expect(shouldShowInstallStrip('ios', storage, t0 + INSTALL_SNOOZE_MS)).toBe(true);
  });

  it('AC-15: chế độ ẩn thì không bao giờ hiện dải; kho lưu hỏng hoặc không có thì vẫn hiện', () => {
    expect(shouldShowInstallStrip('hidden', null, 0)).toBe(false);
    expect(shouldShowInstallStrip('prompt', null, 0)).toBe(true);
    const broken = new MemoryStorage();
    broken.setItem(INSTALL_STRIP_KEY, 'không phải số');
    expect(isInstallStripSnoozed(broken, 0)).toBe(false);
    const throwing = {
      getItem(): string | null {
        throw new Error('SecurityError');
      },
      setItem(): void {
        throw new Error('QuotaExceeded');
      }
    };
    expect(isInstallStripSnoozed(throwing, 0)).toBe(false);
    expect(() => snoozeInstallStrip(throwing, 0)).not.toThrow();
  });
});

describe('Cài app — bảng hướng dẫn (AC-15)', () => {
  it('AC-15: bảng iPhone viết cho iOS 26+ (nút ba gạch/ba chấm cạnh ô địa chỉ → Chia sẻ → Thêm vào MH chính), có hình từng bước', () => {
    dom = installFakeDom();
    const guide = buildInstallGuide('ios');
    expect(guide.title).toBe('Cài app lên iPhone');
    const host = dom.document.createElement('div');
    for (const n of guide.body) host.appendChild(n as unknown as FakeEl);
    const text = host.textContent;
    expect(text).toContain('nút ba gạch (hoặc ba chấm) cạnh ô địa chỉ');
    expect(text).toContain('Chia sẻ');
    expect(text).toContain('Thêm vào MH chính');
    expect(text).toContain('trước iOS 26');
    expect(text).not.toMatch(/[≡⋯]/);
    const steps = host.querySelectorAll('.howto__pic');
    expect(steps).toHaveLength(2);
    expect(steps.every((s) => s.querySelector('svg') !== null)).toBe(true);
  });

  it('AC-15: bảng Android và máy tính chỉ đúng chỗ bấm; dải ở Hôm nay không hiện trên máy tính', () => {
    dom = installFakeDom();
    const text = (kind: 'android' | 'desktop'): string => {
      const host = dom!.document.createElement('div');
      for (const n of buildInstallGuide(kind).body) host.appendChild(n as unknown as FakeEl);
      return host.textContent;
    };
    expect(text('android')).toContain('Thêm vào màn hình chính');
    expect(text('desktop')).toContain('Thêm vào Dock');
    expect(shouldShowInstallStrip('desktop', null, 0)).toBe(false);
    expect(shouldShowInstallStrip('android', null, 0)).toBe(true);
  });

  it('AC-15: bảng trình duyệt không hỗ trợ hướng dẫn mở bằng Chrome hoặc Safari', () => {
    dom = installFakeDom();
    const guide = buildInstallGuide('other');
    const host = dom.document.createElement('div');
    for (const n of guide.body) host.appendChild(n as unknown as FakeEl);
    expect(guide.title).toBe('Trình duyệt này chưa cài được');
    expect(host.textContent).toContain('Chrome');
    expect(host.textContent).toContain('Safari');
  });
});

interface FakePromptEvent {
  prevented: boolean;
  prompts: number;
  preventDefault(): void;
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function fakePromptEvent(fail = false): FakePromptEvent {
  return {
    prevented: false,
    prompts: 0,
    preventDefault() {
      this.prevented = true;
    },
    prompt() {
      this.prompts += 1;
      return fail ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve();
    },
    userChoice: Promise.resolve({ outcome: 'accepted' })
  };
}

describe('Cài app — luồng trên trình duyệt (AC-15)', () => {
  it('AC-15: có beforeinstallprompt thì bấm Cài app gọi prompt() đúng 1 lần; appinstalled thì ẩn', async () => {
    dom = installFakeDom();
    startInstallCapture();
    expect(currentInstallMode()).toBe('desktop');

    const evt = fakePromptEvent();
    dom.fireWindowEvent('beforeinstallprompt', evt);
    expect(evt.prevented).toBe(true);
    expect(currentInstallMode()).toBe('prompt');

    const storage = new MemoryStorage();
    const strip = createInstallStrip(0, storage) as unknown as FakeEl;
    expect(strip).not.toBeNull();
    const installBtn = strip.querySelectorAll('button').find((b) => b.textContent === 'Cài app')!;
    installBtn.click();
    await flushAsync();
    installBtn.click();
    await flushAsync();
    expect(evt.prompts).toBe(1);

    dom.fireWindowEvent('appinstalled');
    expect(currentInstallMode()).toBe('hidden');
    expect(createInstallStrip(0, storage)).toBeNull();
  });

  it('AC-15: prompt() bị trình duyệt từ chối thì không ném lỗi ra ngoài', async () => {
    dom = installFakeDom();
    startInstallCapture();
    const evt = fakePromptEvent(true);
    dom.fireWindowEvent('beforeinstallprompt', evt);
    await expect(runInstall()).resolves.toBeUndefined();
    expect(evt.prompts).toBe(1);
  });

  it('AC-15: bấm × trên dải ở Hôm nay thì dải biến mất và ghi mốc tắt 14 ngày', () => {
    dom = installFakeDom();
    startInstallCapture();
    dom.fireWindowEvent('beforeinstallprompt', fakePromptEvent());
    const storage = new MemoryStorage();
    const host = dom.document.createElement('div');
    const strip = createInstallStrip(Date.now(), storage) as unknown as FakeEl;
    host.appendChild(strip);
    strip.querySelector('[aria-label="Ẩn dải cài app trong 14 ngày"]')!.click();
    expect(host.children).toHaveLength(0);
    expect(storage.getItem(INSTALL_STRIP_KEY)).not.toBeNull();
    expect(createInstallStrip(Date.now(), storage)).toBeNull();
  });
});
