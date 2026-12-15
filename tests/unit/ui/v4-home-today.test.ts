import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../../../src/presentation/web/client/api-client.js';
import {
  CLEAN_HREF,
  chooseTodayCard,
  clearSuggestionCache,
  defaultDinerIds,
  formatMonthLine,
  freshnessText,
  vnBusinessDate,
  type TodayData,
  type TodayLot,
  type TodayMeal
} from '../../../src/presentation/web/client/home-today.js';
import { formatHomeDate, mountHome } from '../../../src/presentation/web/client/ui-home.js';
import { closeOpenSheets } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, jsonResponse, type FakeEl, type InstalledDom } from './support/fake-dom.js';

const TODAY = '2026-12-11';
const NOW = new Date('2026-12-11T03:00:00.000Z');

function lot(partial: Partial<TodayLot> & { expiryDate: string }): TodayLot {
  return {
    lotId: `lot-${partial.expiryDate}-${partial.name ?? 'x'}`,
    foodId: 'food-x',
    name: 'Món',
    quantity: '1',
    unitLabel: 'bó',
    location: 'Ngăn mát',
    ...partial
  };
}

function meal(partial: Partial<TodayMeal> = {}): TodayMeal {
  return {
    planId: 'plan-1',
    date: TODAY,
    mealType: 'DINNER',
    confirmed: true,
    dishTitles: ['Canh chua cá lóc'],
    missing: 0,
    ...partial
  };
}

/** Dữ liệu thoả cả 6 điều kiện đầu cùng lúc; mỗi test bỏ dần điều kiện trên cùng. */
function fullData(): TodayData {
  return {
    today: TODAY,
    invitations: [{ invitationId: 'inv-1', groupName: 'Nhà bà ngoại', version: 1 }],
    shopping: [{ listId: 'list-1', listName: 'Đi chợ cuối tuần', remaining: 7, mineNames: ['Thịt ba chỉ'] }],
    lots: [
      lot({ name: 'Sữa chua', expiryDate: '2026-12-09' }),
      lot({ name: 'Cá lóc', foodId: 'food-ca', expiryDate: '2026-12-12' })
    ],
    stockCount: 12,
    meals: [meal()],
    hasAnyList: true,
    hasAnyPlan: true
  };
}

describe('Hôm nay — chọn thẻ "Việc nên làm" theo bảng 6a (AC-01)', () => {
  it('AC-01 dòng 1: có lời mời chưa trả lời thì thẻ là lời mời, đứng trước mọi điều kiện khác', () => {
    const card = chooseTodayCard(fullData());
    expect(card.kind).toBe('invite');
    expect(card.kind === 'invite' && card.invitation.groupName).toBe('Nhà bà ngoại');
  });

  it('AC-01 dòng 2: không có lời mời, có danh sách Đang mua còn món của tôi/chưa giao thì "Tiếp tục đi chợ"', () => {
    const card = chooseTodayCard({ ...fullData(), invitations: [] });
    expect(card).toMatchObject({ kind: 'shopping', shopping: { listId: 'list-1', remaining: 7 } });
  });

  it('AC-01 dòng 2: danh sách Đang mua không còn món nào cho tôi thì bỏ qua, xét dòng sau', () => {
    const data = {
      ...fullData(),
      invitations: [],
      shopping: [{ listId: 'list-1', listName: 'Xong', remaining: 0, mineNames: [] }]
    };
    expect(chooseTodayCard(data).kind).toBe('expired');
  });

  it('AC-01 dòng 3: có đồ đã quá hạn thì "n món đã quá hạn", đứng trước đồ hết hạn hôm nay/mai', () => {
    const card = chooseTodayCard({ ...fullData(), invitations: [], shopping: [] });
    expect(card.kind).toBe('expired');
    expect(card.kind === 'expired' && card.lots.map((l) => l.name)).toEqual(['Sữa chua']);
  });

  it('AC-01 dòng 4: có đồ hết hạn hôm nay hoặc ngày mai thì thẻ gợi ý món (A1), ưu tiên đúng các món đó', () => {
    const data: TodayData = {
      ...fullData(),
      invitations: [],
      shopping: [],
      lots: [
        lot({ name: 'Đậu phụ', foodId: 'food-dau', expiryDate: TODAY }),
        lot({ name: 'Cá lóc', foodId: 'food-ca', expiryDate: '2026-12-12' }),
        lot({ name: 'Cá lóc', foodId: 'food-ca', expiryDate: '2026-12-12', lotId: 'lot-2' }),
        lot({ name: 'Trứng', foodId: 'food-trung', expiryDate: '2026-12-13' })
      ]
    };
    const card = chooseTodayCard(data);
    expect(card.kind).toBe('cook');
    if (card.kind !== 'cook') return;
    expect(card.lots.map((l) => l.name)).toEqual(['Đậu phụ', 'Cá lóc', 'Cá lóc']);
    expect(card.preferFoodIds).toEqual(['food-dau', 'food-ca']);
  });

  it('AC-01 dòng 4: đồ hết hạn sau ngày mai không bật thẻ gợi ý món', () => {
    const data: TodayData = {
      ...fullData(),
      invitations: [],
      shopping: [],
      meals: [],
      lots: [lot({ expiryDate: '2026-12-13' })]
    };
    expect(chooseTodayCard(data).kind).toBe('plan');
  });

  it('AC-01 dòng 5: có bữa đã xác nhận hôm nay/ngày mai thì thẻ bữa ăn; bữa nháp không tính', () => {
    const base: TodayData = { ...fullData(), invitations: [], shopping: [], lots: [] };
    const card = chooseTodayCard({ ...base, meals: [meal({ date: '2026-12-12', mealType: 'LUNCH' })] });
    expect(card).toMatchObject({ kind: 'meal', meal: { date: '2026-12-12', mealType: 'LUNCH' } });
    expect(chooseTodayCard({ ...base, meals: [meal({ confirmed: false })] }).kind).toBe('plan');
  });

  it('AC-01 dòng 5: nhiều bữa thì lấy bữa sớm nhất (hôm nay trước, sáng trước tối)', () => {
    const base: TodayData = { ...fullData(), invitations: [], shopping: [], lots: [] };
    const card = chooseTodayCard({
      ...base,
      meals: [
        meal({ date: '2026-12-12', mealType: 'BREAKFAST' }),
        meal({ date: TODAY, mealType: 'DINNER' }),
        meal({ date: TODAY, mealType: 'LUNCH' })
      ]
    });
    expect(card).toMatchObject({ kind: 'meal', meal: { date: TODAY, mealType: 'LUNCH' } });
  });

  it('AC-01 dòng 6: có dữ liệu nhưng không có gì ở trên thì "Tủ lạnh ổn. Lên thực đơn tuần này?"', () => {
    const data: TodayData = { ...fullData(), invitations: [], shopping: [], lots: [], meals: [] };
    expect(chooseTodayCard(data).kind).toBe('plan');
    expect(chooseTodayCard({ ...data, stockCount: 0, hasAnyPlan: false }).kind).toBe('plan');
  });

  it('AC-01 dòng 7: tài khoản mới chưa có đồ, danh sách, thực đơn thì hướng dẫn 3 bước', () => {
    const empty: TodayData = {
      today: TODAY,
      invitations: [],
      shopping: [],
      lots: [],
      stockCount: 0,
      meals: [],
      hasAnyList: false,
      hasAnyPlan: false
    };
    expect(chooseTodayCard(empty).kind).toBe('start');
    // Lời mời vẫn đứng trước trường hợp 7.
    expect(chooseTodayCard({ ...empty, invitations: fullData().invitations }).kind).toBe('invite');
  });
});

describe('Hôm nay — hàm phụ (AC-01, AC-07)', () => {
  it('AC-01: dòng "Tháng này" chỉ đếm số lần, không có phần trăm', () => {
    expect(formatMonthLine(21, 3)).toBe('Tháng này: 21 lần dùng, 3 lần bỏ do hết hạn.');
    expect(formatMonthLine(0, 0)).not.toContain('%');
  });

  it('AC-12: độ tươi viết bằng lời thường, không có ngày ISO', () => {
    expect(freshnessText(TODAY, '2026-12-09')).toBe('quá 2 ngày');
    expect(freshnessText(TODAY, TODAY)).toBe('hết hạn hôm nay');
    expect(freshnessText(TODAY, '2026-12-12')).toBe('hết hạn mai');
    expect(freshnessText(TODAY, '2026-12-14')).toBe('còn 3 ngày');
    expect(freshnessText('2026-12-31', '2027-01-01')).toBe('hết hạn mai');
  });

  it('AC-07: người ăn mặc định là bản thân (đứng đầu) cộng các thành viên đang trong nhóm', () => {
    const ids = defaultDinerIds('me', [
      { accountId: 'lan', membershipStatus: 'ACTIVE' },
      { accountId: 'me', membershipStatus: 'ACTIVE' },
      { accountId: 'cu', membershipStatus: 'REMOVED' }
    ]);
    expect(ids).toEqual(['me', 'lan']);
  });

  it('AC-01: ngày trên đầu Hôm nay tính theo giờ Việt Nam, không theo múi giờ của máy', () => {
    expect(formatHomeDate(new Date('2026-12-10T18:30:00.000Z'))).toBe('Thứ Sáu, 11/12');
    expect(formatHomeDate(new Date('2026-12-11T16:59:00.000Z'))).toBe('Thứ Sáu, 11/12');
  });

  it('AC-01: ngày hôm nay tính theo giờ Việt Nam', () => {
    expect(vnBusinessDate(new Date('2026-12-10T18:30:00.000Z'))).toBe('2026-12-11');
    expect(vnBusinessDate(NOW)).toBe(TODAY);
  });
});

// ---------------------------------------------------------------------------
// Màn Hôm nay dựng thật trên DOM giả, API giả qua fetchImpl
// ---------------------------------------------------------------------------

class MemoryStorage {
  readonly data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
  key(i: number): string | null {
    return [...this.data.keys()][i] ?? null;
  }
  get length(): number {
    return this.data.size;
  }
}

const PAGE = { page: 1, pageSize: 50, capturedAt: '2026-12-11T03:00:00.000Z' };
const page = (items: unknown[], total = items.length): unknown => ({ ...PAGE, items, total });

function lotDto(id: string, name: string, foodId: string | null, expiryDate: string, state: string): unknown {
  return {
    lotId: id,
    foodId,
    enteredName: name,
    categoryId: 'cat',
    quantity: '2.000',
    unitId: 'u-bo',
    standardQuantity: null,
    standardUnitId: null,
    conversionId: 'conv-bo',
    expiryDate,
    storageLocation: 'Ngăn mát',
    version: 1,
    state,
    lastChangeType: 'MANUAL_IN',
    createdAt: '2026-12-01T00:00:00.000Z'
  };
}

const CANDIDATE = {
  candidateId: 'cand-1',
  sourceKind: 'AI',
  title: 'Canh chua cá lóc',
  baseServings: '2',
  servings: '2',
  steps: ['Sơ chế cá.', 'Nấu nước dùng.'],
  ingredients: [
    {
      foodId: 'food-ca',
      standardUnitId: 'g',
      foodName: 'Cá lóc',
      unitLabel: 'g',
      requiredQuantity: '300',
      availableQuantity: '500',
      missingQuantity: '0',
      availability: 'ENOUGH'
    }
  ],
  reason: null,
  checkedAt: '2026-12-11T03:00:00.000Z'
};

function suggestion(partial: Record<string, unknown> = {}): unknown {
  return {
    requestId: 'req-1',
    sourceKind: 'AI',
    usedFallback: false,
    resultCode: 'OK',
    inventoryVersion: 1,
    capturedAt: '2026-12-11T03:00:00.000Z',
    cookDate: TODAY,
    candidates: [CANDIDATE],
    warnings: [],
    ...partial
  };
}

interface Scenario {
  invitations?: unknown[];
  lists?: unknown[];
  listDetails?: Record<string, unknown>;
  expired?: unknown[];
  expiring?: unknown[];
  validTotal?: number;
  plans?: unknown[];
  planDetails?: Record<string, unknown>;
  requirements?: Record<string, unknown[]>;
  report?: unknown;
  members?: unknown[];
  suggest?: (body: Record<string, unknown>) => Response;
  lotsFail?: boolean;
  units?: unknown[];
  respond?: () => Response;
}

interface Call {
  readonly method: string;
  readonly url: string;
  readonly body: Record<string, unknown> | null;
}

function makeApi(s: Scenario): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = [];
  const api = new ApiClient({
    fetchImpl: async (url, init) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ method, url, body });
      // Mọi nhóm dùng chung dữ liệu giả của scope-fam (test khoá lưu tạm theo nhóm).
      const path = (url.split('?')[0] ?? '').replace(/^\/api\/v1\/scopes\/[^/]+\//, '/api/v1/scopes/scope-fam/');
      const qs = new URLSearchParams(url.split('?')[1] ?? '');
      if (path === '/api/v1/me/invitations') return jsonResponse(page(s.invitations ?? []));
      if (path === '/api/v1/me/scopes') {
        return jsonResponse({ currentScopeId: 'scope-fam', scopes: [], profileVersion: 1 });
      }
      if (path.startsWith('/api/v1/invitations/')) {
        if (s.respond) return s.respond();
        return jsonResponse({ invitationId: 'inv-1', status: 'ACCEPTED' });
      }
      if (path === '/api/v1/catalog/options') {
        return jsonResponse(page(s.units ?? [{ id: 'conv-bo', label: 'Bó (bo)' }]));
      }
      if (path === '/api/v1/scopes/scope-fam/shopping-lists') {
        const status = qs.get('status');
        const lists = (s.lists ?? []).filter((l) => !status || (l as { status: string }).status === status);
        return jsonResponse(page(lists));
      }
      if (path.startsWith('/api/v1/scopes/scope-fam/shopping-lists/')) {
        const id = path.split('/').pop() ?? '';
        return jsonResponse(s.listDetails?.[id] ?? {});
      }
      if (path === '/api/v1/scopes/scope-fam/lots') {
        if (s.lotsFail) return jsonResponse({ code: 'INTERNAL', message: 'Máy chủ đang bận.' }, 500);
        const state = qs.get('state');
        if (state === 'EXPIRED') return jsonResponse(page(s.expired ?? []));
        if (state === 'EXPIRING') return jsonResponse(page(s.expiring ?? []));
        if (state === 'VALID') return jsonResponse(page([], s.validTotal ?? 0));
        return jsonResponse(page([]));
      }
      if (path === '/api/v1/scopes/scope-fam/meal-plans') return jsonResponse(page(s.plans ?? []));
      if (path.endsWith('/requirements')) {
        const id = path.split('/').slice(-2)[0] ?? '';
        const lines = s.requirements?.[id] ?? [];
        return jsonResponse({ planId: id, planVersion: 1, inventoryVersion: 1, asOf: '', businessDate: TODAY, lines, warnings: [] });
      }
      if (path.startsWith('/api/v1/scopes/scope-fam/meal-plans/')) {
        const id = path.split('/').pop() ?? '';
        return jsonResponse(s.planDetails?.[id] ?? {});
      }
      if (path === '/api/v1/scopes/scope-fam/reports/food') {
        return jsonResponse(
          s.report ?? {
            scopeId: 'scope-fam',
            fromDate: '2026-12-01',
            toDate: TODAY,
            asOf: '',
            hasPeriodData: true,
            purchases: [],
            used: [{}, {}],
            expiredDiscard: [{}],
            overdueStillInStock: [],
            otherMovements: [],
            warnings: []
          }
        );
      }
      if (path === '/api/v1/scopes/scope-fam/group/members') return jsonResponse(page(s.members ?? []));
      if (path === '/api/v1/scopes/scope-fam/recipes/suggestions') {
        return s.suggest ? s.suggest(body ?? {}) : jsonResponse(suggestion());
      }
      return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
    }
  });
  return { api, calls };
}

const MEMBERS = [
  { accountId: 'acc-1', displayName: 'Minh Anh', joinedAt: '', isLeader: true, membershipStatus: 'ACTIVE', version: 1 },
  { accountId: 'acc-2', displayName: 'Lan', joinedAt: '', isLeader: false, membershipStatus: 'ACTIVE', version: 1 }
];

const SOON_SCENARIO: Scenario = {
  lists: [{ listId: 'l-old', name: 'Tuần trước', periodType: 'WEEK', startDate: '', endDate: '', status: 'COMPLETED', version: 1 }],
  expiring: [
    lotDto('lot-dau', 'Đậu phụ', 'food-dau', TODAY, 'EXPIRING'),
    lotDto('lot-ca', 'Cá lóc', 'food-ca', '2026-12-12', 'EXPIRING'),
    lotDto('lot-rau', 'Rau ngổ', 'food-rau', '2026-12-12', 'EXPIRING'),
    lotDto('lot-ca-chua', 'Cà chua', 'food-cc', '2026-12-13', 'EXPIRING')
  ],
  validTotal: 8,
  members: MEMBERS
};

let dom: InstalledDom | null = null;
let unmount: (() => void) | null = null;

afterEach(() => {
  unmount?.();
  unmount = null;
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

async function mount(
  scenario: Scenario,
  extra: {
    storage?: MemoryStorage;
    now?: Date;
    onScopeSelectionUpdated?: () => void;
    isGroupScope?: boolean;
    accountId?: string;
    scopeId?: string;
  } = {}
): Promise<{ host: FakeEl; calls: Call[]; storage: MemoryStorage }> {
  dom ??= installFakeDom('#/home');
  const host = dom.document.createElement('div');
  dom.root.appendChild(host);
  const { api, calls } = makeApi(scenario);
  const storage = extra.storage ?? new MemoryStorage();
  unmount = mountHome({
    container: host as unknown as HTMLElement,
    displayName: 'Minh Anh',
    now: extra.now ?? NOW,
    api,
    accountId: extra.accountId ?? 'acc-1',
    scopeId: extra.scopeId ?? 'scope-fam',
    scopeLabel: 'Gia đình Minh Anh',
    isGroupScope: extra.isGroupScope ?? true,
    storage,
    onOpenScope: () => undefined,
    onScopeSelectionUpdated: extra.onScopeSelectionUpdated
  });
  await flushAsync();
  await flushAsync();
  return { host, calls, storage };
}

const suggestCalls = (calls: Call[]): Call[] => calls.filter((c) => c.url.endsWith('/recipes/suggestions'));
const text = (el: FakeEl | null | undefined): string => el?.textContent ?? '';

describe('Màn Hôm nay (AC-01)', () => {
  it('AC-01: có lời chào, ngày, chip "Đang xem" trong .head; đang tải là khung xương đứng yên', async () => {
    dom = installFakeDom('#/home');
    const host = dom.document.createElement('div');
    const { api } = makeApi({});
    unmount = mountHome({
      container: host as unknown as HTMLElement,
      displayName: 'Minh Anh',
      now: NOW,
      api,
      accountId: 'acc-1',
      scopeId: 'scope-fam',
      scopeLabel: 'Gia đình Minh Anh',
      isGroupScope: true,
      storage: new MemoryStorage(),
      onOpenScope: () => undefined
    });
    const head = host.querySelector('.head')!;
    expect(text(head.querySelector('h1'))).toBe('Chào Minh Anh');
    expect(text(head.querySelector('.head__date'))).toBe('Thứ Sáu, 11/12');
    expect(text(head.querySelector('button.scope'))).toContain('Đang xem: Gia đình Minh Anh');
    expect(head.querySelector('[data-shell-scope-label]')).not.toBeNull();
    expect(host.querySelector('.loading-placeholder')).not.toBeNull();
    expect(host.querySelectorAll('.now')).toHaveLength(0);
    await flushAsync();
    await flushAsync();
    expect(host.querySelector('.loading-placeholder')).toBeNull();
    expect(host.querySelectorAll('.now')).toHaveLength(1);
  });

  it('AC-01: tài khoản mới thì đúng một thẻ hướng dẫn 3 bước, nút chính "Tạo danh sách đầu tiên"', async () => {
    const { host } = await mount({});
    const cards = host.querySelectorAll('.now');
    expect(cards).toHaveLength(1);
    expect(text(cards[0]!.querySelector('h2'))).toBe('Bắt đầu trong 3 bước');
    expect(cards[0]!.querySelectorAll('li')).toHaveLength(3);
    const primary = host.querySelectorAll('.btn--primary');
    expect(primary.map((b) => b.textContent)).toEqual(['Tạo danh sách đầu tiên']);
    expect(primary[0]!.getAttribute('href')).toBe('#/lists');
  });

  it('AC-01: có lời mời thì thẻ "Nhận lời" gọi API trả lời lời mời rồi báo shell cập nhật nhóm', async () => {
    let updated = 0;
    const { host, calls } = await mount(
      { invitations: [{ invitationId: 'inv-9', groupId: 'g', groupName: 'Nhà bà ngoại', recipientId: 'acc-1', status: 'PENDING', expiresAt: '', version: 4 }] },
      { onScopeSelectionUpdated: () => (updated += 1) }
    );
    const card = host.querySelector('.now')!;
    expect(text(card.querySelector('h2'))).toContain('Nhà bà ngoại');
    const accept = card.querySelectorAll('button').find((b) => b.textContent === 'Nhận lời')!;
    expect(accept.classList.contains('btn--primary')).toBe(true);
    expect(card.querySelectorAll('button').some((b) => b.textContent === 'Từ chối')).toBe(true);
    accept.click();
    await flushAsync();
    await flushAsync();
    const post = calls.find((c) => c.url === '/api/v1/invitations/inv-9/response');
    expect(post?.body).toEqual({ decision: 'ACCEPT', expectedVersion: 4 });
    expect(updated).toBe(1);
    expect(text(host.querySelector('.flash'))).toContain('Đã vào nhóm Nhà bà ngoại');
  });

  it('AC-01: có đồ quá hạn thì thẻ "n món đã quá hạn" với nút "Dọn tủ", không gọi gợi ý món', async () => {
    const { host, calls } = await mount({
      ...SOON_SCENARIO,
      expired: [lotDto('lot-sc', 'Sữa chua', 'food-sc', '2026-12-09', 'EXPIRED')]
    });
    const card = host.querySelector('.now')!;
    expect(text(card.querySelector('h2'))).toBe('1 món đã quá hạn');
    expect(text(card)).toContain('Sữa chua, quá 2 ngày');
    const primary = host.querySelectorAll('.btn--primary');
    expect(primary.map((b) => b.textContent)).toEqual(['Dọn tủ']);
    expect(primary[0]!.getAttribute('href')).toBe(CLEAN_HREF);
    expect(suggestCalls(calls)).toHaveLength(0);
  });

  it('AC-01: "Sắp hết hạn" hiện tối đa 3 món, có liên kết Dọn tủ; dòng "Tháng này" đếm số lần', async () => {
    const { host } = await mount(SOON_SCENARIO);
    const sec = host.querySelectorAll('section').find((s) => text(s.querySelector('h2')) === 'Sắp hết hạn')!;
    expect(sec.querySelectorAll('li')).toHaveLength(3);
    expect(text(sec.querySelector('.row__title'))).toBe('Đậu phụ');
    expect(text(sec)).toContain('hết hạn hôm nay');
    expect(text(sec)).toContain('2 bó');
    expect(sec.querySelector('a.row')?.getAttribute('href')).toBe('#/inventory?lotId=lot-dau');
    expect(sec.querySelector('.sec__link')?.getAttribute('href')).toBe(CLEAN_HREF);
    expect(text(host.querySelector('.month'))).toBe('Tháng này: 2 lần dùng, 1 lần bỏ do hết hạn.');
  });

  it('AC-09: dòng "Tháng này" ở Hôm nay mở Thống kê (UC-13, T07)', async () => {
    const { host } = await mount(SOON_SCENARIO);
    expect(host.querySelector('a.month')?.getAttribute('href')).toBe('#/reports');
  });

  it('AC-12: đơn vị đo hiện bằng ký hiệu (500 g), không ghi tên "gam" (helper formatQty dùng chung, T07)', async () => {
    const gram = { ...(lotDto('lot-ca', 'Cá lóc', 'food-ca', TODAY, 'EXPIRING') as object), quantity: '500.000', conversionId: 'conv-g' };
    const { host } = await mount({ ...SOON_SCENARIO, expiring: [gram], units: [{ id: 'conv-g', label: 'Gam (g)' }] });
    const sec = host.querySelectorAll('section').find((s) => text(s.querySelector('h2')) === 'Sắp hết hạn')!;
    expect(text(sec)).toContain('500 g');
    expect(text(host)).not.toMatch(/gam/i);
  });

  it('AC-01: lỗi tải thì báo bằng lời thường và có nút thử lại tải lại dữ liệu', async () => {
    const { host, calls } = await mount({ lotsFail: true });
    expect(host.querySelectorAll('.now')).toHaveLength(0);
    expect(text(host.querySelector('.errbox'))).toContain('Chưa tải được');
    const before = calls.length;
    const retry = host.querySelectorAll('button').find((b) => b.textContent === 'Thử lại')!;
    retry.click();
    await flushAsync();
    expect(calls.length).toBeGreaterThan(before);
  });
});

describe('Hôm nay — gợi ý món tối nay A1 (AC-07)', () => {
  it('AC-07: thẻ sắp hạn gọi gợi ý một lần với prioritizeExpiry, preferFoodIds, cookDate hôm nay, người ăn mặc định', async () => {
    const { host, calls } = await mount(SOON_SCENARIO);
    const posts = suggestCalls(calls);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.method).toBe('POST');
    expect(posts[0]!.body).toMatchObject({
      dinerIds: ['acc-1', 'acc-2'],
      servings: '2',
      cookDate: TODAY,
      prioritizeExpiry: true,
      preferFoodIds: ['food-dau', 'food-ca', 'food-rau']
    });
    const card = host.querySelector('.now')!;
    expect(text(card.querySelector('h2'))).toBe('Tối nay nấu canh chua cá lóc');
    expect(text(card)).toContain('Dùng được 1 món sắp hết hạn');
    expect(text(card.querySelector('.now__meta'))).toContain('Cho: Minh Anh, Lan');
    expect(card.querySelectorAll('button').some((b) => b.textContent === 'Đổi người ăn')).toBe(true);
    expect(text(card.querySelector('.safety'))).toContain('Hãy xem lại nguyên liệu');
    expect(card.querySelector('.fallback')).toBeNull();
    const other = card.querySelectorAll('a').find((a) => a.textContent === 'Món khác')!;
    expect(other.getAttribute('href')).toBe('#/recipes/suggestions');
    expect(host.querySelectorAll('.btn--primary').map((b) => b.textContent)).toEqual(['Xem cách nấu']);
  });

  it('AC-07: mở lại Hôm nay trong ngày thì dùng kết quả đã lưu, không gọi gợi ý lần nữa', async () => {
    const first = await mount(SOON_SCENARIO);
    unmount?.();
    unmount = null;
    const second = await mount(SOON_SCENARIO, { storage: first.storage });
    expect(suggestCalls(second.calls)).toHaveLength(0);
    expect(text(second.host.querySelector('.now')!.querySelector('h2'))).toBe('Tối nay nấu canh chua cá lóc');
  });

  it('AC-07: "Xem cách nấu" mở chi tiết món có nguyên liệu và các bước', async () => {
    const { host } = await mount(SOON_SCENARIO);
    host.querySelectorAll('button').find((b) => b.textContent === 'Xem cách nấu')!.click();
    const sheet = dom!.document.body.querySelector('.sheet')!;
    expect(text(sheet.querySelector('h2'))).toBe('Canh chua cá lóc');
    expect(text(sheet)).toContain('Sơ chế cá.');
    expect(text(sheet)).toContain('Cá lóc');
    expect(sheet.querySelector('.safety')).not.toBeNull();
  });

  it('AC-07: lùi về thư viện thì có nhãn "Chế độ dự phòng"', async () => {
    const { host } = await mount({
      ...SOON_SCENARIO,
      suggest: () => jsonResponse(suggestion({ usedFallback: true, sourceKind: 'FALLBACK' }))
    });
    expect(text(host.querySelector('.fallback'))).toBe('Chế độ dự phòng');
  });

  it('AC-07: không có món phù hợp thì nói rõ, không có câu an toàn, không nới ràng buộc', async () => {
    const { host, calls } = await mount({
      ...SOON_SCENARIO,
      suggest: () => jsonResponse(suggestion({ resultCode: 'NO_MATCH', candidates: [] }))
    });
    const card = host.querySelector('.now')!;
    expect(text(card)).toContain('Chưa tìm được món phù hợp');
    expect(card.querySelector('.safety')).toBeNull();
    expect(suggestCalls(calls)).toHaveLength(1);
  });

  it('AC-07: có người trong nhóm chưa chia sẻ dị ứng (422) thì gợi ý lại chỉ cho bản thân', async () => {
    const { host, calls } = await mount({
      ...SOON_SCENARIO,
      suggest: (body) =>
        (body.dinerIds as string[]).length > 1
          ? jsonResponse({ code: 'DINER_CONSTRAINTS_UNAVAILABLE', message: 'Thiếu quyền.' }, 422)
          : jsonResponse(suggestion())
    });
    const posts = suggestCalls(calls);
    expect(posts.map((p) => p.body?.dinerIds)).toEqual([['acc-1', 'acc-2'], ['acc-1']]);
    // Khẩu phần vẫn theo số người ăn dự kiến, không đổi khi lùi về bản thân.
    expect(posts.map((p) => p.body?.servings)).toEqual(['2', '2']);
    expect(text(host.querySelector('.now__meta'))).toContain('Cho: Minh Anh.');
    expect(text(host.querySelector('.now__meta'))).not.toContain('Lan');
    expect(text(host.querySelector('.now__note'))).toBe(
      'Gợi ý này chỉ tính dị ứng của bạn vì có người trong nhóm chưa chia sẻ. Chạm Đổi người ăn để chọn đúng người sẽ ăn.'
    );
    const change = host.querySelectorAll('button').find((b) => b.textContent === 'Đổi người ăn')!;
    expect(change.classList.contains('btn--secondary')).toBe(true);
  });

  it('AC-07: hết lượt gợi ý (429) thì báo thời gian chờ, không lưu kết quả', async () => {
    const { host, storage } = await mount({
      ...SOON_SCENARIO,
      suggest: () =>
        new Response(JSON.stringify({ code: 'RATE_LIMITED', message: 'Quá lượt.' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '42' }
        })
    });
    expect(text(host.querySelector('.now'))).toContain('42 giây');
    expect(storage.data.size).toBe(0);
  });

  it('AC-07: "Đổi người ăn" mở bảng chọn người, "Gợi ý lại" gọi với người đã chọn', async () => {
    const { host, calls } = await mount(SOON_SCENARIO);
    host.querySelectorAll('button').find((b) => b.textContent === 'Đổi người ăn')!.click();
    await flushAsync();
    const sheet = dom!.document.body.querySelector('.sheet')!;
    const boxes = sheet.querySelectorAll('input').filter((i) => i.type === 'checkbox');
    expect(boxes).toHaveLength(2);
    expect(boxes.every((b) => b.checked)).toBe(true);
    boxes[1]!.click();
    sheet.querySelectorAll('button').find((b) => b.textContent === 'Gợi ý lại')!.click();
    await flushAsync();
    await flushAsync();
    const posts = suggestCalls(calls);
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body?.dinerIds).toEqual(['acc-1']);
  });
});

const CONSENT_422 = (): Response =>
  jsonResponse({ code: 'DINER_CONSTRAINTS_UNAVAILABLE', message: 'Thiếu quyền.' }, 422);

describe('Hôm nay — ánh xạ dữ liệu thật (AC-01)', () => {
  it('AC-01 dòng 2: chỉ đếm món chưa mua giao cho tôi hoặc chưa giao ai; danh sách Đang lập bị bỏ', async () => {
    const item = (id: string, name: string, state: string, assignedTo: string | null): unknown => ({
      itemId: id,
      foodId: null,
      enteredName: name,
      categoryId: 'c',
      quantity: '1',
      conversionId: 'conv-bo',
      unitId: 'u',
      purchaseState: state,
      sourcePlanId: null,
      needDate: null,
      assignedTo,
      version: 1,
      lotId: null
    });
    const { host, calls } = await mount({
      lists: [
        { listId: 'l-draft', name: 'Nháp', periodType: 'DAY', startDate: '', endDate: '', status: 'DRAFT', version: 1 },
        { listId: 'l-shop', name: 'Đi chợ cuối tuần', periodType: 'WEEK', startDate: '', endDate: '', status: 'SHOPPING', version: 1 }
      ],
      listDetails: {
        'l-shop': {
          listId: 'l-shop',
          items: [
            item('i1', 'Thịt ba chỉ', 'UNPURCHASED', 'acc-1'),
            item('i2', 'Bí đao', 'UNPURCHASED', null),
            item('i3', 'Tôm', 'UNPURCHASED', 'acc-2'),
            item('i4', 'Hành', 'PURCHASED', 'acc-1')
          ]
        }
      }
    });
    const listQuery = calls.find((c) => c.url.includes('/shopping-lists?') && c.url.includes('status=SHOPPING'));
    expect(listQuery).toBeDefined();
    expect(calls.some((c) => c.url.includes('/shopping-lists/l-draft'))).toBe(false);
    const card = host.querySelector('.now')!;
    expect(text(card.querySelector('h2'))).toBe('Tiếp tục đi chợ: còn 2 món');
    expect(text(card)).toContain('Phần của bạn còn Thịt ba chỉ.');
    expect(text(card)).not.toContain('Tôm');
    expect(host.querySelector('.btn--primary')?.getAttribute('href')).toBe('#/lists/detail?listId=l-shop');
  });

  it('AC-01 dòng 5: bữa đã chốt ngày mai thắng bữa nháp hôm nay; thiếu n đếm đúng ngày của bữa', async () => {
    const slot = (date: string, mealType: string, title: string): unknown => ({
      mealDate: date,
      mealType,
      dishes: [{ dishId: 'd', title, recipeVersionId: 'rv', candidateId: null, servings: '2', usableForNew: true }]
    });
    const { host } = await mount({
      lists: [{ listId: 'l', name: 'Cũ', periodType: 'DAY', startDate: '', endDate: '', status: 'COMPLETED', version: 1 }],
      plans: [
        { planId: 'p-draft', scopeId: 'scope-fam', planType: 'DAY', startDate: TODAY, endDate: TODAY, status: 'DRAFT', version: 1 },
        { planId: 'p-conf', scopeId: 'scope-fam', planType: 'DAY', startDate: '2026-12-12', endDate: '2026-12-12', status: 'CONFIRMED', version: 1 }
      ],
      planDetails: {
        'p-draft': { planId: 'p-draft', slots: [slot(TODAY, 'DINNER', 'Cá kho')] },
        'p-conf': { planId: 'p-conf', slots: [slot('2026-12-12', 'LUNCH', 'Phở bò')] }
      },
      requirements: {
        'p-conf': [
          { foodId: 'f1', needDate: '2026-12-12', missingQuantity: '200' },
          { foodId: 'f2', needDate: '2026-12-12', missingQuantity: '1' },
          { foodId: 'f3', needDate: '2026-12-12', missingQuantity: '0' },
          { foodId: 'f4', needDate: '2026-12-13', missingQuantity: '5' }
        ]
      }
    });
    const card = host.querySelector('.now')!;
    expect(text(card.querySelector('h2'))).toBe('Bữa trưa mai: Phở bò');
    expect(text(card)).toContain('Thiếu 2 nguyên liệu');
    expect(host.querySelector('.btn--primary')?.getAttribute('href')).toBe('#/plans?planId=p-conf');
    const meals = host.querySelectorAll('section').find((s) => text(s.querySelector('h2')) === 'Bữa hôm nay')!;
    expect(text(meals)).toContain('Tối: Cá kho');
    expect(text(meals)).toContain('Nháp');
  });

  it('AC-01: dòng "Tháng này" hỏi báo cáo từ đầu tháng tới hôm nay, gom theo ngày', async () => {
    const { calls } = await mount({});
    const report = calls.find((c) => c.url.includes('/reports/food?'))!;
    const qs = new URLSearchParams(report.url.split('?')[1]);
    expect(qs.get('bucket')).toBe('DAY');
    expect(qs.get('fromDate')).toBe('2026-12-01');
    expect(qs.get('toDate')).toBe(TODAY);
  });
});

describe('Hôm nay — lưu tạm và lỗi gợi ý A1 (AC-07)', () => {
  const KEY = 'dctl.home.suggest.v1:acc-1:scope-fam';

  it('AC-07: đổi ngày, nhóm, tài khoản hoặc tập món sắp hạn thì gọi gợi ý lại', async () => {
    const first = await mount(SOON_SCENARIO);
    const storage = first.storage;
    unmount?.();

    // Ngày khác: bản lưu hôm qua không dùng.
    const saved = JSON.parse(storage.getItem(KEY)!) as Record<string, unknown>;
    storage.setItem(KEY, JSON.stringify({ ...saved, date: '2026-12-10' }));
    expect(suggestCalls((await mount(SOON_SCENARIO, { storage })).calls)).toHaveLength(1);
    unmount?.();

    expect(suggestCalls((await mount(SOON_SCENARIO, { storage, scopeId: 'scope-other' })).calls)).toHaveLength(1);
    unmount?.();
    expect(suggestCalls((await mount(SOON_SCENARIO, { storage, accountId: 'acc-9' })).calls)).toHaveLength(1);
    unmount?.();

    const fewer = { ...SOON_SCENARIO, expiring: (SOON_SCENARIO.expiring ?? []).slice(1) };
    expect(suggestCalls((await mount(fewer, { storage })).calls)).toHaveLength(1);
    unmount?.();

    // Cùng ngày, nhóm, tài khoản, tập món: không gọi.
    expect(suggestCalls((await mount(fewer, { storage })).calls)).toHaveLength(0);
  });

  it('AC-07: bản lưu sai hình dạng thì bỏ qua và gọi lại', async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      KEY,
      JSON.stringify({ kind: 'view', date: TODAY, foodsKey: 'food-ca,food-dau,food-rau', dinerIds: ['acc-1'], narrowed: false, view: { candidates: 'x' } })
    );
    const { calls, host } = await mount(SOON_SCENARIO, { storage });
    expect(suggestCalls(calls)).toHaveLength(1);
    expect(text(host.querySelector('.now')!.querySelector('h2'))).toBe('Tối nay nấu canh chua cá lóc');
  });

  it('AC-07: 422 cả hai lần thì hiện liên kết Hồ sơ ăn uống, nhớ trong ngày, lưu hồ sơ xong thì gọi lại', async () => {
    const scenario = { ...SOON_SCENARIO, suggest: CONSENT_422 };
    const first = await mount(scenario);
    expect(suggestCalls(first.calls)).toHaveLength(2);
    const card = first.host.querySelector('.now')!;
    expect(text(card)).toContain('hồ sơ ăn uống của bạn chưa được xác nhận');
    expect(card.querySelectorAll('a').find((a) => a.textContent === 'Mở Hồ sơ ăn uống')?.getAttribute('href')).toBe(
      '#/profile'
    );
    unmount?.();

    const again = await mount(scenario, { storage: first.storage });
    expect(suggestCalls(again.calls)).toHaveLength(0);
    expect(text(again.host.querySelector('.now'))).toContain('Mở Hồ sơ ăn uống');
    unmount?.();

    clearSuggestionCache(first.storage);
    expect(first.storage.data.size).toBe(0);
    const afterSave = await mount(scenario, { storage: first.storage });
    expect(suggestCalls(afterSave.calls)).toHaveLength(2);
  });

  it('AC-07: 422 mã khác thì báo "Chưa gợi ý được món", không lùi về bản thân, không lưu', async () => {
    const { host, calls, storage } = await mount({
      ...SOON_SCENARIO,
      suggest: () => jsonResponse({ code: 'VALIDATION_FAILED', message: 'Ngày nấu không hợp lệ.' }, 422)
    });
    expect(suggestCalls(calls)).toHaveLength(1);
    expect(text(host.querySelector('.now'))).toContain('Chưa gợi ý được món.');
    expect(text(host.querySelector('.now'))).not.toContain('Mở Hồ sơ ăn uống');
    expect(storage.data.size).toBe(0);
  });

  it('AC-07: clearSuggestionCache chỉ xoá khoá gợi ý của Hôm nay', () => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, '{}');
    storage.setItem('dctl.home.suggest.v1:acc-2:scope-x', '{}');
    storage.setItem('dctl.install.snooze', '1');
    clearSuggestionCache(storage);
    expect([...storage.data.keys()]).toEqual(['dctl.install.snooze']);
  });
});

describe('Hôm nay — hạn dùng bản lưu gợi ý (security stale-allergy-suggestion-cache)', () => {
  const KEY = 'dctl.home.suggest.v1:acc-1:scope-fam';
  const MIN = 60_000;

  it('AC-07: bản lưu ghi kèm savedAt; còn trong 60 phút thì dùng lại, quá 60 phút thì gọi lại', async () => {
    const first = await mount(SOON_SCENARIO);
    unmount?.();
    const saved = JSON.parse(first.storage.getItem(KEY)!) as Record<string, unknown>;
    expect(saved.savedAt).toBe(NOW.getTime());

    const at59 = new Date(NOW.getTime() + 59 * MIN);
    expect(suggestCalls((await mount(SOON_SCENARIO, { storage: first.storage, now: at59 })).calls)).toHaveLength(0);
    unmount?.();

    const at61 = new Date(NOW.getTime() + 61 * MIN);
    expect(suggestCalls((await mount(SOON_SCENARIO, { storage: first.storage, now: at61 })).calls)).toHaveLength(1);
  });

  it('AC-07: bản lưu cũ không có savedAt (trước bản sửa) thì bỏ qua và gọi lại', async () => {
    const first = await mount(SOON_SCENARIO);
    unmount?.();
    const saved = JSON.parse(first.storage.getItem(KEY)!) as Record<string, unknown>;
    delete saved.savedAt;
    first.storage.setItem(KEY, JSON.stringify(saved));
    expect(suggestCalls((await mount(SOON_SCENARIO, { storage: first.storage })).calls)).toHaveLength(1);
  });

  it('AC-07: kết quả "hồ sơ chưa xác nhận" cũng hết hạn sau 60 phút', async () => {
    const scenario = { ...SOON_SCENARIO, suggest: CONSENT_422 };
    const first = await mount(scenario);
    unmount?.();
    const at61 = new Date(NOW.getTime() + 61 * MIN);
    expect(suggestCalls((await mount(scenario, { storage: first.storage, now: at61 })).calls)).toHaveLength(2);
  });
});

describe('Hôm nay — không hiện lời máy chủ (C2, AC-12)', () => {
  const SERVER_MSG = 'Danh sách đã có giao dịch mua, không thể đổi phạm vi.';
  const INVITE = { invitationId: 'inv-9', groupId: 'g', groupName: 'Nhà bà ngoại', recipientId: 'acc-1', status: 'PENDING', expiresAt: '', version: 4 };

  it('AC-12: trả lời lời mời lỗi thì báo câu thường', async () => {
    const { host } = await mount({
      invitations: [INVITE],
      respond: () => jsonResponse({ code: 'SOMETHING', message: SERVER_MSG }, 422)
    });
    host.querySelector('.now')!.querySelectorAll('button').find((b) => b.textContent === 'Nhận lời')!.click();
    await flushAsync();
    await flushAsync();
    expect(text(host)).not.toContain(SERVER_MSG);
    expect(text(host.querySelector('.flash'))).toContain('Chưa trả lời được lời mời');
  });

  it('AC-12: gợi ý món lỗi (5xx) thì báo câu thường', async () => {
    const { host } = await mount({
      ...SOON_SCENARIO,
      suggest: () => jsonResponse({ code: 'AI_UNAVAILABLE', message: SERVER_MSG }, 503)
    });
    expect(text(host)).not.toContain(SERVER_MSG);
    expect(text(host.querySelector('.now'))).toContain('Chưa gợi ý được món.');
  });
});
