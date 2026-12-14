/**
 * T08 — Admin v4 (mockup-v4 admin-*.html): thanh bên Kiểm duyệt · Dữ liệu nền · Tài khoản · Giám sát,
 * danh sách dạng dòng phẳng + khung chi tiết, mỗi vùng một nút chính, thao tác nguy hiểm có xác nhận,
 * không chữ kỹ thuật / mã thô / lời của máy chủ (AC-14, AC-12, AC-06).
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CatalogRecordDetailDto
} from '../../../src/presentation/web/client/api-client.js';
import {
  adminErrorText,
  createAdminTable
} from '../../../src/presentation/web/client/admin-kit.js';
import { resolveRouteForSession } from '../../../src/presentation/web/client/router.js';
import { AppShell } from '../../../src/presentation/web/client/shell.js';
import { mountUi17CatalogAdmin } from '../../../src/presentation/web/client/ui-17-catalog-admin.js';
import { mountUi18Moderation } from '../../../src/presentation/web/client/ui-18-moderation.js';
import { mountUi19AdminAccounts } from '../../../src/presentation/web/client/ui-19-admin-accounts.js';
import { mountUi20Monitoring } from '../../../src/presentation/web/client/ui-20-monitoring.js';
import { countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import {
  flushAsync,
  installFakeDom,
  jsonResponse,
  makeEvent,
  type FakeEl,
  type InstalledDom
} from './support/fake-dom.js';

const ADMIN_SESSION = {
  account: { accountId: 'adm-1', displayName: 'Trần Thu Hà', role: 'ADMIN', status: 'ACTIVE' },
  expiresAt: '2026-12-31T23:59:59.000Z',
  csrfToken: 'csrf-a',
  currentScopeId: null,
  scopes: []
} as const;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const ISO_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/** Chữ kỹ thuật không được hiện trên màn admin (AC-12). */
const TECH_WORDS = [
  /\bv\d+\b/,
  /\bRev\b/,
  /\(O0\d\)|\(M0\d\)|\(C0\d\)|\(A\d\d\)/,
  /\bALLERGEN\b|\bCONTAINS\b|\bCOMPATIBLE\b|\bMISSING\b|\bACTIVE\b|\bINACTIVE\b/,
  /\bWARNING\b|\bCRITICAL\b|\bREMINDER\b/,
  /\bdimensionCode\b|\ballergenFoodId\b|\bimpactFingerprint\b|\bUUID\b|\bISO\b/,
  /\blô\b|\bLô\b|phạm vi|biến động/
];
const SERVER_SECRET = 'Lời máy chủ: VERSION_CONFLICT expectedVersion=3';

const UUID_A = 'd1000000-0000-4000-8000-0000000000a1';
const UUID_B = 'd1000000-0000-4000-8000-0000000000b2';

let dom: InstalledDom | null = null;
let unmount: (() => void) | null = null;
let shell: AppShell | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
  shell?.dispose();
  shell = null;
  dom?.cleanup();
  dom = null;
});

function all(root: FakeEl, pred: (el: FakeEl) => boolean): FakeEl[] {
  return root.querySelectorAll('*').filter(pred);
}

function button(root: FakeEl, text: string): FakeEl | undefined {
  return all(root, (el) => el.tagName === 'BUTTON' && el.textContent.trim() === text)[0];
}

function expectCleanText(text: string): void {
  expect(text).not.toMatch(UUID_RE);
  expect(text).not.toMatch(ISO_RE);
  for (const re of TECH_WORDS) {
    expect(text).not.toMatch(re);
  }
  expect(text).not.toContain(SERVER_SECRET);
  expect(text).not.toContain('undefined');
  expect(text).not.toContain('NaN');
}

function pageOf<T>(items: readonly T[]): {
  items: readonly T[];
  page: number;
  pageSize: number;
  total: number;
  capturedAt: string;
} {
  return { items, page: 1, pageSize: 20, total: items.length, capturedAt: '2026-12-11T03:00:00.000Z' };
}

function serverError(status = 409, code = 'VERSION_CONFLICT'): ApiHttpError {
  return new ApiHttpError(status, { code, message: SERVER_SECRET });
}

const XSS = '<img src=x onerror=alert(1)>';
/** Câu client báo khi gặp 409 (adminErrorText). */
const CONFLICT_TEXT = 'vừa được sửa ở nơi khác';

function openDetailText(root: FakeEl): string {
  return root.querySelector('.adm-detail.is-open')?.textContent ?? '';
}

// ---------------------------------------------------------------------------
// Bộ dựng chung
// ---------------------------------------------------------------------------

describe('admin-kit (AC-12, AC-14)', () => {
  it('AC-12: adminErrorText không bao giờ trả lời của máy chủ, 401 để shell xử lý', () => {
    expect(adminErrorText(serverError(409), 'Chưa lưu được.')).not.toContain(SERVER_SECRET);
    expect(adminErrorText(serverError(422), 'Chưa lưu được.')).toContain('Chưa lưu được.');
    expect(adminErrorText(serverError(500), 'Chưa lưu được.')).toBe('Chưa lưu được.');
    expect(adminErrorText(new ApiNetworkError(SERVER_SECRET), 'x')).not.toContain(SERVER_SECRET);
    expect(adminErrorText(new Error(SERVER_SECRET), 'Chưa lưu được.')).toBe('Chưa lưu được.');
    expect(adminErrorText(serverError(401), 'x')).toBeNull();
  });

  it('AC-14: bảng phẳng: mỗi dòng đúng một nút mở ở ô đầu, ô sau có nhãn data-l cho khổ điện thoại', () => {
    dom = installFakeDom();
    let opened = '';
    const table = createAdminTable({
      caption: 'Danh sách thử',
      columns: [{ label: 'Tên' }, { label: 'Nhóm' }, { label: 'Trạng thái', minor: true }],
      rows: [
        { key: 'a', title: 'Rau muống', cells: ['Rau ăn lá', 'Đang dùng'], onOpen: () => (opened = 'a') },
        { key: 'b', title: 'Cá lóc', sub: 'Mã CA_LOC', cells: ['Cá', 'Đã ngừng'], onOpen: () => (opened = 'b') }
      ]
    }) as unknown as FakeEl;
    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.querySelectorAll('button')).toHaveLength(1);
      expect(row.querySelectorAll('.card')).toHaveLength(0);
    }
    expect(table.querySelector('caption')?.textContent).toBe('Danh sách thử');
    const cells = rows[1]!.querySelectorAll('td');
    expect(cells.map((c) => c.getAttribute('data-l'))).toEqual(['Nhóm', 'Trạng thái']);
    expect(cells[1]!.classList.contains('adm-minor')).toBe(true);
    rows[1]!.querySelector('button')!.click();
    expect(opened).toBe('b');
  });
});

// ---------------------------------------------------------------------------
// Khung admin
// ---------------------------------------------------------------------------

describe('Shell admin v4 (AC-14)', () => {
  function makeApi(): ApiClient {
    return new ApiClient({
      fetchImpl: async (url) => {
        if (url === '/api/v1/auth/session') return jsonResponse(ADMIN_SESSION);
        if (url.startsWith('/api/v1/')) return jsonResponse(pageOf([]));
        return jsonResponse({ code: 'NOT_FOUND', message: 'x' }, 404);
      }
    });
  }

  it('AC-14: ADMIN mặc định vào Kiểm duyệt (việc có hàng đợi)', () => {
    const admin = ADMIN_SESSION as unknown as Parameters<typeof resolveRouteForSession>[1];
    expect(resolveRouteForSession('', admin)).toBe('ui-18');
    expect(resolveRouteForSession('#/home', admin)).toBe('ui-18');
    expect(resolveRouteForSession('#/admin/catalog', admin)).toBe('ui-17');
  });

  it('AC-14: thanh bên admin có đúng 4 mục theo thứ tự, mục đang mở sáng, có Đăng xuất; không có tab người dùng', async () => {
    dom = installFakeDom('#/home');
    shell = new AppShell(dom.root as unknown as HTMLElement, makeApi());
    await shell.start();
    await flushAsync();
    expect(window.location.hash).toBe('#/admin/moderation');
    const app = dom.root.querySelector('.app--admin');
    expect(app).not.toBeNull();
    const nav = dom.root.querySelector('nav.tabbar');
    const tabs = nav!.querySelectorAll('a.tab');
    expect(tabs.map((t) => t.textContent.trim())).toEqual(['Kiểm duyệt', 'Dữ liệu nền', 'Tài khoản', 'Giám sát']);
    expect(tabs[0]!.getAttribute('aria-current')).toBe('page');
    const hrefs = dom.root.querySelectorAll('a').map((a) => a.getAttribute('href'));
    expect(hrefs).not.toContain('#/lists');
    expect(hrefs).not.toContain('#/inventory');
    expect(hrefs).not.toContain('#/home');
    expect(button(dom.root, 'Đăng xuất')).toBeDefined();
    expect(dom.root.querySelector('.adm')).not.toBeNull();
  });

  it('AC-14: USER mở #/admin/moderation không mount màn admin (.adm)', async () => {
    const userSession = { ...ADMIN_SESSION, account: { ...ADMIN_SESSION.account, accountId: 'u-1', role: 'USER' } };
    dom = installFakeDom('#/admin/moderation');
    const api = new ApiClient({
      fetchImpl: async (url) => {
        if (url === '/api/v1/auth/session') return jsonResponse(userSession);
        if (url.startsWith('/api/v1/')) return jsonResponse(pageOf([]));
        return jsonResponse({ code: 'NOT_FOUND', message: 'x' }, 404);
      }
    });
    shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    await flushAsync();
    expect(dom.root.querySelector('.adm')).toBeNull();
    expect(dom.root.querySelector('.app--admin')).toBeNull();
    expect(window.location.hash).not.toContain('/admin/');
  });
});

// ---------------------------------------------------------------------------
// Dữ liệu nền (ui-17)
// ---------------------------------------------------------------------------

const CAT_VEG: CatalogRecordDetailDto = {
  ref: { type: 'CATEGORY', id: UUID_A },
  code: 'VEG',
  name: 'Rau ăn lá',
  status: 'ACTIVE',
  version: 3,
  referenceCount: 2,
  storageGuide: null
};
const UNIT_G: CatalogRecordDetailDto = {
  ref: { type: 'UNIT', id: 'u-g' },
  code: 'g',
  name: 'Gram',
  status: 'ACTIVE',
  version: 1,
  referenceCount: 0,
  dimensionCode: 'MASS'
};
const FOOD_RAU: CatalogRecordDetailDto = {
  ref: { type: 'FOOD', id: UUID_B },
  code: 'RAU_MUONG',
  name: 'Rau muống',
  status: 'ACTIVE',
  version: 7,
  referenceCount: 14,
  categoryId: UUID_A,
  storageGuide: 'Ngăn mát 3 ngày',
  safetyReviewed: true,
  ruleAssessments: []
};

function catalogApi(overrides: Record<string, unknown> = {}): { api: ApiClient; calls: string[] } {
  const calls: string[] = [];
  const api = {
    listAdminCatalog: async (slug: string) => {
      if (slug === 'category') return pageOf([CAT_VEG]);
      if (slug === 'unit') return pageOf([UNIT_G]);
      if (slug === 'food') return pageOf([FOOD_RAU]);
      return pageOf([]);
    },
    listAdminRecipes: async () => pageOf([]),
    getAdminCatalogRecord: async () => FOOD_RAU,
    deleteAdminCatalogRecord: async () => {
      calls.push('delete');
      throw serverError(409, 'REFERENCED');
    },
    deactivateAdminCatalogRecord: async () => {
      calls.push('deactivate');
      return { ...FOOD_RAU, status: 'INACTIVE', version: 8 };
    },
    updateAdminCatalogRecord: async () => {
      calls.push('update');
      throw serverError(422);
    },
    ...overrides
  } as unknown as ApiClient;
  return { api, calls };
}

describe('Dữ liệu nền v4 (AC-14, AC-06, AC-12)', () => {
  async function mount(api: ApiClient): Promise<FakeEl> {
    dom = installFakeDom();
    unmount = mountUi17CatalogAdmin({ container: dom.root as unknown as HTMLElement, api });
    await flushAsync();
    return dom.root;
  }

  it('AC-14: danh sách phẳng trong .adm, không lồng thẻ, tab loại dữ liệu một dòng, tên nhóm thay mã', async () => {
    const root = await mount(catalogApi().api);
    expect(root.querySelector('.adm')).not.toBeNull();
    expect(root.querySelectorAll('.card')).toHaveLength(0);
    expect(root.querySelector('h1')?.textContent).toBe('Dữ liệu nền');
    const tabs = root.querySelectorAll('.adm__tabs button');
    expect(tabs.map((t) => t.textContent)).toContain('Thực phẩm');
    expect(tabs.map((t) => t.textContent)).toContain('Đơn vị');
    const row = root.querySelectorAll('.adm-table tbody tr')[0]!;
    expect(row.textContent).toContain('Rau muống');
    expect(row.textContent).toContain('Rau ăn lá');
    expect(row.querySelectorAll('button')).toHaveLength(1);
    // Chưa chọn dòng: khung chi tiết đóng, chỉ có lời nhắc.
    expect(root.querySelector('.adm-detail.is-open')).toBeNull();
    expectCleanText(root.textContent);
  });

  it('AC-06: bấm dòng mở chi tiết; vùng danh sách 0 nút đặc, vùng chi tiết đúng 1 nút đặc', async () => {
    const root = await mount(catalogApi().api);
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    const detail = root.querySelector('.adm-detail.is-open');
    expect(detail).not.toBeNull();
    expect(detail!.querySelector('h2')?.textContent).toBe('Rau muống');
    expect(countPrimaryButtons(detail as unknown as ParentNode)).toBe(1);
    expect(countPrimaryButtons(root.querySelector('.adm__list') as unknown as ParentNode)).toBe(0);
    expect(button(detail!, 'Lưu thay đổi')).toBeDefined();
    expectCleanText(root.textContent);
  });

  it('AC-06: "Xoá" phải qua bước xác nhận; 409 đề nghị Ngừng dùng mà không hiện lời máy chủ', async () => {
    const { api, calls } = catalogApi();
    const root = await mount(api);
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    button(root, 'Xoá')!.click();
    await flushAsync();
    expect(calls).not.toContain('delete');
    const dialog = dom!.document.body.querySelector('.dialog');
    expect(dialog).not.toBeNull();
    button(dialog!, 'Xoá')!.click();
    await flushAsync();
    expect(calls).toContain('delete');
    expect(root.textContent).toContain('đang được dùng');
    expect(root.textContent).not.toContain(SERVER_SECRET);
    expect(button(root, 'Ngừng dùng')).toBeDefined();
  });

  it('AC-12: lỗi khi lưu không hiện nguyên lời máy chủ', async () => {
    const root = await mount(catalogApi().api);
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    button(root, 'Lưu thay đổi')!.click();
    await flushAsync();
    expect(root.textContent).not.toContain(SERVER_SECRET);
    expect(root.textContent).toContain('Chưa lưu được');
  });

  it('AC-12: tab Đơn vị: loại đơn vị là chữ thường, không hiện mã đại lượng', async () => {
    const root = await mount(catalogApi({ getAdminCatalogRecord: async () => UNIT_G }).api);
    button(root, 'Đơn vị')!.click();
    await flushAsync();
    expect(root.textContent).toContain('Khối lượng');
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    const select = root.querySelector('#ui17-cat-dimension');
    expect(select?.tagName).toBe('SELECT');
    expectCleanText(root.textContent);
  });

  it('AC-12: lưu gặp 409 thì tải lại mục, câu báo hiện trong khung chi tiết MỚI', async () => {
    let reads = 0;
    const { api } = catalogApi({
      getAdminCatalogRecord: async () => {
        reads += 1;
        return reads === 1 ? FOOD_RAU : { ...FOOD_RAU, name: 'Rau muống ta', version: 8 };
      },
      updateAdminCatalogRecord: async () => {
        throw serverError(409);
      }
    });
    const root = await mount(api);
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    button(root, 'Lưu thay đổi')!.click();
    await flushAsync();
    expect(reads).toBe(2);
    expect(root.querySelector('.adm-detail.is-open h2')?.textContent).toBe('Rau muống ta');
    expect(openDetailText(root)).toContain(CONFLICT_TEXT);
    expect(root.textContent).not.toContain(SERVER_SECRET);
  });

  it('AC-12: Ngừng dùng gặp 409 thì đóng hộp lý do, tải lại, báo trong khung mới', async () => {
    let reads = 0;
    const { api } = catalogApi({
      getAdminCatalogRecord: async () => {
        reads += 1;
        return FOOD_RAU;
      },
      deactivateAdminCatalogRecord: async () => {
        throw serverError(409);
      }
    });
    const root = await mount(api);
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    button(root, 'Ngừng dùng')!.click();
    const dialog = dom!.document.body.querySelector('.dialog')!;
    dialog.querySelector('textarea')!.value = 'Trùng mục';
    button(dialog, 'Ngừng dùng')!.click();
    await flushAsync();
    expect(dom!.document.body.querySelector('.dialog')).toBeNull();
    expect(reads).toBe(2);
    expect(openDetailText(root)).toContain(CONFLICT_TEXT);
  });

  it('AC-12: Xoá gặp 409 không phải do đang dùng thì không báo "đang được dùng", tải lại và báo xung đột', async () => {
    const { api } = catalogApi({
      deleteAdminCatalogRecord: async () => {
        throw serverError(409, 'VERSION_CONFLICT');
      }
    });
    const root = await mount(api);
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    button(root, 'Xoá')!.click();
    button(dom!.document.body.querySelector('.dialog')!, 'Xoá')!.click();
    await flushAsync();
    expect(root.textContent).not.toContain('đang được dùng');
    expect(openDetailText(root)).toContain(CONFLICT_TEXT);
  });
});

// ---------------------------------------------------------------------------
// Kiểm duyệt (ui-18)
// ---------------------------------------------------------------------------

describe('Kiểm duyệt v4 (AC-14, AC-06, AC-12)', () => {
  const CASE = {
    caseId: UUID_A,
    targetType: 'INVENTORY_LOT' as const,
    rawValue: 'rau muống nước',
    status: 'PENDING' as const,
    submittedAt: '2026-12-08T03:00:00.000Z',
    version: 2
  };
  const DETAIL = {
    ...CASE,
    targetVersion: 4,
    submittedBy: UUID_B,
    snippet: 'Danh sách đi chợ: rau muống nước',
    suggestions: [{ type: 'FOOD' as const, id: UUID_B, label: 'Rau muống' }]
  };

  function moderationApi(): { api: ApiClient; decisions: unknown[] } {
    const decisions: unknown[] = [];
    const api = {
      listModerationCases: async () => pageOf([CASE]),
      getModerationCase: async () => DETAIL,
      listAdminCatalog: async () => pageOf([FOOD_RAU]),
      decideModerationCase: async (_id: string, cmd: unknown) => {
        decisions.push(cmd);
        return { ...DETAIL, status: 'STANDARDIZED', version: 3 };
      }
    } as unknown as ApiClient;
    return { api, decisions };
  }

  it('AC-14: dòng phẳng có nội dung, loại, ngày gửi dd/mm; không lộ "lô", mã, ISO', async () => {
    dom = installFakeDom();
    unmount = mountUi18Moderation({ container: dom.root as unknown as HTMLElement, api: moderationApi().api });
    await flushAsync();
    const root = dom.root;
    expect(root.querySelector('h1')?.textContent).toBe('Kiểm duyệt');
    expect(root.querySelectorAll('.card')).toHaveLength(0);
    const row = root.querySelectorAll('.adm-table tbody tr')[0]!;
    expect(row.textContent).toContain('rau muống nước');
    expect(row.textContent).toContain('08/12');
    expectCleanText(root.textContent);
  });

  it('AC-06: chi tiết chọn mục chuẩn từ danh sách (không gõ mã), một nút đặc "Chuẩn hoá"; Từ chối cần xác nhận và lý do', async () => {
    dom = installFakeDom();
    const { api, decisions } = moderationApi();
    unmount = mountUi18Moderation({ container: dom.root as unknown as HTMLElement, api });
    await flushAsync();
    const root = dom.root;
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    const detail = root.querySelector('.adm-detail.is-open')!;
    expect(detail.querySelector('#ui18-std-id')?.tagName).toBe('SELECT');
    expect(detail.querySelector('#ui18-std-id')?.textContent).toContain('Rau muống');
    expect(countPrimaryButtons(detail as unknown as ParentNode)).toBe(1);
    expect(button(detail, 'Chuẩn hoá')?.className).toContain('btn--primary');
    expectCleanText(root.textContent);

    button(detail, 'Từ chối')!.click();
    await flushAsync();
    expect(decisions).toHaveLength(0);
    const dialog = dom.document.body.querySelector('.dialog')!;
    button(dialog, 'Từ chối')!.click();
    await flushAsync();
    expect(decisions).toHaveLength(0);
    dialog.querySelector('textarea')!.value = 'Gõ nhầm';
    button(dialog, 'Từ chối')!.click();
    await flushAsync();
    expect(decisions[0]).toMatchObject({ decision: 'REJECTED', reason: 'Gõ nhầm', expectedVersion: 2 });
  });

  it('AC-06: Chuẩn hoá gửi mục chuẩn đã chọn', async () => {
    dom = installFakeDom();
    const { api, decisions } = moderationApi();
    unmount = mountUi18Moderation({ container: dom.root as unknown as HTMLElement, api });
    await flushAsync();
    dom.root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    button(dom.root, 'Chuẩn hoá')!.click();
    await flushAsync();
    expect(decisions[0]).toMatchObject({ decision: 'STANDARDIZED', standard: { type: 'FOOD', id: UUID_B } });
    expect(dom.root.textContent).toContain('Đã chuẩn hoá');
  });

  it('AC-12: quyết định gặp 409 thì tải lại, câu báo hiện trong khung mới; hộp Từ chối được đóng', async () => {
    dom = installFakeDom();
    let reads = 0;
    const api = {
      ...moderationApi().api,
      getModerationCase: async () => {
        reads += 1;
        return DETAIL;
      },
      decideModerationCase: async () => {
        throw serverError(409);
      }
    } as unknown as ApiClient;
    unmount = mountUi18Moderation({ container: dom.root as unknown as HTMLElement, api });
    await flushAsync();
    const root = dom.root;
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    button(root, 'Chuẩn hoá')!.click();
    await flushAsync();
    expect(reads).toBe(2);
    expect(openDetailText(root)).toContain(CONFLICT_TEXT);

    button(root, 'Từ chối')!.click();
    const dialog = dom.document.body.querySelector('.dialog')!;
    dialog.querySelector('textarea')!.value = 'Gõ nhầm';
    button(dialog, 'Từ chối')!.click();
    await flushAsync();
    expect(dom.document.body.querySelector('.dialog')).toBeNull();
    expect(reads).toBe(3);
    expect(openDetailText(root)).toContain(CONFLICT_TEXT);
    expect(root.textContent).not.toContain(SERVER_SECRET);
  });

  it('AC-12: chữ người dùng gõ chứa thẻ HTML chỉ hiện dạng chữ, không sinh phần tử', async () => {
    dom = installFakeDom();
    const api = {
      ...moderationApi().api,
      listModerationCases: async () => pageOf([{ ...CASE, rawValue: XSS }]),
      getModerationCase: async () => ({ ...DETAIL, rawValue: XSS, snippet: `Ghi chú ${XSS}` })
    } as unknown as ApiClient;
    unmount = mountUi18Moderation({ container: dom.root as unknown as HTMLElement, api });
    await flushAsync();
    const root = dom.root;
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    expect(root.textContent).toContain(XSS);
    expect(root.querySelectorAll('img')).toHaveLength(0);
    expect(all(root, (el) => el.getAttribute('onerror') !== null)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Tài khoản (ui-19)
// ---------------------------------------------------------------------------

describe('Tài khoản v4 (AC-14, AC-06, AC-12)', () => {
  const ACC = {
    accountId: UUID_A,
    username: 'lan.le',
    email: 'lan@example.invalid',
    displayName: 'Lê Thị Lan',
    role: 'USER' as const,
    status: 'ACTIVE' as const,
    version: 5,
    profileVersion: 2
  };

  function accountsApi(): { api: ApiClient; calls: string[] } {
    const calls: string[] = [];
    const api = {
      listAdminAccounts: async () => pageOf([ACC]),
      getAdminAccount: async () => ({ ...ACC, activeSessionCount: 2 }),
      lockAdminAccount: async () => {
        calls.push('lock');
        throw serverError(500);
      },
      previewAdminAccountDeactivation: async () => ({
        accountId: UUID_A,
        accountVersion: 5,
        groupActions: [],
        impactFingerprint: 'fp-secret-123'
      })
    } as unknown as ApiClient;
    return { api, calls };
  }

  it('AC-14: không tự mở chi tiết; bảng có họ tên, tên đăng nhập, vai trò, trạng thái; nút Tạo tài khoản là nút viền', async () => {
    dom = installFakeDom();
    unmount = mountUi19AdminAccounts({ container: dom.root as unknown as HTMLElement, api: accountsApi().api });
    await flushAsync();
    const root = dom.root;
    expect(root.querySelector('h1')?.textContent).toBe('Tài khoản');
    expect(root.querySelector('.adm-detail.is-open')).toBeNull();
    const row = root.querySelectorAll('.adm-table tbody tr')[0]!;
    expect(row.textContent).toContain('Lê Thị Lan');
    expect(row.textContent).toContain('lan.le');
    expect(row.textContent).toContain('Người dùng');
    expect(button(root, 'Tạo tài khoản')?.className).toContain('btn--secondary');
    expect(countPrimaryButtons(root as unknown as ParentNode)).toBe(0);
    expectCleanText(root.textContent);
  });

  it('AC-06: chi tiết không lộ phiên bản; Khoá và Vô hiệu hoá đều qua hộp xác nhận; lỗi không hiện lời máy chủ', async () => {
    dom = installFakeDom();
    const { api, calls } = accountsApi();
    unmount = mountUi19AdminAccounts({ container: dom.root as unknown as HTMLElement, api });
    await flushAsync();
    const root = dom.root;
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    const detail = root.querySelector('.adm-detail.is-open')!;
    expect(detail.querySelector('h2')?.textContent).toBe('Lê Thị Lan');
    expect(countPrimaryButtons(detail as unknown as ParentNode)).toBeLessThanOrEqual(1);
    expectCleanText(root.textContent);

    button(detail, 'Khoá tài khoản')!.click();
    await flushAsync();
    expect(calls).toHaveLength(0);
    const dialog = dom.document.body.querySelector('.dialog')!;
    dialog.querySelector('textarea')!.value = 'Đăng nhập lạ';
    button(dialog, 'Khoá tài khoản')!.click();
    await flushAsync();
    expect(calls).toEqual(['lock']);
    expect(dom.document.body.textContent).not.toContain(SERVER_SECRET);

    dialog.querySelector('.dialog__close')!.click();
    button(detail, 'Vô hiệu hoá')!.click();
    await flushAsync();
    const body = dom.document.body.textContent;
    expect(body).toContain('Xem trước');
    expect(body).not.toContain('fp-secret-123');
  });

  it('AC-12: lưu thay đổi gặp 409 thì tải lại tài khoản, câu báo hiện trong khung mới', async () => {
    dom = installFakeDom();
    let reads = 0;
    const api = {
      ...accountsApi().api,
      getAdminAccount: async () => {
        reads += 1;
        return { ...ACC, displayName: reads === 1 ? ACC.displayName : 'Lê Lan', activeSessionCount: 0 };
      },
      updateAdminAccount: async () => {
        throw serverError(409);
      }
    } as unknown as ApiClient;
    unmount = mountUi19AdminAccounts({ container: dom.root as unknown as HTMLElement, api });
    await flushAsync();
    const root = dom.root;
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    button(root, 'Lưu thay đổi')!.click();
    await flushAsync();
    expect(reads).toBe(2);
    expect(root.querySelector('.adm-detail.is-open h2')?.textContent).toBe('Lê Lan');
    expect(openDetailText(root)).toContain(CONFLICT_TEXT);
    expect(root.textContent).not.toContain(SERVER_SECRET);
  });
});

// ---------------------------------------------------------------------------
// Giám sát (ui-20)
// ---------------------------------------------------------------------------

describe('Giám sát v4 (AC-14, AC-12)', () => {
  const SNAPSHOT = {
    generatedAt: '2026-12-11T10:05:00.000Z',
    metrics: [
      {
        code: 'API_P95' as const,
        value: '120.5',
        unit: 'ms' as const,
        status: 'AVAILABLE' as const,
        lastCollectedAt: '2026-12-11T10:00:00.000Z',
        source: 'OPERATION_SAMPLE' as const
      },
      {
        code: 'API_ERROR_RATE' as const,
        value: null,
        unit: 'ratio' as const,
        status: 'MISSING' as const,
        lastCollectedAt: '2026-12-11T09:00:00.000Z',
        source: 'OPERATION_SAMPLE' as const
      }
    ],
    ai: { status: 'AVAILABLE' as const, requests: 5, fallbackRequests: 1, rate: '0.2', lastCollectedAt: '2026-12-11T10:00:00.000Z' },
    reminder: { status: 'MISSING' as const, lastCollectedAt: '2026-12-10T01:00:00.000Z', runs: null, pendingTaskCount: null },
    alerts: {
      items: [
        {
          alertId: UUID_A,
          subsystem: 'REMINDER',
          severity: 'WARNING' as const,
          summary: 'Nhắc hạn chạy chậm',
          status: 'OPEN' as const,
          version: 4,
          occurredAt: '2026-12-11T09:40:00.000Z'
        }
      ],
      page: 1,
      pageSize: 20,
      total: 1,
      capturedAt: '2026-12-11T10:05:00.000Z'
    }
  };

  function monitoringApi(): ApiClient {
    return {
      getMonitoringDashboard: async () => SNAPSHOT,
      getMonitoringAlert: async () => ({
        alert: SNAPSHOT.alerts.items[0],
        affected: { runId: UUID_B, lotCount: 3, retryStatus: 'PENDING' },
        actions: [{ actionId: 'x1', note: 'Đã xem', verificationEvidence: null, createdAt: '2026-12-11T09:50:00.000Z' }]
      })
    } as unknown as ApiClient;
  }

  it('AC-12: số liệu và cảnh báo bằng chữ thường, giờ dd/mm, không ISO, không mã chỉ số', async () => {
    dom = installFakeDom();
    unmount = mountUi20Monitoring({ container: dom.root as unknown as HTMLElement, api: monitoringApi(), pollIntervalMs: 0 });
    await flushAsync();
    const root = dom.root;
    expect(root.querySelector('h1')?.textContent).toBe('Giám sát');
    expect(root.querySelectorAll('.card')).toHaveLength(0);
    const text = root.textContent;
    // AC-12: tiêu đề dựng từ phần hệ thống + mức; câu tóm tắt gốc của máy chủ không hiện ở danh sách.
    expect(text).toContain('Sự cố nhắc hạn');
    expect(text).not.toContain('Nhắc hạn chạy chậm');
    expect(text).toContain('Cảnh báo');
    expect(text).not.toContain('API_P95');
    expectCleanText(text);
  });

  it('AC-06: bấm cảnh báo mở chi tiết với một nút đặc "Lưu ghi chú"', async () => {
    dom = installFakeDom();
    unmount = mountUi20Monitoring({ container: dom.root as unknown as HTMLElement, api: monitoringApi(), pollIntervalMs: 0 });
    await flushAsync();
    const root = dom.root;
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    const detail = root.querySelector('.adm-detail.is-open')!;
    expect(detail.querySelector('h2')?.textContent).toBe('Sự cố nhắc hạn');
    // Câu gốc chỉ nằm trong mục thu gọn "Chi tiết kỹ thuật".
    const tech = detail.querySelector('details');
    expect(tech?.querySelector('summary')?.textContent).toBe('Chi tiết kỹ thuật');
    expect(tech?.textContent).toContain('Nhắc hạn chạy chậm');
    expect(detail.querySelector('#ui20-action-note')).not.toBeNull();
    expect(countPrimaryButtons(detail as unknown as ParentNode)).toBe(1);
    expect(button(detail, 'Lưu ghi chú')?.className).toContain('btn--primary');
    expectCleanText(root.textContent);
  });

  it('AC-12: ghi chú gặp 409 thì tải lại, giữ nháp, câu báo hiện trong khung mới', async () => {
    dom = installFakeDom();
    let reads = 0;
    const base = monitoringApi();
    const api = {
      ...base,
      getMonitoringAlert: async (id: string) => {
        reads += 1;
        return base.getMonitoringAlert(id);
      },
      recordMonitoringAlertAction: async () => {
        throw serverError(409);
      }
    } as unknown as ApiClient;
    unmount = mountUi20Monitoring({ container: dom.root as unknown as HTMLElement, api, pollIntervalMs: 0 });
    await flushAsync();
    const root = dom.root;
    root.querySelectorAll('.adm-table tbody tr')[0]!.querySelector('button')!.click();
    await flushAsync();
    const note = root.querySelector('#ui20-action-note')!;
    note.value = 'Đã tăng thời gian chờ';
    note.dispatchEvent(makeEvent('input', note));
    button(root, 'Lưu ghi chú')!.click();
    await flushAsync();
    expect(reads).toBe(2);
    expect(openDetailText(root)).toContain(CONFLICT_TEXT);
    expect(root.querySelector('#ui20-action-note')?.value).toBe('Đã tăng thời gian chờ');
    expect(root.textContent).not.toContain(SERVER_SECRET);
  });
});
