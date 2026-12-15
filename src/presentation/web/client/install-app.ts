/**
 * Nút / dải "Cài app" (spec 7a, AC-15).
 * - Chrome/Edge/Samsung Internet (Android, máy tính): giữ `beforeinstallprompt`, bấm nút thì gọi
 *   `prompt()` — hộp cài thật của trình duyệt.
 * - iPhone/iPad: Apple không cho web tự cài, chỉ hướng dẫn Chia sẻ → Thêm vào MH chính.
 * - Android chưa có `beforeinstallprompt` (Firefox, Opera, Chrome chưa đủ điều kiện): hướng dẫn menu.
 * - Máy tính chưa có `beforeinstallprompt`: hướng dẫn nút cài trên thanh địa chỉ / Safari Mac.
 * - Trình duyệt trong Zalo/Facebook/TikTok, Firefox máy tính: bảng "Mở bằng Chrome/Safari để cài".
 * - Đang chạy dạng đã cài (standalone) hoặc vừa cài xong (`appinstalled`): ẩn hết.
 * Dải ở Hôm nay tắt được, 14 ngày sau mới hiện lại (lưu trên máy).
 */

import { createEl } from './dom-safe.js';
import { createIcon } from './icons.js';
import { isIos, isStandalone } from './push-client.js';
import { createButton, createIconButton, openSheet } from './ui-kit.js';

export type InstallMode = 'hidden' | 'prompt' | 'ios' | 'android' | 'desktop' | 'other';
export type GuideKind = Exclude<InstallMode, 'hidden' | 'prompt'>;

export interface InstallEnv {
  readonly standalone: boolean;
  readonly ios: boolean;
  readonly android: boolean;
  readonly inAppBrowser: boolean;
  readonly firefox: boolean;
  /** Máy cảm ứng hoặc trình duyệt di động. */
  readonly mobile: boolean;
  readonly hasDeferredPrompt: boolean;
}

export function resolveInstallMode(env: InstallEnv): InstallMode {
  if (env.standalone) return 'hidden';
  if (env.hasDeferredPrompt) return 'prompt';
  if (env.inAppBrowser) return 'other';
  if (env.ios) return 'ios';
  if (env.android) return 'android';
  // Firefox máy tính không cài được PWA.
  if (env.firefox) return 'other';
  return env.mobile ? 'android' : 'desktop';
}

export function detectAndroid(userAgent: string): boolean {
  return /Android/i.test(userAgent);
}

export function detectInAppBrowser(userAgent: string): boolean {
  return /\b(FBAN|FBAV|FB_IAB|Instagram|Zalo|Line\/|musical_ly|BytedanceWebview|TikTok)/i.test(userAgent);
}

export function detectFirefox(userAgent: string): boolean {
  return /\b(Firefox|FxiOS)\//.test(userAgent);
}

export function detectMobile(userAgent: string, maxTouchPoints: number): boolean {
  return maxTouchPoints > 0 || /Mobi|Android|iPhone|iPad/i.test(userAgent);
}

// ---------------------------------------------------------------------------
// Tắt dải 14 ngày
// ---------------------------------------------------------------------------

export const INSTALL_STRIP_KEY = 'dctl.installStrip.hiddenAt';
export const INSTALL_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;

type SimpleStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function isInstallStripSnoozed(storage: SimpleStorage | null, nowMs: number): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(INSTALL_STRIP_KEY);
    const at = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(at) && nowMs - at < INSTALL_SNOOZE_MS;
  } catch {
    return false;
  }
}

export function snoozeInstallStrip(storage: SimpleStorage | null, nowMs: number): void {
  try {
    storage?.setItem(INSTALL_STRIP_KEY, String(nowMs));
  } catch {
    // Chế độ riêng tư / hết chỗ: dải sẽ hiện lại ở lần mở sau, không chặn người dùng.
  }
}

export function shouldShowInstallStrip(mode: InstallMode, storage: SimpleStorage | null, nowMs: number): boolean {
  // Máy tính chỉ có hướng dẫn (chưa có hộp cài): không chèn dải mời ở Hôm nay, chỉ để dòng ở Đăng nhập/Tài khoản.
  return mode !== 'hidden' && mode !== 'desktop' && !isInstallStripSnoozed(storage, nowMs);
}

function browserStorage(): SimpleStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Trạng thái cài trên trình duyệt này
// ---------------------------------------------------------------------------

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedNow = false;
let captureBound = false;
const listeners = new Set<() => void>();

/** Chỉ cho test: đưa trạng thái cài về ban đầu. */
export function resetInstallStateForTest(): void {
  deferredPrompt = null;
  installedNow = false;
  captureBound = false;
  listeners.clear();
}

function notify(): void {
  for (const fn of [...listeners]) fn();
}

/** Gọi một lần lúc khởi động: sự kiện beforeinstallprompt có thể đến trước khi vẽ màn. */
export function startInstallCapture(): void {
  if (captureBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return;
  }
  captureBound = true;
  window.addEventListener('beforeinstallprompt', (event: Event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedNow = true;
    notify();
  });
}

/** Đăng ký nghe đổi trạng thái (có/mất khả năng cài); trả hàm huỷ đăng ký. */
export function onInstallStateChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function currentInstallMode(): InstallMode {
  if (installedNow) return 'hidden';
  try {
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent ?? '';
    return resolveInstallMode({
      standalone: isStandalone(),
      ios: isIos(),
      android: detectAndroid(ua),
      inAppBrowser: detectInAppBrowser(ua),
      firefox: detectFirefox(ua),
      mobile: detectMobile(ua, typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints ?? 0),
      hasDeferredPrompt: deferredPrompt !== null
    });
  } catch {
    return 'hidden';
  }
}

// ---------------------------------------------------------------------------
// Bảng hướng dẫn
// ---------------------------------------------------------------------------

export interface InstallGuide {
  readonly title: string;
  readonly body: readonly Node[];
}

export function buildInstallGuide(kind: GuideKind): InstallGuide {
  if (kind === 'ios') {
    return {
      title: 'Cài app lên iPhone',
      body: [
        createEl(
          'p',
          { className: 'lead' },
          'Trên iPhone, nhắc hạn chỉ hiện ở màn hình khoá khi app đã được cài. Cài mất chưa tới 10 giây.'
        ),
        createEl(
          'ol',
          { className: 'howto' },
          createEl(
            'li',
            {},
            createEl('span', { className: 'howto__pic' }, createIcon('more-horizontal', 'lg')),
            createEl(
              'span',
              {},
              createEl('b', {}, 'Bước 1.'),
              ' Chạm nút ba gạch (hoặc ba chấm) cạnh ô địa chỉ, rồi chạm ',
              createEl('b', {}, 'Chia sẻ'),
              '.'
            )
          ),
          createEl(
            'li',
            {},
            createEl('span', { className: 'howto__pic' }, createIcon('plus-square', 'lg')),
            createEl(
              'span',
              {},
              createEl('b', {}, 'Bước 2.'),
              ' Chọn ',
              createEl('b', {}, 'Thêm vào MH chính'),
              ', rồi chạm ',
              createEl('b', {}, 'Thêm'),
              '.'
            )
          )
        ),
        createEl(
          'p',
          { className: 'sheet-note' },
          'iPhone đời cũ (trước iOS 26): nút Chia sẻ ',
          createIcon('share', 'sm'),
          ' nằm ngay ở thanh dưới của Safari. Chrome trên iPhone: nút Chia sẻ ở cạnh ô địa chỉ. Không thấy nút nào? Mở trang này bằng Safari, không mở trong Zalo hay Facebook.'
        )
      ]
    };
  }
  if (kind === 'android') {
    return {
      title: 'Cài app lên điện thoại',
      body: [
        createEl('p', { className: 'lead' }, 'Cài để mở nhanh từ màn hình chính và nhận nhắc hạn ngay trên máy.'),
        createEl(
          'ol',
          { className: 'howto' },
          createEl(
            'li',
            {},
            createEl('span', { className: 'howto__pic' }, createIcon('more-horizontal', 'lg')),
            createEl('span', {}, createEl('b', {}, 'Bước 1.'), ' Chạm nút ba chấm (menu) của trình duyệt.')
          ),
          createEl(
            'li',
            {},
            createEl('span', { className: 'howto__pic' }, createIcon('plus-square', 'lg')),
            createEl(
              'span',
              {},
              createEl('b', {}, 'Bước 2.'),
              ' Chọn ',
              createEl('b', {}, 'Cài đặt ứng dụng'),
              ' hoặc ',
              createEl('b', {}, 'Thêm vào màn hình chính'),
              ', rồi chạm ',
              createEl('b', {}, 'Cài đặt'),
              '.'
            )
          )
        ),
        createEl(
          'p',
          { className: 'sheet-note' },
          'Samsung Internet: menu ba gạch → Thêm trang vào → Màn hình chính. Không thấy mục nào? Mở trang này bằng Chrome.'
        )
      ]
    };
  }
  if (kind === 'desktop') {
    return {
      title: 'Cài app lên máy tính',
      body: [
        createEl('p', { className: 'lead' }, 'Cài để mở app trong cửa sổ riêng, không lẫn với các tab khác.'),
        createEl(
          'ol',
          { className: 'howto' },
          createEl(
            'li',
            {},
            createEl('span', { className: 'howto__pic' }, createIcon('download', 'lg')),
            createEl(
              'span',
              {},
              createEl('b', {}, 'Chrome, Edge:'),
              ' bấm biểu tượng cài ở cuối ô địa chỉ, hoặc menu ba chấm → ',
              createEl('b', {}, 'Cài đặt ứng dụng'),
              '.'
            )
          ),
          createEl(
            'li',
            {},
            createEl('span', { className: 'howto__pic' }, createIcon('share', 'lg')),
            createEl(
              'span',
              {},
              createEl('b', {}, 'Safari trên Mac:'),
              ' menu Tệp → ',
              createEl('b', {}, 'Thêm vào Dock'),
              '.'
            )
          )
        ),
        createEl('p', { className: 'sheet-note' }, 'Không thấy biểu tượng cài? Có thể app đã được cài trên máy này.')
      ]
    };
  }
  const host = typeof window !== 'undefined' && window.location ? window.location.host : '';
  return {
    title: 'Trình duyệt này chưa cài được',
    body: [
      createEl(
        'p',
        { className: 'lead' },
        'Trình duyệt này (trong Zalo, Facebook, TikTok hoặc Firefox máy tính) không cài được app. Mở đường dẫn dưới đây bằng Chrome, Edge hoặc Safari để cài.'
      ),
      createEl('div', { className: 'fakebar' }, createEl('span', {}, host))
    ]
  };
}

function openInstallGuide(kind: GuideKind): void {
  const guide = buildInstallGuide(kind);
  const handle = openSheet({
    title: guide.title,
    body: guide.body,
    foot: [createButton('Đã hiểu', { kind: 'secondary', block: true, onClick: () => handle.close() })]
  });
}

/** Bấm "Cài app": hộp cài của trình duyệt, hoặc bảng hướng dẫn tuỳ máy. */
export async function runInstall(): Promise<void> {
  const mode = currentInstallMode();
  if (mode === 'prompt' && deferredPrompt) {
    const evt = deferredPrompt;
    deferredPrompt = null;
    try {
      await evt.prompt();
      await evt.userChoice;
    } catch {
      // Trình duyệt từ chối hiện hộp cài (đã gọi prompt trước đó, không do người bấm…): bỏ qua.
    } finally {
      notify();
    }
    return;
  }
  if (mode !== 'hidden' && mode !== 'prompt') {
    openInstallGuide(mode);
  }
}

// ---------------------------------------------------------------------------
// Ba chỗ đặt nút: dải ở Hôm nay, dòng ở Đăng nhập, dòng ở Tài khoản
// ---------------------------------------------------------------------------

/** Dải mỏng tắt được ở đầu Hôm nay; null khi không nên hiện. */
export function createInstallStrip(
  nowMs: number = Date.now(),
  storage: SimpleStorage | null = browserStorage()
): HTMLElement | null {
  if (!shouldShowInstallStrip(currentInstallMode(), storage, nowMs)) {
    return null;
  }
  const strip = createEl(
    'div',
    { className: 'strip' },
    createIcon('download', 'md'),
    createEl('p', {}, 'Cài app để nhận nhắc hạn ngay trên điện thoại.'),
    createButton('Cài app', { kind: 'secondary', small: true, onClick: () => void runInstall() }),
    createIconButton({
      icon: 'x',
      label: 'Ẩn dải cài app trong 14 ngày',
      onClick: () => {
        snoozeInstallStrip(storage, Date.now());
        strip.remove();
      }
    })
  );
  return strip;
}

/** Dòng chữ nhỏ dưới nút Đăng nhập; null khi đã cài hoặc máy không cài được. */
export function createInstallTextButton(): HTMLElement | null {
  if (currentInstallMode() === 'hidden') {
    return null;
  }
  return createButton(currentInstallMode() === 'desktop' ? 'Cài app lên máy tính' : 'Cài app lên điện thoại', {
    kind: 'text',
    icon: 'download',
    onClick: () => void runInstall()
  });
}
