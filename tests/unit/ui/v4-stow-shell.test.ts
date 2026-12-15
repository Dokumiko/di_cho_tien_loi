import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../../../src/presentation/web/client/api-client.js';
import { AppShell } from '../../../src/presentation/web/client/shell.js';
import { closeOpenSheets } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, jsonResponse, type FakeEl, type InstalledDom } from './support/fake-dom.js';
import { item } from './support/fake-shop.js';

const SESSION = {
  account: { accountId: 'acc-1', displayName: 'Minh Anh', role: 'USER', status: 'ACTIVE' },
  expiresAt: '2026-12-31T23:59:59.000Z',
  csrfToken: 'csrf-1',
  currentScopeId: 'scope-personal',
  scopes: [{ scopeId: 'scope-personal', type: 'PERSONAL', label: 'Cá nhân' }]
} as const;

const EMPTY_PAGE = { items: [], page: 1, pageSize: 50, total: 0, capturedAt: '2026-12-11T03:00:00.000Z' };

let dom: InstalledDom | null = null;
let shell: AppShell | null = null;

afterEach(() => {
  shell?.dispose();
  shell = null;
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

function button(root: FakeEl, text: string): FakeEl {
  const found = root.querySelectorAll('button').find((b) => b.textContent.trim() === text);
  if (!found) throw new Error(`Không thấy nút "${text}"`);
  return found;
}

describe('Shell — Cất vào tủ xong thì sang Tủ lạnh (UC-06, L4)', () => {
  it('AC-04: xác nhận cất xong chuyển sang Tủ lạnh kèm báo "Đã cất n món vào tủ."', async () => {
    dom = installFakeDom('#/lists/detail?listId=L1');
    let purchased = false;
    const purchaseKeys: string[] = [];
    const list = () => ({
      listId: 'L1',
      scopeId: 'scope-personal',
      name: 'Đi chợ cuối tuần',
      periodType: 'DAY',
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      status: purchased ? 'COMPLETED' : 'DRAFT',
      version: purchased ? 2 : 1,
      capturedAt: '2026-12-11T03:00:00.000Z',
      items: [
        item({
          itemId: 'i1',
          enteredName: 'Rau muống',
          categoryId: 'cat-veg',
          purchaseState: purchased ? 'PURCHASED' : 'UNPURCHASED',
          lotId: purchased ? 'lot-1' : null
        })
      ]
    });
    const api = new ApiClient({
      fetchImpl: async (url, init) => {
        if (url === '/api/v1/auth/session') return jsonResponse(SESSION);
        if (url === '/api/v1/scopes/scope-personal/shopping-lists/L1/purchases') {
          const headers = new Headers(init?.headers);
          purchaseKeys.push(headers.get('Idempotency-Key') ?? '');
          purchased = true;
          return jsonResponse(
            { changeId: 'c1', scopeId: 'scope-personal', type: 'PURCHASE', committedAt: '', lines: [] },
            201
          );
        }
        if (url.startsWith('/api/v1/scopes/scope-personal/shopping-lists/L1')) return jsonResponse(list());
        if (url.startsWith('/api/v1/catalog/options') && url.includes('kind=CATEGORY')) {
          return jsonResponse({ ...EMPTY_PAGE, items: [{ id: 'cat-veg', label: 'Rau củ quả' }] });
        }
        if (url.startsWith('/api/v1/')) return jsonResponse(EMPTY_PAGE);
        return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
      }
    });
    shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    for (let i = 0; i < 4; i += 1) await flushAsync();

    const root = dom.root;
    root.querySelector('li.item input')!.click();
    button(root, 'Cất vào tủ (1 món)').click();
    await flushAsync();
    root.querySelector('label.check input')!.click();
    button(root, 'Xác nhận cất 1 món').click();
    for (let i = 0; i < 6; i += 1) await flushAsync();

    expect(purchaseKeys).toHaveLength(1);
    expect(purchaseKeys[0]).not.toBe('');
    expect((globalThis as unknown as { window: Window }).window.location.hash).toBe('#/inventory');
    expect(root.textContent).toContain('Đã cất 1 món vào tủ.');
  });
});

describe('Shell — pha 5 (N3, G5)', () => {
  const TWO_SCOPES = {
    ...SESSION,
    scopes: [
      { scopeId: 'scope-personal', type: 'PERSONAL', label: 'Cá nhân' },
      { scopeId: 'scope-fam', type: 'GROUP', label: 'Gia đình Minh Anh' }
    ]
  };

  it('N3: chia sẻ danh sách xong mà đổi nhóm đang xem lỗi thì về Đi chợ và báo rõ, không im lặng', async () => {
    dom = installFakeDom('#/lists/detail?listId=L1');
    const list = {
      listId: 'L1',
      scopeId: 'scope-personal',
      name: 'Đi chợ cuối tuần',
      periodType: 'DAY',
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      status: 'DRAFT',
      version: 1,
      capturedAt: '2026-12-11T03:00:00.000Z',
      items: [item({ itemId: 'i1', enteredName: 'Rau muống', categoryId: 'cat-veg' })]
    };
    const api = new ApiClient({
      fetchImpl: async (url, init) => {
        const method = init?.method ?? 'GET';
        if (url === '/api/v1/auth/session') return jsonResponse(TWO_SCOPES);
        if (url === '/api/v1/me/scopes') return jsonResponse({ code: 'INTERNAL', message: 'Lỗi máy chủ nội bộ.' }, 500);
        if (url.endsWith('/shopping-lists/L1/scope-preview')) {
          return jsonResponse({ listId: 'L1', version: 1, targetScopeId: 'scope-fam', detachItems: [] });
        }
        if (url.endsWith('/shopping-lists/L1/scope') && method !== 'GET') {
          return jsonResponse({ listId: 'L1', version: 2, scopeId: 'scope-fam' });
        }
        if (url.startsWith('/api/v1/scopes/scope-personal/shopping-lists/L1')) return jsonResponse(list);
        if (url.startsWith('/api/v1/')) return jsonResponse(EMPTY_PAGE);
        return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
      }
    });
    shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    for (let i = 0; i < 4; i += 1) await flushAsync();

    const root = dom.root;
    root.querySelector('.head button[aria-label="Thao tác danh sách"]')!.click();
    const menu = dom.document.body.querySelectorAll('.sheet').pop()!;
    button(menu, 'Chia sẻ sang nhóm khác').click();
    for (let i = 0; i < 4; i += 1) await flushAsync();
    const sheet = dom.document.body.querySelectorAll('.sheet').pop()!;
    button(sheet, 'Chia sẻ').click();
    for (let i = 0; i < 8; i += 1) await flushAsync();

    expect((globalThis as unknown as { window: Window }).window.location.hash).toBe('#/lists');
    expect(root.textContent).toContain('Đã chuyển danh sách sang Gia đình Minh Anh nhưng chưa đổi được nhóm đang xem');
    expect(root.textContent).not.toContain('Lỗi máy chủ nội bộ.');
  });

  it('G5: tiêu đề của #/recipes/collection theo chip đang mở', async () => {
    dom = installFakeDom('#/recipes/collection?tab=POPULAR');
    const api = new ApiClient({
      fetchImpl: async (url) => {
        if (url === '/api/v1/auth/session') return jsonResponse(SESSION);
        if (url.startsWith('/api/v1/')) return jsonResponse(EMPTY_PAGE);
        return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
      }
    });
    shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    for (let i = 0; i < 4; i += 1) await flushAsync();
    expect(dom.root.querySelector('.topbar__title')?.textContent).toBe('Nhà hay nấu');
  });
});
