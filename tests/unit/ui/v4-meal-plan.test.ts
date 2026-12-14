import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type MealPlanCreateCommandDto,
  type MealPlanReplaceCommandDto,
  type MealPlanViewDto,
  type SuggestionViewDto
} from '../../../src/presentation/web/client/api-client.js';
import { mountUi11MealPlan, type Ui11Options } from '../../../src/presentation/web/client/ui-11-meal-plan.js';
import { PAST_DATE_TEXT, plainErrorText } from '../../../src/presentation/web/client/components.js';
import { mealErrorText, suggestErrorText } from '../../../src/presentation/web/client/meal-suggest.js';
import { closeOpenSheets, countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, makeEvent, type FakeEl, type InstalledDom } from './support/fake-dom.js';
import { cand, ing, view } from './support/meal-fixtures.js';

const TODAY = '2026-12-12'; // Thứ Bảy

const TITLES: Record<string, string> = {
  'rv-thit': 'Thịt kho trứng',
  'rv-canh': 'Canh bí đao',
  'rv-ga': 'Gà kho gừng',
  'cand-ca': 'Cá lóc kho tộ',
  'cand-dau': 'Đậu phụ sốt cà',
  'cand-thit': 'Thịt kho trứng'
};

function demoPlan(): MealPlanViewDto {
  return {
    planId: 'plan-w',
    scopeId: 'scope-fam',
    planType: 'WEEK',
    startDate: '2026-12-12',
    endDate: '2026-12-18',
    status: 'DRAFT',
    version: 3,
    isHidden: false,
    slots: [
      {
        mealDate: '2026-12-12',
        mealType: 'DINNER',
        dishes: [{ dishId: 'd1', title: 'Thịt kho trứng', recipeVersionId: 'rv-thit', candidateId: null, servings: '4.000000', usableForNew: true }]
      },
      {
        mealDate: '2026-12-14',
        mealType: 'LUNCH',
        dishes: [{ dishId: 'd2', title: 'Canh bí đao', recipeVersionId: 'rv-canh', candidateId: null, servings: '2.000000', usableForNew: true }]
      }
    ]
  };
}

function toView(planId: string, version: number, status: MealPlanViewDto['status'], input: MealPlanCreateCommandDto): MealPlanViewDto {
  let n = 0;
  return {
    planId,
    scopeId: 'scope-fam',
    planType: input.planType,
    startDate: input.startDate,
    endDate: input.endDate,
    status,
    version,
    isHidden: false,
    slots: input.slots.map((s) => ({
      mealDate: s.mealDate,
      mealType: s.mealType,
      dishes: s.dishes.map((d) => ({
        dishId: d.dishId ?? `new-${(n += 1)}`,
        title: TITLES[d.recipeVersionId ?? d.candidateId ?? ''] ?? 'Món',
        recipeVersionId: d.recipeVersionId ?? null,
        candidateId: d.candidateId ?? null,
        servings: d.servings,
        usableForNew: true
      }))
    }))
  };
}

interface FakeOptions {
  readonly plan?: MealPlanViewDto | null;
  readonly suggest?: (cookDate: string) => SuggestionViewDto | Error;
  readonly replaceError?: Error;
}

function makeApi(opts: FakeOptions = {}) {
  let plan: MealPlanViewDto | null = opts.plan === undefined ? demoPlan() : opts.plan;
  let replaceError = opts.replaceError;
  const api = {
    listMealPlans: vi.fn(async (_s: string, q: { startDate?: string; endDate?: string }) => {
      const hit = plan && !(plan.endDate < (q.startDate ?? '') || plan.startDate > (q.endDate ?? '9999'));
      const items = hit && plan
        ? [{ planId: plan.planId, scopeId: plan.scopeId, planType: plan.planType, startDate: plan.startDate, endDate: plan.endDate, status: plan.status, version: plan.version }]
        : [];
      return { items, page: 1, pageSize: 50, total: items.length, capturedAt: '' };
    }),
    getMealPlan: vi.fn(async (_s: string, _id: string) => {
      if (!plan) throw new ApiHttpError(404, { code: 'NOT_FOUND', message: 'x' });
      return plan;
    }),
    createMealPlan: vi.fn(async (_s: string, input: MealPlanCreateCommandDto) => {
      plan = toView('plan-new', 1, 'DRAFT', input);
      return plan;
    }),
    replaceMealPlan: vi.fn(async (_s: string, _id: string, input: MealPlanReplaceCommandDto) => {
      if (replaceError) {
        const e = replaceError;
        replaceError = undefined;
        throw e;
      }
      plan = toView(plan!.planId, plan!.version + 1, input.status, input);
      return plan;
    }),
    hideMealPlan: vi.fn(async (_s: string, _id: string, _v: number) => {
      plan = null;
    }),
    getPlanRequirements: vi.fn(async () => ({
      planId: 'plan-w',
      planVersion: 3,
      inventoryVersion: 5,
      asOf: '',
      businessDate: TODAY,
      warnings: [],
      lines: [
        { foodId: 'f-thit', needDate: '2026-12-12', standardUnitId: 'u-g', requiredQuantity: '300', allocatedQuantity: '0', missingQuantity: '300', proposedPurchaseQuantity: '300' },
        { foodId: 'f-thit', needDate: '2026-12-14', standardUnitId: 'u-g', requiredQuantity: '100', allocatedQuantity: '0', missingQuantity: '100', proposedPurchaseQuantity: '100' },
        { foodId: 'f-trung', needDate: '2026-12-12', standardUnitId: 'u-qua', requiredQuantity: '6', allocatedQuantity: '0', missingQuantity: '6', proposedPurchaseQuantity: '6' },
        { foodId: 'f-muoi', needDate: '2026-12-12', standardUnitId: 'u-g', requiredQuantity: '5', allocatedQuantity: '5', missingQuantity: '0', proposedPurchaseQuantity: '0' }
      ]
    })),
    suggestRecipes: vi.fn(async (_s: string, body: { cookDate?: string }) => {
      const r = opts.suggest ? opts.suggest(body.cookDate ?? '') : view(body.cookDate ?? '', [cand('Cá lóc kho tộ', 'cand-ca')]);
      if (r instanceof Error) throw r;
      return r;
    }),
    searchRecipes: vi.fn(async (_s: string, _q: unknown) => ({
      items: [
        {
          recipeId: 'r-ga',
          recipeVersionId: 'rv-ga',
          title: 'Gà kho gừng',
          baseServings: '4.000000',
          status: 'ACTIVE',
          sourceKind: 'CURATED',
          coverageRatio: null,
          canCookNow: null,
          ingredients: [ing('Gà', 'INSUFFICIENT')]
        }
      ],
      page: 1,
      pageSize: 50,
      total: 1,
      capturedAt: '',
      inventoryCheckStatus: 'COMPLETED',
      inventoryVersion: 5,
      warnings: []
    })),
    listRecipeCollection: vi.fn(async () => ({
      items: [{ recipeId: 'r-thit', recipeVersionId: 'rv-thit', title: 'Thịt kho trứng', status: 'ACTIVE', marked: true, version: 2 }],
      page: 1,
      pageSize: 50,
      total: 1,
      capturedAt: ''
    }))
  };
  return { api, client: api as unknown as ApiClient };
}

let dom: InstalledDom | null = null;
let dispose: (() => void) | null = null;
afterEach(() => {
  vi.useRealTimers();
  dispose?.();
  dispose = null;
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await flushAsync();
}

function button(root: FakeEl, text: string): FakeEl {
  const found = root.querySelectorAll('button').find((b) => b.textContent.trim() === text);
  if (!found) throw new Error(`Không thấy nút "${text}"`);
  return found;
}

function topSheet(): FakeEl {
  const sheets = dom!.document.body.querySelectorAll('.sheet');
  const top = sheets[sheets.length - 1];
  if (!top) throw new Error('Không có bảng trượt nào đang mở');
  return top;
}

function row(root: FakeEl, title: string, index = 0): FakeEl {
  const rows = root.querySelectorAll('.row').filter((r) => r.querySelector('.row__title')?.textContent === title);
  const found = rows[index];
  if (!found) throw new Error(`Không thấy dòng "${title}"`);
  return found;
}

function daySection(root: FakeEl, heading: string): FakeEl {
  const sec = root.querySelectorAll('section.day').find((s) => s.querySelector('h2')?.textContent === heading);
  if (!sec) throw new Error(`Không thấy ngày "${heading}"`);
  return sec;
}

async function mount(fake = makeApi(), extra: Partial<Ui11Options> = {}) {
  return mountAt('#/plans', fake, extra);
}

async function mountAt(hash: string, fake = makeApi(), extra: Partial<Ui11Options> = {}) {
  dom = installFakeDom(hash);
  window.history.replaceState({ dctlDepth: 3 }, '');
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  const shortage: string[] = [];
  dispose = mountUi11MealPlan({
    container: container as unknown as HTMLElement,
    api: fake.client,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình',
    isGroupScope: false,
    currentAccountId: 'acc-me',
    currentDisplayName: 'Minh Anh',
    today: TODAY,
    onOpenShortage: (id) => shortage.push(id),
    ...extra
  });
  await settle();
  return { container, shortage, ...fake };
}

describe('Bữa ăn → Thực đơn tuần (ui-11, UC-08, AC-10)', () => {
  it('AC-10: hiện thực đơn đang chứa hôm nay theo từng ngày; bữa trống có "+"; dòng tóm tắt thiếu; một nút chính "Chốt thực đơn tuần"', async () => {
    const { container, shortage } = await mount();
    expect(container.querySelector('h1')?.textContent).toBe('Bữa ăn');
    expect(container.querySelector('.seg a[aria-current="page"]')?.textContent).toBe('Thực đơn');
    const nav = container.querySelector('.weeknav')!;
    expect(nav.textContent).toContain('Tuần 12/12 – 18/12');
    expect(nav.textContent).toContain('Nháp, 6 bữa tối còn trống');
    expect(container.querySelectorAll('section.day h2').map((h) => h.textContent)).toEqual([
      'Thứ Bảy, 12/12',
      'Chủ nhật, 13/12',
      'Thứ Hai, 14/12',
      'Thứ Ba, 15/12',
      'Thứ Tư, 16/12',
      'Thứ Năm, 17/12',
      'Thứ Sáu, 18/12'
    ]);
    const sat = daySection(container, 'Thứ Bảy, 12/12');
    expect(sat.textContent).toContain('Bữa tối, 4 người');
    expect(sat.querySelectorAll('.row__title').map((t) => t.textContent)).toEqual(['Thịt kho trứng', 'Thêm món']);
    const mon = daySection(container, 'Thứ Hai, 14/12');
    expect(mon.textContent).toContain('Bữa trưa, 2 người');
    expect(mon.querySelectorAll('.row__title').map((t) => t.textContent)).toEqual(['Canh bí đao', 'Thêm món cho bữa tối']);

    row(container, 'Thiếu 2 nguyên liệu cho tuần này').click();
    expect(shortage).toEqual(['plan-w']);
    expect(button(container, 'Gợi ý món cho 6 bữa trống')).toBeTruthy();
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(1);
    expect(button(container, 'Chốt thực đơn tuần').className).toContain('btn--primary');
    expect(container.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}|plan-w|rv-|DRAFT|CONFIRMED/);
  });

  it('AC-10: "+" mở bảng chọn món 3 mục; Gợi ý gọi đúng ngày của ô; chạm món rồi lưu thì thêm vào bữa tối ngày đó', async () => {
    const { container, api } = await mount();
    row(daySection(container, 'Thứ Ba, 15/12'), 'Thêm món cho bữa tối').click();
    await settle();
    const picker = topSheet();
    expect(picker.textContent).toContain('Thứ Ba, 15/12, bữa tối.');
    expect(picker.querySelectorAll('.seg button').map((b) => b.textContent)).toEqual(['Gợi ý', 'Công thức', 'Yêu thích']);
    expect(api.suggestRecipes.mock.calls[0]![1]).toMatchObject({ cookDate: '2026-12-15', dinerIds: ['acc-me'] });
    expect(picker.querySelector('.safety')).not.toBeNull();
    row(picker, 'Cá lóc kho tộ').click();
    await settle();
    const dish = topSheet();
    expect(dish.querySelector('h2')?.textContent).toBe('Cá lóc kho tộ');
    button(dish, 'Lưu').click();
    await settle();
    const body = api.replaceMealPlan.mock.calls[0]![2];
    expect(body).toMatchObject({ status: 'DRAFT', expectedVersion: 3, planType: 'WEEK', startDate: '2026-12-12', endDate: '2026-12-18' });
    expect(body.slots).toContainEqual({
      mealDate: '2026-12-15',
      mealType: 'DINNER',
      dishes: [{ candidateId: 'cand-ca', servings: '1' }]
    });
    expect(body.slots[0]).toEqual({
      mealDate: '2026-12-12',
      mealType: 'DINNER',
      dishes: [{ dishId: 'd1', recipeVersionId: 'rv-thit', candidateId: null, servings: '4.000000' }]
    });
    expect(container.querySelector('.flash')?.textContent).toContain('Đã thêm món vào thực đơn.');
    expect(daySection(container, 'Thứ Ba, 15/12').textContent).toContain('Cá lóc kho tộ');
  });

  it('AC-10: mục Công thức tìm theo ngày nấu; sửa khẩu phần trước khi lưu; mục Yêu thích có món đã thích', async () => {
    const { container, api } = await mount();
    row(daySection(container, 'Thứ Tư, 16/12'), 'Thêm món cho bữa tối').click();
    await settle();
    button(topSheet().querySelector('.seg')!, 'Công thức').click();
    await settle();
    expect(api.searchRecipes.mock.calls[0]![1]).toMatchObject({ cookDate: '2026-12-16' });
    expect(topSheet().textContent).toContain('Thiếu 1');
    row(topSheet(), 'Gà kho gừng').click();
    await settle();
    const dish = topSheet();
    const qty = dish.querySelectorAll('input').find((i) => i.getAttribute('type') === 'text')!;
    expect(qty.value).toBe('4');
    qty.value = '3';
    qty.dispatchEvent(makeEvent('input', qty));
    button(dish, 'Lưu').click();
    await settle();
    expect(api.replaceMealPlan.mock.calls[0]![2].slots).toContainEqual({
      mealDate: '2026-12-16',
      mealType: 'DINNER',
      dishes: [{ recipeVersionId: 'rv-ga', servings: '3' }]
    });

    row(daySection(container, 'Thứ Năm, 17/12'), 'Thêm món cho bữa tối').click();
    await settle();
    button(topSheet().querySelector('.seg')!, 'Yêu thích').click();
    await settle();
    expect(topSheet().querySelectorAll('.row__title').map((t) => t.textContent)).toContain('Thịt kho trứng');
  });

  it('F1-01: thêm 2 món từ thư viện vào hai ngày; lần lưu sau giữ cả hai, mọi ngày món nằm trong kỳ thực đơn', async () => {
    const { container, api } = await mount();
    for (const day of ['Thứ Ba, 15/12', 'Thứ Tư, 16/12']) {
      row(daySection(container, day), 'Thêm món cho bữa tối').click();
      await settle();
      button(topSheet().querySelector('.seg')!, 'Công thức').click();
      await settle();
      row(topSheet(), 'Gà kho gừng').click();
      button(topSheet(), 'Lưu').click();
      await settle();
    }
    const last = api.replaceMealPlan.mock.calls.at(-1)![2];
    const added = last.slots.filter((s) => s.dishes.some((d) => d.recipeVersionId === 'rv-ga'));
    expect(added.map((s) => s.mealDate)).toEqual(['2026-12-15', '2026-12-16']);
    expect(last.slots.every((s) => s.mealDate >= last.startDate && s.mealDate <= last.endDate)).toBe(true);
  });

  it('AC-10: chạm món đã có để sửa khẩu phần hoặc bỏ khỏi bữa; bỏ món cuối cùng thì ẩn thực đơn', async () => {
    const plan = demoPlan();
    const single: MealPlanViewDto = { ...plan, slots: [plan.slots[0]!] };
    const { container, api } = await mount(makeApi({ plan: single }));
    row(container, 'Thịt kho trứng').click();
    const sheet = topSheet();
    expect(sheet.textContent).toContain('Thứ Bảy, 12/12, bữa tối');
    const qty = sheet.querySelector('input')!;
    qty.value = '6';
    qty.dispatchEvent(makeEvent('input', qty));
    button(sheet, 'Lưu').click();
    await settle();
    expect(api.replaceMealPlan.mock.calls[0]![2].slots).toEqual([
      { mealDate: '2026-12-12', mealType: 'DINNER', dishes: [{ dishId: 'd1', recipeVersionId: 'rv-thit', candidateId: null, servings: '6' }] }
    ]);
    expect(container.querySelector('.flash')?.textContent).toContain('Đã lưu khẩu phần.');

    row(container, 'Thịt kho trứng').click();
    button(topSheet(), 'Bỏ khỏi bữa').click();
    await settle();
    // Món cuối cùng: hỏi lại trước khi xoá thực đơn; "Giữ lại" thì không gọi gì.
    expect(topSheet().querySelector('h2')?.textContent).toBe('Bỏ món cuối cùng?');
    button(topSheet(), 'Giữ lại').click();
    expect(api.hideMealPlan).not.toHaveBeenCalled();
    row(container, 'Thịt kho trứng').click();
    button(topSheet(), 'Bỏ khỏi bữa').click();
    button(topSheet(), 'Bỏ món và xoá thực đơn').click();
    await settle();
    expect(api.hideMealPlan).toHaveBeenCalledWith('scope-fam', 'plan-w', 4);
    expect(container.querySelector('.flash')?.textContent).toContain('Đã bỏ món khỏi bữa.');
    expect(container.querySelector('.weeknav')?.textContent).toContain('Chưa có thực đơn');
  });

  it('AC-10: "Chốt thực đơn tuần" chuyển Nháp sang Đã chốt, vẫn sửa được', async () => {
    const { container, api } = await mount();
    button(container, 'Chốt thực đơn tuần').click();
    await settle();
    expect(api.replaceMealPlan.mock.calls[0]![2]).toMatchObject({ status: 'CONFIRMED', expectedVersion: 3 });
    expect(container.querySelector('.flash')?.textContent).toContain('Đã chốt thực đơn tuần 12/12 – 18/12. Vẫn sửa được.');
    expect(container.querySelector('.weeknav')?.textContent).toContain('Đã chốt');
    expect(container.querySelectorAll('button').some((b) => b.textContent === 'Chốt thực đơn tuần')).toBe(false);
  });

  it('AC-10: chưa có thực đơn thì hiện tuần thứ Hai → Chủ nhật; thêm món đầu tiên tạo thực đơn tuần', async () => {
    const { container, api } = await mount(makeApi({ plan: null }));
    expect(container.querySelector('.weeknav')?.textContent).toContain('Tuần 07/12 – 13/12');
    expect(container.querySelectorAll('button').some((b) => b.textContent === 'Chốt thực đơn tuần')).toBe(false);
    row(daySection(container, 'Chủ nhật, 13/12'), 'Thêm món cho bữa tối').click();
    await settle();
    row(topSheet(), 'Cá lóc kho tộ').click();
    button(topSheet(), 'Lưu').click();
    await settle();
    expect(api.createMealPlan.mock.calls[0]![1]).toEqual({
      planType: 'WEEK',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      slots: [{ mealDate: '2026-12-13', mealType: 'DINNER', dishes: [{ candidateId: 'cand-ca', servings: '1' }] }]
    });
  });

  it('AC-10: tuần trước / tuần sau đổi tuần đang xem', async () => {
    const { container, api } = await mount();
    container.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === 'Tuần sau')!.click();
    await settle();
    expect(api.listMealPlans.mock.calls.at(-1)![1]).toMatchObject({ startDate: '2026-12-14', endDate: '2026-12-20' });
    container.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === 'Tuần trước')!.click();
    await settle();
    expect(container.querySelector('.weeknav')?.textContent).toContain('Tuần 12/12 – 18/12');
  });

  it('AC-10: bỏ một món khi thực đơn còn món khác thì không hỏi, tìm món theo id', async () => {
    const { container, api } = await mount();
    row(container, 'Canh bí đao').click();
    button(topSheet(), 'Bỏ khỏi bữa').click();
    await settle();
    expect(api.hideMealPlan).not.toHaveBeenCalled();
    expect(api.replaceMealPlan.mock.calls[0]![2].slots).toEqual([
      { mealDate: '2026-12-12', mealType: 'DINNER', dishes: [{ dishId: 'd1', recipeVersionId: 'rv-thit', candidateId: null, servings: '4.000000' }] }
    ]);
  });

  it('AC-10: đang lưu dở mà bấm thêm thì báo đợi, không bỏ im lặng', async () => {
    const fake = makeApi();
    let release: (() => void) | null = null;
    const original = fake.api.replaceMealPlan.getMockImplementation()!;
    fake.api.replaceMealPlan.mockImplementationOnce(async (...args) => {
      await new Promise<void>((r) => (release = r));
      return original(...args);
    });
    const { container, api } = await mount(fake);
    button(container, 'Chốt thực đơn tuần').click();
    await settle();
    button(container, 'Chốt thực đơn tuần').click();
    await settle();
    expect(container.querySelector('.flash')?.textContent).toContain('Đang lưu thay đổi trước. Đợi một chút rồi làm lại.');
    release!();
    await settle();
    expect(api.replaceMealPlan).toHaveBeenCalledTimes(1);
  });

  it('AC-10: tạo thực đơn mà mất phản hồi thì tải lại để thấy thực đơn vừa tạo trước khi cho làm lại', async () => {
    const fake = makeApi({ plan: null });
    const original = fake.api.createMealPlan.getMockImplementation()!;
    fake.api.createMealPlan.mockImplementationOnce(async (...args) => {
      await original(...args); // máy chủ đã tạo nhưng phản hồi bị mất
      throw new ApiNetworkError('mất mạng');
    });
    const { container, api } = await mount(fake);
    row(daySection(container, 'Chủ nhật, 13/12'), 'Thêm món cho bữa tối').click();
    await settle();
    row(topSheet(), 'Cá lóc kho tộ').click();
    button(topSheet(), 'Lưu').click();
    await settle();
    expect(api.listMealPlans.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).toContain('Chưa nhận được trả lời nên chưa rõ đã lưu chưa.');
    expect(daySection(container, 'Chủ nhật, 13/12').textContent).toContain('Cá lóc kho tộ');
  });

  it('AC-10: máy khác vừa sửa thực đơn (409) thì tải lại và báo', async () => {
    const fake = makeApi({ replaceError: new ApiHttpError(409, { code: 'VERSION_CONFLICT', message: 'x' }) });
    const { container, api } = await mount(fake);
    button(container, 'Chốt thực đơn tuần').click();
    await settle();
    expect(api.getMealPlan.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(container.textContent).toContain('Thực đơn vừa được sửa ở máy khác. App đã tải lại, bạn làm lại nhé.');
  });

  it('UC-11: món gợi ý mang sang (prefill) mở bảng thêm món đúng ngày rồi lưu; món sẵn có vẫn còn; địa chỉ bỏ tham số món', async () => {
    const { api } = await mountAt('#/plans?date=2026-12-13&candidateId=cand-dau&title=x&servings=2', makeApi(), {
      initialDate: '2026-12-13',
      prefillDish: { candidateId: 'cand-dau', title: 'Đậu phụ sốt cà', servings: '2' }
    });
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Đậu phụ sốt cà');
    expect(sheet.textContent).toContain('Chủ nhật, 13/12');
    button(sheet, 'Lưu').click();
    await settle();
    expect(api.replaceMealPlan.mock.calls[0]![2].slots).toContainEqual({
      mealDate: '2026-12-13',
      mealType: 'DINNER',
      dishes: [{ candidateId: 'cand-dau', servings: '2' }]
    });
    const slots = api.replaceMealPlan.mock.calls[0]![2].slots;
    expect(slots).toContainEqual({
      mealDate: '2026-12-12',
      mealType: 'DINNER',
      dishes: [{ dishId: 'd1', recipeVersionId: 'rv-thit', candidateId: null, servings: '4.000000' }]
    });
    expect(slots).toContainEqual({
      mealDate: '2026-12-14',
      mealType: 'LUNCH',
      dishes: [{ dishId: 'd2', recipeVersionId: 'rv-canh', candidateId: null, servings: '2.000000' }]
    });
    expect(window.location.hash).toBe('#/plans?date=2026-12-13');
    expect((window.history.state as Record<string, unknown>)['dctlDepth']).toBe(3);
  });
});

describe('Gợi ý cả tuần trên màn Thực đơn (A3, AC-07b)', () => {
  const weekSuggest = (cookDate: string): SuggestionViewDto | Error => {
    if (cookDate === '2026-12-13') return view(cookDate, [cand('Cá lóc kho tộ', 'cand-ca', [ing('Cá lóc', 'ENOUGH')])]);
    if (cookDate === '2026-12-14') {
      return view(cookDate, [cand('Thịt kho trứng', 'cand-thit'), cand('Đậu phụ sốt cà', 'cand-dau', [ing('Gừng', 'INSUFFICIENT')])]);
    }
    if (cookDate === '2026-12-15') return view(cookDate, []);
    return new ApiHttpError(429, { code: 'RATE_LIMITED', message: 'x' }, 30);
  };

  it('AC-07b: gợi ý lần lượt từng ngày trống, bỏ món trùng, dừng khi 429; xem lại rồi nhận từng món', async () => {
    const { container, api } = await mount(makeApi({ suggest: weekSuggest }));
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await settle();
    expect(api.suggestRecipes.mock.calls.map((c) => (c[1] as { cookDate: string }).cookDate)).toEqual([
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16'
    ]);
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Gợi ý cả tuần');
    expect(sheet.textContent).toContain('Có món cho 2 bữa tối. Bỏ tích món nào không muốn nhận.');
    expect(sheet.querySelector('.safety')).not.toBeNull();
    expect(sheet.textContent).toContain('Chủ nhật, 13/12. Dùng đồ trong tủ');
    expect(sheet.textContent).toContain('Thứ Hai, 14/12. Cần mua gừng');
    expect(sheet.textContent).toContain('Không có món hợp dị ứng của người ăn với đồ trong tủ. Để trống.');
    expect(sheet.textContent).toContain('Dừng ở ngày 5/7 vì máy chủ đang bận. Món đã gợi ý vẫn giữ. Thử lại sau 30 giây.');
    expect(sheet.textContent).not.toContain('Thịt kho trứng');

    const ticks = sheet.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'checkbox');
    expect(ticks.map((t) => t.checked)).toEqual([true, true]);
    ticks[1]!.click();
    button(sheet, 'Nhận 1 món đã chọn').click();
    await settle();
    const slots = api.replaceMealPlan.mock.calls[0]![2].slots;
    expect(slots).toContainEqual({ mealDate: '2026-12-13', mealType: 'DINNER', dishes: [{ candidateId: 'cand-ca', servings: '1' }] });
    expect(slots.some((s) => s.mealDate === '2026-12-14' && s.mealType === 'DINNER')).toBe(false);
    expect(container.querySelector('.flash')?.textContent).toContain('Đã thêm 1 món gợi ý vào thực đơn.');
  });

  it('AC-07b: "Thử lại ngày còn lại" chờ hết thời gian máy chủ yêu cầu, chỉ hỏi các ngày chưa hỏi; "Nhận tất cả" nhận mọi món', async () => {
    const { container, api } = await mount(makeApi({ suggest: weekSuggest }));
    vi.useFakeTimers();
    const tick = async (ms = 0): Promise<void> => {
      for (let i = 0; i < 8; i += 1) await vi.advanceTimersByTimeAsync(ms && i === 0 ? ms : 0);
    };
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await tick();
    const waitBtn = button(topSheet(), 'Thử lại sau 30 giây');
    expect(waitBtn.disabled).toBe(true);
    await tick(29_000);
    expect(waitBtn.disabled).toBe(true);
    await tick(1_000);
    expect(waitBtn.disabled).toBe(false);
    button(topSheet(), 'Thử lại ngày còn lại').click();
    await tick();
    vi.useRealTimers();
    await settle();
    expect(api.suggestRecipes.mock.calls.slice(4).map((c) => (c[1] as { cookDate: string }).cookDate)).toEqual(['2026-12-16']);
    button(topSheet(), 'Nhận tất cả').click();
    await settle();
    const slots = api.replaceMealPlan.mock.calls[0]![2].slots;
    expect(slots.filter((s) => s.mealType === 'DINNER').map((s) => s.mealDate)).toEqual(['2026-12-12', '2026-12-13', '2026-12-14']);
    expect(container.querySelector('.flash')?.textContent).toContain('Đã thêm 2 món gợi ý vào thực đơn.');
  });

  it('AC-07b: đang chạy hiện tiến độ "ngày k trên 7"; bấm dừng thì xem kết quả đang có', async () => {
    let release: (() => void) | null = null;
    const fake = makeApi();
    fake.api.suggestRecipes.mockImplementation(async (_s: string, body: { cookDate?: string }) => {
      if (body.cookDate === '2026-12-14') await new Promise<void>((r) => (release = r));
      return view(body.cookDate ?? '', [cand(`Món ${body.cookDate}`, `cand-${body.cookDate}`)]);
    });
    const { container, api } = await mount(fake);
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await settle();
    const sheet = topSheet();
    const bar = sheet.querySelector('progress')!;
    expect(bar.getAttribute('aria-label')).toBe('Đang gợi ý ngày 3 trên 7');
    expect(sheet.textContent).toContain('Đang gợi ý ngày 3/7');
    expect(sheet.textContent).toContain('Đã có món, bỏ qua');
    button(sheet, 'Dừng và xem kết quả').click();
    release!();
    await settle();
    expect(api.suggestRecipes).toHaveBeenCalledTimes(2);
    expect(topSheet().textContent).toContain('Có món cho 2 bữa tối.');
  });

  it('AC-07, AC-07b: món lấy từ thư viện (dự phòng) có nhãn "Chế độ dự phòng" ở màn tiến độ và màn xem lại', async () => {
    let release: (() => void) | null = null;
    const fake = makeApi();
    fake.api.suggestRecipes.mockImplementation(async (_s: string, body: { cookDate?: string }) => {
      if (body.cookDate === '2026-12-14') await new Promise<void>((r) => (release = r));
      return view(body.cookDate ?? '', [cand(`Món ${body.cookDate}`, `cand-${body.cookDate}`)], { usedFallback: true, sourceKind: 'FALLBACK' });
    });
    const { container } = await mount(fake);
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await settle();
    expect(topSheet().querySelectorAll('.fallback').map((f) => f.textContent)).toEqual(['Chế độ dự phòng']);
    release!();
    await settle();
    const review = topSheet();
    expect(review.textContent).toContain('Có món cho 6 bữa tối.');
    expect(review.querySelectorAll('.checkrow .fallback')).toHaveLength(6);
  });

  /** Nhóm có Minh Anh và Lan; bỏ tích Lan trong bảng "Ai sẽ ăn?" rồi gợi ý lại. */
  function withMembers(fake: ReturnType<typeof makeApi>): void {
    (fake.api as unknown as Record<string, unknown>)['listGroupMembers'] = vi.fn(async () => ({
      items: [
        { accountId: 'acc-me', displayName: 'Minh Anh', membershipStatus: 'ACTIVE' },
        { accountId: 'acc-lan', displayName: 'Lan', membershipStatus: 'ACTIVE' }
      ],
      page: 1,
      pageSize: 100,
      total: 2,
      capturedAt: ''
    }));
  }

  async function chooseOnlyMe(): Promise<void> {
    topSheet().querySelectorAll('button').find((b) => b.textContent === 'Đổi người ăn')!.click();
    await settle();
    const lan = topSheet().querySelectorAll('input').find((i) => i.getAttribute('value') === 'acc-lan')!;
    lan.click();
    button(topSheet(), 'Gợi ý lại').click();
    await settle();
  }

  const callsOf = (api: ReturnType<typeof makeApi>['api']) =>
    api.suggestRecipes.mock.calls.map((c) => c[1] as { cookDate: string; dinerIds: string[] });

  it('AC-07, AC-07b: "Đổi người ăn" ở màn xem lại chạy lại mọi ngày chưa nhận với người ăn mới', async () => {
    const fake = makeApi({ suggest: (d) => view(d, [cand(`Món ${d}`, `cand-${d}`)]) });
    withMembers(fake);
    const { container, api } = await mount(fake, { isGroupScope: true });
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await settle();
    expect(callsOf(api).map((c) => c.dinerIds)).toEqual(Array(6).fill(['acc-me', 'acc-lan']));
    await chooseOnlyMe();
    const after = callsOf(api).slice(6);
    expect(after.map((c) => c.cookDate)).toEqual(['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
    expect(after.every((c) => c.dinerIds.length === 1 && c.dinerIds[0] === 'acc-me')).toBe(true);
    expect(topSheet().textContent).toContain('Cho Minh Anh.');
    expect(topSheet().textContent).toContain('Có món cho 6 bữa tối.');
  });

  it('AC-07, AC-07b: đổi người ăn khi đang chạy thì dừng rồi chạy lại từ đầu với người ăn mới (restart)', async () => {
    let release: (() => void) | null = null;
    const fake = makeApi();
    withMembers(fake);
    fake.api.suggestRecipes.mockImplementation(async (_s: string, body: { cookDate?: string; dinerIds?: string[] }) => {
      if (body.cookDate === '2026-12-14' && body.dinerIds?.length === 2) await new Promise<void>((r) => (release = r));
      return view(body.cookDate ?? '', [cand(`Món ${body.cookDate}`, `cand-${body.cookDate}`)]);
    });
    const { container, api } = await mount(fake, { isGroupScope: true });
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await settle();
    expect(topSheet().textContent).toContain('Đang gợi ý ngày 3/7');
    await chooseOnlyMe();
    release!();
    await settle();
    const calls = callsOf(api);
    expect(calls.slice(0, 2).map((c) => c.dinerIds)).toEqual([['acc-me', 'acc-lan'], ['acc-me', 'acc-lan']]);
    const rerun = calls.slice(2);
    expect(rerun.map((c) => c.cookDate)).toEqual(['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
    expect(rerun.every((c) => c.dinerIds.length === 1 && c.dinerIds[0] === 'acc-me')).toBe(true);
    expect(topSheet().textContent).toContain('Có món cho 6 bữa tối.');
  });

  it('AC-07b: đang chờ sau 429 mà đổi người ăn thì chỉ đặt lại các ngày, không gọi ngay; nút Thử lại vẫn khoá', async () => {
    const fake = makeApi({ suggest: weekSuggest });
    withMembers(fake);
    const { container, api } = await mount(fake, { isGroupScope: true });
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await settle();
    expect(api.suggestRecipes).toHaveBeenCalledTimes(4);
    await chooseOnlyMe();
    expect(api.suggestRecipes).toHaveBeenCalledTimes(4);
    const sheet = topSheet();
    expect(sheet.textContent).toContain('Chưa có món nào để nhận.');
    expect(sheet.textContent).toContain('Cho Minh Anh.');
    const retry = sheet.querySelectorAll('button').find((b) => b.textContent.startsWith('Thử lại sau'))!;
    expect(retry.disabled).toBe(true);
  });

  it('AC-07b: 422 khi đã lùi về bản thân thì dừng như 429, giữ món đã có, báo đổi người ăn', async () => {
    const fake = makeApi({
      suggest: (d) =>
        d === '2026-12-13'
          ? view(d, [cand('Cá lóc kho tộ', 'cand-ca')])
          : new ApiHttpError(422, { code: 'DINER_CONSTRAINTS_UNAVAILABLE', message: 'x' })
    });
    const { container, api } = await mount(fake);
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await settle();
    expect(api.suggestRecipes).toHaveBeenCalledTimes(2);
    const sheet = topSheet();
    expect(sheet.textContent).toContain('Có món cho 1 bữa tối.');
    expect(sheet.textContent).toContain('Dừng ở ngày 3/7 vì chưa gợi ý an toàn được cho người ăn đã chọn.');
    expect(sheet.textContent).not.toContain('nhóm');
  });

  it('AC-07b: ngày lỗi (không phải 429) được hỏi lại khi bấm "Thử lại ngày còn lại"', async () => {
    let failOnce = true;
    const fake = makeApi({
      suggest: (d) => {
        if (d === '2026-12-15' && failOnce) {
          failOnce = false;
          return new ApiHttpError(503, { code: 'X', message: 'x' });
        }
        return view(d, [cand(`Món ${d}`, `cand-${d}`)]);
      }
    });
    const { container, api } = await mount(fake);
    button(container, 'Gợi ý món cho 6 bữa trống').click();
    await settle();
    expect(topSheet().textContent).toContain('Chưa gợi ý được món. Máy chủ đang bận, thử lại sau ít phút.');
    button(topSheet(), 'Thử lại ngày còn lại').click();
    await settle();
    expect(api.suggestRecipes.mock.calls.slice(6).map((c) => (c[1] as { cookDate: string }).cookDate)).toEqual(['2026-12-15']);
    expect(topSheet().textContent).toContain('Có món cho 6 bữa tối.');
  });
});

describe('Bảng chọn món (A2)', () => {
  it('AC-10: đổi qua lại giữa các mục không gọi gợi ý lại', async () => {
    const { container, api } = await mount();
    row(daySection(container, 'Thứ Ba, 15/12'), 'Thêm món cho bữa tối').click();
    await settle();
    button(topSheet().querySelector('.seg')!, 'Công thức').click();
    await settle();
    button(topSheet().querySelector('.seg')!, 'Gợi ý').click();
    await settle();
    expect(api.suggestRecipes).toHaveBeenCalledTimes(1);
    expect(topSheet().querySelectorAll('.row__title').map((t) => t.textContent)).toContain('Cá lóc kho tộ');
  });
});

describe('Thực đơn — sửa lỗi smoke app thật (pha 5)', () => {
  it('AC-07: tab Công thức liệt kê cả thư viện, không gửi useInventory (tủ gần trống vẫn có món)', async () => {
    const { container, api } = await mount();
    row(daySection(container, 'Thứ Tư, 16/12'), 'Thêm món cho bữa tối').click();
    await settle();
    button(topSheet().querySelector('.seg')!, 'Công thức').click();
    await settle();
    const query = api.searchRecipes.mock.calls[0]![1] as Record<string, unknown>;
    expect(query.useInventory).toBeUndefined();
    expect(query.cookDate).toBe('2026-12-16');
    expect(topSheet().querySelectorAll('.row__title').map((t) => t.textContent)).toContain('Gà kho gừng');
  });

  it('AC-07, AC-12: ngày đã qua (giờ VN) không có "Thêm món"; ô gợi ý cả tuần chỉ đếm ngày từ hôm nay', async () => {
    const plan = demoPlan();
    const week: MealPlanViewDto = { ...plan, startDate: '2026-12-07', endDate: '2026-12-13', slots: [] };
    const { container } = await mount(makeApi({ plan: week }));
    const past = daySection(container, 'Thứ Năm, 10/12');
    expect(past.textContent).not.toContain('Thêm món');
    expect(past.textContent).toContain('Ngày đã qua.');
    expect(daySection(container, 'Thứ Bảy, 12/12').textContent).toContain('Thêm món cho bữa tối');
    expect(daySection(container, 'Chủ nhật, 13/12').textContent).toContain('Thêm món cho bữa tối');
    expect(button(container, 'Gợi ý món cho 2 bữa trống')).toBeTruthy();
  });

  it('AC-12: 422 PAST_COOK_DATE báo "Ngày này đã qua", không phải "Máy chủ đang bận"', () => {
    const err = new ApiHttpError(422, { code: 'PAST_COOK_DATE', message: 'cookDate must not be in the past' });
    expect(plainErrorText(err, 'x')).toBe(PAST_DATE_TEXT);
    expect(mealErrorText(err, 'Chưa lưu được thực đơn.')).toBe('Ngày này đã qua, chọn hôm nay hoặc ngày tới.');
    expect(suggestErrorText(err, false)).toBe('Ngày này đã qua, chọn hôm nay hoặc ngày tới.');
  });

  it('AC-12: gợi ý ở bảng chọn món gặp PAST_COOK_DATE thì hiện câu ngày đã qua', async () => {
    const fake = makeApi({ suggest: () => new ApiHttpError(422, { code: 'PAST_COOK_DATE', message: 'x' }) });
    const { container } = await mount(fake);
    row(daySection(container, 'Thứ Ba, 15/12'), 'Thêm món cho bữa tối').click();
    await settle();
    expect(topSheet().querySelector('.errbox')?.textContent).toBe(PAST_DATE_TEXT);
  });

  it('AC-16, AC-06: ≥ 1024px chạm món mở khung chi tiết bên phải; một nút đặc "Lưu", "Bỏ khỏi bữa" là nút chữ đỏ', async () => {
    dom = installFakeDom('#/plans');
    dom.setMedia((q) => q === '(min-width: 1024px)');
    const app = dom.document.createElement('div');
    app.className = 'app';
    dom.root.appendChild(app);
    const container = dom.document.createElement('div');
    app.appendChild(container);
    const fake = makeApi();
    dispose = mountUi11MealPlan({
      container: container as unknown as HTMLElement,
      api: fake.client,
      scopeId: 'scope-fam',
      scopeLabel: 'Gia đình',
      isGroupScope: false,
      currentAccountId: 'acc-me',
      currentDisplayName: 'Minh Anh',
      today: TODAY,
      onOpenShortage: () => undefined
    });
    await settle();
    row(container, 'Thịt kho trứng').click();
    const pane = dom.document.body.querySelector('.sheet--pane');
    expect(pane).not.toBeNull();
    expect(pane!.getAttribute('role')).toBe('complementary');
    expect(dom.document.body.querySelector('[aria-modal="true"]')).toBeNull();
    expect(countPrimaryButtons(pane as unknown as ParentNode)).toBe(1);
    const remove = button(pane!, 'Bỏ khỏi bữa');
    expect(remove.className).toContain('btn--text');
    expect(remove.className).toContain('btn--danger-text');
    expect(remove.className).not.toMatch(/btn--danger(\s|$)/);
  });
});
