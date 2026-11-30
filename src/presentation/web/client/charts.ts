/**
 * Pure SVG data visualization charts compliant with CSP `style-src 'self'`.
 * - createGroupedBarChart: unit-isolated bar chart for UI-16 Food Report (never merges units).
 * - createMetricStatusChart: honest status bar for UI-20 Monitoring (EMPTY/MISSING never show fake 0%).
 */

import { createEl, createSvgEl } from './dom-safe.js';

export type GroupedBarSeriesKey = 'purchased' | 'used' | 'discarded';

export interface GroupedBarDatum {
  readonly label: string;
  readonly purchased: number;
  readonly used: number;
  readonly discarded: number;
}

export interface GroupedBarChartOptions {
  readonly title: string;
  readonly unit: string;
  readonly subtitle?: string;
  readonly groups: readonly GroupedBarDatum[];
  readonly maxValue?: number;
  readonly seriesKeys?: readonly GroupedBarSeriesKey[];
  readonly emptyMessage?: string;
}

const ALL_SERIES: readonly { readonly key: GroupedBarSeriesKey; readonly cls: string; readonly dotCls: string; readonly label: string }[] = [
  { key: 'purchased', cls: 'chart-bar--a', dotCls: 'legend-dot legend-dot--a', label: 'Mua đã xác nhận' },
  { key: 'used', cls: 'chart-bar--b', dotCls: 'legend-dot legend-dot--b', label: 'Đã sử dụng' },
  { key: 'discarded', cls: 'chart-bar--d', dotCls: 'legend-dot legend-dot--d', label: 'Loại bỏ do hết hạn' }
];

function computeNiceMax(rawMax: number): number {
  if (!Number.isFinite(rawMax) || rawMax <= 0) {
    return 100;
  }
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const normalized = rawMax / magnitude;
  if (normalized <= 1.2) return 1.2 * magnitude;
  if (normalized <= 1.5) return 1.5 * magnitude;
  if (normalized <= 2) return 2 * magnitude;
  if (normalized <= 2.5) return 2.5 * magnitude;
  if (normalized <= 4) return 4 * magnitude;
  if (normalized <= 5) return 5 * magnitude;
  if (normalized <= 8) return 8 * magnitude;
  return 10 * magnitude;
}

function formatChartNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return Number.isInteger(value)
    ? value.toLocaleString('vi-VN')
    : Number(value.toFixed(2)).toLocaleString('vi-VN');
}

export function createGroupedBarChart(options: GroupedBarChartOptions): HTMLElement {
  const activeKeys: readonly GroupedBarSeriesKey[] =
    options.seriesKeys && options.seriesKeys.length > 0
      ? options.seriesKeys
      : ['purchased', 'used', 'discarded'];

  const seriesMeta = ALL_SERIES.filter((s) => activeKeys.includes(s.key));

  const header = createEl(
    'div',
    { className: 'card__head' },
    createEl(
      'div',
      {},
      createEl('h2', {}, options.title),
      options.subtitle ? createEl('p', { className: 'card__sub' }, options.subtitle) : null
    ),
    createEl('span', { className: 'badge badge--info' }, `Đơn vị: ${options.unit}`)
  );

  if (options.groups.length === 0) {
    return createEl(
      'section',
      { className: 'card' },
      header,
      createEl(
        'p',
        { className: 'empty-state' },
        options.emptyMessage ?? 'Không có phát sinh trong kỳ cho đơn vị này.'
      )
    );
  }

  let rawMax = 0;
  for (const group of options.groups) {
    for (const s of seriesMeta) {
      const val = group[s.key];
      if (val > rawMax) {
        rawMax = val;
      }
    }
  }
  const maxValue =
    options.maxValue && options.maxValue > 0 ? options.maxValue : computeNiceMax(rawMax);

  const width = 420;
  const height = 228;
  const padLeft = 54;
  const padRight = 14;
  const padTop = 26;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const summary = options.groups
    .map(
      (g) =>
        `${g.label}: Mua ${formatChartNumber(g.purchased)} ${options.unit}, Dùng ${formatChartNumber(g.used)} ${options.unit}, Bỏ ${formatChartNumber(g.discarded)} ${options.unit}`
    )
    .join('; ');

  const svg = createSvgEl('svg', {
    class: 'chart-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `${options.title} (${options.unit}) — ${summary}`
  });

  const steps = 4;
  for (let i = 0; i <= steps; i += 1) {
    const val = (maxValue / steps) * i;
    const y = padTop + plotH - (plotH * i) / steps;
    svg.appendChild(
      createSvgEl('line', {
        class: i === 0 ? 'chart-axis' : 'chart-gridline',
        x1: String(padLeft),
        y1: y.toFixed(1),
        x2: String(width - padRight),
        y2: y.toFixed(1)
      })
    );
    svg.appendChild(
      createSvgEl(
        'text',
        {
          class: 'chart-axis-text',
          x: String(padLeft - 8),
          y: (y + 4.5).toFixed(1),
          'text-anchor': 'end'
        },
        formatChartNumber(Math.round(val * 100) / 100)
      )
    );
  }

  const groupSlotW = plotW / options.groups.length;
  const barGap = 5;
  const barW = Math.min(
    30,
    Math.max(14, (groupSlotW - 22 - barGap * (seriesMeta.length - 1)) / Math.max(1, seriesMeta.length))
  );
  const clusterW = seriesMeta.length * barW + (seriesMeta.length - 1) * barGap;

  options.groups.forEach((group, gIdx) => {
    const centerX = padLeft + groupSlotW * gIdx + groupSlotW / 2;
    const startX = centerX - clusterW / 2;

    seriesMeta.forEach((series, sIdx) => {
      const value = Math.max(0, group[series.key]);
      const ratio = maxValue > 0 ? Math.min(1, value / maxValue) : 0;
      const barH = Math.max(value > 0 ? 5 : 0, Math.round(ratio * plotH));
      const x = startX + sIdx * (barW + barGap);
      const y = padTop + plotH - barH;

      svg.appendChild(
        createSvgEl('rect', {
          class: series.cls,
          x: x.toFixed(1),
          y: y.toFixed(1),
          width: barW.toFixed(1),
          height: barH.toFixed(1),
          rx: '5'
        })
      );

      if (value > 0 || seriesMeta.length === 1) {
        svg.appendChild(
          createSvgEl(
            'text',
            {
              class: 'chart-val-text',
              x: (x + barW / 2).toFixed(1),
              y: (y - 6).toFixed(1),
              'text-anchor': 'middle'
            },
            formatChartNumber(value)
          )
        );
      }
    });

    svg.appendChild(
      createSvgEl(
        'text',
        {
          class: 'chart-group-text',
          x: centerX.toFixed(1),
          y: String(height - 12),
          'text-anchor': 'middle'
        },
        group.label
      )
    );
  });

  const legend = createEl(
    'div',
    { className: 'chart-legend' },
    ...seriesMeta.map((series) =>
      createEl(
        'span',
        { className: 'chart-legend__item' },
        createEl('span', { className: series.dotCls }),
        series.label
      )
    )
  );

  return createEl('section', { className: 'card' }, header, legend, svg);
}

export type MetricChartStatus = 'AVAILABLE' | 'EMPTY' | 'MISSING' | 'PARTIAL';

export interface MetricStatusChartOptions {
  readonly label: string;
  readonly status: MetricChartStatus;
  readonly value?: number | null;
  readonly maxValue?: number;
  readonly displayValue?: string;
  readonly tone?: 'ok' | 'warn' | 'danger' | 'info';
  readonly referenceLabel?: string;
  readonly lastCollectedAt?: string | null;
}

export function createMetricStatusChart(options: MetricStatusChartOptions): HTMLElement {
  const isUnavailable = options.status === 'EMPTY' || options.status === 'MISSING';

  let headLeft = options.referenceLabel ?? options.label;
  let headRight = options.displayValue ?? '—';
  let ariaText = `${options.label}: `;

  if (options.status === 'EMPTY') {
    headLeft = options.referenceLabel ?? 'Chưa có mẫu trong kỳ';
    headRight = '—';
    ariaText += 'Chưa có mẫu';
  } else if (options.status === 'MISSING') {
    headLeft = options.lastCollectedAt
      ? `Thiếu nguồn · Mốc cuối ${options.lastCollectedAt}`
      : 'Thiếu nguồn đo';
    headRight = '—';
    ariaText += headLeft;
  } else {
    const suffix = options.status === 'PARTIAL' ? ' (dữ liệu một phần)' : '';
    headRight = `${options.displayValue ?? String(options.value ?? '—')}${suffix}`;
    ariaText += headRight;
  }

  const svg = createSvgEl('svg', {
    class: 'meter-svg',
    viewBox: '0 0 100 8',
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': ariaText
  });

  if (isUnavailable || options.value === null || options.value === undefined) {
    svg.appendChild(
      createSvgEl('rect', {
        class: 'meter-track--unknown',
        x: '0.75',
        y: '0.75',
        width: '98.5',
        height: '6.5',
        rx: '3.25'
      })
    );
  } else {
    const maxVal = options.maxValue && options.maxValue > 0 ? options.maxValue : 100;
    const clamped = Math.max(0, Math.min(100, Math.round((options.value / maxVal) * 100)));
    const tone = options.tone ?? (options.status === 'PARTIAL' ? 'warn' : 'ok');

    svg.appendChild(
      createSvgEl('rect', {
        class: 'meter-track',
        x: '0',
        y: '0',
        width: '100',
        height: '8',
        rx: '4'
      })
    );
    if (clamped > 0) {
      svg.appendChild(
        createSvgEl('rect', {
          class: `meter-fill--${tone}`,
          x: '0',
          y: '0',
          width: String(clamped),
          height: '8',
          rx: '4'
        })
      );
    }
  }

  return createEl(
    'div',
    { className: 'meter-block' },
    createEl(
      'div',
      { className: 'meter-block__head' },
      createEl('span', {}, headLeft),
      createEl('span', { className: 'meter-block__val' }, headRight)
    ),
    svg
  );
}
