/**
 * UI-20 Giám sát hệ thống (TKCT-BT-1.0, UC-16 A1–A4/E1–E3, ST-42, O01–O03).
 * - Làm mới định kỳ UI_MONITOR_POLL_INTERVAL_MS=60000 khi trang mở (không WebSocket).
 * - Tích hợp KPI Cards + biểu đồ trạng thái nguồn đo SVG thuần (createMetricStatusChart):
 *   chỉ vẽ thanh giá trị khi status === 'AVAILABLE'; khi EMPTY ("Chưa có mẫu") hoặc
 *   MISSING ("Thiếu nguồn" + lastCollectedAt) hiển thị rãnh rỗng + "—", KHÔNG vẽ 0% giả.
 * - Mở chi tiết cảnh báo (O02): chỉ đọc, không tự đổi trạng thái.
 * - Ghi nhận xử lý (O03): 3 lựa chọn (Giữ nguyên | Đã nhận | Đã giải quyết);
 *   chỉ Đã giải quyết yêu cầu bằng chứng; 409 tải lại chi tiết, không tự retry POST.
 * - Không có nút kích hoạt INT-01, không mở kho người dùng.
 */

import {
  ApiHttpError,
  type AiStatsDto,
  type AlertActionCommandDto,
  type AlertDetailDto,
  type AlertSeverityDto,
  type AlertStatusDto,
  type ApiClient,
  type MetricViewDto,
  type MonitoringSnapshotDto,
  type RunStatsDto
} from './api-client.js';
import { createMetricStatusChart, type MetricChartStatus } from './charts.js';
import {
  DEFAULT_UI_MONITOR_POLL_INTERVAL_MS,
  getClientRuntimeConfig
} from './client-config.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createKpiGrid,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder,
  createStatCard,
  type SemanticTone
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement
} from './dom-safe.js';
import { createIcon } from './icons.js';

export const UI_MONITOR_POLL_INTERVAL_MS = DEFAULT_UI_MONITOR_POLL_INTERVAL_MS;
const MAX_RANGE_MS = 31 * 24 * 60 * 60 * 1000;

export function formatMetricDisplay(metric: MetricViewDto): {
  readonly statusLabel: string;
  readonly valueLabel: string;
} {
  if (metric.status === 'MISSING') {
    const lastSeen = metric.lastCollectedAt ? ` (mốc cuối: ${metric.lastCollectedAt})` : '';
    return {
      statusLabel: `Thiếu nguồn${lastSeen}`,
      valueLabel: '—'
    };
  }
  if (metric.status === 'EMPTY' || metric.value === null) {
    return {
      statusLabel: 'Chưa có mẫu',
      valueLabel: '—'
    };
  }
  if (metric.unit === 'ratio') {
    const pct = (Number(metric.value) * 100).toFixed(2);
    return {
      statusLabel: 'Khả dụng',
      valueLabel: `${pct}%`
    };
  }
  return {
    statusLabel: 'Khả dụng',
    valueLabel: `${metric.value} ms`
  };
}

export interface FormattedSubsystemStatsDisplay {
  readonly statusLabel: string;
  readonly badgeTone: SemanticTone;
  readonly kpiValue: string;
  readonly kpiHint: string;
  readonly kpiTone: 'ok' | 'info' | 'danger' | 'warn' | 'family' | 'muted';
  readonly cardValue: string;
  readonly chartStatus: MetricChartStatus;
  readonly chartValue: number | null;
  readonly chartMax: number;
  readonly chartDisplayValue: string;
  readonly chartTone: 'ok' | 'warn' | 'danger' | 'info';
  readonly chartReferenceLabel?: string;
  readonly lastCollectedAt: string | null;
}

export function formatAiStatsDisplay(ai: AiStatsDto): FormattedSubsystemStatsDisplay {
  if (ai.status === 'MISSING') {
    const lastSeen = ai.lastCollectedAt ? ` (mốc cuối: ${ai.lastCollectedAt})` : '';
    return {
      statusLabel: `Thiếu nguồn${lastSeen}`,
      badgeTone: 'danger',
      kpiValue: '—',
      kpiHint: ai.lastCollectedAt
        ? `Thiếu nguồn đo AI (mốc cuối: ${ai.lastCollectedAt})`
        : 'Thiếu nguồn đo AI (MISSING)',
      kpiTone: 'danger',
      cardValue: '—',
      chartStatus: 'MISSING',
      chartValue: null,
      chartMax: 1,
      chartDisplayValue: '—',
      chartTone: 'info',
      lastCollectedAt: ai.lastCollectedAt
    };
  }

  if (ai.status === 'EMPTY' || ai.requests === null || ai.requests <= 0) {
    return {
      statusLabel: 'Chưa có mẫu',
      badgeTone: 'muted',
      kpiValue: '—',
      kpiHint: 'Chưa có yêu cầu AI trong kỳ',
      kpiTone: 'muted',
      cardValue: '—',
      chartStatus: 'EMPTY',
      chartValue: null,
      chartMax: 1,
      chartDisplayValue: '—',
      chartTone: 'info',
      chartReferenceLabel: 'Chưa có mẫu AI trong kỳ',
      lastCollectedAt: ai.lastCollectedAt
    };
  }

  const requests = ai.requests;
  const fallback = ai.fallbackRequests ?? 0;
  const direct = Math.max(0, requests - fallback);
  const parsedRate = ai.rate !== null ? Number(ai.rate) : Number.NaN;
  const fallbackPct = Number.isFinite(parsedRate)
    ? (parsedRate * 100).toFixed(2)
    : ((fallback / requests) * 100).toFixed(2);

  return {
    statusLabel: 'Khả dụng',
    badgeTone: 'ok',
    kpiValue: String(requests),
    kpiHint: `Trực tiếp ${direct} · Fallback ${fallback} (${fallbackPct}%)`,
    kpiTone: fallback > 0 ? 'warn' : 'info',
    cardValue: `${requests} yêu cầu`,
    chartStatus: 'AVAILABLE',
    chartValue: direct,
    chartMax: Math.max(1, requests),
    chartDisplayValue: `${direct}/${requests} trực tiếp`,
    chartTone: fallback > 0 ? 'warn' : 'ok',
    chartReferenceLabel: `Phản hồi trực tiếp / tổng yêu cầu (fallback ${fallbackPct}%)`,
    lastCollectedAt: ai.lastCollectedAt
  };
}

export function formatRunStatsDisplay(reminder: RunStatsDto): FormattedSubsystemStatsDisplay {
  if (reminder.status === 'MISSING') {
    const lastSeen = reminder.lastCollectedAt ? ` (mốc cuối: ${reminder.lastCollectedAt})` : '';
    return {
      statusLabel: `Thiếu nguồn${lastSeen}`,
      badgeTone: 'danger',
      kpiValue: '—',
      kpiHint: reminder.lastCollectedAt
        ? `Thiếu nguồn đo nhắc hạn (mốc cuối: ${reminder.lastCollectedAt})`
        : 'Thiếu nguồn đo nhắc hạn (MISSING)',
      kpiTone: 'danger',
      cardValue: '—',
      chartStatus: 'MISSING',
      chartValue: null,
      chartMax: 1,
      chartDisplayValue: '—',
      chartTone: 'info',
      lastCollectedAt: reminder.lastCollectedAt
    };
  }

  const pending = reminder.pendingTaskCount ?? 0;
  if (reminder.status === 'EMPTY' || reminder.runs === null || reminder.runs.total <= 0) {
    return {
      statusLabel: 'Chưa có mẫu',
      badgeTone: 'muted',
      kpiValue: '—',
      kpiHint:
        reminder.pendingTaskCount !== null && reminder.pendingTaskCount > 0
          ? `Chưa có lượt chạy trong kỳ · Chờ xử lý ${reminder.pendingTaskCount}`
          : 'Chưa có lượt chạy nhắc hạn trong kỳ',
      kpiTone: pending > 0 ? 'warn' : 'muted',
      cardValue: '—',
      chartStatus: 'EMPTY',
      chartValue: null,
      chartMax: 1,
      chartDisplayValue: '—',
      chartTone: 'info',
      chartReferenceLabel: 'Chưa có lượt chạy nhắc hạn trong kỳ',
      lastCollectedAt: reminder.lastCollectedAt
    };
  }

  const totalRuns = reminder.runs.total;
  const pageItems = reminder.runs.items;
  const succeededRuns = pageItems.filter((r) => r.status === 'SUCCEEDED').length;
  const partialRuns = pageItems.filter((r) => r.status === 'PARTIAL').length;
  const failedRuns = pageItems.filter((r) => r.status === 'FAILED').length;
  const sampleCount = Math.max(1, pageItems.length);
  const chartStatus: MetricChartStatus = partialRuns > 0 ? 'PARTIAL' : 'AVAILABLE';

  return {
    statusLabel: partialRuns > 0 ? 'Xử lý một phần' : 'Khả dụng',
    badgeTone: failedRuns > 0 ? 'danger' : partialRuns > 0 ? 'warn' : 'ok',
    kpiValue: String(totalRuns),
    kpiHint: `Hoàn tất ${succeededRuns} · Một phần ${partialRuns} · Lỗi ${failedRuns} · Hàng đợi ${pending}`,
    kpiTone: failedRuns > 0 ? 'danger' : partialRuns > 0 ? 'warn' : 'ok',
    cardValue: `${totalRuns} lượt`,
    chartStatus,
    chartValue: pageItems.length > 0 ? succeededRuns : null,
    chartMax: sampleCount,
    chartDisplayValue:
      pageItems.length > 0 ? `${succeededRuns}/${pageItems.length} hoàn tất` : `${totalRuns} lượt`,
    chartTone: failedRuns > 0 ? 'danger' : partialRuns > 0 ? 'warn' : 'ok',
    chartReferenceLabel:
      pageItems.length < totalRuns
        ? `Hoàn tất (${pageItems.length} lượt gần nhất / tổng ${totalRuns})`
        : 'Lượt hoàn tất / tổng lượt chạy',
    lastCollectedAt: reminder.lastCollectedAt
  };
}

export interface MonitoringPollerOptions {
  readonly intervalMs: number;
  readonly isVisible: () => boolean;
  readonly onTick: () => Promise<void>;
}

/**
 * Visibility-aware, overlap-proof poller for UI-20 (F3-04, Q7=60000ms).
 * Skips ticks when tab is hidden or a previous fetch is still in flight.
 */
export class MonitoringPoller {
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight = false;
  private running = false;

  constructor(private readonly opts: MonitoringPollerOptions) {}

  start(): void {
    if (this.running || this.opts.intervalMs <= 0) {
      return;
    }
    this.running = true;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.opts.intervalMs);
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  isInFlight(): boolean {
    return this.inFlight;
  }

  async tick(): Promise<boolean> {
    if (!this.running || this.inFlight || !this.opts.isVisible()) {
      return false;
    }
    this.inFlight = true;
    try {
      await this.opts.onTick();
      return true;
    } finally {
      this.inFlight = false;
    }
  }
}

export function alertStatusLabel(status: AlertStatusDto): string {
  switch (status) {
    case 'OPEN':
      return 'Đang mở';
    case 'ACKNOWLEDGED':
      return 'Đã nhận';
    case 'RESOLVED':
      return 'Đã giải quyết';
  }
}

function alertStatusTone(status: AlertStatusDto): SemanticTone {
  switch (status) {
    case 'OPEN':
      return 'danger';
    case 'ACKNOWLEDGED':
      return 'warn';
    case 'RESOLVED':
      return 'ok';
  }
}

function alertSeverityTone(severity: AlertSeverityDto): SemanticTone {
  switch (severity) {
    case 'CRITICAL':
    case 'ERROR':
      return 'danger';
    case 'WARNING':
      return 'warn';
    case 'INFO':
      return 'info';
  }
}

function metricStatusTone(metric: MetricViewDto): SemanticTone {
  if (metric.status === 'MISSING') return 'danger';
  if (metric.status === 'EMPTY' || metric.value === null) return 'muted';
  return 'ok';
}

function computeMetricChartTone(metric: MetricViewDto): 'ok' | 'warn' | 'danger' | 'info' {
  if (metric.status !== 'AVAILABLE' || metric.value === null) {
    return 'info';
  }
  const num = Number(metric.value);
  if (metric.unit === 'ratio') {
    const pct = num * 100;
    if (pct >= 5) return 'danger';
    if (pct >= 1) return 'warn';
    return 'ok';
  }
  if (num >= 1000) return 'danger';
  if (num >= 500) return 'warn';
  return 'ok';
}

export function validateMonitoringRange(fromIso: string, toIso: string): string | null {
  if (!fromIso.trim() && !toIso.trim()) {
    return null;
  }
  if (!fromIso.trim() || !toIso.trim()) {
    return 'Cần nhập đủ cả mốc bắt đầu và mốc kết thúc.';
  }
  const fromMs = Date.parse(fromIso);
  const toMs = Date.parse(toIso);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
    return 'Mốc thời gian phải đúng định dạng ISO-8601.';
  }
  if (fromMs >= toMs) {
    return 'Mốc bắt đầu phải nhỏ hơn mốc kết thúc.';
  }
  if (toMs - fromMs > MAX_RANGE_MS) {
    return 'Khoảng đo không được vượt quá 31 ngày.';
  }
  return null;
}

export function validateAlertActionInput(input: {
  readonly note: string;
  readonly newStatus: 'ACKNOWLEDGED' | 'RESOLVED' | null;
  readonly verificationEvidence: string;
}): string | null {
  const noteTrimmed = input.note.trim();
  if (noteTrimmed.length === 0 || noteTrimmed.length > 2000) {
    return 'Ghi chú xử lý phải từ 1 đến 2000 ký tự.';
  }
  if (input.newStatus === 'RESOLVED' && input.verificationEvidence.trim().length === 0) {
    return 'Chuyển sang Đã giải quyết yêu cầu nhập bằng chứng xác minh.';
  }
  return null;
}

const ALERT_ACTION_OPTIONS: readonly {
  readonly value: '' | 'ACKNOWLEDGED' | 'RESOLVED';
  readonly title: string;
  readonly desc: string;
}[] = [
  {
    value: '',
    title: 'Giữ nguyên trạng thái',
    desc: 'Chỉ bổ sung ghi chú theo dõi, không đổi trạng thái cảnh báo.'
  },
  {
    value: 'ACKNOWLEDGED',
    title: 'Đã nhận',
    desc: 'Xác nhận quản trị viên đã tiếp nhận xử lý cảnh báo.'
  },
  {
    value: 'RESOLVED',
    title: 'Đã giải quyết',
    desc: 'Bắt buộc nhập bằng chứng xác minh sự cố đã khắc phục.'
  }
];

export interface Ui20MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly pollIntervalMs?: number;
  readonly onOpenCatalog?: () => void;
  readonly onOpenAccounts?: () => void;
}

export function mountUi20Monitoring(options: Ui20MountOptions): () => void {
  const {
    container,
    api,
    pollIntervalMs = getClientRuntimeConfig().uiMonitorPollIntervalMs,
    onOpenCatalog,
    onOpenAccounts
  } = options;
  let disposed = false;
  let loadInFlight = false;
  let requestSeq = 0;

  let fromInputValue = '';
  let toInputValue = '';
  let severityFilter: '' | AlertSeverityDto = '';
  let subsystemFilter = '';
  let currentPage = 1;

  let snapshot: MonitoringSnapshotDto | null = null;
  let selectedAlert: AlertDetailDto | null = null;

  let draftNewStatus: '' | 'ACKNOWLEDGED' | 'RESOLVED' = '';
  let draftNote = '';
  let draftEvidence = '';

  const statusSlot = createEl('div');
  const filterSlot = createEl('div');
  const dashboardSlot = createEl('div');
  const alertsSlot = createEl('div');
  const detailSlot = createEl('div');

  const pollSec = Math.max(1, Math.round(pollIntervalMs / 1000));
  const headerActions: HTMLElement[] = [
    createBadge(`Tự làm mới mỗi ${pollSec}s`, 'info', 'clock')
  ];
  if (onOpenCatalog) {
    headerActions.push(
      createEl(
        'button',
        {
          className: 'btn control',
          attrs: { type: 'button' },
          on: { click: () => onOpenCatalog() }
        },
        createIcon('database', 'sm'),
        'Chuyển Dữ liệu nền'
      )
    );
  }
  if (onOpenAccounts) {
    headerActions.push(
      createEl(
        'button',
        {
          className: 'btn control',
          attrs: { type: 'button' },
          on: { click: () => onOpenAccounts() }
        },
        createIcon('user-cog', 'sm'),
        'Chuyển Tài khoản'
      )
    );
  }

  clearChildren(container);
  container.appendChild(
    createEl(
      'div',
      { className: 'stack-lg' },
      createPageHeader({
        title: 'Giám sát hệ thống',
        subtitle: 'Đọc trạng thái nguồn đo, theo dõi cảnh báo và ghi nhận xử lý sự cố.',
        note: 'Chưa có mẫu hoặc thiếu nguồn không phải 0%. Đọc chi tiết không tự đổi trạng thái. Không có nút chạy tác vụ nhắc hạn.',
        actions: headerActions
      }),
      statusSlot,
      filterSlot,
      dashboardSlot,
      createEl('div', { className: 'panel-grid' }, alertsSlot, detailSlot)
    )
  );

  function showStatus(kind: 'info' | 'success' | 'warn' | 'error', message: string): void {
    clearChildren(statusSlot);
    const banner = createBanner(kind, message);
    statusSlot.appendChild(banner);
    if (kind === 'error' || kind === 'warn') {
      focusElement(banner);
    }
  }

  function renderFilters(): void {
    clearChildren(filterSlot);
    const fromInput = createEl('input', {
      id: 'ui20-from',
      className: 'input',
      attrs: { type: 'text', value: fromInputValue, placeholder: 'Từ (ISO-8601, tùy chọn)' }
    }) as HTMLInputElement;
    const toInput = createEl('input', {
      id: 'ui20-to',
      className: 'input',
      attrs: { type: 'text', value: toInputValue, placeholder: 'Đến (ISO-8601, tùy chọn)' }
    }) as HTMLInputElement;
    const severitySelect = createEl(
      'select',
      { id: 'ui20-severity', className: 'input' },
      createEl('option', { attrs: { value: '' } }, 'Mọi mức độ'),
      createEl('option', { attrs: { value: 'INFO' } }, 'INFO'),
      createEl('option', { attrs: { value: 'WARNING' } }, 'WARNING'),
      createEl('option', { attrs: { value: 'ERROR' } }, 'ERROR'),
      createEl('option', { attrs: { value: 'CRITICAL' } }, 'CRITICAL')
    ) as HTMLSelectElement;
    severitySelect.value = severityFilter;
    const subsystemInput = createEl('input', {
      id: 'ui20-subsystem',
      className: 'input',
      attrs: { type: 'text', value: subsystemFilter, placeholder: 'Phân hệ (vd: reminder)' }
    }) as HTMLInputElement;

    const form = createEl(
      'form',
      {
        className: 'stack-md',
        on: {
          submit: (e) => {
            e.preventDefault();
            const rangeError = validateMonitoringRange(fromInput.value, toInput.value);
            if (rangeError) {
              showStatus('error', rangeError);
              return;
            }
            clearChildren(statusSlot);
            fromInputValue = fromInput.value.trim();
            toInputValue = toInput.value.trim();
            severityFilter = severitySelect.value as '' | AlertSeverityDto;
            subsystemFilter = subsystemInput.value.trim();
            void loadDashboard(1);
          }
        }
      },
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui20-from' } }, 'Từ mốc (ISO-8601, tối đa 31 ngày)'),
          fromInput
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui20-to' } }, 'Đến mốc (ISO-8601)'),
          toInput
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui20-severity' } }, 'Mức độ cảnh báo'),
          severitySelect
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui20-subsystem' } }, 'Phân hệ'),
          subsystemInput
        )
      ),
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          { className: 'btn btn--primary control primary', attrs: { type: 'submit' } },
          createIcon('refresh', 'sm'),
          'Làm mới dữ liệu'
        )
      )
    );

    filterSlot.appendChild(createCard({ body: form }));
  }

  async function loadDashboard(page = currentPage, isAutoPoll = false): Promise<void> {
    if (isAutoPoll && loadInFlight) {
      return;
    }
    const seq = ++requestSeq;
    loadInFlight = true;
    currentPage = page;
    if (!snapshot) {
      clearChildren(dashboardSlot);
      dashboardSlot.appendChild(createSkeletonPlaceholder('Đang tải dữ liệu giám sát…', 4));
    }

    try {
      const data = await api.getMonitoringDashboard({
        from: fromInputValue || undefined,
        to: toInputValue || undefined,
        severity: severityFilter || undefined,
        subsystem: subsystemFilter || undefined,
        page: currentPage,
        pageSize: 20
      });
      if (disposed || seq !== requestSeq) return;
      snapshot = data;
      renderDashboard();
      renderAlertsPanel();
      if (!isAutoPoll || !selectedAlert) {
        renderAlertDetail();
      }
    } catch (error) {
      if (disposed || seq !== requestSeq) return;
      if (error instanceof ApiHttpError && error.status === 401) {
        poller.stop();
        return;
      }
      showStatus('error', error instanceof Error ? error.message : 'Không tải được bảng giám sát.');
    } finally {
      if (seq === requestSeq) {
        loadInFlight = false;
      }
    }
  }

  function renderDashboard(): void {
    clearChildren(dashboardSlot);
    if (!snapshot) return;

    const availableMetrics = snapshot.metrics.filter((m) => m.status === 'AVAILABLE').length;
    const missingMetrics = snapshot.metrics.filter((m) => m.status === 'MISSING').length;
    const openAlertsCount =
      snapshot.alerts === null
        ? null
        : snapshot.alerts.items.filter((a) => a.status === 'OPEN').length;
    const aiDisplay = formatAiStatsDisplay(snapshot.ai);
    const runDisplay = formatRunStatsDisplay(snapshot.reminder);

    // ponytail: màn giám sát cần số liệu cả trên điện thoại, nên giữ thẻ thống kê.
    const kpiGrid = createKpiGrid([
      createStatCard({
        label: 'Nguồn đo khả dụng',
        value: `${availableMetrics}/${snapshot.metrics.length}`,
        hint: missingMetrics > 0 ? `${missingMetrics} nguồn thiếu dữ liệu` : 'Không có nguồn mất kết nối',
        tone: missingMetrics > 0 ? 'danger' : availableMetrics > 0 ? 'ok' : 'muted',
        icon: 'activity'
      }),
      createStatCard({
        label: 'Yêu cầu AI trong kỳ',
        value: aiDisplay.kpiValue,
        hint: aiDisplay.kpiHint,
        tone: aiDisplay.kpiTone,
        icon: 'sparkles'
      }),
      createStatCard({
        label: 'Lượt chạy nhắc hạn',
        value: runDisplay.kpiValue,
        hint: runDisplay.kpiHint,
        tone: runDisplay.kpiTone,
        icon: 'bell'
      }),
      createStatCard({
        label: 'Cảnh báo đang mở (trang này)',
        value: openAlertsCount === null ? '—' : String(openAlertsCount),
        hint:
          snapshot.alerts === null
            ? 'Nguồn cảnh báo thiếu (MISSING)'
            : `Tổng ${snapshot.alerts.total} cảnh báo khớp bộ lọc`,
        tone: openAlertsCount === null || openAlertsCount > 0 ? 'danger' : 'ok',
        icon: 'alert-triangle'
      })
    ]);
    kpiGrid.classList.add('kpi-grid--keep');

    const metricCards: HTMLElement[] = snapshot.metrics.map((m) => {
      const formatted = formatMetricDisplay(m);
      const isAvailable = m.status === 'AVAILABLE' && m.value !== null;
      const numericValue = isAvailable
        ? m.unit === 'ratio'
          ? Number(m.value) * 100
          : Number(m.value)
        : null;
      const maxValue =
        m.unit === 'ratio' ? 100 : Math.max(1000, numericValue !== null ? numericValue * 1.2 : 1000);

      const chartEl = createMetricStatusChart({
        label: m.code,
        status: m.status,
        value: numericValue,
        maxValue,
        displayValue: formatted.valueLabel,
        tone: computeMetricChartTone(m),
        referenceLabel:
          m.status === 'AVAILABLE'
            ? m.unit === 'ratio'
              ? 'Tỷ lệ thực đo (0–100%)'
              : 'Độ trễ thực đo (ms)'
            : undefined,
        lastCollectedAt: m.lastCollectedAt
      });

      return createEl(
        'article',
        { className: 'metric-card' },
        createEl(
          'div',
          { className: 'metric-card__head' },
          createEl('strong', {}, m.code),
          createBadge(formatted.statusLabel, metricStatusTone(m))
        ),
        createEl('div', { className: 'metric-card__val tabular' }, formatted.valueLabel),
        chartEl,
        createEl(
          'div',
          { className: 'field-hint' },
          `Nguồn: ${m.source}${m.lastCollectedAt ? ` · Mốc cuối: ${m.lastCollectedAt}` : ''}`
        )
      );
    });

    const aiChart = createMetricStatusChart({
      label: 'Tỷ lệ AI phản hồi trực tiếp',
      status: aiDisplay.chartStatus,
      value: aiDisplay.chartValue,
      maxValue: aiDisplay.chartMax,
      displayValue: aiDisplay.chartDisplayValue,
      tone: aiDisplay.chartTone,
      referenceLabel: aiDisplay.chartReferenceLabel,
      lastCollectedAt: aiDisplay.lastCollectedAt
    });

    metricCards.push(
      createEl(
        'article',
        { className: 'metric-card' },
        createEl(
          'div',
          { className: 'metric-card__head' },
          createEl('strong', {}, 'Phân hệ AI'),
          createBadge(aiDisplay.statusLabel, aiDisplay.badgeTone)
        ),
        createEl('div', { className: 'metric-card__val tabular' }, aiDisplay.cardValue),
        aiChart,
        createEl(
          'div',
          { className: 'field-hint' },
          `${aiDisplay.kpiHint}${aiDisplay.lastCollectedAt ? ` · Mốc cuối: ${aiDisplay.lastCollectedAt}` : ''}`
        )
      )
    );

    const reminderChart = createMetricStatusChart({
      label: 'Lượt chạy nhắc hạn',
      status: runDisplay.chartStatus,
      value: runDisplay.chartValue,
      maxValue: runDisplay.chartMax,
      displayValue: runDisplay.chartDisplayValue,
      tone: runDisplay.chartTone,
      referenceLabel: runDisplay.chartReferenceLabel,
      lastCollectedAt: runDisplay.lastCollectedAt
    });

    metricCards.push(
      createEl(
        'article',
        { className: 'metric-card' },
        createEl(
          'div',
          { className: 'metric-card__head' },
          createEl('strong', {}, 'Tác vụ nhắc hạn'),
          createBadge(runDisplay.statusLabel, runDisplay.badgeTone)
        ),
        createEl('div', { className: 'metric-card__val tabular' }, runDisplay.cardValue),
        reminderChart,
        createEl(
          'div',
          { className: 'field-hint' },
          `${runDisplay.kpiHint}${runDisplay.lastCollectedAt ? ` · Mốc cuối: ${runDisplay.lastCollectedAt}` : ''}`
        )
      )
    );

    dashboardSlot.appendChild(
      createEl(
        'div',
        { className: 'stack-md' },
        createEl(
          'div',
          { className: 'meta-line' },
          createBadge(`Cập nhật lúc: ${snapshot.generatedAt}`, 'muted', 'clock')
        ),
        kpiGrid,
        createCard({
          title: 'Trạng thái nguồn đo hệ thống (O01)',
          subtitle: 'Biểu đồ thanh chỉ vẽ giá trị khi nguồn đo khả dụng; nguồn trống hoặc thiếu luôn hiển thị rãnh rỗng và dấu "—".',
          body: createEl('div', { className: 'admin-metric-grid' }, ...metricCards)
        })
      )
    );
  }

  function renderAlertsPanel(): void {
    clearChildren(alertsSlot);
    if (!snapshot) return;

    if (snapshot.alerts === null) {
      alertsSlot.appendChild(
        createCard({
          title: 'Danh sách cảnh báo',
          headerRight: createBadge('Thiếu nguồn (MISSING)', 'danger'),
          body: createBanner('warn', 'Nguồn cảnh báo tạm thời không khả dụng (MISSING).')
        })
      );
      return;
    }

    if (snapshot.alerts.items.length === 0) {
      alertsSlot.appendChild(
        createCard({
          title: 'Danh sách cảnh báo',
          headerRight: createBadge('0 cảnh báo', 'ok'),
          body: createEmptyState({
            icon: 'check-circle',
            title: 'Không có cảnh báo nào trong khoảng lọc',
            description: 'Hệ thống không ghi nhận cảnh báo phù hợp với điều kiện lọc hiện tại.'
          })
        })
      );
      return;
    }

    const tbody = createEl('tbody');
    for (const a of snapshot.alerts.items) {
      const isSelected = selectedAlert?.alert.alertId === a.alertId;
      tbody.appendChild(
        createEl(
          'tr',
          { className: isSelected ? 'admin-row--selected' : '' },
          createEl('td', { attrs: { 'data-label': 'Phân hệ' } }, createEl('strong', {}, a.subsystem)),
          createEl(
            'td',
            { attrs: { 'data-label': 'Mức độ' } },
            createBadge(a.severity, alertSeverityTone(a.severity))
          ),
          createEl('td', { attrs: { 'data-label': 'Tóm tắt' } }, a.summary),
          createEl(
            'td',
            { attrs: { 'data-label': 'Trạng thái' } },
            createEl(
              'div',
              { className: 'meta-line' },
              createBadge(alertStatusLabel(a.status), alertStatusTone(a.status)),
              createEl('span', { className: 'field-hint tabular' }, `v${a.version}`)
            )
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Thao tác' } },
            createEl(
              'button',
              {
                className: isSelected ? 'btn btn--primary control primary' : 'btn control',
                attrs: { type: 'button' },
                on: { click: () => void openAlertDetail(a.alertId) }
              },
              isSelected ? 'Đang xem' : 'Mở cảnh báo'
            )
          )
        )
      );
    }

    const table = createEl(
      'table',
      { className: 'data-table' },
      createEl(
        'thead',
        {},
        createEl(
          'tr',
          {},
          createEl('th', { attrs: { scope: 'col' } }, 'Phân hệ'),
          createEl('th', { attrs: { scope: 'col' } }, 'Mức độ'),
          createEl('th', { attrs: { scope: 'col' } }, 'Tóm tắt'),
          createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái'),
          createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
        )
      ),
      tbody
    );

    alertsSlot.appendChild(
      createCard({
        title: 'Danh sách cảnh báo',
        headerRight: createBadge(`${snapshot.alerts.total} cảnh báo`, 'info'),
        body: table,
        footer: createPaginationBar({
          page: snapshot.alerts.page,
          pageSize: snapshot.alerts.pageSize,
          total: snapshot.alerts.total,
          onPageChange: (nextPage) => {
            void loadDashboard(nextPage);
          }
        })
      })
    );
  }

  async function openAlertDetail(alertId: string): Promise<void> {
    try {
      const detail = await api.getMonitoringAlert(alertId);
      if (disposed) return;
      selectedAlert = detail;
      draftNewStatus = '';
      draftNote = '';
      draftEvidence = '';
      renderAlertsPanel();
      renderAlertDetail();
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiHttpError && error.status === 401) {
        return;
      }
      showStatus('error', error instanceof Error ? error.message : 'Không tải được chi tiết cảnh báo.');
    }
  }

  function renderAlertDetail(): void {
    clearChildren(detailSlot);
    if (!selectedAlert) {
      detailSlot.appendChild(
        createCard({
          title: 'Chi tiết cảnh báo & Ghi nhận xử lý',
          body: createEmptyState({
            icon: 'activity',
            title: 'Chưa chọn cảnh báo',
            description: 'Chọn một cảnh báo từ bảng bên trái để xem thông tin chi tiết (chỉ đọc) và ghi nhận xử lý.'
          })
        })
      );
      return;
    }
    const detail = selectedAlert;

    const noteInput = createEl('textarea', {
      id: 'ui20-action-note',
      className: 'input',
      attrs: { rows: '3', placeholder: 'Nhập ghi chú xử lý (1–2000 ký tự)…' },
      on: {
        input: () => {
          draftNote = noteInput.value;
        }
      }
    }) as HTMLTextAreaElement;
    noteInput.value = draftNote;

    const evidenceInput = createEl('input', {
      id: 'ui20-action-evidence',
      className: 'input',
      attrs: {
        type: 'text',
        value: draftEvidence,
        placeholder: 'Nhập bằng chứng xác minh (bắt buộc khi Đã giải quyết)…'
      },
      on: {
        input: () => {
          draftEvidence = evidenceInput.value;
        }
      }
    }) as HTMLInputElement;

    const evidenceGroup = createEl(
      'div',
      { className: draftNewStatus === 'RESOLVED' ? 'field-group' : 'field-group is-hidden' },
      createEl('label', { attrs: { for: 'ui20-action-evidence' } }, 'Bằng chứng xác minh (bắt buộc khi Đã giải quyết)'),
      evidenceInput
    );

    const actionCards: HTMLElement[] = [];
    const syncActionUI = (): void => {
      if (draftNewStatus === 'RESOLVED') {
        evidenceGroup.classList.remove('is-hidden');
      } else {
        evidenceGroup.classList.add('is-hidden');
      }
      actionCards.forEach((cardEl, idx) => {
        const opt = ALERT_ACTION_OPTIONS[idx];
        if (!opt) return;
        if (opt.value === draftNewStatus) {
          cardEl.classList.add('radio-card--selected');
        } else {
          cardEl.classList.remove('radio-card--selected');
        }
      });
    };

    const radioGrid = createEl('div', { className: 'radio-card-grid' });
    for (const opt of ALERT_ACTION_OPTIONS) {
      const radioId = `ui20-act-${opt.value || 'keep'}`;
      const radio = createEl('input', {
        id: radioId,
        attrs: {
          type: 'radio',
          name: 'ui20-alert-status',
          value: opt.value,
          checked: draftNewStatus === opt.value
        },
        on: {
          change: () => {
            if (radio.checked) {
              draftNewStatus = opt.value;
              syncActionUI();
            }
          }
        }
      }) as HTMLInputElement;
      const card = createEl(
        'label',
        {
          className: `radio-card${draftNewStatus === opt.value ? ' radio-card--selected' : ''}`,
          attrs: { for: radioId }
        },
        radio,
        createEl(
          'span',
          { className: 'radio-card__body' },
          createEl('strong', {}, opt.title),
          createEl('span', { className: 'field-hint' }, opt.desc)
        )
      );
      actionCards.push(card);
      radioGrid.appendChild(card);
    }

    const submitBtn = createEl(
      'button',
      {
        className: 'btn btn--primary control primary',
        attrs: { type: 'button' },
        on: {
          click: () => {
            draftNote = noteInput.value;
            draftEvidence = evidenceInput.value;

            const nextStatus = draftNewStatus === '' ? null : draftNewStatus;
            const err = validateAlertActionInput({
              note: draftNote,
              newStatus: nextStatus,
              verificationEvidence: draftEvidence
            });
            if (err) {
              showStatus('error', err);
              return;
            }

            const cmd: AlertActionCommandDto = {
              expectedVersion: detail.alert.version,
              note: draftNote.trim(),
              newStatus: nextStatus,
              verificationEvidence: draftEvidence.trim() || null
            };

            submitBtn.disabled = true;
            void (async () => {
              try {
                const updated = await api.recordMonitoringAlertAction(detail.alert.alertId, cmd);
                if (disposed) return;
                selectedAlert = updated;
                draftNewStatus = '';
                draftNote = '';
                draftEvidence = '';
                showStatus(
                  'success',
                  `Đã ghi nhận xử lý (${alertStatusLabel(updated.alert.status)} · v${updated.alert.version}).`
                );
                await loadDashboard(currentPage);
                renderAlertDetail();
              } catch (error) {
                if (disposed) return;
                if (error instanceof ApiHttpError) {
                  if (error.status === 401) {
                    return;
                  }
                  if (error.status === 409) {
                    showStatus(
                      'warn',
                      `${error.message} Đã tải lại chi tiết cảnh báo; không tự thử lại.`
                    );
                    await openAlertDetail(detail.alert.alertId);
                    await loadDashboard(currentPage);
                    return;
                  }
                  showStatus('error', error.message);
                  return;
                }
                showStatus('error', error instanceof Error ? error.message : 'Ghi nhận xử lý thất bại.');
              } finally {
                if (!disposed) {
                  submitBtn.disabled = false;
                }
              }
            })();
          }
        }
      },
      'Lưu ghi nhận (O03)'
    ) as HTMLButtonElement;

    const actionsHistory =
      detail.actions.length === 0
        ? createEl('p', { className: 'empty-state' }, 'Chưa có ghi nhận xử lý nào.')
        : createEl(
            'ul',
            { className: 'timeline' },
            ...detail.actions.map((act) =>
              createEl(
                'li',
                { className: 'timeline__item' },
                createEl(
                  'span',
                  {},
                  `${act.note}${act.verificationEvidence ? ` [Bằng chứng: ${act.verificationEvidence}]` : ''}`
                ),
                createEl('span', { className: 'timeline__time' }, act.createdAt)
              )
            )
          );

    const kvGrid = createEl(
      'div',
      { className: 'detail-kv' },
      createEl(
        'div',
        { className: 'detail-kv__item' },
        createEl('span', { className: 'detail-kv__label' }, 'Phân hệ / Mức độ'),
        createEl('span', { className: 'detail-kv__val' }, `${detail.alert.subsystem} · ${detail.alert.severity}`)
      ),
      createEl(
        'div',
        { className: 'detail-kv__item' },
        createEl('span', { className: 'detail-kv__label' }, 'Trạng thái & Phiên bản'),
        createEl(
          'span',
          { className: 'detail-kv__val tabular' },
          `${alertStatusLabel(detail.alert.status)} (v${detail.alert.version})`
        )
      ),
      createEl(
        'div',
        { className: 'detail-kv__item' },
        createEl('span', { className: 'detail-kv__label' }, 'Phạm vi ảnh hưởng'),
        createEl(
          'span',
          { className: 'detail-kv__val' },
          detail.affected.runId
            ? `Run ${detail.affected.runId} · ${detail.affected.lotCount ?? 0} lô · ${detail.affected.retryStatus ?? '—'}`
            : 'Không gắn lượt chạy cụ thể'
        )
      )
    );

    detailSlot.appendChild(
      createCard({
        title: `Cảnh báo: ${detail.alert.summary}`,
        subtitle: `Mã cảnh báo: ${detail.alert.alertId}`,
        headerRight: createEl(
          'div',
          { className: 'meta-line' },
          createBadge('Chỉ đọc (O02)', 'info'),
          createBadge(alertStatusLabel(detail.alert.status), alertStatusTone(detail.alert.status))
        ),
        body: [
          kvGrid,
          createEl('div', { className: 'subpanel' }, createEl('h3', {}, 'Lịch sử ghi nhận'), actionsHistory),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('span', { className: 'label' }, 'Ghi nhận xử lý cảnh báo (O03)'),
            radioGrid
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui20-action-note' } }, 'Ghi chú xử lý (1–2000 ký tự)'),
            noteInput
          ),
          evidenceGroup
        ],
        footer: createEl('div', { className: 'actions' }, submitBtn)
      })
    );
  }

  const poller = new MonitoringPoller({
    intervalMs: pollIntervalMs,
    isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
    onTick: async () => {
      if (!disposed) {
        await loadDashboard(currentPage, true);
      }
    }
  });

  const handleVisibilityChange = (): void => {
    if (!disposed && typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
      void poller.tick();
    }
  };

  renderFilters();
  void loadDashboard(1);

  poller.start();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return () => {
    disposed = true;
    poller.stop();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}
