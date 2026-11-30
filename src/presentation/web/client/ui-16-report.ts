import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CatalogOptionDto,
  type LotViewDto,
  type ReportBucketDto,
  type ReportBucketRowDto,
  type ReportTypeDto,
  type ReportViewDto
} from './api-client.js';
import {
  createGroupedBarChart,
  type GroupedBarDatum,
  type GroupedBarSeriesKey
} from './charts.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  createSkeletonPlaceholder,
  resolveFoodLabel,
  resolveUnitLabel,
  type SemanticTone
} from './components.js';
import { clearChildren, createBanner, createEl } from './dom-safe.js';
import { createIcon } from './icons.js';

/**
 * UI-16 · Báo cáo thực phẩm (UC-13, ST-35..37, F1, SQ-13).
 * - 5 tab: Tổng hợp, Mua đã xác nhận, Đã sử dụng, Loại bỏ do hết hạn, Quá hạn còn tồn.
 * - Biểu đồ cột nhóm SVG thuần (createGroupedBarChart) tách riêng từng unitId (không gộp chéo đơn vị).
 * - Tách riêng "Điều chỉnh & biến động khác" và tách riêng hoàn toàn "Quá hạn còn tồn" tại mốc asOf.
 * - Lỗi 503 hiển thị banner + nút "Thử tải lại", KHÔNG vẽ biểu đồ hay số 0 giả.
 * - Kỳ rỗng (!hasPeriodData) hiển thị "Không có phát sinh trong kỳ." nhưng vẫn hiển thị bảng Quá hạn còn tồn nếu có.
 */

export interface Ui16Options {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
}

const REPORT_TABS: readonly { readonly id: ReportTypeDto; readonly label: string }[] = [
  { id: 'ALL', label: 'Tổng hợp' },
  { id: 'PURCHASED', label: 'Mua đã xác nhận' },
  { id: 'USED', label: 'Đã sử dụng' },
  { id: 'EXPIRED_DISCARD', label: 'Loại bỏ do hết hạn' },
  { id: 'OVERDUE', label: 'Quá hạn còn tồn' }
];

const OTHER_MOVEMENT_META: Readonly<Record<string, { readonly label: string; readonly tone: SemanticTone }>> = {
  MANUAL_IN: { label: 'Nhập thủ công', tone: 'info' },
  OTHER_DISCARD: { label: 'Loại bỏ khác', tone: 'warn' },
  CORRECTION: { label: 'Điều chỉnh đối soát', tone: 'family' }
};

function defaultMonthRange(): { fromDate: string; toDate: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const lastDay = new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, '0');
  return {
    fromDate: `${y}-${mm}-01`,
    toDate: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`
  };
}

function parseVisualNumber(raw: string): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

interface UnitSeriesGroup {
  readonly unitId: string;
  readonly groups: readonly GroupedBarDatum[];
}

function buildUnitGroupedChartsData(
  purchases: readonly ReportBucketRowDto[],
  used: readonly ReportBucketRowDto[],
  expiredDiscard: readonly ReportBucketRowDto[],
  reportType: ReportTypeDto
): readonly UnitSeriesGroup[] {
  const unitMap = new Map<
    string,
    Map<string, { purchased: number; used: number; discarded: number }>
  >();

  const accumulate = (
    rows: readonly ReportBucketRowDto[],
    key: 'purchased' | 'used' | 'discarded'
  ): void => {
    for (const row of rows) {
      let periods = unitMap.get(row.unitId);
      if (!periods) {
        periods = new Map();
        unitMap.set(row.unitId, periods);
      }
      let bucket = periods.get(row.periodStart);
      if (!bucket) {
        bucket = { purchased: 0, used: 0, discarded: 0 };
        periods.set(row.periodStart, bucket);
      }
      bucket[key] += parseVisualNumber(row.quantity);
    }
  };

  if (reportType === 'ALL' || reportType === 'PURCHASED') {
    accumulate(purchases, 'purchased');
  }
  if (reportType === 'ALL' || reportType === 'USED') {
    accumulate(used, 'used');
  }
  if (reportType === 'ALL' || reportType === 'EXPIRED_DISCARD') {
    accumulate(expiredDiscard, 'discarded');
  }

  const result: UnitSeriesGroup[] = [];
  for (const [unitId, periods] of unitMap.entries()) {
    const sortedPeriods = Array.from(periods.entries()).sort(([a], [b]) => a.localeCompare(b));
    const groups: GroupedBarDatum[] = sortedPeriods.map(([label, vals]) => ({
      label,
      purchased: vals.purchased,
      used: vals.used,
      discarded: vals.discarded
    }));
    if (groups.length > 0) {
      result.push({ unitId, groups });
    }
  }
  return result;
}

function seriesKeysForTab(reportType: ReportTypeDto): readonly GroupedBarSeriesKey[] {
  if (reportType === 'PURCHASED') return ['purchased'];
  if (reportType === 'USED') return ['used'];
  if (reportType === 'EXPIRED_DISCARD') return ['discarded'];
  return ['purchased', 'used', 'discarded'];
}

export function mountUi16Report(options: Ui16Options): () => void {
  const { container, api, scopeId, scopeLabel } = options;
  let disposed = false;

  const initialRange = defaultMonthRange();
  let fromDate = initialRange.fromDate;
  let toDate = initialRange.toDate;
  let categoryId = '';
  let bucket: ReportBucketDto = 'MONTH';
  let reportType: ReportTypeDto = 'ALL';

  let categories: readonly CatalogOptionDto[] = [];
  let foods: readonly CatalogOptionDto[] = [];
  let conversions: readonly CatalogOptionDto[] = [];
  let expiredLots: readonly LotViewDto[] = [];
  let report: ReportViewDto | null = null;
  let loading = true;
  let errorMsg: string | null = null;
  let sourceUnavailable = false;

  async function init(): Promise<void> {
    const [catPage, foodPage, convPage, expiredLotPage] = await Promise.all([
      api.lookupActiveOptions({ kind: 'CATEGORY', page: 1, pageSize: 100 }).catch(() => null),
      api.lookupActiveOptions({ kind: 'FOOD', page: 1, pageSize: 100 }).catch(() => null),
      api.lookupActiveOptions({ kind: 'CONVERSION', page: 1, pageSize: 100 }).catch(() => null),
      api.listLots(scopeId, { state: 'EXPIRED', page: 1, pageSize: 100 }).catch(() => null)
    ]);
    if (!disposed) {
      if (catPage) categories = catPage.items;
      if (foodPage) foods = foodPage.items;
      if (convPage) conversions = convPage.items;
      if (expiredLotPage) expiredLots = expiredLotPage.items;
      await loadReport();
    }
  }

  async function loadReport(): Promise<void> {
    loading = true;
    errorMsg = null;
    sourceUnavailable = false;
    render();

    if (fromDate > toDate) {
      loading = false;
      report = null;
      errorMsg = 'Từ ngày không được sau đến ngày.';
      render();
      return;
    }

    try {
      const view = await api.getFoodReport(scopeId, {
        fromDate,
        toDate,
        categoryId: categoryId || undefined,
        reportType,
        bucket
      });
      if (disposed) return;
      report = view;
    } catch (err) {
      if (disposed) return;
      report = null;
      if (err instanceof ApiHttpError && err.status === 503) {
        sourceUnavailable = true;
        errorMsg = err.message || 'Chưa tải được báo cáo do lỗi nguồn dữ liệu.';
      } else {
        errorMsg =
          err instanceof ApiHttpError || err instanceof ApiNetworkError
            ? err.message
            : 'Không tải được báo cáo thực phẩm.';
      }
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  }

  function renderBucketCard(
    title: string,
    subtitle: string,
    tone: SemanticTone,
    rows: readonly {
      readonly periodStart: string;
      readonly name: string;
      readonly quantity: string;
      readonly unitId: string;
      readonly type?: string;
    }[]
  ): HTMLElement {
    const hasTypeColumn = rows.some((r) => r.type !== undefined);
    let body: HTMLElement;
    if (rows.length === 0) {
      body = createEl('p', { className: 'empty-state' }, 'Không có phát sinh trong kỳ.');
    } else {
      const tbody = createEl('tbody');
      for (const r of rows) {
        const typeMeta = r.type ? OTHER_MOVEMENT_META[r.type] : undefined;
        tbody.appendChild(
          createEl(
            'tr',
            {},
            createEl('td', { className: 'tabular', dataset: { label: 'Kỳ' } }, r.periodStart),
            createEl('td', { dataset: { label: 'Thực phẩm' } }, createEl('strong', {}, r.name)),
            hasTypeColumn
              ? createEl(
                  'td',
                  { dataset: { label: 'Loại biến động' } },
                  createBadge(typeMeta?.label ?? r.type ?? '', typeMeta?.tone ?? 'muted')
                )
              : null,
            createEl('td', { className: 'tabular', dataset: { label: 'Số lượng' } }, r.quantity),
            createEl('td', { dataset: { label: 'Đơn vị' } }, resolveUnitLabel(r.unitId, conversions))
          )
        );
      }
      body = createEl(
        'table',
        { className: 'data-table' },
        createEl(
          'thead',
          {},
          createEl(
            'tr',
            {},
            createEl('th', { attrs: { scope: 'col' } }, 'Kỳ'),
            createEl('th', { attrs: { scope: 'col' } }, 'Thực phẩm'),
            hasTypeColumn ? createEl('th', { attrs: { scope: 'col' } }, 'Loại biến động') : null,
            createEl('th', { attrs: { scope: 'col' } }, 'Số lượng'),
            createEl('th', { attrs: { scope: 'col' } }, 'Đơn vị')
          )
        ),
        tbody
      );
    }

    return createCard({
      title,
      subtitle,
      headerRight: createBadge(`${rows.length} dòng`, tone),
      body
    });
  }

  function renderOverdueCard(currentReport: ReportViewDto): HTMLElement {
    const rows = currentReport.overdueStillInStock;
    const body =
      rows.length === 0
        ? createEl('p', { className: 'empty-state' }, 'Không có lô quá hạn còn tồn tại mốc hiện tại.')
        : createEl(
            'table',
            { className: 'data-table' },
            createEl(
              'thead',
              {},
              createEl(
                'tr',
                {},
                createEl('th', { attrs: { scope: 'col' } }, 'Thực phẩm'),
                createEl('th', { attrs: { scope: 'col' } }, 'Hạn sử dụng'),
                createEl('th', { attrs: { scope: 'col' } }, 'Còn tồn'),
                createEl('th', { attrs: { scope: 'col' } }, 'Đơn vị')
              )
            ),
            createEl(
              'tbody',
              {},
              ...rows.map((row) => {
                const matchedLot = expiredLots.find((l) => l.lotId === row.lotId);
                const foodLabel =
                  matchedLot?.enteredName?.trim() ||
                  resolveFoodLabel(row.foodId, foods, `Lô #${row.lotId.slice(0, 8)}`);
                const unitLabel = resolveUnitLabel(row.unitId, conversions);
                return createEl(
                  'tr',
                  {},
                  createEl(
                    'td',
                    { dataset: { label: 'Thực phẩm' } },
                    createEl(
                      'div',
                      { className: 'list-title-cell' },
                      createEl('strong', {}, foodLabel),
                      createEl('span', { className: 'field-hint' }, `Lô #${row.lotId.slice(0, 8)}`)
                    )
                  ),
                  createEl('td', { className: 'tabular', dataset: { label: 'Hạn sử dụng' } }, row.expiryDate),
                  createEl('td', { className: 'tabular', dataset: { label: 'Còn tồn' } }, row.remainingQuantity),
                  createEl('td', { dataset: { label: 'Đơn vị' } }, unitLabel)
                );
              })
            )
          );

    return createCard({
      title: `Quá hạn còn tồn (tại ${currentReport.asOf})`,
      subtitle: 'Tách riêng hoàn toàn khỏi biểu đồ kỳ và không cộng vào lãng phí do loại bỏ.',
      headerRight: createBadge(
        rows.length > 0 ? `${rows.length} lô quá hạn` : 'Không có lô quá hạn',
        rows.length > 0 ? 'danger' : 'ok',
        'clock'
      ),
      className: rows.length > 0 ? 'report-overdue-card' : undefined,
      body
    });
  }

  function render(): void {
    clearChildren(container);

    const header = createPageHeader({
      title: 'Báo cáo thực phẩm',
      subtitle: 'Theo dõi mua đã xác nhận, đã sử dụng và loại bỏ do hết hạn theo kỳ, tách riêng từng đơn vị.',
      scopeLabel,
      note: report
        ? `Quá hạn còn tồn tính tại mốc ${report.asOf} và tách riêng hoàn toàn, không cộng vào lãng phí trong kỳ.`
        : 'Quá hạn còn tồn tính tại thời điểm hiện tại (asOf), tách riêng khỏi lãng phí và không gộp chéo đơn vị.'
    });

    // 5 Report Tabs
    const tabBar = createEl('div', {
      className: 'tabs',
      attrs: { role: 'tablist', 'aria-label': 'Chế độ báo cáo thực phẩm' }
    });
    for (const tab of REPORT_TABS) {
      tabBar.appendChild(
        createEl(
          'button',
          {
            className: 'tab-btn',
            attrs: {
              type: 'button',
              role: 'tab',
              'aria-selected': reportType === tab.id ? 'true' : 'false'
            },
            on: {
              click: () => {
                if (reportType !== tab.id) {
                  reportType = tab.id;
                  void loadReport();
                }
              }
            }
          },
          tab.label
        )
      );
    }

    // Compact filter card
    const filterCard = createCard({
      title: 'Bộ lọc kỳ báo cáo',
      headerRight: createBadge(`${fromDate} → ${toDate}`, 'muted', 'calendar'),
      body: createEl(
        'form',
        {
          on: {
            submit: (e) => {
              e.preventDefault();
              void loadReport();
            }
          }
        },
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui16-from-date' } }, 'Từ ngày'),
            createEl('input', {
              id: 'ui16-from-date',
              className: 'input',
              attrs: { type: 'date', value: fromDate },
              on: {
                change: (e) => {
                  fromDate = (e.target as HTMLInputElement).value;
                }
              }
            })
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui16-to-date' } }, 'Đến ngày'),
            createEl('input', {
              id: 'ui16-to-date',
              className: 'input',
              attrs: { type: 'date', value: toDate },
              on: {
                change: (e) => {
                  toDate = (e.target as HTMLInputElement).value;
                }
              }
            })
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui16-category' } }, 'Nhóm thực phẩm'),
            createEl(
              'select',
              {
                id: 'ui16-category',
                className: 'input',
                on: {
                  change: (e) => {
                    categoryId = (e.target as HTMLSelectElement).value;
                  }
                }
              },
              createEl('option', { attrs: { value: '', selected: categoryId === '' ? true : undefined } }, 'Tất cả nhóm'),
              ...categories.map((c) =>
                createEl(
                  'option',
                  { attrs: { value: c.id, selected: c.id === categoryId ? true : undefined } },
                  c.label
                )
              )
            )
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui16-bucket' } }, 'Gộp kỳ'),
            createEl(
              'select',
              {
                id: 'ui16-bucket',
                className: 'input',
                on: {
                  change: (e) => {
                    bucket = (e.target as HTMLSelectElement).value as ReportBucketDto;
                  }
                }
              },
              createEl('option', { attrs: { value: 'DAY', selected: bucket === 'DAY' ? true : undefined } }, 'Ngày'),
              createEl(
                'option',
                { attrs: { value: 'WEEK', selected: bucket === 'WEEK' ? true : undefined } },
                'Tuần (từ Thứ 2)'
              ),
              createEl('option', { attrs: { value: 'MONTH', selected: bucket === 'MONTH' ? true : undefined } }, 'Tháng')
            )
          )
        ),
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'submit', disabled: loading ? true : undefined }
            },
            createIcon('bar-chart', 'sm'),
            loading ? 'Đang tải…' : 'Áp dụng bộ lọc'
          )
        )
      )
    });

    const contentNodes: (HTMLElement | null)[] = [];

    if (errorMsg) {
      // Strictly never render charts or fake zeros on 503/error
      contentNodes.push(
        createCard({
          body: [
            createBanner('error', errorMsg),
            sourceUnavailable
              ? createEl(
                  'div',
                  { className: 'actions' },
                  createEl(
                    'button',
                    {
                      className: 'btn btn--primary',
                      attrs: { type: 'button' },
                      on: { click: () => void loadReport() }
                    },
                    createIcon('refresh', 'sm'),
                    'Thử tải lại'
                  )
                )
              : null
          ]
        })
      );
    } else if (loading) {
      contentNodes.push(
        createCard({
          body: createSkeletonPlaceholder('Đang tải báo cáo thực phẩm…', 4)
        })
      );
    } else if (report) {
      for (const w of report.warnings) {
        contentNodes.push(createBanner('warn', w));
      }

      if (reportType !== 'OVERDUE' && !report.hasPeriodData) {
        contentNodes.push(
          createCard({
            body: createEmptyState({
              icon: 'bar-chart',
              title: 'Không có phát sinh trong kỳ.',
              description:
                'Chưa có giao dịch mua, sử dụng hoặc loại bỏ theo bộ lọc đã chọn. Biểu đồ chỉ hiển thị khi có dữ liệu thực.'
            })
          })
        );
      } else if (reportType !== 'OVERDUE' && report.hasPeriodData) {
        const unitGroups = buildUnitGroupedChartsData(
          report.purchases,
          report.used,
          report.expiredDiscard,
          reportType
        );
        if (unitGroups.length > 0) {
          const chartCards = unitGroups.map((ug) => {
            const unitLabel = resolveUnitLabel(ug.unitId, conversions);
            return createGroupedBarChart({
              title: `Biểu đồ theo kỳ (Đơn vị: ${unitLabel})`,
              subtitle: 'Tách riêng từng đơn vị — không gộp chéo đơn vị và không cộng quá hạn còn tồn.',
              unit: unitLabel,
              groups: ug.groups,
              seriesKeys: seriesKeysForTab(reportType)
            });
          });
          contentNodes.push(createEl('div', { className: 'charts-grid' }, ...chartCards));
        }
      }

      if (reportType === 'ALL' || reportType === 'PURCHASED') {
        contentNodes.push(
          renderBucketCard(
            'Mua đã xác nhận',
            'Tổng lượng đã xác nhận mua và nhập kho trong kỳ.',
            'ok',
            report.purchases
          )
        );
      }
      if (reportType === 'ALL' || reportType === 'USED') {
        contentNodes.push(
          renderBucketCard(
            'Đã sử dụng',
            'Tổng lượng đã ghi nhận sử dụng (FEFO) trong kỳ.',
            'info',
            report.used
          )
        );
      }
      if (reportType === 'ALL' || reportType === 'EXPIRED_DISCARD') {
        contentNodes.push(
          renderBucketCard(
            'Loại bỏ do hết hạn',
            'Tổng lượng đã ghi nhận loại bỏ do hết hạn trong kỳ (không bao gồm lô quá hạn còn tồn).',
            'danger',
            report.expiredDiscard
          )
        );
      }
      if (reportType === 'ALL') {
        contentNodes.push(
          renderBucketCard(
            'Điều chỉnh & biến động khác',
            'Tách riêng nhập thủ công, loại bỏ khác và điều chỉnh đối soát (có dấu).',
            'family',
            report.otherMovements
          )
        );
      }
      if (reportType === 'ALL' || reportType === 'OVERDUE') {
        contentNodes.push(renderOverdueCard(report));
      }
    }

    container.appendChild(
      createEl(
        'section',
        { className: 'stack-lg' },
        header,
        tabBar,
        filterCard,
        ...contentNodes
      )
    );
  }

  void init();

  return () => {
    disposed = true;
  };
}
