/**
 * T07 — Thông báo + Tài khoản (L6/L7; AC-02, AC-06, AC-08b, AC-12, AC-15; UC-03, UC-04, BT-R01).
 * Dựng màn thật trên DOM giả, API giả qua fetchImpl.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../../src/presentation/web/client/api-client.js';
import { formatQty, unitSymbol } from '../../../src/presentation/web/client/components.js';
import { resetInstallStateForTest } from '../../../src/presentation/web/client/install-app.js';
import { buildExpiryNotificationCopy } from '../../../src/domain/reminders/expiry-policy.js';
import { AppShell } from '../../../src/presentation/web/client/shell.js';
import { mountAccount } from '../../../src/presentation/web/client/ui-account.js';
import { mountUi03Profile } from '../../../src/presentation/web/client/ui-03-profile.js';
import { mountUi04Group } from '../../../src/presentation/web/client/ui-04-group.js';
import { groupInboxByDay, mountUi10Inbox } from '../../../src/presentation/web/client/ui-10-inbox.js';
import { closeOpenSheets, countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, jsonResponse, type FakeEl, type InstalledDom } from './support/fake-dom.js';

// ---------------------------------------------------------------------------
// API giả theo "METHOD /đường-dẫn"
// ---------------------------------------------------------------------------

interface Req {
  readonly method: string;
  readonly path: string;
  readonly qs: URLSearchParams;
  readonly body: Record<string, unknown> | null;
}
type Route = (req: Req) => unknown;

function makeApi(routes: Record<string, Route>): { api: ApiClient; calls: Req[] } {
  const calls: Req[] = [];
  const api = new ApiClient({
    fetchImpl: async (url, init) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      const path = (url.split('?')[0] ?? '').replace(/^\/api\/v1/, '');
      const req: Req = { method, path, qs: new URLSearchParams(url.split('?')[1] ?? ''), body };
      calls.push(req);
      const route = routes[`${method} ${path}`];
      if (!route) return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
      const out = await route(req);
      return out instanceof Response ? out : jsonResponse(out);
    }
  });
  return { api, calls };
}

const PAGE = { page: 1, pageSize: 50, capturedAt: '2026-12-12T03:00:00.000Z' };
const page = (items: unknown[], total = items.length): unknown => ({ ...PAGE, items, total });
const text = (el: FakeEl | null | undefined): string => el?.textContent ?? '';
const buttons = (root: FakeEl, label: string): FakeEl[] =>
  root.querySelectorAll('button').filter((b) => text(b).trim() === label);
const openSheet = (dom: InstalledDom): FakeEl | null => {
  const sheets = dom.document.body.querySelectorAll('.sheet');
  return sheets[sheets.length - 1] ?? null;
};

let dom: InstalledDom | null = null;
let unmount: (() => void) | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
  closeOpenSheets();
  resetInstallStateForTest();
  vi.unstubAllGlobals();
  dom?.cleanup();
  dom = null;
});

function host(hash = ''): FakeEl {
  dom = installFakeDom(hash);
  const el = dom.document.createElement('div');
  dom.root.appendChild(el);
  return el;
}

// ---------------------------------------------------------------------------
// Đơn vị dùng chung
// ---------------------------------------------------------------------------

describe('Đơn vị hiển thị dùng chung (AC-12)', () => {
  it('AC-12: unitSymbol dùng ký hiệu cho đơn vị đo, tên cho đơn vị đếm', () => {
    expect(['Gam (g)', 'Kilogam (kg → g)', 'Mililít (ml)', 'Lít (l → ml)'].map(unitSymbol)).toEqual(['g', 'kg', 'ml', 'l']);
    expect(['Gam', 'Kilogam', 'Mililít', 'Lít', 'g', 'kg'].map(unitSymbol)).toEqual(['g', 'kg', 'ml', 'l', 'g', 'kg']);
    expect(['Bó (bo)', 'Hộp (hop)', 'piece', 'pack', ''].map(unitSymbol)).toEqual(['bó', 'hộp', 'cái', 'gói', '']);
  });

  it('AC-12: formatQty bỏ số 0 thừa và ghép đơn vị ngắn', () => {
    expect(formatQty('500.000000', 'Gam')).toBe('500 g');
    expect(formatQty('1.500', 'Kilogam (kg → g)')).toBe('1.5 kg');
    expect(formatQty('2.000', 'Bó (bo)')).toBe('2 bó');
    expect(formatQty('3', '')).toBe('3');
  });
});

// ---------------------------------------------------------------------------
// Thông báo (ui-10)
// ---------------------------------------------------------------------------

const NOW = new Date('2026-12-12T03:00:00.000Z'); // 10:00 giờ Việt Nam

function entry(
  id: string,
  type: 'EXPIRY' | 'ASSIGNMENT' | 'INVITATION',
  createdAt: string,
  readAt: string | null,
  target: Record<string, unknown>
): Record<string, unknown> {
  return {
    notificationId: id,
    type,
    title: `Tiêu đề ${id}`,
    body: `Nội dung ${id}`,
    createdAt,
    readAt,
    target: { scopeId: null, listId: null, ...target }
  };
}

const INBOX = [
  entry('n1', 'EXPIRY', '2026-12-12T02:00:00.000Z', null, { kind: 'LOT', objectId: 'lot-1', scopeId: 'scope-b' }),
  entry('n2', 'ASSIGNMENT', '2026-12-12T01:20:00.000Z', null, {
    kind: 'ITEM',
    objectId: 'item-1',
    scopeId: 'scope-a',
    listId: 'list-1'
  }),
  entry('n3', 'INVITATION', '2026-12-11T02:05:00.000Z', '2026-12-11T03:00:00.000Z', { kind: 'INVITATION', objectId: 'inv-1' }),
  entry('n4', 'EXPIRY', '2026-12-09T10:00:00.000Z', '2026-12-09T11:00:00.000Z', { kind: 'LOT', objectId: 'lot-2', scopeId: 'scope-b' })
];

function inboxRoutes(extra: Record<string, Route> = {}): Record<string, Route> {
  return {
    'GET /notifications': () => page(INBOX),
    'GET /notifications/n1/target': () => INBOX[0]!.target,
    'GET /notifications/n2/target': () => INBOX[1]!.target,
    'PUT /notifications/n1/read': () => ({ notificationId: 'n1', readAt: '2026-12-12T03:00:00.000Z' }),
    'PUT /notifications/n2/read': () => ({ notificationId: 'n2', readAt: '2026-12-12T03:00:00.000Z' }),
    'GET /scopes/scope-a/shopping-lists/list-1': () => ({ listId: 'list-1', items: [] }),
    ...extra
  };
}

interface InboxSpies {
  readonly onOpenClean: ReturnType<typeof vi.fn>;
  readonly onOpenListItem: ReturnType<typeof vi.fn>;
}

async function mountInbox(
  routes: Record<string, Route>,
  extra: Partial<Parameters<typeof mountUi10Inbox>[0]> = {}
): Promise<{ el: FakeEl; calls: Req[]; spies: InboxSpies }> {
  const el = host('#/notifications');
  const { api, calls } = makeApi(routes);
  const spies = { onOpenClean: vi.fn(), onOpenListItem: vi.fn() };
  unmount = mountUi10Inbox({
    container: el as unknown as HTMLElement,
    api,
    now: () => NOW,
    onOpenLot: vi.fn(),
    onOpenListItem: spies.onOpenListItem,
    onOpenInvitation: vi.fn(),
    onOpenClean: spies.onOpenClean,
    ...extra
  });
  await flushAsync();
  await flushAsync();
  return { el, calls, spies };
}

describe('Thông báo (ui-10; AC-08b, AC-12)', () => {
  it('AC-08b: gom theo ngày theo giờ Việt Nam (Hôm nay, Hôm qua, ngày cũ hơn)', () => {
    const groups = groupInboxByDay(INBOX as never, NOW);
    expect(groups.map((g) => g.label)).toEqual(['Hôm nay', 'Hôm qua', '09/12']);
    expect(groups[0]!.entries.map((e) => e.notificationId)).toEqual(['n1', 'n2']);
  });

  it('AC-08b: màn Thông báo là danh sách gọn theo ngày, dòng chưa đọc có chấm, giờ dạng 09:00', async () => {
    const { el } = await mountInbox(inboxRoutes());
    expect(el.querySelectorAll('.sec h2').map((h) => text(h))).toEqual(['Hôm nay', 'Hôm qua', '09/12']);
    const today = el.querySelectorAll('.sec')[0]!;
    expect(text(today)).toContain('09:00');
    expect(today.querySelectorAll('.dot')).toHaveLength(1); // n2 chưa đọc (n1 là thẻ nhắc hạn)
    expect(today.querySelector('.noti--new')).not.toBeNull();
    expect(el.querySelectorAll('.sec')[1]!.querySelectorAll('.dot')).toHaveLength(0);
  });

  it('AC-08b + AC-06: nhắc hạn có nút "Dọn tủ ngay"; chỉ nhắc hạn mới nhất chưa đọc là nút chính', async () => {
    const { el } = await mountInbox(inboxRoutes());
    expect(buttons(el, 'Dọn tủ ngay')).toHaveLength(2);
    expect(countPrimaryButtons(el as unknown as ParentNode)).toBe(1);
    expect(buttons(el, 'Dọn tủ ngay')[0]!.classList.contains('btn--primary')).toBe(true);
  });

  it('AC-08b: "Dọn tủ ngay" kiểm quyền với máy chủ rồi mở dọn tủ của đúng nhóm trong thông báo', async () => {
    const { el, calls, spies } = await mountInbox(inboxRoutes());
    buttons(el, 'Dọn tủ ngay')[0]!.click();
    await flushAsync();
    expect(calls.some((c) => c.method === 'GET' && c.path === '/notifications/n1/target')).toBe(true);
    expect(spies.onOpenClean).toHaveBeenCalledWith('scope-b');
  });

  it('AC-08b: chạm dòng phân công mở đúng danh sách sau khi máy chủ cho phép', async () => {
    const { el, spies } = await mountInbox(inboxRoutes());
    const row = el.querySelectorAll('.row').find((r) => text(r).includes('Tiêu đề n2'))!;
    row.click();
    await flushAsync();
    await flushAsync();
    expect(spies.onOpenListItem).toHaveBeenCalledWith('scope-a', 'list-1', 'item-1');
  });

  it('AC-08b: "Đọc hết" đánh dấu đọc mọi thông báo chưa đọc đang hiện', async () => {
    const { el, calls } = await mountInbox(inboxRoutes());
    buttons(el, 'Đọc hết')[0]!.click();
    await flushAsync();
    await flushAsync();
    const reads = calls.filter((c) => c.method === 'PUT').map((c) => c.path);
    expect(reads).toEqual(['/notifications/n1/read', '/notifications/n2/read']);
    expect(el.querySelectorAll('.dot')).toHaveLength(0);
    expect(el.querySelector('.noti--new')).toBeNull();
    expect(buttons(el, 'Đọc hết')).toHaveLength(0);
  });

  it('AC-12: không có ngày ISO, mã nội bộ hay lời máy chủ trên màn Thông báo', async () => {
    const { el } = await mountInbox(
      inboxRoutes({
        'GET /notifications/n1/target': () => jsonResponse({ code: 'INTERNAL_ERROR', message: 'N03 lỗi scope' }, 500)
      })
    );
    buttons(el, 'Dọn tủ ngay')[0]!.click();
    await flushAsync();
    const all = text(el);
    expect(all).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(all).not.toMatch(/N0\d|INT-01|scope|phạm vi|Chạy nhắc hạn/i);
    expect(text(el.querySelector('.errbox'))).toContain('Chưa mở được');
  });

  it('AC-08b: từ Thông báo, "Dọn tủ ngay" đổi nhóm đang xem sang nhóm của thông báo rồi mở #/inventory/clean', async () => {
    dom = installFakeDom('#/notifications');
    const session = {
      account: { accountId: 'acc-1', displayName: 'Minh Anh', role: 'USER', status: 'ACTIVE' },
      expiresAt: '2026-12-31T23:59:59.000Z',
      csrfToken: 'csrf',
      currentScopeId: 'scope-a',
      scopes: [
        { scopeId: 'scope-a', type: 'PERSONAL', label: 'Cá nhân' },
        { scopeId: 'scope-b', type: 'GROUP', label: 'Nhà bà ngoại' }
      ]
    };
    const selectionB = { currentScopeId: 'scope-b', scopes: session.scopes, profileVersion: 2 };
    const { api, calls } = makeApi({
      ...inboxRoutes(),
      'GET /auth/session': () => session,
      'GET /me/scopes': () => ({ ...selectionB, currentScopeId: 'scope-a', profileVersion: 1 }),
      'PUT /me/current-scope': () => selectionB,
      'GET /scopes/scope-b/lots': () => page([]),
      'GET /catalog/options': () => page([])
    });
    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    try {
      await shell.start();
      await flushAsync();
      await flushAsync();
      buttons(dom.root, 'Dọn tủ ngay')[0]!.click();
      for (let i = 0; i < 4; i += 1) await flushAsync();
      const put = calls.find((c) => c.method === 'PUT' && c.path === '/me/current-scope');
      expect(put?.body).toMatchObject({ scopeId: 'scope-b' });
      expect(window.location.hash).toBe('#/inventory/clean');
      expect(text(dom.root.querySelector('.topbar__title'))).toBe('Dọn tủ');
    } finally {
      shell.dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// Tài khoản
// ---------------------------------------------------------------------------

const RULES = [
  { id: 'r-peanut', label: 'Đậu phộng', ruleKind: 'ALLERGEN' },
  { id: 'r-shrimp', label: 'Tôm', ruleKind: 'ALLERGEN' },
  { id: 'r-sweet', label: 'Đồ ngọt', ruleKind: 'DIET' }
];

function profile(partial: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    accountId: 'acc-1',
    displayName: 'Minh Anh',
    constraints: [
      { constraintId: 'c1', ruleId: 'r-peanut', rawValue: null, strength: 'HARD' },
      { constraintId: 'c2', ruleId: 'r-sweet', rawValue: null, strength: 'SOFT' }
    ],
    constraintsConfirmedAt: '2026-12-01T00:00:00.000Z',
    version: 4,
    grants: [],
    ...partial
  };
}

const MEMBERS = [
  { accountId: 'acc-1', displayName: 'Minh Anh', joinedAt: '2026-10-01T00:00:00.000Z', isLeader: true, membershipStatus: 'ACTIVE', version: 1 },
  { accountId: 'acc-2', displayName: 'Lan', joinedAt: '2026-11-02T00:00:00.000Z', isLeader: false, membershipStatus: 'ACTIVE', version: 1 },
  { accountId: 'acc-3', displayName: 'Bố Tuấn', joinedAt: '2026-11-02T00:00:00.000Z', isLeader: false, membershipStatus: 'ACTIVE', version: 1 }
];

function accountRoutes(): Record<string, Route> {
  return {
    'GET /me/profile': () => profile(),
    'GET /catalog/options': () => page(RULES),
    'GET /scopes/scope-fam/group/members': () => page(MEMBERS),
    'GET /push/public-key': () => ({ publicKey: null })
  };
}

async function mountAccountScreen(): Promise<{ el: FakeEl; logout: ReturnType<typeof vi.fn> }> {
  const el = host('#/account');
  const { api } = makeApi(accountRoutes());
  const logout = vi.fn();
  unmount = mountAccount({
    container: el as unknown as HTMLElement,
    api,
    displayName: 'Minh Anh',
    scopeLabel: 'Gia đình Minh Anh',
    currentScopeId: 'scope-fam',
    isGroupScope: true,
    groupCount: 1,
    onLogout: logout
  });
  await flushAsync();
  await flushAsync();
  return { el, logout };
}

describe('Tài khoản (AC-02, AC-08b, AC-15)', () => {
  it('AC-02: Tài khoản có tên, nhóm đang xem và dòng phụ bằng dữ liệu thật', async () => {
    const { el, logout } = await mountAccountScreen();
    const me = el.querySelector('.me')!;
    expect(text(me.querySelector('.avatar'))).toBe('MA');
    expect(text(me)).toContain('Minh Anh');
    expect(text(me)).toContain('Đang xem: Gia đình Minh Anh');
    const rows = el.querySelectorAll('.row');
    const row = (title: string): FakeEl => rows.find((r) => text(r.querySelector('.row__title')) === title)!;
    expect(text(row('Hồ sơ ăn uống').querySelector('.row__meta'))).toBe('Tránh: đậu phộng. Ăn ít: đồ ngọt.');
    expect(text(row('Gia đình').querySelector('.row__meta'))).toBe('Gia đình Minh Anh, 3 người');
    expect(row('Thống kê').getAttribute('href')).toBe('#/reports');
    expect(text(el)).toContain('Nhắc hạn trên máy này');
    buttons(el, 'Đăng xuất')[0]!.click();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('AC-15: app đang chạy dạng đã cài thì Tài khoản không có dòng Cài app', async () => {
    dom = installFakeDom('#/account');
    dom.setMedia((q) => q.includes('standalone'));
    const el = dom.document.createElement('div');
    dom.root.appendChild(el);
    const { api } = makeApi(accountRoutes());
    unmount = mountAccount({
      container: el as unknown as HTMLElement,
      api,
      displayName: 'Minh Anh',
      scopeLabel: 'Của riêng tôi',
      currentScopeId: 'scope-me',
      isGroupScope: false,
      groupCount: 0,
      onLogout: vi.fn()
    });
    await flushAsync();
    expect(text(el)).not.toContain('Cài app lên điện thoại');
    expect(text(el)).toContain('Chưa ở nhóm nào');
  });

  it('AC-08b + AC-15: iPhone chưa cài app thì bật nhắc hạn hướng dẫn cài app trước', async () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', platform: 'iPhone', maxTouchPoints: 5 });
    const { el } = await mountAccountScreen();
    expect(text(el)).toContain('Cài app lên điện thoại');
    const pushRow = el.querySelectorAll('li').find((li) => text(li).includes('Nhắc hạn trên máy này'))!;
    expect(text(pushRow)).toContain('cài app');
    pushRow.querySelector('button')!.click();
    await flushAsync();
    expect(text(openSheet(dom!)?.querySelector('h2'))).toBe('Cài app lên iPhone');
  });
});

// ---------------------------------------------------------------------------
// Hồ sơ ăn uống (ui-03)
// ---------------------------------------------------------------------------

function profileRoutes(state: { profile: Record<string, unknown>; conflictOnce?: boolean }): Record<string, Route> {
  return {
    'GET /me/profile': () => state.profile,
    'GET /me/scopes': () => ({
      currentScopeId: 'scope-fam',
      scopes: [
        { scopeId: 'scope-me', type: 'PERSONAL', label: 'Cá nhân' },
        { scopeId: 'scope-fam', type: 'GROUP', label: 'Gia đình Minh Anh' }
      ],
      profileVersion: 4
    }),
    'GET /me/profile/grants': () => ({
      items: [{ scopeId: 'scope-fam', granted: false, grantVersion: null, profileVersion: 4, grantedAt: null, revokedAt: null }],
      profileVersion: 4
    }),
    'GET /catalog/options': () => page(RULES),
    'PUT /me/profile': (req) => {
      if (state.conflictOnce) {
        state.conflictOnce = false;
        state.profile = profile({ version: 5 });
        return jsonResponse({ code: 'VERSION_CONFLICT', message: 'Hồ sơ đã thay đổi.' }, 409);
      }
      return profile({ version: 6, constraints: (req.body?.constraints as unknown[]).map((c, i) => ({ constraintId: `n${i}`, rawValue: null, ...(c as object) })) });
    },
    'PUT /me/profile/grants/scope-fam': (req) => ({
      scopeId: 'scope-fam',
      granted: req.body?.granted,
      grantVersion: 1,
      profileVersion: 5,
      grantedAt: null,
      revokedAt: null
    })
  };
}

async function mountProfile(state: { profile: Record<string, unknown>; conflictOnce?: boolean }): Promise<{ el: FakeEl; calls: Req[] }> {
  const el = host('#/profile');
  const { api, calls } = makeApi(profileRoutes(state));
  unmount = mountUi03Profile({
    container: el as unknown as HTMLElement,
    api,
    onScopeSelectionUpdated: vi.fn(),
    onDisplayNameUpdated: vi.fn()
  });
  await flushAsync();
  await flushAsync();
  return { el, calls };
}

describe('Hồ sơ ăn uống (ui-03; UC-03, BT-R01, AC-06, AC-12)', () => {
  it('AC-12 + AC-06: chia Dị ứng / Ăn hạn chế / Chia sẻ với nhóm, không chữ kỹ thuật, không nút đặc khi hồ sơ đã xác nhận', async () => {
    const { el } = await mountProfile({ profile: profile() });
    expect(el.querySelectorAll('.sec h2').map((h) => text(h))).toEqual([
      'Dị ứng, không ăn được',
      'Ăn hạn chế',
      'Chia sẻ với nhóm',
      'Tên hiển thị'
    ]);
    expect(text(el)).toContain('Đậu phộng');
    expect(text(el)).not.toMatch(/phạm vi|phiên bản|ràng buộc|scope/i);
    expect(text(el)).not.toMatch(/\bID\b/);
    expect(countPrimaryButtons(el as unknown as ParentNode)).toBe(0);
    expect(el.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
  });

  it('UC-03: hồ sơ chưa xác nhận thì có đúng một nút chính "Xác nhận hồ sơ này đúng"', async () => {
    const { el, calls } = await mountProfile({ profile: profile({ constraintsConfirmedAt: null }) });
    expect(countPrimaryButtons(el as unknown as ParentNode)).toBe(1);
    buttons(el, 'Xác nhận hồ sơ này đúng')[0]!.click();
    await flushAsync();
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/me/profile');
    expect(put?.body).toMatchObject({ expectedVersion: 4, confirmConstraints: true });
  });

  it('UC-03: thêm dị ứng qua bảng trượt; dị ứng có trong danh mục luôn "Tránh hẳn"', async () => {
    const { el, calls } = await mountProfile({ profile: profile() });
    el.querySelectorAll('.row').find((r) => text(r) === 'Thêm món hạn chế')!.click();
    const sheet = openSheet(dom!)!;
    sheet.querySelector('input.input')!.value = 'tôm';
    buttons(sheet, 'Thêm')[0]!.click();
    await flushAsync();
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/me/profile');
    expect(put?.body?.constraints).toContainEqual({ ruleId: 'r-shrimp', rawValue: null, strength: 'HARD' });
    expect(put?.body).toMatchObject({ confirmConstraints: true, confirmRemoval: false });
    expect(text(el.querySelector('.flash'))).toBe('Đã lưu hồ sơ ăn uống.');
  });

  it('UC-03: xoá món khỏi hồ sơ phải xác nhận lần hai và gửi confirmRemoval', async () => {
    const { el, calls } = await mountProfile({ profile: profile() });
    el.querySelectorAll('.row').find((r) => text(r.querySelector('.row__title')) === 'Đồ ngọt')!.click();
    buttons(openSheet(dom!)!, 'Xoá khỏi danh sách')[0]!.click();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    const confirm = openSheet(dom!)!;
    expect(text(confirm.querySelector('h2'))).toBe('Xoá Đồ ngọt khỏi hồ sơ?');
    buttons(confirm, 'Xoá')[0]!.click();
    await flushAsync();
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/me/profile');
    expect(put?.body).toMatchObject({ confirmRemoval: true });
    expect(put?.body?.constraints).toEqual([{ ruleId: 'r-peanut', rawValue: null, strength: 'HARD' }]);
  });

  it('BT-R01: chia sẻ dị ứng với nhóm cần đồng ý rõ ràng; huỷ thì không gửi gì', async () => {
    const { el, calls } = await mountProfile({ profile: profile() });
    const sw = el.querySelector('[role="switch"]')!;
    sw.click();
    expect(text(openSheet(dom!)?.querySelector('h2'))).toBe('Chia sẻ dị ứng với Gia đình Minh Anh?');
    buttons(openSheet(dom!)!, 'Huỷ')[0]!.click();
    expect(calls.some((c) => c.path.startsWith('/me/profile/grants/'))).toBe(false);
    expect(el.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');

    el.querySelector('[role="switch"]')!.click();
    buttons(openSheet(dom!)!, 'Chia sẻ')[0]!.click();
    await flushAsync();
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/me/profile/grants/scope-fam');
    expect(put?.body).toEqual({ granted: true, expectedVersion: 4 });
  });

  it('UC-03: hồ sơ vừa đổi ở nơi khác (409) thì tải bản mới, giữ bảng đang mở và bấm lại là lưu được', async () => {
    const state = { profile: profile(), conflictOnce: true };
    const { el, calls } = await mountProfile(state);
    el.querySelectorAll('.row').find((r) => text(r) === 'Thêm dị ứng')!.click();
    const sheet = openSheet(dom!)!;
    sheet.querySelector('input.input')!.value = 'Mè';
    buttons(sheet, 'Thêm')[0]!.click();
    await flushAsync();
    await flushAsync();
    expect(text(sheet.querySelector('.errbox'))).toContain('vừa được sửa ở nơi khác');
    expect(sheet.isConnected).toBe(true);
    expect(sheet.querySelector('input.input')!.value).toBe('Mè');
    buttons(sheet, 'Thêm')[0]!.click();
    await flushAsync();
    const puts = calls.filter((c) => c.method === 'PUT' && c.path === '/me/profile');
    expect(puts).toHaveLength(2);
    expect(puts[1]!.body).toMatchObject({ expectedVersion: 5 });
    expect(puts[1]!.body?.constraints).toContainEqual({ ruleId: null, rawValue: 'Mè', strength: 'HARD' });
  });
});

// ---------------------------------------------------------------------------
// Gia đình (ui-04)
// ---------------------------------------------------------------------------

const GROUP = { groupId: 'scope-fam', name: 'Gia đình Minh Anh', description: null, status: 'ACTIVE', version: 7, currentUserIsLeader: true };
const PENDING_SENT = [
  { invitationId: 'inv-out', groupId: 'scope-fam', groupName: 'Gia đình Minh Anh', recipientId: '9b2f6c1e-1111-4a4a-8888-123456789abc', status: 'PENDING', expiresAt: '2026-12-19T00:00:00.000Z', version: 1 }
];
const MY_INVITES = [
  { invitationId: 'inv-1', groupId: 'scope-ngoai', groupName: 'Nhà bà ngoại', recipientId: 'acc-1', status: 'PENDING', expiresAt: '2026-12-20T00:00:00.000Z', version: 2 }
];

function groupRoutes(opts: { leader?: boolean } = {}): Record<string, Route> {
  const leader = opts.leader ?? true;
  return {
    'GET /me/scopes': () => ({
      currentScopeId: 'scope-fam',
      scopes: [
        { scopeId: 'scope-me', type: 'PERSONAL', label: 'Cá nhân' },
        { scopeId: 'scope-fam', type: 'GROUP', label: 'Gia đình Minh Anh' }
      ],
      profileVersion: 1
    }),
    'GET /me/invitations': () => page(MY_INVITES),
    'GET /scopes/scope-fam/group': () => ({ ...GROUP, currentUserIsLeader: leader }),
    'GET /scopes/scope-fam/group/members': () =>
      page(leader ? MEMBERS : MEMBERS.map((m) => ({ ...m, isLeader: m.accountId === 'acc-2' }))),
    'GET /scopes/scope-fam/group/invitations': () => page(PENDING_SENT),
    'POST /scopes/scope-fam/group/invitations': () => ({ ...PENDING_SENT[0], invitationId: 'inv-new' }),
    'POST /scopes/scope-fam/group/transfer-leader': () => ({
      groupId: 'scope-fam',
      version: 8,
      groupStatus: 'ACTIVE',
      leaderAccountId: 'acc-3',
      affectedLists: [],
      nextScopeId: null
    }),
    'POST /scopes/scope-fam/group/leave': () => ({
      groupId: 'scope-fam',
      version: 9,
      groupStatus: 'ACTIVE',
      leaderAccountId: 'acc-3',
      affectedLists: [],
      nextScopeId: 'scope-me'
    }),
    'POST /invitations/inv-1/response': () => ({ ...MY_INVITES[0], status: 'ACCEPTED' })
  };
}

async function mountGroup(
  opts: { leader?: boolean; extra?: Record<string, Route> } = {}
): Promise<{ el: FakeEl; calls: Req[]; toProfile: ReturnType<typeof vi.fn> }> {
  const el = host('#/groups');
  const { api, calls } = makeApi({ ...groupRoutes(opts), ...opts.extra });
  const toProfile = vi.fn();
  unmount = mountUi04Group({
    container: el as unknown as HTMLElement,
    api,
    currentAccountId: 'acc-1',
    currentScopeId: 'scope-fam',
    onScopeSelectionUpdated: vi.fn(),
    onNavigateProfile: toProfile
  });
  for (let i = 0; i < 3; i += 1) await flushAsync();
  return { el, calls, toProfile };
}

describe('Gia đình (ui-04; UC-04, AC-06, AC-12)', () => {
  it('UC-04 + AC-06: người trong nhóm là dòng danh sách; trưởng nhóm có một nút chính "Mời người nhà"', async () => {
    const { el } = await mountGroup();
    expect(text(el.querySelector('.head'))).toContain('Gia đình Minh Anh');
    expect(text(el.querySelector('.head'))).toContain('3 người. Bạn là trưởng nhóm.');
    const titles = el.querySelectorAll('.row__title').map((t) => text(t));
    expect(titles).toEqual(expect.arrayContaining(['Minh Anh (bạn)', 'Lan', 'Bố Tuấn']));
    expect(countPrimaryButtons(el as unknown as ParentNode)).toBe(1);
    expect(buttons(el, 'Mời người nhà')[0]!.classList.contains('btn--primary')).toBe(true);
    // Dòng không có hàng nút (spec 7 quy tắc 2)
    expect(el.querySelectorAll('.list .row button')).toHaveLength(0);
  });

  it('UC-04: việc trưởng nhóm nằm trong bảng của từng người', async () => {
    const { el } = await mountGroup();
    el.querySelectorAll('.row').find((r) => text(r.querySelector('.row__title')) === 'Lan')!.click();
    const sheet = openSheet(dom!)!;
    expect(buttons(sheet, 'Chuyển trưởng nhóm cho Lan')).toHaveLength(1);
    expect(buttons(sheet, 'Mời Lan ra khỏi nhóm')).toHaveLength(1);
  });

  it('UC-04: thành viên thường không thấy việc trưởng nhóm và không có nút Mời', async () => {
    const { el } = await mountGroup({ leader: false });
    expect(buttons(el, 'Mời người nhà')).toHaveLength(0);
    el.querySelectorAll('.row').find((r) => text(r.querySelector('.row__title')) === 'Bố Tuấn')!.click();
    const sheet = openSheet(dom!)!;
    expect(text(sheet)).not.toContain('Chuyển trưởng nhóm');
    expect(text(sheet)).not.toContain('ra khỏi nhóm');
  });

  it('UC-04: mời người nhà bằng tên đăng nhập', async () => {
    const { el, calls } = await mountGroup();
    buttons(el, 'Mời người nhà')[0]!.click();
    const sheet = openSheet(dom!)!;
    sheet.querySelector('input.input')!.value = ' huong.tran ';
    buttons(sheet, 'Gửi lời mời')[0]!.click();
    await flushAsync();
    const post = calls.find((c) => c.method === 'POST' && c.path === '/scopes/scope-fam/group/invitations');
    expect(post?.body).toEqual({ recipientIdentifier: 'huong.tran', expectedVersion: 7 });
    expect(text(el.querySelector('.flash'))).toContain('Đã gửi lời mời tới huong.tran');
  });

  it('UC-04: trưởng nhóm rời nhóm khi còn người khác thì chọn người nhận quyền, chuyển quyền rồi mới rời', async () => {
    const { el, calls } = await mountGroup();
    el.querySelectorAll('.row').find((r) => text(r.querySelector('.row__title')) === 'Minh Anh (bạn)')!.click();
    buttons(openSheet(dom!)!, 'Rời nhóm')[0]!.click();
    const sheet = openSheet(dom!)!;
    expect(text(sheet.querySelector('h2'))).toBe('Rời Gia đình Minh Anh?');
    const tuan = sheet.querySelectorAll('input').find((i) => i.getAttribute('value') === 'acc-3')!;
    tuan.click();
    buttons(sheet, 'Chuyển quyền và rời nhóm')[0]!.click();
    for (let i = 0; i < 3; i += 1) await flushAsync();
    const writes = calls.filter((c) => c.method === 'POST').map((c) => c.path);
    expect(writes).toEqual(['/scopes/scope-fam/group/transfer-leader', '/scopes/scope-fam/group/leave']);
    expect(calls.find((c) => c.path.endsWith('/transfer-leader'))?.body).toEqual({
      expectedVersion: 7,
      successorAccountId: 'acc-3',
      confirmed: true
    });
    expect(calls.find((c) => c.path.endsWith('/leave'))?.body).toMatchObject({ expectedVersion: 8 });
  });

  it('UC-04: nhận lời mời ngay ở Gia đình, rồi được chỉ tới Hồ sơ ăn uống để chia sẻ dị ứng (BT-R01)', async () => {
    const { el, calls, toProfile } = await mountGroup();
    el.querySelectorAll('.row').find((r) => text(r.querySelector('.row__title')) === 'Nhà bà ngoại')!.click();
    buttons(openSheet(dom!)!, 'Vào nhóm')[0]!.click();
    for (let i = 0; i < 3; i += 1) await flushAsync();
    expect(calls.find((c) => c.path === '/invitations/inv-1/response')?.body).toEqual({ decision: 'ACCEPT', expectedVersion: 2 });
    expect(text(el.querySelector('.flash'))).toContain('Đã vào nhóm Nhà bà ngoại');
    buttons(el, 'Mở Hồ sơ ăn uống')[0]!.click();
    expect(toProfile).toHaveBeenCalledTimes(1);
  });

  it('AC-12: lời mời đang chờ không hiện mã người nhận, ngày dạng dd/mm', async () => {
    const { el } = await mountGroup();
    expect(text(el)).not.toContain('9b2f6c1e');
    expect(text(el)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(text(el)).toContain('Chưa nhận lời mời');
  });
});

// ---------------------------------------------------------------------------
// Thanh đầu: h1 theo màn, ảnh đại diện có chữ cái đầu
// ---------------------------------------------------------------------------

describe('Thanh đầu của các màn T07 (AC-02, AC-12)', () => {
  it('AC-02: Tài khoản, Hồ sơ ăn uống, Gia đình, Thông báo mỗi màn một h1 (màn con: trên thanh đầu)', async () => {
    dom = installFakeDom('#/account');
    const session = {
      account: { accountId: 'acc-1', displayName: 'Minh Anh', role: 'USER', status: 'ACTIVE' },
      expiresAt: '2026-12-31T23:59:59.000Z',
      csrfToken: 'csrf',
      currentScopeId: 'scope-fam',
      scopes: [{ scopeId: 'scope-fam', type: 'GROUP', label: 'Gia đình Minh Anh' }]
    };
    const { api } = makeApi({
      ...accountRoutes(),
      ...groupRoutes(),
      ...profileRoutes({ profile: profile() }),
      ...inboxRoutes(),
      'GET /auth/session': () => session
    });
    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    try {
      await shell.start();
      await flushAsync();
      for (const [hash, title] of [
        ['#/account', 'Tài khoản'],
        ['#/profile', 'Hồ sơ ăn uống'],
        ['#/groups', 'Gia đình'],
        ['#/notifications', 'Thông báo']
      ] as const) {
        dom.setHashAndFire(hash);
        await flushAsync();
        await flushAsync();
        const h1s = dom.root.querySelectorAll('h1');
        expect(h1s.map((h) => text(h))).toEqual([title]);
        // Tài khoản là tab chính (giao diện "Chợ sớm"): h1 nằm trong trang, các màn con giữ h1 trên thanh đầu.
        expect(h1s[0]!.classList.contains('topbar__title')).toBe(hash !== '#/account');
      }
      expect(text(dom.root.querySelector('.tab--account .avatar'))).toBe('MA');
    } finally {
      shell.dispose();
    }
  });
});

// ---------------------------------------------------------------------------
// Sửa sau review T07
// ---------------------------------------------------------------------------

function inboxShellSession(): Record<string, unknown> {
  return {
    account: { accountId: 'acc-1', displayName: 'Minh Anh', role: 'USER', status: 'ACTIVE' },
    expiresAt: '2026-12-31T23:59:59.000Z',
    csrfToken: 'csrf',
    currentScopeId: 'scope-a',
    scopes: [
      { scopeId: 'scope-a', type: 'PERSONAL', label: 'Cá nhân' },
      { scopeId: 'scope-b', type: 'GROUP', label: 'Nhà bà ngoại' }
    ]
  };
}

describe('Thông báo — sửa sau review (AC-08b, AC-12)', () => {
  it('AC-12: nhắc hạn không hiện câu máy chủ (lô, kho, ngày ISO), chỉ tiêu đề và tên nhóm', async () => {
    const copy = buildExpiryNotificationCopy({ enteredName: 'Sữa chua', expiryDate: '2026-12-12', daysLeft: 0 });
    const expiry = { ...INBOX[0]!, title: copy.title, body: copy.body };
    const { el } = await mountInbox(inboxRoutes({ 'GET /notifications': () => page([expiry]) }), {
      scopeName: (id: string) => (id === 'scope-b' ? 'Nhà bà ngoại' : null)
    });
    const noti = el.querySelector('.noti')!;
    expect(text(noti)).toContain('Sắp hết hạn hôm nay: Sữa chua');
    expect(text(noti)).toContain('Nhà bà ngoại');
    // "kho"/"lô" là cả từ (\b của JS chỉ hiểu chữ ASCII, nên "kho" khớp nhầm "Tài khoản" ở ghi chú cuối màn).
    expect(text(el)).not.toMatch(/(^|[\s"(])(lô|kho)(?=[\s".,)]|$)|\d{4}-\d{2}-\d{2}/i);
    expect(text(el)).not.toContain(copy.body);
  });

  it('AC-08b: nhắc hạn không còn mở được (N03 trả 404) thì báo bằng lời thường, không mở dọn tủ', async () => {
    const { el, spies } = await mountInbox(
      inboxRoutes({ 'GET /notifications/n1/target': () => jsonResponse({ code: 'NOT_FOUND', message: 'x' }, 404) })
    );
    buttons(el, 'Dọn tủ ngay')[0]!.click();
    for (let i = 0; i < 3; i += 1) await flushAsync();
    expect(spies.onOpenClean).not.toHaveBeenCalled();
    expect(text(el.querySelector('.errbox'))).toContain('không còn mở được');
  });

  it('AC-08b: không đổi được sang nhóm của nhắc hạn (403) thì ở lại màn Thông báo và báo lời thường', async () => {
    dom = installFakeDom('#/notifications');
    const session = inboxShellSession();
    const { api } = makeApi({
      ...inboxRoutes(),
      'GET /auth/session': () => session,
      'GET /me/scopes': () => ({ currentScopeId: 'scope-a', scopes: session.scopes, profileVersion: 1 }),
      'PUT /me/current-scope': () => jsonResponse({ code: 'FORBIDDEN', message: 'no' }, 403)
    });
    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    try {
      await shell.start();
      await flushAsync();
      await flushAsync();
      buttons(dom.root, 'Dọn tủ ngay')[0]!.click();
      for (let i = 0; i < 5; i += 1) await flushAsync();
      expect(window.location.hash).toBe('#/notifications');
      expect(text(dom.root.querySelector('.errbox'))).toContain('không còn mở được');
    } finally {
      shell.dispose();
    }
  });

  it('AC-08b: đổi sang nhóm của nhắc hạn xong thì báo "Đang xem: <nhóm>"', async () => {
    dom = installFakeDom('#/notifications');
    const session = inboxShellSession();
    const selectionB = { currentScopeId: 'scope-b', scopes: session.scopes, profileVersion: 2 };
    const { api } = makeApi({
      ...inboxRoutes(),
      'GET /auth/session': () => session,
      'GET /me/scopes': () => ({ ...selectionB, currentScopeId: 'scope-a', profileVersion: 1 }),
      'PUT /me/current-scope': () => selectionB,
      'GET /scopes/scope-b/lots': () => page([]),
      'GET /catalog/options': () => page([])
    });
    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    try {
      await shell.start();
      await flushAsync();
      await flushAsync();
      buttons(dom.root, 'Dọn tủ ngay')[0]!.click();
      for (let i = 0; i < 4; i += 1) await flushAsync();
      expect(text(dom.root)).toContain('Đang xem: Nhà bà ngoại');
    } finally {
      shell.dispose();
    }
  });

  it('AC-08b: "Đọc hết" báo cho thanh đầu cập nhật số trên chuông', async () => {
    const onUnreadChanged = vi.fn();
    const { el } = await mountInbox(inboxRoutes(), { onUnreadChanged });
    buttons(el, 'Đọc hết')[0]!.click();
    for (let i = 0; i < 3; i += 1) await flushAsync();
    expect(onUnreadChanged).toHaveBeenCalledTimes(1);
  });

  it('AC-08b: phiên hết hạn (401) khi mở thông báo thì về màn Đăng nhập', async () => {
    const onUnauthorized = vi.fn();
    const { el, spies } = await mountInbox(
      inboxRoutes({ 'GET /notifications/n1/target': () => jsonResponse({ code: 'UNAUTHENTICATED', message: 'x' }, 401) }),
      { onUnauthorized }
    );
    buttons(el, 'Dọn tủ ngay')[0]!.click();
    for (let i = 0; i < 3; i += 1) await flushAsync();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(spies.onOpenClean).not.toHaveBeenCalled();
  });

  it('AC-13: đổi chip nhanh thì kết quả của chip cũ về muộn không đè kết quả mới', async () => {
    let releaseFirst: (() => void) | null = null;
    const { el } = await mountInbox(
      inboxRoutes({
        'GET /notifications': (req) => {
          if (req.qs.get('type') === 'EXPIRY') {
            return new Promise<Response>((resolve) => {
              releaseFirst = () => resolve(jsonResponse(page([INBOX[0]!])));
            }) as unknown as Response;
          }
          if (req.qs.get('type') === 'INVITATION') return page([INBOX[2]!]);
          return page(INBOX);
        }
      })
    );
    buttons(el, 'Nhắc hạn')[0]!.click();
    await flushAsync();
    buttons(el, 'Lời mời')[0]!.click();
    await flushAsync();
    await flushAsync();
    releaseFirst!();
    for (let i = 0; i < 3; i += 1) await flushAsync();
    expect(text(el)).toContain('Tiêu đề n3');
    expect(text(el)).not.toContain('Tiêu đề n1');
  });
});

describe('Gia đình — sửa sau review (UC-04)', () => {
  it('UC-04: chuyển trưởng nhóm xong mà rời nhóm lỗi thì báo rõ đã chuyển quyền, chưa rời, và tải lại nhóm', async () => {
    const { el, calls } = await mountGroup({
      extra: { 'POST /scopes/scope-fam/group/leave': () => jsonResponse({ code: 'INTERNAL_ERROR', message: 'x' }, 500) }
    });
    const groupLoadsBefore = calls.filter((c) => c.path === '/scopes/scope-fam/group').length;
    el.querySelectorAll('.row').find((r) => text(r.querySelector('.row__title')) === 'Minh Anh (bạn)')!.click();
    buttons(openSheet(dom!)!, 'Rời nhóm')[0]!.click();
    const sheet = openSheet(dom!)!;
    sheet.querySelectorAll('input').find((i) => i.getAttribute('value') === 'acc-3')!.click();
    buttons(sheet, 'Chuyển quyền và rời nhóm')[0]!.click();
    for (let i = 0; i < 4; i += 1) await flushAsync();
    expect(text(dom!.document.body)).toContain('Đã chuyển trưởng nhóm cho Bố Tuấn nhưng chưa rời được nhóm');
    expect(calls.filter((c) => c.path === '/scopes/scope-fam/group').length).toBeGreaterThan(groupLoadsBefore);
  });

  it('UC-04: menu ⋯ của nhóm có "Rời nhóm" (chữ đỏ)', async () => {
    const { el } = await mountGroup();
    el.querySelector('.head [aria-haspopup="dialog"]')!.click();
    const menu = openSheet(dom!)!;
    expect(text(menu)).toContain('Tạo nhóm mới');
    expect(text(menu)).toContain('Rời nhóm');
  });

  it('UC-04 + AC-12: mời tài khoản không có thì báo "Không tìm thấy tài khoản này"', async () => {
    const { el } = await mountGroup({
      extra: {
        'POST /scopes/scope-fam/group/invitations': () =>
          jsonResponse(
            {
              code: 'VALIDATION_FAILED',
              message: 'Người nhận lời mời không hợp lệ.',
              fieldErrors: [{ field: 'recipientIdentifier', code: 'INVALID_RECIPIENT', message: 'x' }]
            },
            422
          )
      }
    });
    buttons(el, 'Mời người nhà')[0]!.click();
    const sheet = openSheet(dom!)!;
    (sheet.querySelector('input') as unknown as { value: string }).value = 'ai.do';
    buttons(sheet, 'Gửi lời mời')[0]!.click();
    for (let i = 0; i < 3; i += 1) await flushAsync();
    expect(text(sheet.querySelector('.errbox'))).toContain('Không tìm thấy tài khoản này');
  });

  it('UC-04: mời lại người đang có lời mời còn hạn thì báo đã mời rồi', async () => {
    const { el } = await mountGroup({
      extra: { 'POST /scopes/scope-fam/group/invitations': () => PENDING_SENT[0] }
    });
    buttons(el, 'Mời người nhà')[0]!.click();
    const sheet = openSheet(dom!)!;
    (sheet.querySelector('input') as unknown as { value: string }).value = 'huong.tran';
    buttons(sheet, 'Gửi lời mời')[0]!.click();
    for (let i = 0; i < 3; i += 1) await flushAsync();
    expect(text(el.querySelector('.flash'))).toContain('Đã mời huong.tran rồi');
  });
});

describe('Đăng xuất — sửa sau review', () => {
  it('BR-03: đăng xuất giữ các yêu cầu chờ gửi (stow-pending, fridge-add-pending) và đặt số chưa đọc về 0', async () => {
    dom = installFakeDom('#/account');
    const store = new Map<string, string>([
      ['dctl:fridge-add-pending:acc-1:scope-fam', '{}'],
      ['dctl:stow-pending:acc-1:L1', '[]']
    ]);
    vi.stubGlobal('localStorage', {
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k)
    });
    const session = {
      account: { accountId: 'acc-1', displayName: 'Minh Anh', role: 'USER', status: 'ACTIVE' },
      expiresAt: '2026-12-31T23:59:59.000Z',
      csrfToken: 'csrf',
      currentScopeId: 'scope-fam',
      scopes: [{ scopeId: 'scope-fam', type: 'GROUP', label: 'Gia đình Minh Anh' }]
    };
    const { api } = makeApi({
      ...accountRoutes(),
      'GET /auth/session': () => session,
      'GET /notifications': () => page(INBOX, 2),
      'POST /auth/logout': () => ({ ok: true })
    });
    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    try {
      await shell.start();
      for (let i = 0; i < 3; i += 1) await flushAsync();
      buttons(dom.root, 'Đăng xuất')[0]!.click();
      for (let i = 0; i < 4; i += 1) await flushAsync();
      expect(window.location.hash).toBe('#/login');
      expect([...store.keys()]).toEqual(['dctl:fridge-add-pending:acc-1:scope-fam', 'dctl:stow-pending:acc-1:L1']);
      expect((shell as unknown as { unreadCount: number }).unreadCount).toBe(0);
    } finally {
      shell.dispose();
    }
  });
});
