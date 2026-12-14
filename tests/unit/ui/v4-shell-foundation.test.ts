import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../../../src/presentation/web/client/api-client.js';
import {
  ACCOUNT_TAB,
  ROUTES,
  ROUTE_PARENT,
  USER_MAIN_TABS,
  readHistoryDepth,
  resolveBackTarget,
  resolveRouteForSession,
  type RouteId
} from '../../../src/presentation/web/client/router.js';
import { AppShell } from '../../../src/presentation/web/client/shell.js';
import { closeOpenSheets } from '../../../src/presentation/web/client/ui-kit.js';
import {
  flushAsync,
  installFakeDom,
  jsonResponse,
  type FakeEl,
  type InstalledDom
} from './support/fake-dom.js';

const USER_SESSION = {
  account: { accountId: 'acc-1', displayName: 'Minh Anh', role: 'USER', status: 'ACTIVE' },
  expiresAt: '2026-12-31T23:59:59.000Z',
  csrfToken: 'csrf-1',
  currentScopeId: 'scope-family',
  scopes: [
    { scopeId: 'scope-personal', type: 'PERSONAL', label: 'Cá nhân' },
    { scopeId: 'scope-family', type: 'GROUP', label: 'Gia đình Minh Anh' }
  ]
} as const;

const ADMIN_SESSION = {
  account: { accountId: 'adm-1', displayName: 'Quản trị', role: 'ADMIN', status: 'ACTIVE' },
  expiresAt: '2026-12-31T23:59:59.000Z',
  csrfToken: 'csrf-a',
  currentScopeId: null,
  scopes: []
} as const;

const EMPTY_PAGE = { items: [], page: 1, pageSize: 50, total: 0, capturedAt: '2026-12-11T03:00:00.000Z' };

/** Xem trước nguyên liệu thiếu đúng hình dạng ShortagePreview (màn ui-12 mở với ?planId). */
const SHORTAGE_PREVIEW = {
  planId: 'p1',
  target: { mode: 'NEW', newList: { name: 'Đi chợ tuần này', periodType: 'WEEK', startDate: '2026-12-14', endDate: '2026-12-20' } },
  lines: [],
  changes: [],
  warnings: [],
  snapshot: {
    planVersion: 1,
    inventoryVersion: 1,
    businessDate: '2026-12-11',
    targetListVersion: null,
    sourceListVersions: []
  },
  previewFingerprint: 'fp-1'
};

function makeApi(session: unknown, unread = 3): { api: ApiClient; calls: string[] } {
  const calls: string[] = [];
  const api = new ApiClient({
    fetchImpl: async (url) => {
      calls.push(url);
      if (url === '/api/v1/auth/session') return jsonResponse(session);
      if (url.startsWith('/api/v1/notifications')) {
        return jsonResponse({ ...EMPTY_PAGE, pageSize: 1, total: unread });
      }
      if (url.endsWith('/missing-preview')) return jsonResponse(SHORTAGE_PREVIEW);
      if (url.startsWith('/api/v1/')) return jsonResponse(EMPTY_PAGE);
      return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
    }
  });
  return { api, calls };
}

function all(root: FakeEl, pred: (el: FakeEl) => boolean): FakeEl[] {
  return root.querySelectorAll('*').filter(pred);
}

let dom: InstalledDom | null = null;
let shell: AppShell | null = null;

afterEach(() => {
  shell?.dispose();
  shell = null;
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

async function boot(hash: string, session: unknown = USER_SESSION, unread = 3): Promise<{ root: FakeEl; calls: string[] }> {
  dom = installFakeDom(hash);
  const { api, calls } = makeApi(session, unread);
  shell = new AppShell(dom.root as unknown as HTMLElement, api);
  await shell.start();
  await flushAsync();
  return { root: dom.root, calls };
}

describe('Router v4 — route Hôm nay, Tài khoản và lịch sử (AC-01, AC-02)', () => {
  const user = USER_SESSION as unknown as Parameters<typeof resolveRouteForSession>[1];
  const admin = ADMIN_SESSION as unknown as Parameters<typeof resolveRouteForSession>[1];

  it('AC-02: USER vào mặc định #/home; #/account là route client; ADMIN vẫn vào khu admin', () => {
    expect(ROUTES.home.hash).toBe('#/home');
    expect(ROUTES.account.hash).toBe('#/account');
    expect(resolveRouteForSession('', user)).toBe('home');
    expect(resolveRouteForSession('#/home', user)).toBe('home');
    expect(resolveRouteForSession('#/account', user)).toBe('account');
    expect(resolveRouteForSession('#/admin/catalog', user)).toBe('home');
    // T08: admin mặc định vào Kiểm duyệt (spec mục 6).
    expect(resolveRouteForSession('#/home', admin)).toBe('ui-18');
    expect(resolveRouteForSession('#/account', null)).toBe('ui-02');
  });

  it('AC-02: các hash route cũ vẫn chạy', () => {
    const legacy: Array<[string, RouteId]> = [
      ['#/lists', 'ui-05'],
      ['#/lists/detail?listId=x', 'ui-06'],
      ['#/inventory', 'ui-08'],
      ['#/inventory/change', 'ui-09'],
      ['#/notifications', 'ui-10'],
      ['#/plans', 'ui-11'],
      ['#/recipes', 'ui-13'],
      ['#/profile', 'ui-03'],
      ['#/groups', 'ui-04'],
      ['#/reports', 'ui-16']
    ];
    for (const [hash, id] of legacy) {
      expect(resolveRouteForSession(hash, user)).toBe(id);
    }
  });

  it('AC-02: thanh dưới có đúng 4 tab Hôm nay, Đi chợ, Tủ lạnh, Bữa ăn; Tài khoản gom Hồ sơ, Gia đình, Thống kê', () => {
    expect(USER_MAIN_TABS.map((t) => t.label)).toEqual(['Hôm nay', 'Đi chợ', 'Tủ lạnh', 'Bữa ăn']);
    expect(ACCOUNT_TAB.id).toBe('account');
    expect(ACCOUNT_TAB.matches).toEqual(expect.arrayContaining(['account', 'ui-03', 'ui-04', 'ui-16']));
  });

  it('AC-12: tên màn người dùng không dùng chữ kỹ thuật (lô, phạm vi, biến động, kho)', () => {
    for (const meta of Object.values(ROUTES)) {
      if (meta.audience === 'ADMIN') continue;
      // \b của JS chỉ hiểu chữ ASCII ("khoản" sẽ khớp "kho"), nên tách theo khoảng trắng.
      const words = meta.title.toLowerCase().split(/\s+/);
      expect(words).not.toContain('lô');
      expect(words).not.toContain('kho');
      expect(meta.title.toLowerCase()).not.toMatch(/phạm vi|biến động/);
    }
  });

  it('nút quay lại: có trang trước trong app thì lùi lịch sử, không có thì về trang cha', () => {
    expect(ROUTE_PARENT['ui-10']).toBe('home');
    expect(ROUTE_PARENT['ui-03']).toBe('account');
    expect(resolveBackTarget('ui-10', 2)).toEqual({ kind: 'history' });
    expect(resolveBackTarget('ui-10', 0)).toEqual({ kind: 'route', route: 'home' });
    expect(resolveBackTarget('ui-06', 0)).toEqual({ kind: 'route', route: 'ui-05' });
    expect(resolveBackTarget('home', 3)).toBeNull();
    expect(readHistoryDepth({ dctlDepth: 4 })).toBe(4);
    expect(readHistoryDepth(null)).toBeNull();
    expect(readHistoryDepth({ dctlDepth: 'x' })).toBeNull();
  });
});

describe('Shell v4 — USER (AC-02, AC-08b, AC-16)', () => {
  it('AC-02: thanh dưới có đúng 4 tab và mục Tài khoản trỏ #/account; mở app không hash thì vào Hôm nay', async () => {
    const { root } = await boot('');
    expect(window.location.hash).toBe('#/home');
    const tabbar = root.querySelector('nav.tabbar');
    expect(tabbar).not.toBeNull();
    const tabs = tabbar!.querySelectorAll('.tab').filter((t) => !t.classList.contains('tab--account'));
    expect(tabs.map((t) => t.textContent)).toEqual(['Hôm nay', 'Đi chợ', 'Tủ lạnh', 'Bữa ăn']);
    expect(tabs.map((t) => t.getAttribute('href'))).toEqual(['#/home', '#/lists', '#/inventory', '#/plans']);
    expect(tabs[0]?.getAttribute('aria-current')).toBe('page');
    expect(tabbar!.querySelector('.tab--account')?.getAttribute('href')).toBe('#/account');
    expect(root.textContent).not.toContain('Thêm');
  });

  it('AC-02 + AC-08b: thanh đầu tab chính có ảnh đại diện → #/account, chip Đang xem, chuông có số chưa đọc', async () => {
    const { root, calls } = await boot('#/lists', USER_SESSION, 3);
    const topbar = root.querySelector('header.topbar')!;
    const avatar = topbar.querySelector('a.topbar__avatar');
    expect(avatar?.getAttribute('href')).toBe('#/account');
    expect(avatar?.getAttribute('aria-label')).toBe('Tài khoản của Minh Anh');
    expect(avatar?.textContent).toBe('MA');
    const scope = topbar.querySelector('button.scope');
    expect(scope?.textContent).toContain('Đang xem:');
    expect(scope?.textContent).toContain('Gia đình Minh Anh');
    const bell = topbar.querySelector('a.topbar__bell');
    expect(bell?.getAttribute('href')).toBe('#/notifications');
    expect(bell?.getAttribute('aria-label')).toBe('Thông báo, 3 chưa đọc');
    expect(bell?.querySelector('.bell-count')?.textContent).toBe('3');
    expect(calls.some((u) => u.startsWith('/api/v1/notifications?') && u.includes('unreadOnly=true'))).toBe(true);
  });

  it('AC-08b: không có thông báo chưa đọc thì ẩn số trên chuông', async () => {
    const { root } = await boot('#/home', USER_SESSION, 0);
    const bell = root.querySelector('a.topbar__bell')!;
    expect(bell.getAttribute('aria-label')).toBe('Thông báo');
    expect(bell.querySelector('.bell-count')?.hasAttribute('hidden')).toBe(true);
  });

  it('AC-02: chip Đang xem mở bảng chọn nhóm, có nút chính duy nhất "Xem nhóm này"', async () => {
    const { root } = await boot('#/home');
    root.querySelector('button.scope')!.click();
    const sheet = dom!.document.body.querySelector('.sheet');
    expect(sheet?.querySelector('h2')?.textContent).toBe('Đang xem của ai?');
    const radios = sheet!.querySelectorAll('input').filter((i) => i.type === 'radio');
    expect(radios).toHaveLength(2);
    expect(radios.find((r) => r.checked)?.value).toBe('scope-family');
    expect(sheet!.querySelectorAll('.btn--primary').map((b) => b.textContent)).toEqual(['Xem nhóm này']);
    expect(root.hasAttribute('inert')).toBe(true);
  });

  it('AC-02: màn con không có thanh tab ở điện thoại (no-tabs) và có nút quay lại theo lịch sử', async () => {
    const { root } = await boot('#/home');
    expect(root.querySelector('.app')?.classList.contains('no-tabs')).toBe(false);
    dom!.setHashAndFire('#/notifications');
    await flushAsync();
    const app = root.querySelector('.app')!;
    expect(app.classList.contains('no-tabs')).toBe(true);
    const back = root.querySelector('button.topbar__back')!;
    expect(back.getAttribute('aria-label')).toBe('Quay lại Hôm nay');
    expect(root.querySelector('.topbar__title')?.textContent).toBe('Thông báo');
    back.click();
    await flushAsync();
    expect(dom!.historyBackCalls()).toBe(1);
    expect(window.location.hash).toBe('#/home');
  });

  it('AC-02: mở thẳng màn con (không có trang trước trong app) thì nút quay lại về trang cha', async () => {
    const { root } = await boot('#/profile');
    const back = root.querySelector('button.topbar__back')!;
    expect(back.getAttribute('aria-label')).toBe('Quay lại Tài khoản');
    back.click();
    await flushAsync();
    expect(dom!.historyBackCalls()).toBe(0);
    expect(window.location.hash).toBe('#/account');
  });

  it('AC-02: trang Tài khoản có Hồ sơ ăn uống, Gia đình, Thống kê, Đăng xuất trỏ về màn có sẵn', async () => {
    const { root } = await boot('#/account');
    const hrefs = all(root, (el) => el.tagName === 'A').map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(expect.arrayContaining(['#/profile', '#/groups', '#/reports']));
    const titles = root.querySelectorAll('.row__title').map((t) => t.textContent);
    expect(titles).toEqual(expect.arrayContaining(['Hồ sơ ăn uống', 'Gia đình', 'Thống kê']));
    const logout = all(root, (el) => el.tagName === 'BUTTON' && el.textContent === 'Đăng xuất');
    expect(logout).toHaveLength(1);
    expect(root.querySelector('.tab--account')?.getAttribute('aria-current')).toBe('page');
  });

  it('AC-16: thanh điều hướng có tên app và mục Tài khoản để thành thanh bên ở ≥ 1024px', async () => {
    const { root } = await boot('#/inventory');
    const tabbar = root.querySelector('nav.tabbar')!;
    expect(tabbar.querySelector('.tabbar__brand')?.textContent).toContain('Đi chợ tiện lợi');
    expect(tabbar.querySelector('.tab--account')).not.toBeNull();
    const current = tabbar.querySelectorAll('.tab').filter((t) => t.getAttribute('aria-current') === 'page');
    expect(current.map((t) => t.textContent)).toEqual(['Tủ lạnh']);
  });

  it('AC-16: màn con vẫn sáng mục nhóm chứa nó trên thanh bên', async () => {
    const { root } = await boot('#/plans/shortage?planId=p1');
    const current = root.querySelectorAll('.tab').filter((t) => t.getAttribute('aria-current') === 'page');
    expect(current.map((t) => t.textContent)).toEqual(['Bữa ăn']);
  });
});

describe('Shell v4 — chi tiết sau review T01', () => {
  it('AC-02: ảnh đại diện ở thanh đầu và thanh bên đều gắn data-shell-user-avatar để đổi tên thì cập nhật cả hai', async () => {
    const { root } = await boot('#/home');
    const avatars = root.querySelectorAll('[data-shell-user-avatar]');
    expect(avatars).toHaveLength(2);
    expect(avatars.every((a) => a.textContent === 'MA')).toBe(true);
  });

  it('AC-12: đang xem nhóm cá nhân thì chip ghi "Của riêng tôi" như trong bảng chọn', async () => {
    const { root } = await boot('#/home', { ...USER_SESSION, currentScopeId: 'scope-personal' });
    expect(root.querySelector('button.scope')?.textContent).toContain('Đang xem: Của riêng tôi');
  });

  it('AC-02: đổi màn xong thì focus về h1 của màn (không có h1 thì về vùng main)', async () => {
    const { root } = await boot('#/home');
    const active = dom!.document.activeElement;
    expect(active?.tagName).toBe('H1');
    expect(active?.textContent).toBe('Chào Minh Anh');
    // Tài khoản là tab chính có h1 trong trang ("Chợ sớm"), nên focus về h1 đó.
    dom!.setHashAndFire('#/account');
    await flushAsync();
    expect(dom!.document.activeElement?.tagName).toBe('H1');
    expect(dom!.document.activeElement?.textContent).toBe('Tài khoản');
    expect(root.querySelector('main.main')).not.toBeNull();
  });
});

describe('Shell v4 — ADMIN giữ khu admin (AC-02)', () => {
  it('AC-02: ADMIN không có thanh 4 tab người dùng, vào khu admin (Kiểm duyệt)', async () => {
    const { root } = await boot('#/home', ADMIN_SESSION);
    // T08: admin mặc định vào Kiểm duyệt; thanh điều hướng admin dùng lại .tabbar (thanh bên ≥ 1024px) nhưng chỉ có mục admin.
    expect(window.location.hash).toBe('#/admin/moderation');
    expect(root.querySelector('.app--admin')).not.toBeNull();
    const hrefs = root.querySelectorAll('nav.tabbar a').map((a) => a.getAttribute('href'));
    expect(hrefs).not.toContain('#/home');
    expect(hrefs).not.toContain('#/lists');
  });
});
