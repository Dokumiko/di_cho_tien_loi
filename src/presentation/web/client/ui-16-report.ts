/**
 * UI-16 · Thống kê (#/reports; UC-13, US-19; mockup-v4 stats.html).
 * - Khen trước: số lần dùng kịp trong khoảng đang xem, rồi mới tới số lần bỏ (hết hạn / lý do khác).
 * - Đếm số lần (mỗi dòng báo cáo theo ngày là một lần), không cộng lượng vì khác đơn vị (GT-06), không phần trăm.
 *   Cùng cách đếm với dòng "Tháng này" ở Hôm nay.
 * - Khoảng thời gian là một hàng chip: Tháng này · Tháng trước · 3 tháng.
 * - Theo tuần (hoặc theo tháng khi xem 3 tháng), món hay bị bỏ, món mua nhiều nhất, đồ quá hạn còn trong tủ.
 * Không hiện lời máy chủ, mã nội bộ hay ngày ISO (AC-12).
 */

import {
  ApiHttpError,
  type ApiClient,
  type CatalogOptionDto,
  type LotViewDto,
  type ReportBucketRowDto,
  type ReportViewDto
} from './api-client.js';
import { clearChildren, createEl, createSvgEl } from './dom-safe.js';
import { addDays, vnBusinessDate } from './home-today.js';
import { ROUTES } from './router.js';
import { createButton, createChipRow, createList, createListRow } from './ui-kit.js';
import { formatDdMm } from './ui-09-stock-change.js';

export interface Ui16Options {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  /** Đang xem một nhóm: khen "cả nhà"; không thì "bạn". */
  readonly isGroupScope?: boolean;
  /** Giờ hiện tại (test); mặc định đồng hồ máy. */
  readonly now?: () => Date;
}

type Period = 'THIS_MONTH' | 'LAST_MONTH' | 'THREE_MONTHS';

const PERIODS: readonly { readonly id: Period; readonly label: string }[] = [
  { id: 'THIS_MONTH', label: 'Tháng này' },
  { id: 'LAST_MONTH', label: 'Tháng trước' },
  { id: 'THREE_MONTHS', label: '3 tháng' }
];

const TOP_N = 5;
const OVERDUE_MAX = 5;
const BAR_H = 96;

interface Range {
  readonly fromDate: string;
  readonly toDate: string;
  readonly label: string;
}

/** Ngày đầu tháng lệch `offset` tháng so với tháng của `date` (yyyy-mm-dd). */
function monthStart(date: string, offset: number): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1 + offset;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 10);
}

function monthNumber(date: string): number {
  return Number(date.slice(5, 7));
}

function rangeFor(period: Period, today: string): Range {
  if (period === 'LAST_MONTH') {
    const from = monthStart(today, -1);
    return { fromDate: from, toDate: addDays(monthStart(today, 0), -1), label: `Tháng ${monthNumber(from)}` };
  }
  if (period === 'THREE_MONTHS') {
    return { fromDate: monthStart(today, -2), toDate: today, label: '3 tháng qua' };
  }
  return { fromDate: monthStart(today, 0), toDate: today, label: 'Tháng này' };
}

interface Tally {
  readonly name: string;
  count: number;
  expired: number;
}

/** Đếm số lần theo tên món, nhiều nhất trước. */
function topByName(rows: readonly { readonly name: string; readonly expired?: boolean }[]): Tally[] {
  const map = new Map<string, Tally>();
  for (const r of rows) {
    const t = map.get(r.name) ?? { name: r.name, count: 0, expired: 0 };
    t.count += 1;
    if (r.expired) t.expired += 1;
    map.set(r.name, t);
  }
  return [...map.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'))
    .slice(0, TOP_N);
}

interface Slot {
  readonly title: string;
  readonly from: string;
  readonly to: string;
}

/** Tuần trong tháng (ngày 1–7, 8–14…) hoặc từng tháng khi xem 3 tháng. */
function slotsFor(period: Period, range: Range, today: string): Slot[] {
  const slots: Slot[] = [];
  if (period === 'THREE_MONTHS') {
    for (let i = 0; i < 3; i++) {
      const from = monthStart(range.fromDate, i);
      const end = addDays(monthStart(range.fromDate, i + 1), -1);
      slots.push({ title: `Tháng ${monthNumber(from)}`, from, to: end < range.toDate ? end : range.toDate });
    }
    return slots;
  }
  for (let k = 0, from = range.fromDate; from <= range.toDate; k++, from = addDays(from, 7)) {
    const end = addDays(from, 6);
    const to = end < range.toDate ? end : range.toDate;
    slots.push({ title: `Tuần ${k + 1} (${formatDdMm(from, today)} – ${formatDdMm(to, today)})`, from, to });
  }
  return slots;
}

function countIn(rows: readonly ReportBucketRowDto[], slot: Slot): number {
  return rows.filter((r) => r.periodStart >= slot.from && r.periodStart <= slot.to).length;
}

function times(n: number): string {
  return `${n} lần`;
}

/** Tên ngắn của khoảng trong biểu đồ: "Tuần 1 (01/12 – 07/12)" → "Tuần 1". */
function shortSlot(title: string): string {
  return title.replace(/\s*\(.*\)$/, '');
}

/**
 * Biểu đồ cột: mỗi khoảng hai cột (lần dùng, lần bỏ). Chiều cao là thuộc tính `height` của `<rect>`
 * (không dùng style nội tuyến, hợp CSP). Có mô tả bằng chữ cho trình đọc màn hình.
 */
function barChart(caption: string, data: readonly { readonly label: string; readonly used: number; readonly wasted: number }[]): SVGSVGElement {
  const max = Math.max(1, ...data.map((d) => Math.max(d.used, d.wasted)));
  const col = 56;
  const label = `${caption}. ${data.map((d) => `${d.label}: dùng ${d.used}, bỏ ${d.wasted}`).join('. ')}.`;
  const bar = (x: number, value: number, cls: string): SVGRectElement => {
    const h = Math.round((value / max) * BAR_H);
    return createSvgEl('rect', { x, y: BAR_H - h, width: 18, height: h, rx: 3, class: cls });
  };
  return createSvgEl(
    'svg',
    { class: 'stats__chart', viewBox: `0 0 ${data.length * col} ${BAR_H + 22}`, role: 'img', 'aria-label': label },
    ...data.flatMap((d, i) => [
      bar(i * col + 8, d.used, 'stats__bar stats__bar--used'),
      bar(i * col + 28, d.wasted, 'stats__bar stats__bar--waste'),
      createSvgEl('text', { x: i * col + 27, y: BAR_H + 16, 'text-anchor': 'middle', class: 'stats__axis', 'aria-hidden': 'true' }, d.label)
    ])
  );
}

export function mountUi16Report(options: Ui16Options): () => void {
  const { container, api, scopeId } = options;
  const now = options.now ?? (() => new Date());
  const who = options.isGroupScope ? 'cả nhà' : 'bạn';
  let disposed = false;
  let period: Period = 'THIS_MONTH';
  let report: ReportViewDto | null = null;
  let foods: readonly CatalogOptionDto[] = [];
  let expiredLots: readonly LotViewDto[] = [];
  let loading = true;
  let error: string | null = null;
  // Lần tải mới nhất; kết quả cũ về muộn (đổi chip nhanh) bị bỏ.
  let seq = 0;

  const root = createEl('div', { className: 'stats' });
  clearChildren(container);
  container.appendChild(root);

  const overdueName = (foodId: string | null, lotId: string): string =>
    (foodId ? foods.find((f) => f.id === foodId)?.label : undefined) ??
    expiredLots.find((l) => l.lotId === lotId)?.enteredName ??
    'Món trong tủ';

  const render = (): void => {
    if (disposed) return;
    clearChildren(root);
    const today = vnBusinessDate(now());
    const range = rangeFor(period, today);
    root.appendChild(
      createChipRow(
        PERIODS.map((p) => ({
          label: p.label,
          current: p.id === period,
          onSelect: () => {
            if (p.id === period) return;
            period = p.id;
            void load();
          }
        })),
        'Khoảng thời gian'
      )
    );

    if (loading) {
      root.appendChild(createEl('p', { className: 'hint', attrs: { role: 'status' } }, 'Đang đếm…'));
      return;
    }
    if (error || !report) {
      root.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, error ?? 'Chưa tải được thống kê.'));
      root.appendChild(createButton('Thử tải lại', { kind: 'secondary', block: true, onClick: () => void load() }));
      return;
    }

    const r = report;
    const otherDiscard = r.otherMovements.filter((m) => m.type === 'OTHER_DISCARD');
    const used = r.used.length;
    const expired = r.expiredDiscard.length;
    const other = otherDiscard.length;
    const wasted = expired + other;
    const reasons = [expired ? `${times(expired)} vì hết hạn` : '', other ? `${times(other)} vì lý do khác` : ''].filter(Boolean);

    root.appendChild(
      createEl(
        'section',
        { className: 'sec' },
        createEl(
          'p',
          { className: 'big' },
          used > 0 ? `${range.label}, ${who} dùng kịp ${times(used)}.` : `${range.label}, ${who} chưa ghi lần dùng nào.`
        ),
        createEl('p', { className: 'lead' }, wasted > 0 ? `Bỏ ${times(wasted)}: ${reasons.join(', ')}.` : 'Chưa bỏ món nào.')
      )
    );

    if (used + wasted > 0) {
      const wasteRows = [...r.expiredDiscard, ...otherDiscard];
      const byMonth = period === 'THREE_MONTHS';
      const data = slotsFor(period, range, today).map((slot) => ({
        title: slot.title,
        label: shortSlot(slot.title),
        used: countIn(r.used, slot),
        wasted: countIn(wasteRows, slot)
      }));
      root.appendChild(
        createEl(
          'section',
          { className: 'sec' },
          createEl('h2', {}, byMonth ? 'Theo tháng' : 'Theo tuần'),
          barChart(byMonth ? 'Số lần dùng và bỏ theo tháng' : 'Số lần dùng và bỏ theo tuần', data),
          createEl(
            'p',
            { className: 'stats__legend', attrs: { 'aria-hidden': 'true' } },
            createEl('span', { className: 'stats__sw stats__sw--used' }),
            'Lần dùng',
            createEl('span', { className: 'stats__sw stats__sw--waste' }),
            'Lần bỏ'
          ),
          createList(data.map((d) => createListRow({ title: d.title, meta: `Dùng ${times(d.used)}, bỏ ${times(d.wasted)}` })))
        )
      );
    }

    const wasteTop = topByName([
      ...r.expiredDiscard.map((x) => ({ name: x.name, expired: true })),
      ...otherDiscard.map((x) => ({ name: x.name, expired: false }))
    ]);
    if (wasteTop.length > 0) {
      root.appendChild(
        createEl(
          'section',
          { className: 'sec' },
          createEl('h2', {}, 'Hay bị bỏ'),
          createList(
            wasteTop.map((t) =>
              createListRow({
                title: t.name,
                meta: t.expired === t.count ? 'Hết hạn' : t.expired === 0 ? 'Bỏ vì lý do khác' : 'Hết hạn và lý do khác',
                value: times(t.count)
              })
            )
          )
        )
      );
    }

    const boughtTop = topByName(r.purchases);
    if (boughtTop.length > 0) {
      root.appendChild(
        createEl(
          'section',
          { className: 'sec' },
          createEl('h2', {}, 'Mua nhiều nhất'),
          createList(boughtTop.map((t) => createListRow({ title: t.name, value: times(t.count) })))
        )
      );
    }

    if (r.overdueStillInStock.length > 0) {
      const more = r.overdueStillInStock.length - OVERDUE_MAX;
      root.appendChild(
        createEl(
          'section',
          { className: 'sec' },
          createEl(
            'div',
            { className: 'sec__head' },
            createEl('h2', {}, 'Còn trong tủ đã quá hạn'),
            createEl('a', { className: 'sec__link', attrs: { href: ROUTES.clean.hash } }, 'Dọn tủ')
          ),
          more > 0 ? createEl('p', { className: 'note' }, `Còn ${more} món nữa, xem hết ở Dọn tủ.`) : null,
          createList(
            r.overdueStillInStock.slice(0, OVERDUE_MAX).map((o) =>
              createListRow({
                title: overdueName(o.foodId, o.lotId),
                meta: `Hết hạn ${formatDdMm(o.expiryDate, today)}. Chạm để dọn tủ`,
                href: ROUTES.clean.hash
              })
            )
          )
        )
      );
    }
  };

  async function load(): Promise<void> {
    const mine = ++seq;
    loading = true;
    error = null;
    render();
    const range = rangeFor(period, vnBusinessDate(now()));
    try {
      const view = await api.getFoodReport(scopeId, { fromDate: range.fromDate, toDate: range.toDate, bucket: 'DAY' });
      if (disposed || mine !== seq) return;
      report = view;
    } catch (err) {
      if (disposed || mine !== seq) return;
      report = null;
      error =
        err instanceof ApiHttpError && err.status === 503
          ? 'Chưa lấy được số liệu lúc này. Thử lại sau ít phút.'
          : 'Chưa tải được thống kê. Kiểm tra mạng rồi thử lại.';
    } finally {
      if (!disposed && mine === seq) {
        loading = false;
        render();
      }
    }
  }

  async function init(): Promise<void> {
    // Tên món cho đồ quá hạn: danh mục, còn món tự gõ thì lấy tên đã nhập của phần trong tủ.
    const [foodPage, lotPage] = await Promise.all([
      api.lookupActiveOptions({ kind: 'FOOD', page: 1, pageSize: 100 }).catch(() => null),
      api.listLots(scopeId, { state: 'EXPIRED', page: 1, pageSize: 100 }).catch(() => null)
    ]);
    if (disposed) return;
    if (foodPage) foods = foodPage.items;
    if (lotPage) expiredLots = lotPage.items;
    await load();
  }

  render();
  void init();

  return () => {
    disposed = true;
  };
}
