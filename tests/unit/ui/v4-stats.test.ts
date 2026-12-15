/**
 * T07 — Thống kê (ui-16, UC-13, US-19; AC-06, AC-09, AC-12, AC-13).
 * Khen trước (số lần dùng kịp), rồi mới tới số lần bỏ; đếm số lần, không cộng lượng (GT-06), không phần trăm.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../../../src/presentation/web/client/api-client.js';
import { mountUi16Report } from '../../../src/presentation/web/client/ui-16-report.js';
import { countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, jsonResponse, type FakeEl, type InstalledDom } from './support/fake-dom.js';

interface Req {
  readonly method: string;
  readonly path: string;
  readonly qs: URLSearchParams;
}
type Route = (req: Req) => unknown;

function makeApi(routes: Record<string, Route>): { api: ApiClient; calls: Req[] } {
  const calls: Req[] = [];
  const api = new ApiClient({
    fetchImpl: async (url, init) => {
      const method = init?.method ?? 'GET';
      const path = (url.split('?')[0] ?? '').replace(/^\/api\/v1/, '');
      const req: Req = { method, path, qs: new URLSearchParams(url.split('?')[1] ?? '') };
      calls.push(req);
      const route = routes[`${method} ${path}`];
      if (!route) return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
      const out = await route(req);
      return out instanceof Response ? out : jsonResponse(out);
    }
  });
  return { api, calls };
}

const page = (items: unknown[]): unknown => ({ page: 1, pageSize: 100, total: items.length, capturedAt: '2026-12-12T03:00:00.000Z', items });
const text = (el: FakeEl | null | undefined): string => el?.textContent ?? '';
const NOW = new Date('2026-12-12T03:00:00.000Z');
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const FREE_LOT = 'd6000000-0000-4000-8000-000000000099';

function row(name: string, day: string, foodId: string | null = null): Record<string, unknown> {
  return { foodId, name, categoryId: 'cat-1', standardUnitId: 'u-g', unitId: 'u-g', quantity: '300.000000', periodStart: day };
}

function report(partial: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    scopeId: 'scope-fam',
    fromDate: '2026-12-01',
    toDate: '2026-12-12',
    asOf: '2026-12-12T03:00:00.000Z',
    hasPeriodData: true,
    purchases: [row('Trứng gà', '2026-12-01'), row('Trứng gà', '2026-12-08'), row('Rau muống', '2026-12-01')],
    used: [row('Cà chua', '2026-12-02'), row('Thịt ba chỉ', '2026-12-02'), row('Trứng gà', '2026-12-09')],
    expiredDiscard: [row('Rau muống', '2026-12-03'), row('Rau muống', '2026-12-10')],
    otherMovements: [
      { ...row('Bánh mì gối', '2026-12-05'), type: 'OTHER_DISCARD' },
      { ...row('Sữa tươi', '2026-12-06'), type: 'CORRECTION' },
      { ...row('Gạo', '2026-12-06'), type: 'MANUAL_IN' }
    ],
    overdueStillInStock: [
      { lotId: FREE_LOT, foodId: null, categoryId: 'cat-1', expiryDate: '2026-12-10', standardUnitId: 'u-g', unitId: 'u-g', remainingQuantity: '150' }
    ],
    warnings: [],
    ...partial
  };
}

function routes(view: (req: Req) => unknown): Record<string, Route> {
  return {
    'GET /scopes/scope-fam/reports/food': (req) => view(req),
    'GET /catalog/options': () => page([]),
    'GET /scopes/scope-fam/lots': () =>
      page([
        {
          lotId: FREE_LOT,
          foodId: null,
          enteredName: 'Mắm ruốc nhà làm',
          categoryId: 'cat-1',
          quantity: '150',
          conversionId: 'conv-g',
          unitId: 'u-g',
          standardUnitId: 'u-g',
          standardQuantity: '150',
          expiryDate: '2026-12-10',
          storageLocation: 'Ngăn mát',
          state: 'EXPIRED',
          lastChangeType: 'MANUAL_IN',
          createdAt: '2026-12-01T08:00:00Z',
          version: 1
        }
      ])
  };
}

let dom: InstalledDom | null = null;
let unmount: (() => void) | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
  dom?.cleanup();
  dom = null;
});

async function mountStats(
  view: (req: Req) => unknown = () => report(),
  isGroupScope = true,
  now: Date = NOW
): Promise<{ el: FakeEl; calls: Req[] }> {
  dom = installFakeDom('#/reports');
  const el = dom.document.createElement('div');
  dom.root.appendChild(el);
  const { api, calls } = makeApi(routes(view));
  unmount = mountUi16Report({
    container: el as unknown as HTMLElement,
    api,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình Minh Anh',
    isGroupScope,
    now: () => now
  });
  await flushAsync();
  await flushAsync();
  return { el, calls };
}

const section = (el: FakeEl, title: string): FakeEl | undefined =>
  el.querySelectorAll('section').find((s) => text(s.querySelector('h2')) === title);

describe('Thống kê (ui-16; UC-13, US-19)', () => {
  it('UC-13 + AC-09: khen trước bằng số lần dùng kịp, rồi mới tới số lần bỏ; đếm số lần, không phần trăm', async () => {
    const { el, calls } = await mountStats();
    const req = calls.find((c) => c.path === '/scopes/scope-fam/reports/food')!;
    expect(req.qs.get('fromDate')).toBe('2026-12-01');
    expect(req.qs.get('toDate')).toBe('2026-12-12');
    expect(req.qs.get('bucket')).toBe('DAY');

    const all = text(el);
    expect(text(el.querySelector('.big'))).toBe('Tháng này, cả nhà dùng kịp 3 lần.');
    expect(all).toContain('Bỏ 3 lần: 2 lần vì hết hạn, 1 lần vì lý do khác.');
    expect(all.indexOf('dùng kịp')).toBeLessThan(all.indexOf('Hay bị bỏ'));
    expect(all).not.toContain('%');

    const wasted = section(el, 'Hay bị bỏ')!;
    expect(text(wasted.querySelector('.row__title'))).toBe('Rau muống');
    expect(text(wasted.querySelector('.row__value'))).toBe('2 lần');
    expect(text(wasted)).toContain('Bánh mì gối');
    const bought = section(el, 'Mua nhiều nhất')!;
    expect(text(bought.querySelector('.row__title'))).toBe('Trứng gà');
    expect(text(bought.querySelector('.row__value'))).toBe('2 lần');
  });

  it('UC-13: chia theo tuần trong tháng, mỗi tuần đếm lần dùng và lần bỏ', async () => {
    const { el } = await mountStats();
    const weeks = section(el, 'Theo tuần')!;
    const rows = weeks.querySelectorAll('.row');
    expect(rows.map((r) => text(r.querySelector('.row__title')))).toEqual(['Tuần 1 (01/12 – 07/12)', 'Tuần 2 (08/12 – 12/12)']);
    expect(rows.map((r) => text(r.querySelector('.row__meta')))).toEqual(['Dùng 2 lần, bỏ 2 lần', 'Dùng 1 lần, bỏ 1 lần']);
  });

  it('UC-13: nhóm cá nhân thì khen "bạn"; chưa có lần dùng nào thì nói nhẹ nhàng', async () => {
    const { el } = await mountStats(() => report({ used: [], expiredDiscard: [], otherMovements: [], hasPeriodData: false }), false);
    expect(text(el.querySelector('.big'))).toBe('Tháng này, bạn chưa ghi lần dùng nào.');
    expect(text(el)).toContain('Chưa bỏ món nào.');
    expect(section(el, 'Hay bị bỏ')).toBeUndefined();
  });

  it('AC-13: khoảng thời gian là một hàng chip; chọn "Tháng trước" tải lại đúng tháng', async () => {
    const { el, calls } = await mountStats();
    const chips = el.querySelectorAll('.chips .chip');
    expect(chips.map((c) => text(c))).toEqual(['Tháng này', 'Tháng trước', '3 tháng']);
    expect(chips[0]!.getAttribute('aria-pressed')).toBe('true');
    chips[1]!.click();
    await flushAsync();
    await flushAsync();
    const last = calls.filter((c) => c.path === '/scopes/scope-fam/reports/food').at(-1)!;
    expect(last.qs.get('fromDate')).toBe('2026-11-01');
    expect(last.qs.get('toDate')).toBe('2026-11-30');
    expect(text(el.querySelector('.big'))).toBe('Tháng 11, cả nhà dùng kịp 3 lần.');
    el.querySelectorAll('.chips .chip')[2]!.click();
    await flushAsync();
    await flushAsync();
    const third = calls.filter((c) => c.path === '/scopes/scope-fam/reports/food').at(-1)!;
    expect(third.qs.get('fromDate')).toBe('2026-10-01');
    expect(third.qs.get('toDate')).toBe('2026-12-12');
    expect(section(el, 'Theo tháng')).toBeDefined();
  });

  it('AC-12 + AC-06: đồ quá hạn còn trong tủ hiện tên (kể cả món tự gõ) và mở Dọn tủ; không mã, không ISO, không chữ kỹ thuật, không nút đặc', async () => {
    const { el } = await mountStats();
    const overdue = section(el, 'Còn trong tủ đã quá hạn')!;
    expect(text(overdue)).toContain('Mắm ruốc nhà làm');
    expect(text(overdue)).toContain('hạn 10/12');
    expect(overdue.querySelector('a.row')?.getAttribute('href')).toBe('#/inventory/clean');
    const all = text(el);
    expect(all).not.toMatch(UUID);
    expect(all).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(all).not.toMatch(/\blô\b|phạm vi|biến động|Đơn vị|scope|UC-|F1/i);
    expect(countPrimaryButtons(el as unknown as ParentNode)).toBe(0);
  });

  it('AC-12: nguồn số liệu lỗi (503) thì báo bằng lời thường và có nút thử lại', async () => {
    const { el } = await mountStats(() =>
      jsonResponse({ code: 'REPORT_SOURCE_UNAVAILABLE', message: 'Report source QUERY_FAILED' }, 503)
    );
    expect(text(el.querySelector('.errbox'))).toContain('Chưa lấy được số liệu lúc này');
    expect(text(el)).not.toContain('QUERY_FAILED');
    expect(el.querySelectorAll('button').some((b) => text(b) === 'Thử tải lại')).toBe(true);
  });
});

describe('Thống kê — sửa sau review (UC-13)', () => {
  it('UC-13: tính tháng theo giờ Việt Nam (2026-11-30T18:00Z đã là 01/12 ở VN)', async () => {
    const { calls } = await mountStats(() => report(), true, new Date('2026-11-30T18:00:00.000Z'));
    const req = calls.find((c) => c.path === '/scopes/scope-fam/reports/food')!;
    expect(req.qs.get('fromDate')).toBe('2026-12-01');
    expect(req.qs.get('toDate')).toBe('2026-12-01');
  });

  it('UC-13: có biểu đồ cột SVG theo tuần (role="img", có mô tả bằng chữ), vẫn giữ danh sách số', async () => {
    const { el } = await mountStats();
    const chart = el.querySelector('svg[role="img"]')!;
    expect(chart).not.toBeNull();
    expect(chart.getAttribute('aria-label')).toBe('Số lần dùng và bỏ theo tuần. Tuần 1: dùng 2, bỏ 2. Tuần 2: dùng 1, bỏ 1.');
    expect(chart.querySelectorAll('rect').length).toBeGreaterThan(0);
    expect(section(el, 'Theo tuần')!.querySelectorAll('.row')).toHaveLength(2);
  });

  it('UC-13: đồ quá hạn còn trong tủ chỉ hiện tối đa 5 món, kèm liên kết Dọn tủ', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      lotId: `lot-${i}`,
      foodId: null,
      categoryId: 'cat-1',
      expiryDate: '2026-12-10',
      standardUnitId: 'u-g',
      unitId: 'u-g',
      remainingQuantity: '1'
    }));
    const { el } = await mountStats(() => report({ overdueStillInStock: many }));
    const overdue = section(el, 'Còn trong tủ đã quá hạn')!;
    expect(overdue.querySelectorAll('.row')).toHaveLength(5);
    expect(text(overdue)).toContain('Còn 3 món nữa');
    expect(overdue.querySelector('.sec__link')?.getAttribute('href')).toBe('#/inventory/clean');
  });

  it('AC-13: đổi chip nhanh thì kết quả cũ về muộn không đè kết quả mới', async () => {
    let releaseLast: (() => void) | null = null;
    const { el } = await mountStats((req) => {
      if (req.qs.get('fromDate') === '2026-11-01') {
        return new Promise<Response>((resolve) => {
          releaseLast = () => resolve(jsonResponse(report({ used: [] })));
        }) as unknown as Response;
      }
      return report();
    });
    el.querySelectorAll('.chips .chip')[1]!.click();
    await flushAsync();
    el.querySelectorAll('.chips .chip')[2]!.click();
    await flushAsync();
    await flushAsync();
    releaseLast!();
    await flushAsync();
    await flushAsync();
    expect(text(el.querySelector('.big'))).toBe('3 tháng qua, cả nhà dùng kịp 3 lần.');
  });
});
