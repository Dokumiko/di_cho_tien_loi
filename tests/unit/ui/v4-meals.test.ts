import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiHttpError,
  type ApiClient,
  type SuggestedCandidateViewDto,
  type SuggestionViewDto
} from '../../../src/presentation/web/client/api-client.js';
import {
  candidateCoverageText,
  createDinerSuggester,
  initialWeekStates,
  mondayOf,
  recipeCoverageText,
  runWeekSuggest,
  suggestErrorText,
  weekDates,
  type WeekDayState
} from '../../../src/presentation/web/client/meal-suggest.js';
import { closeOpenSheets } from '../../../src/presentation/web/client/ui-kit.js';
import { installFakeDom, type InstalledDom } from './support/fake-dom.js';
import { cand, ing, view } from './support/meal-fixtures.js';

function tooMany(retryAfterSec: number): ApiHttpError {
  return new ApiHttpError(429, { code: 'RATE_LIMITED', message: 'Quá nhiều yêu cầu.' }, retryAfterSec);
}

const WEEK = weekDates('2026-12-14');

// ---------------------------------------------------------------------------
// Ngày trong tuần
// ---------------------------------------------------------------------------

describe('Thực đơn tuần — ngày (UC-08, L2)', () => {
  it('AC-10: tuần bắt đầu thứ Hai, đủ 7 ngày liên tiếp', () => {
    expect(mondayOf('2026-12-12')).toBe('2026-12-07');
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
    expect(mondayOf('2026-12-20')).toBe('2026-12-14');
    expect(WEEK).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
      '2026-12-19',
      '2026-12-20'
    ]);
  });
});

// ---------------------------------------------------------------------------
// A3 "Gợi ý cả tuần"
// ---------------------------------------------------------------------------

describe('A3 Gợi ý cả tuần (AC-07b)', () => {
  const filled = new Set(['2026-12-14', '2026-12-15', '2026-12-18']);
  const start = (): WeekDayState[] => initialWeekStates(WEEK.map((date) => ({ date, filled: filled.has(date) })));

  it('AC-07b: mỗi ngày trống gọi đúng một lần, lần lượt, cookDate = ngày đó; ngày đã có món bỏ qua', async () => {
    const calls: string[] = [];
    let inFlight = 0;
    const suggest = vi.fn(async (cookDate: string) => {
      inFlight += 1;
      expect(inFlight).toBe(1);
      calls.push(cookDate);
      await Promise.resolve();
      inFlight -= 1;
      return view(cookDate, [cand(`Món ${cookDate}`)]);
    });
    const result = await runWeekSuggest({ states: start(), takenTitles: [], suggest });
    expect(calls).toEqual(['2026-12-16', '2026-12-17', '2026-12-19', '2026-12-20']);
    expect(result.days.map((d) => d.status)).toEqual(['skipped', 'skipped', 'picked', 'picked', 'skipped', 'picked', 'picked']);
    expect(result.stopped).toBeNull();
  });

  it('AC-07b: hiện tiến độ "ngày k trên 7" theo vị trí ngày trong tuần', async () => {
    const progress: number[] = [];
    await runWeekSuggest({
      states: start(),
      takenTitles: [],
      suggest: async (d) => view(d, [cand(`Món ${d}`)]),
      onProgress: (_days, k) => progress.push(k)
    });
    expect(progress).toEqual([3, 4, 6, 7]);
  });

  it('AC-07b: bỏ món trùng tên (không phân biệt dấu, hoa thường) với món đã có và món đã chọn trong tuần', async () => {
    const byDay: Record<string, SuggestedCandidateViewDto[]> = {
      '2026-12-16': [cand('Thịt kho trứng'), cand('Cá lóc kho tộ')],
      '2026-12-17': [cand('CÁ LÓC KHO TỘ'), cand('Đậu phụ sốt cà chua')],
      '2026-12-19': [cand('ca loc kho to'), cand('dau phu sot ca chua')],
      '2026-12-20': [cand('Gà kho gừng')]
    };
    const result = await runWeekSuggest({
      states: start(),
      takenTitles: ['Thịt kho trứng', 'Cá thu sốt cà chua'],
      suggest: async (d) => view(d, byDay[d] ?? [])
    });
    const picked = result.days.flatMap((d) => (d.status === 'picked' ? [d.candidate.title] : []));
    expect(picked).toEqual(['Cá lóc kho tộ', 'Đậu phụ sốt cà chua', 'Gà kho gừng']);
    const sat = result.days[5]!;
    expect(sat.status).toBe('none');
    if (sat.status === 'none') expect(sat.message).toMatch(/trùng/);
  });

  it('AC-07b: gặp 429 thì dừng, giữ phần đã có, báo thử lại sau N giây; ngày còn lại vẫn chờ', async () => {
    const calls: string[] = [];
    const result = await runWeekSuggest({
      states: start(),
      takenTitles: [],
      suggest: async (d) => {
        calls.push(d);
        if (d === '2026-12-19') throw tooMany(30);
        return view(d, [cand(`Món ${d}`)]);
      }
    });
    expect(calls).toEqual(['2026-12-16', '2026-12-17', '2026-12-19']);
    expect(result.stopped).toEqual({ reason: 'RATE_LIMIT', dayNumber: 6, retryAfterSec: 30 });
    expect(result.days.map((d) => d.status)).toEqual(['skipped', 'skipped', 'picked', 'picked', 'skipped', 'waiting', 'waiting']);
  });

  it('AC-07b: "Thử lại ngày còn lại" chỉ gọi các ngày còn chờ và vẫn không trùng món đã chọn', async () => {
    const first = await runWeekSuggest({
      states: start(),
      takenTitles: [],
      suggest: async (d) => {
        if (d === '2026-12-19') throw tooMany(10);
        return view(d, [cand('Canh chua cá lóc')]);
      }
    });
    const calls: string[] = [];
    const second = await runWeekSuggest({
      states: first.days,
      takenTitles: [],
      suggest: async (d) => {
        calls.push(d);
        return view(d, [cand('Canh chua cá lóc'), cand(`Món ${d}`)]);
      }
    });
    expect(calls).toEqual(['2026-12-19', '2026-12-20']);
    const picked = second.days.flatMap((d) => (d.status === 'picked' ? [d.candidate.title] : []));
    expect(picked).toEqual(['Canh chua cá lóc', 'Món 2026-12-19', 'Món 2026-12-20']);
    expect(second.days[3]!.status).toBe('none');
  });

  it('AC-07b: ngày không có món phù hợp để trống kèm câu báo; không nới ràng buộc', async () => {
    const suggest = vi.fn(async (d: string) =>
      d === '2026-12-20' ? view(d, [], { resultCode: 'NO_MATCH' }) : view(d, [cand(`Món ${d}`)])
    );
    const result = await runWeekSuggest({ states: start(), takenTitles: [], suggest });
    const sun = result.days[6]!;
    expect(sun.status).toBe('none');
    if (sun.status === 'none') expect(sun.message).toBe('Không có món hợp dị ứng của người ăn với đồ trong tủ. Để trống.');
    expect(suggest).toHaveBeenCalledTimes(4);
  });

  it('AC-07b: lỗi khác ở một ngày thì ghi ngày đó lỗi rồi làm tiếp ngày sau', async () => {
    const result = await runWeekSuggest({
      states: start(),
      takenTitles: [],
      suggest: async (d) => {
        if (d === '2026-12-16') throw new ApiHttpError(503, { code: 'X', message: 'Máy chủ bận.' });
        return view(d, [cand(`Món ${d}`)]);
      }
    });
    expect(result.days[2]!.status).toBe('failed');
    expect(result.days[3]!.status).toBe('picked');
  });

  it('AC-07b: bấm dừng thì không gọi thêm, ngày chưa làm vẫn chờ', async () => {
    let cancel = false;
    const calls: string[] = [];
    const result = await runWeekSuggest({
      states: start(),
      takenTitles: [],
      isCancelled: () => cancel,
      suggest: async (d) => {
        calls.push(d);
        cancel = true;
        return view(d, [cand(`Món ${d}`)]);
      }
    });
    expect(calls).toEqual(['2026-12-16']);
    expect(result.cancelled).toBe(true);
    expect(result.days[3]!.status).toBe('waiting');
  });
});

// ---------------------------------------------------------------------------
// Chữ đủ/thiếu, lỗi gợi ý
// ---------------------------------------------------------------------------

describe('Chữ đủ / thiếu đồ (UC-10, AC-07)', () => {
  it('AC-07: món đủ đồ / thiếu n / chưa rõ', () => {
    expect(recipeCoverageText([ing('Cá', 'ENOUGH'), ing('Cà chua', 'ENOUGH')])).toEqual({ text: 'Có đủ đồ', tone: 'ok' });
    expect(recipeCoverageText([ing('Cá', 'ENOUGH'), ing('Dứa', 'INSUFFICIENT'), ing('Me', 'INSUFFICIENT')])).toEqual({
      text: 'Thiếu 2',
      tone: 'miss'
    });
    expect(recipeCoverageText([ing('Cá', 'UNKNOWN')])).toEqual({ text: 'Chưa rõ trong tủ', tone: 'muted' });
  });

  it('AC-07: thẻ gợi ý thiếu một món thì ghi tên món thiếu', () => {
    expect(candidateCoverageText([ing('Cá lóc', 'ENOUGH'), ing('Dứa', 'INSUFFICIENT')]).text).toBe('Thiếu dứa');
    expect(candidateCoverageText([ing('Gà', 'INSUFFICIENT'), ing('Gừng', 'INSUFFICIENT')]).text).toBe('Thiếu 2');
  });

  it('AC-07: 429 báo thử lại sau N giây, không lộ mã lỗi', () => {
    expect(suggestErrorText(tooMany(42))).toBe('Đã dùng hết lượt gợi ý trong lúc này. Thử lại sau 42 giây.');
    const text = suggestErrorText(new ApiHttpError(503, { code: 'AI_UNAVAILABLE', message: 'Máy chủ bận.' }));
    expect(text).toBe('Chưa gợi ý được món. Máy chủ đang bận, thử lại sau ít phút.');
    expect(text).not.toContain('AI_UNAVAILABLE');
    expect(text).not.toMatch(/AI_UNAVAILABLE|503/);
  });
});

// ---------------------------------------------------------------------------
// Người ăn mặc định (spec 4, quyết định T03)
// ---------------------------------------------------------------------------

let dom: InstalledDom | null = null;
afterEach(() => {
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

function membersApi(suggestImpl: (body: { dinerIds: readonly string[]; servings: string }) => Promise<SuggestionViewDto>) {
  const api = {
    listGroupMembers: vi.fn(async () => ({
      items: [
        { accountId: 'acc-me', displayName: 'Minh Anh', membershipStatus: 'ACTIVE' },
        { accountId: 'acc-lan', displayName: 'Lan', membershipStatus: 'ACTIVE' },
        { accountId: 'acc-tuan', displayName: 'Bố Tuấn', membershipStatus: 'ACTIVE' },
        { accountId: 'acc-old', displayName: 'Hà', membershipStatus: 'LEFT' }
      ],
      page: 1,
      pageSize: 100,
      total: 4,
      capturedAt: ''
    })),
    suggestRecipes: vi.fn(async (_s: string, body: { dinerIds: readonly string[]; servings: string }) => suggestImpl(body))
  };
  return { api, client: api as unknown as ApiClient };
}

describe('Người ăn khi gọi gợi ý nhanh (A2, A3, A4)', () => {
  it('AC-07: mặc định bản thân + thành viên đang trong nhóm, khẩu phần = số người; dòng "Cho …"', async () => {
    dom = installFakeDom();
    const { api, client } = membersApi(async () => view('2026-12-16', [cand('Cá kho')]));
    const diners = createDinerSuggester({ api: client, scopeId: 'scope-fam', accountId: 'acc-me', displayName: 'Minh Anh', isGroupScope: true });
    await diners.suggest({ cookDate: '2026-12-16' });
    expect(api.suggestRecipes.mock.calls[0]![1]).toMatchObject({
      dinerIds: ['acc-me', 'acc-lan', 'acc-tuan'],
      servings: '3',
      cookDate: '2026-12-16'
    });
    expect(diners.line()).toBe('Cho Minh Anh, Lan và Bố Tuấn.');
  });

  it('AC-07: có người chưa chia sẻ dị ứng (422) thì gợi ý lại chỉ cho bản thân, giữ khẩu phần, ghi rõ lý do', async () => {
    dom = installFakeDom();
    const { api, client } = membersApi(async (body) => {
      if (body.dinerIds.length > 1) {
        throw new ApiHttpError(422, { code: 'DINER_CONSTRAINTS_UNAVAILABLE', message: 'x' });
      }
      return view('2026-12-16', [cand('Cá kho')]);
    });
    const diners = createDinerSuggester({ api: client, scopeId: 'scope-fam', accountId: 'acc-me', displayName: 'Minh Anh', isGroupScope: true });
    await diners.suggest({ cookDate: '2026-12-16' });
    await diners.suggest({ cookDate: '2026-12-17' });
    expect(api.suggestRecipes).toHaveBeenCalledTimes(3);
    expect(api.suggestRecipes.mock.calls[1]![1]).toMatchObject({ dinerIds: ['acc-me'], servings: '3' });
    expect(api.suggestRecipes.mock.calls[2]![1]).toMatchObject({ dinerIds: ['acc-me'] });
    expect(diners.line()).toBe('Cho Minh Anh. Người khác trong nhóm chưa chia sẻ dị ứng nên chưa tính vào.');
  });

  it('AC-07: nhóm cá nhân thì chỉ bản thân, không gọi danh sách thành viên', async () => {
    dom = installFakeDom();
    const { api, client } = membersApi(async () => view('2026-12-16', []));
    const diners = createDinerSuggester({ api: client, scopeId: 'scope-me', accountId: 'acc-me', displayName: 'Minh Anh', isGroupScope: false });
    await diners.suggest({ cookDate: '2026-12-16' });
    expect(api.listGroupMembers).not.toHaveBeenCalled();
    expect(api.suggestRecipes.mock.calls[0]![1]).toMatchObject({ dinerIds: ['acc-me'], servings: '1' });
  });
});
