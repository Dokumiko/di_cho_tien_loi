import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../../src/presentation/web/client/api-client.js';
import {
  resetInstallStateForTest,
  startInstallCapture
} from '../../../src/presentation/web/client/install-app.js';
import { AppShell } from '../../../src/presentation/web/client/shell.js';
import { validateRegisterForm } from '../../../src/presentation/web/client/ui-01-register.js';
import { closeOpenSheets } from '../../../src/presentation/web/client/ui-kit.js';
import {
  flushAsync,
  installFakeDom,
  jsonResponse,
  makeEvent,
  type FakeEl,
  type InstalledDom
} from './support/fake-dom.js';

const USER_SESSION = {
  account: { accountId: 'acc-1', displayName: 'Minh Anh', role: 'USER', status: 'ACTIVE' },
  expiresAt: '2026-12-31T23:59:59.000Z',
  csrfToken: 'csrf-1',
  currentScopeId: 'scope-personal',
  scopes: [{ scopeId: 'scope-personal', type: 'PERSONAL', label: 'Cá nhân' }]
} as const;

const EMPTY_PAGE = { items: [], page: 1, pageSize: 50, total: 0, capturedAt: '2026-12-11T03:00:00.000Z' };
const UNAUTH = { code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập lại.' };

/** Chữ kỹ thuật không được hiện trên màn người dùng (AC-12). */
const TECH_WORDS = /byte|UTF-8|phạm vi|same-origin|nguồn gốc|CSRF|HTTP_|\blô\b/i;

const OTHER_USER_SESSION = {
  ...USER_SESSION,
  account: { ...USER_SESSION.account, accountId: 'acc-9', displayName: 'Bà Hoa' },
  csrfToken: 'csrf-9'
} as const;

/** Chi tiết danh sách đi chợ đúng hình dạng ShoppingListView (màn ui-06 mở với ?listId=L1). */
const LIST_L1 = {
  listId: 'L1',
  name: 'Đi chợ cuối tuần',
  periodType: 'WEEK',
  startDate: '2026-12-14',
  endDate: '2026-12-20',
  status: 'DRAFT',
  version: 1,
  scopeId: 'scope-personal',
  items: [],
  capturedAt: '2026-12-11T03:00:00.000Z'
};

interface FakeServer {
  loggedIn: boolean;
  /** Phiên trả về khi đăng nhập thành công. */
  session: unknown;
  /** Lỗi khi hỏi phiên lúc mở app (vd máy chủ lỗi 500); null = theo loggedIn. */
  sessionError: Response | null;
  login: () => Response | Promise<Response>;
  register: () => Response | Promise<Response>;
  calls: string[];
}

function makeServer(loggedIn: boolean): { api: ApiClient; server: FakeServer } {
  const server: FakeServer = {
    loggedIn,
    session: USER_SESSION,
    sessionError: null,
    login: () => {
      server.loggedIn = true;
      return jsonResponse(server.session);
    },
    register: () => jsonResponse({ accountId: 'acc-2' }, 201),
    calls: []
  };
  const api = new ApiClient({
    fetchImpl: async (url) => {
      server.calls.push(url);
      if (url === '/api/v1/auth/login') return server.login();
      if (url === '/api/v1/auth/register') return server.register();
      if (url === '/api/v1/auth/session' && server.sessionError) return server.sessionError;
      if (!server.loggedIn) return jsonResponse(UNAUTH, 401);
      if (url === '/api/v1/auth/session') return jsonResponse(server.session);
      if (url.startsWith('/api/v1/scopes/scope-personal/shopping-lists/L1')) return jsonResponse(LIST_L1);
      if (url.startsWith('/api/v1/notifications')) return jsonResponse({ ...EMPTY_PAGE, total: 0 });
      if (url.startsWith('/api/v1/')) return jsonResponse(EMPTY_PAGE);
      return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
    }
  });
  return { api, server };
}

let dom: InstalledDom | null = null;
let shell: AppShell | null = null;

afterEach(() => {
  vi.useRealTimers();
  shell?.dispose();
  shell = null;
  closeOpenSheets();
  resetInstallStateForTest();
  dom?.cleanup();
  dom = null;
});

async function boot(hash: string, loggedIn = false): Promise<{ root: FakeEl; server: FakeServer; api: ApiClient }> {
  dom = installFakeDom(hash);
  const { api, server } = makeServer(loggedIn);
  shell = new AppShell(dom.root as unknown as HTMLElement, api);
  await shell.start();
  await flushAsync();
  return { root: dom.root, server, api };
}

function byText(root: FakeEl, selector: string, text: string): FakeEl | undefined {
  return root.querySelectorAll(selector).find((el) => el.textContent.includes(text));
}

async function submitLogin(root: FakeEl, identifier = 'minhanh', password = 'mat-khau-dung'): Promise<void> {
  const inputs = root.querySelectorAll('input');
  const id = inputs.find((i) => i.name === 'identifier')!;
  const pw = inputs.find((i) => i.name === 'password')!;
  id.value = identifier;
  pw.value = password;
  const form = root.querySelector('form')!;
  form.dispatchEvent(makeEvent('submit', form));
  await flushAsync();
}

function currentHash(): string {
  return (globalThis as unknown as { window: { location: { hash: string } } }).window.location.hash;
}

describe('Đăng nhập v4 — màn đầu (AC-12, AC-15, L0)', () => {
  it('AC-12: màn Đăng nhập có tên app, một câu nói app làm gì, 3 lợi ích có icon; không còn chữ kỹ thuật', async () => {
    const { root } = await boot('#/login');
    expect(root.textContent).toContain('Đi chợ tiện lợi');
    const pitch = root.querySelector('h1.pitch');
    expect(pitch?.textContent).toBe('Đi chợ đúng món, dùng kịp đồ trong tủ.');
    const perks = root.querySelectorAll('li').filter((li) => li.parentNode?.classList.contains('three'));
    expect(perks).toHaveLength(3);
    for (const li of perks) expect(li.querySelector('svg')).not.toBeNull();
    expect(root.querySelectorAll('.btn--primary')).toHaveLength(1);
    expect(root.textContent).not.toMatch(TECH_WORDS);
  });

  it('AC-12: ô mật khẩu có nút hiện/ẩn', async () => {
    const { root } = await boot('#/login');
    const pw = root.querySelectorAll('input').find((i) => i.name === 'password')!;
    const toggle = root.querySelector('button[aria-pressed]')!;
    expect(pw.type).toBe('password');
    toggle.click();
    expect(pw.type).toBe('text');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('Ẩn mật khẩu');
    toggle.click();
    expect(pw.type).toBe('password');

    toggle.click();
    expect(pw.type).toBe('text');
    await submitLogin(root, 'minhanh', 'sai-mat-khau');
    expect(pw.value).toBe('');
    expect(pw.type).toBe('password');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('AC-15: dòng "Cài app lên điện thoại" nằm ngay dưới nút Đăng nhập, trong chính màn Đăng nhập', async () => {
    dom = installFakeDom('#/login');
    startInstallCapture();
    dom.fireWindowEvent('beforeinstallprompt', { preventDefault() {}, prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) });
    const { api } = makeServer(false);
    shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    await flushAsync();

    const installs = dom.root.querySelectorAll('button').filter((b) => b.textContent === 'Cài app lên điện thoại');
    expect(installs).toHaveLength(1);
    const install = installs[0]!;
    const form = dom.root.querySelector('form')!;
    const container = form.parentNode!;
    expect(install.parentNode).toBe(container);
    expect(container.children.indexOf(install)).toBe(container.children.indexOf(form) + 1);
    const submit = form.children[form.children.length - 1]!;
    expect(submit.textContent).toBe('Đăng nhập');
    expect(dom.root.querySelectorAll('.guest-install')).toHaveLength(0);
  });

  it('AC-12: sai thông tin đăng nhập thì báo bằng lời thường và xoá ô mật khẩu', async () => {
    const { root, server } = await boot('#/login');
    server.login = () => jsonResponse({ code: 'INVALID_CREDENTIALS', message: 'Thông tin đăng nhập không hợp lệ.' }, 401);
    await submitLogin(root);
    const box = root.querySelector('.errbox');
    expect(box?.getAttribute('role')).toBe('alert');
    expect(box?.textContent).toContain('Sai tên đăng nhập hoặc mật khẩu');
    expect(root.querySelectorAll('input').find((i) => i.name === 'password')!.value).toBe('');
    expect(currentHash()).toBe('#/login');
  });

  it('AC-12: không kết nối được thì nói rõ là mạng, không nói chữ kỹ thuật', async () => {
    const { root, server } = await boot('#/login');
    server.login = () => {
      throw new TypeError('Failed to fetch');
    };
    await submitLogin(root);
    expect(root.querySelector('.errbox')?.textContent).toContain('Không kết nối được');
    expect(root.textContent).not.toMatch(TECH_WORDS);
  });

  it('AC-12: mở app bằng địa chỉ khác (lỗi same-origin) thì bảo "Hãy mở app bằng địa chỉ …"', async () => {
    const { root, server } = await boot('#/login');
    server.login = () =>
      jsonResponse({ code: 'FORBIDDEN', message: 'Yêu cầu không hợp lệ về nguồn gốc (same-origin).' }, 403);
    await submitLogin(root);
    const text = root.querySelector('.errbox')?.textContent ?? '';
    expect(text).toContain('Hãy mở app bằng địa chỉ');
    expect(text).toContain('dichotienloi.test');
    expect(root.textContent).not.toMatch(TECH_WORDS);
  });

  it('AC-12: đăng nhập sai quá số lần thì đếm ngược, khoá nút tới khi hết giờ', async () => {
    const { root, server } = await boot('#/login');
    server.login = () =>
      new Response(JSON.stringify({ code: 'RATE_LIMITED', message: 'Đã thử quá nhiều lần.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '30' }
      });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await submitLogin(root);
    const submit = root.querySelector('button[type="submit"]')!;
    expect(root.querySelector('.errbox')?.textContent).toContain('30 giây');
    expect(submit.disabled).toBe(true);

    vi.advanceTimersByTime(1000);
    expect(root.querySelector('.errbox')?.textContent).toContain('29 giây');

    const loginCalls = server.calls.filter((u) => u === '/api/v1/auth/login').length;
    await submitLogin(root);
    expect(server.calls.filter((u) => u === '/api/v1/auth/login').length).toBe(loginCalls);

    vi.advanceTimersByTime(29_000);
    expect(submit.disabled).toBe(false);
    expect(submit.textContent).toBe('Đăng nhập');
  });
});

describe('Hết phiên và chuyển hướng (L0)', () => {
  it('L0: hết phiên giữa chừng thì về Đăng nhập kèm thông báo nhẹ, đăng nhập xong quay lại đúng trang cũ', async () => {
    const { root, server, api } = await boot('#/inventory', true);
    expect(currentHash()).toBe('#/inventory');

    server.loggedIn = false;
    await expect(api.listScopes()).rejects.toThrow();
    await flushAsync();

    expect(currentHash()).toBe('#/login');
    const notice = root.querySelector('.notice');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toContain('Tủ lạnh');

    const before = server.calls.length;
    await submitLogin(root);
    await flushAsync(); // hashchange do location.replace bắn sau: shell phải bỏ qua
    expect(currentHash()).toBe('#/inventory');
    expect(dom!.document.title).toContain('Tủ lạnh');
    const lotFetches = server.calls.slice(before).filter((u) => u.startsWith('/api/v1/scopes/scope-personal/lots'));
    // Test này bắt việc màn bị mount hai lần. Tủ lạnh gọi I01 một lần cho mỗi trạng thái còn hàng
    // (EXPIRED, EXPIRING, VALID — I01 chỉ lọc được một trạng thái), nên đếm theo địa chỉ: mỗi địa chỉ đúng một lần.
    expect(lotFetches.map((u) => new URL(u, 'http://x').searchParams.get('state')).sort()).toEqual([
      'EXPIRED',
      'EXPIRING',
      'VALID'
    ]);
    // Nút quay lại không rơi vào #/login: Đăng nhập đã được thay chỗ, không thêm mục lịch sử.
    expect(dom!.historyHashes()).toEqual(['#/inventory']);
  });

  it('L0: mở link sâu #/lists/detail?listId=L1 khi đã đăng nhập thì địa chỉ giữ nguyên tham số', async () => {
    const { root, server } = await boot('#/lists/detail?listId=L1', true);
    expect(currentHash()).toBe('#/lists/detail?listId=L1');
    expect(server.calls.some((u) => u.startsWith('/api/v1/scopes/scope-personal/shopping-lists/L1'))).toBe(true);
    expect(root.textContent).toContain('Đi chợ cuối tuần');
  });

  it('L0: hết phiên ở #/lists/detail?listId=L1, đăng nhập lại cùng tài khoản thì về đúng địa chỉ cũ', async () => {
    const { root, server, api } = await boot('#/lists/detail?listId=L1', true);
    server.loggedIn = false;
    await expect(api.listScopes()).rejects.toThrow();
    await flushAsync();
    expect(currentHash()).toBe('#/login');

    await submitLogin(root);
    await flushAsync();
    expect(currentHash()).toBe('#/lists/detail?listId=L1');
    expect(dom!.historyHashes()).toEqual(['#/lists/detail?listId=L1']);
    expect(root.textContent).toContain('Đi chợ cuối tuần');
  });

  it('L0: hết phiên rồi người khác đăng nhập trên máy này thì vào Hôm nay, không mở trang của người trước', async () => {
    const { root, server, api } = await boot('#/lists/detail?listId=L1', true);
    server.loggedIn = false;
    await expect(api.listScopes()).rejects.toThrow();
    await flushAsync();

    server.session = OTHER_USER_SESSION;
    await submitLogin(root, 'bahoa');
    await flushAsync();
    expect(currentHash()).toBe('#/home');
    expect(dom!.historyHashes()).toEqual(['#/home']);
  });

  it('L0: máy chủ lỗi khi mở app thì báo câu thường cố định, cả ở màn Đăng ký', async () => {
    for (const hash of ['#/login', '#/register']) {
      dom = installFakeDom(hash);
      const { api, server } = makeServer(false);
      server.sessionError = jsonResponse({ code: 'INTERNAL', message: 'pg: connection refused (HTTP_500)' }, 500);
      shell = new AppShell(dom.root as unknown as HTMLElement, api);
      await shell.start();
      await flushAsync();
      expect(dom.root.querySelector('.errbox')?.textContent).toBe('Chưa kết nối được máy chủ. Thử lại sau ít phút.');
      expect(dom.root.textContent).not.toContain('connection refused');
      shell.dispose();
      shell = null;
      dom.cleanup();
      dom = null;
    }
  });

  it('L0: màn Thiếu nguyên liệu nhận kết quả thiếu mốc đối chiếu thì báo lỗi, không vỡ', async () => {
    // Fake server trả trang rỗng cho missing-preview (không có snapshot).
    const { root } = await boot('#/plans/shortage?planId=p1', true);
    await flushAsync();
    expect(currentHash()).toBe('#/plans/shortage?planId=p1');
    expect(root.textContent).toContain('Không tính được phần nguyên liệu còn thiếu.');
  });

  it('L0: mở app khi phiên đã hết (tải lại trang ở Tủ lạnh) thì đăng nhập xong quay lại Tủ lạnh', async () => {
    const { root } = await boot('#/inventory', false);
    expect(currentHash()).toBe('#/login');
    expect(dom!.historyHashes()).toEqual(['#/login']);

    await submitLogin(root);
    expect(currentHash()).toBe('#/inventory');
    expect(dom!.historyHashes()).toEqual(['#/inventory']);
  });

  it('L0: đăng nhập từ #/login thì vào Hôm nay, lịch sử không còn #/login', async () => {
    const { root } = await boot('#/login');
    await submitLogin(root);
    expect(currentHash()).toBe('#/home');
    expect(dom!.historyHashes()).toEqual(['#/home']);
  });

  it('L0: đã đăng nhập mà mở #/login thì sửa địa chỉ về Hôm nay bằng location.replace', async () => {
    await boot('#/home', true);
    dom!.setHashAndFire('#/login');
    await flushAsync();
    expect(currentHash()).toBe('#/home');
    expect(dom!.historyHashes()).not.toContain('#/login');
    expect(dom!.document.title).toContain('Hôm nay');
  });

  it('L0: đăng xuất rồi đăng nhập lại thì vào Hôm nay, không quay về trang trước khi đăng xuất', async () => {
    const { root } = await boot('#/account', true);
    const logout = byText(root, 'button', 'Đăng xuất');
    expect(logout).toBeDefined();
    logout!.click();
    await flushAsync();
    // Đăng xuất đi thẳng, không có hộp xác nhận.
    expect(dom!.document.body.querySelectorAll('[role="dialog"]')).toHaveLength(0);
    expect(dom!.document.body.querySelectorAll('[role="alertdialog"]')).toHaveLength(0);
    expect(currentHash()).toBe('#/login');
    await submitLogin(root);
    expect(currentHash()).toBe('#/home');
  });
});

describe('Đăng ký v4 (AC-12, L0)', () => {
  it('AC-12: màn Đăng ký theo mockup, có nút hiện/ẩn mật khẩu, không còn "byte UTF-8" hay "phạm vi"', async () => {
    const { root } = await boot('#/register');
    expect(root.querySelector('h1.pitch')?.textContent).toBe('Tạo tài khoản');
    expect(root.textContent).toContain('Đi chợ tiện lợi');
    expect(root.querySelectorAll('button[aria-pressed]')).toHaveLength(2);
    expect(root.querySelectorAll('.btn--primary')).toHaveLength(1);
    expect(root.textContent).not.toMatch(TECH_WORDS);
  });

  it('AC-12: kiểm mật khẩu ở máy vẫn 8–72 byte nhưng nói bằng lời thường', () => {
    const base = { displayName: 'Minh Anh', username: 'minhanh', email: 'minh@example.invalid' };
    const short = validateRegisterForm({ ...base, password: 'abc', confirmPassword: 'abc' });
    expect(short.fieldErrors.password).toBe('Mật khẩu cần ít nhất 8 ký tự.');
    const longPw = 'ă'.repeat(40); // 40 ký tự nhưng 80 byte
    const long = validateRegisterForm({ ...base, password: longPw, confirmPassword: longPw });
    expect(long.valid).toBe(false);
    expect(long.fieldErrors.password).not.toMatch(TECH_WORDS);
    expect(validateRegisterForm({ ...base, password: 'abcdefgh', confirmPassword: 'abcdefgh' }).valid).toBe(true);
  });

  it('AC-12: lỗi mật khẩu từ máy chủ (chữ "bytes UTF-8") được nói lại bằng lời thường', async () => {
    const { root, server } = await boot('#/register');
    server.register = () =>
      jsonResponse(
        {
          code: 'VALIDATION_FAILED',
          message: 'Dữ liệu yêu cầu không đúng cấu trúc.',
          fieldErrors: [{ field: 'password', message: 'Mật khẩu phải có độ dài từ 8 đến 72 bytes UTF-8.' }]
        },
        422
      );
    const set = (name: string, v: string): void => {
      root.querySelectorAll('input').find((i) => i.name === name)!.value = v;
    };
    set('displayName', 'Minh Anh');
    set('username', 'minhanh');
    set('email', 'minh@example.invalid');
    set('password', 'abcdefgh');
    set('confirmPassword', 'abcdefgh');
    const form = root.querySelector('form')!;
    form.dispatchEvent(makeEvent('submit', form));
    await flushAsync();
    expect(root.textContent).not.toMatch(TECH_WORDS);
    expect(root.querySelector('#err-reg-password')?.textContent).not.toBe('');
    const pwInputs = root.querySelectorAll('input').filter((i) => i.name === 'password' || i.name === 'confirmPassword');
    expect(pwInputs.map((i) => i.value)).toEqual(['', '']);
  });

  it('AC-12: đăng ký xong về Đăng nhập với lời báo thường; mở sai địa chỉ thì bảo mở đúng địa chỉ', async () => {
    const { root, server } = await boot('#/register');
    const fill = (): void => {
      const set = (name: string, v: string): void => {
        root.querySelectorAll('input').find((i) => i.name === name)!.value = v;
      };
      set('displayName', 'Minh Anh');
      set('username', 'minhanh');
      set('email', 'minh@example.invalid');
      set('password', 'abcdefgh');
      set('confirmPassword', 'abcdefgh');
      const form = root.querySelector('form')!;
      form.dispatchEvent(makeEvent('submit', form));
    };

    server.register = () =>
      jsonResponse({ code: 'FORBIDDEN', message: 'Yêu cầu không hợp lệ về nguồn gốc (same-origin).' }, 403);
    fill();
    await flushAsync();
    expect(root.querySelector('.errbox')?.textContent).toContain('Hãy mở app bằng địa chỉ');

    const pwInputs = root.querySelectorAll('input').filter((i) => i.name === 'password' || i.name === 'confirmPassword');
    expect(pwInputs.map((i) => i.value)).toEqual(['', '']);

    server.register = () => jsonResponse({ accountId: 'acc-2' }, 201);
    fill();
    await flushAsync();
    // Đăng ký xong: hai ô mật khẩu của form vừa gửi đã được xoá.
    expect(pwInputs).toHaveLength(2);
    expect(pwInputs.map((i) => i.value)).toEqual(['', '']);
    expect(currentHash()).toBe('#/login');
    expect(root.querySelector('.notice')?.textContent).toContain('Đã tạo tài khoản');
    expect(root.textContent).not.toMatch(TECH_WORDS);
  });
});
