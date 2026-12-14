/**
 * UI-20 Giám sát hệ thống (TKCT-BT-1.0, UC-16 A1–A4/E1–E3, ST-42, O01–O03), giao diện v4
 * (mockup-v4 admin-monitoring.html, T08).
 * - Làm mới định kỳ UI_MONITOR_POLL_INTERVAL_MS=60000 khi trang mở (không WebSocket).
 * - Số liệu: chỉ hiện giá trị khi nguồn đo có số; chưa có mẫu hoặc mất số liệu thì "—" kèm lời giải
 *   thích, KHÔNG hiện 0% giả.
 * - Cảnh báo dạng dòng phẳng; bấm dòng mở chi tiết (O02, chỉ đọc) và ghi cách xử lý (O03):
 *   Giữ nguyên | Đã nhận | Đã giải quyết (bắt buộc bằng chứng); 409 tải lại, không tự gửi lại.
 * - Không có nút chạy nhắc hạn, không mở tủ lạnh người dùng. Không mã chỉ số, không giờ ISO (AC-12).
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
import {
  adminErrorText,
  adminField,
  createAdminPage,
  createAdminTable,
  createAdminTools,
  createEmptyRow,
  createFacts,
  createStatusCell,
  formatAdminTime,
  showAdminFlash
} from './admin-kit.js';
import type { MetricChartStatus } from './charts.js';
import { DEFAULT_UI_MONITOR_POLL_INTERVAL_MS, getClientRuntimeConfig } from './client-config.js';
import { createPaginationBar, createSkeletonPlaceholder } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { createButton } from './ui-kit.js';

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
  readonly kpiValue: string;
  readonly kpiHint: string;
  readonly chartStatus: MetricChartStatus;
  readonly chartDisplayValue: string;
}

export function formatAiStatsDisplay(ai: AiStatsDto): FormattedSubsystemStatsDisplay {
  if (ai.status === 'MISSING') {
    const lastSeen = ai.lastCollectedAt ? ` (mốc cuối: ${ai.lastCollectedAt})` : '';
    return {
      statusLabel: `Thiếu nguồn${lastSeen}`,
      kpiValue: '—',
      kpiHint: ai.lastCollectedAt
        ? `Thiếu nguồn đo AI (mốc cuối: ${ai.lastCollectedAt})`
        : 'Thiếu nguồn đo AI (MISSING)',
      chartStatus: 'MISSING',
      chartDisplayValue: '—',
    };
  }

  if (ai.status === 'EMPTY' || ai.requests === null || ai.requests <= 0) {
    return {
      statusLabel: 'Chưa có mẫu',
      kpiValue: '—',
      kpiHint: 'Chưa có yêu cầu AI trong kỳ',
      chartStatus: 'EMPTY',
      chartDisplayValue: '—',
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
    kpiValue: String(requests),
    kpiHint: `Trực tiếp ${direct} · Fallback ${fallback} (${fallbackPct}%)`,
    chartStatus: 'AVAILABLE',
    chartDisplayValue: `${direct}/${requests} trực tiếp`,
  };
}

export function formatRunStatsDisplay(reminder: RunStatsDto): FormattedSubsystemStatsDisplay {
  if (reminder.status === 'MISSING') {
    const lastSeen = reminder.lastCollectedAt ? ` (mốc cuối: ${reminder.lastCollectedAt})` : '';
    return {
      statusLabel: `Thiếu nguồn${lastSeen}`,
      kpiValue: '—',
      kpiHint: reminder.lastCollectedAt
        ? `Thiếu nguồn đo nhắc hạn (mốc cuối: ${reminder.lastCollectedAt})`
        : 'Thiếu nguồn đo nhắc hạn (MISSING)',
      chartStatus: 'MISSING',
      chartDisplayValue: '—',
    };
  }

  const pending = reminder.pendingTaskCount ?? 0;
  if (reminder.status === 'EMPTY' || reminder.runs === null || reminder.runs.total <= 0) {
    return {
      statusLabel: 'Chưa có mẫu',
      kpiValue: '—',
      kpiHint:
        reminder.pendingTaskCount !== null && reminder.pendingTaskCount > 0
          ? `Chưa có lượt chạy trong kỳ · Chờ xử lý ${reminder.pendingTaskCount}`
          : 'Chưa có lượt chạy nhắc hạn trong kỳ',
      chartStatus: 'EMPTY',
      chartDisplayValue: '—',
    };
  }

  const totalRuns = reminder.runs.total;
  const pageItems = reminder.runs.items;
  const succeededRuns = pageItems.filter((r) => r.status === 'SUCCEEDED').length;
  const partialRuns = pageItems.filter((r) => r.status === 'PARTIAL').length;
  const failedRuns = pageItems.filter((r) => r.status === 'FAILED').length;
  const chartStatus: MetricChartStatus = partialRuns > 0 ? 'PARTIAL' : 'AVAILABLE';

  return {
    statusLabel: partialRuns > 0 ? 'Xử lý một phần' : 'Khả dụng',
    kpiValue: String(totalRuns),
    kpiHint: `Hoàn tất ${succeededRuns} · Một phần ${partialRuns} · Lỗi ${failedRuns} · Hàng đợi ${pending}`,
    chartStatus,
    chartDisplayValue:
      pageItems.length > 0 ? `${succeededRuns}/${pageItems.length} hoàn tất` : `${totalRuns} lượt`,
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
}[] = [
  { value: '', title: 'Giữ nguyên' },
  { value: 'ACKNOWLEDGED', title: 'Đang xử lý' },
  { value: 'RESOLVED', title: 'Đã xong' }
];

const SEVERITY_LABEL: Readonly<Record<AlertSeverityDto, string>> = {
  INFO: 'Thông tin',
  WARNING: 'Cảnh báo',
  ERROR: 'Lỗi',
  CRITICAL: 'Nghiêm trọng'
};

function severityTone(severity: AlertSeverityDto): 'ok' | 'soon' | 'late' {
  if (severity === 'INFO') return 'ok';
  if (severity === 'WARNING') return 'soon';
  return 'late';
}

function alertStatusTone(status: AlertStatusDto): 'late' | 'soon' | 'ok' {
  if (status === 'OPEN') return 'late';
  if (status === 'ACKNOWLEDGED') return 'soon';
  return 'ok';
}

/** Tên phần hệ thống đời thường (mã phân hệ không hiện ra màn). */
export function subsystemLabel(subsystem: string): string {
  const key = subsystem.trim().toUpperCase();
  if (key === 'AI') return 'Gợi ý món';
  if (key === 'REMINDER') return 'Nhắc hạn';
  return 'Hệ thống';
}

/**
 * Tiêu đề cảnh báo dựng ở máy khách từ phần hệ thống + mức (AC-12): câu tóm tắt gốc của máy chủ
 * chỉ hiện trong mục thu gọn "Chi tiết kỹ thuật" của khung chi tiết.
 */
export function alertTitle(alert: { readonly subsystem: string; readonly severity: AlertSeverityDto }): string {
  const part = subsystemLabel(alert.subsystem).toLowerCase();
  return alert.severity === 'INFO' ? `Thông báo về ${part}` : `Sự cố ${part}`;
}

const METRIC_LABEL: Readonly<Record<MetricViewDto['code'], string>> = {
  API_P95: 'Thời gian phản hồi (95% yêu cầu)',
  API_ERROR_RATE: 'Tỉ lệ lỗi máy chủ'
};

function missingHint(lastCollectedAt: string | null): string {
  const at = formatAdminTime(lastCollectedAt);
  return at ? `Mất số liệu, lần cuối ${at}` : 'Mất số liệu';
}

interface Kpi {
  readonly label: string;
  readonly value: string;
  readonly hint: string;
}

/** Ô số liệu trên màn: không dùng nhãn kỹ thuật, không giờ ISO (AC-12). */
export function buildMonitoringKpis(snapshot: MonitoringSnapshotDto): readonly Kpi[] {
  const kpis: Kpi[] = snapshot.metrics.map((m) => {
    if (m.status === 'MISSING') return { label: METRIC_LABEL[m.code] ?? 'Chỉ số', value: '—', hint: missingHint(m.lastCollectedAt) };
    if (m.status === 'EMPTY' || m.value === null) return { label: METRIC_LABEL[m.code] ?? 'Chỉ số', value: '—', hint: 'Chưa có mẫu' };
    return { label: METRIC_LABEL[m.code] ?? 'Chỉ số', value: formatMetricDisplay(m).valueLabel, hint: '1 giờ qua' };
  });

  const ai = formatAiStatsDisplay(snapshot.ai);
  kpis.push({
    label: 'Gợi ý món',
    value: ai.chartStatus === 'AVAILABLE' ? ai.chartDisplayValue : '—',
    hint:
      ai.chartStatus === 'MISSING'
        ? missingHint(snapshot.ai.lastCollectedAt)
        : ai.chartStatus === 'EMPTY'
          ? 'Chưa có yêu cầu trong kỳ'
          : `${snapshot.ai.fallbackRequests ?? 0} lần dùng chế độ dự phòng`
  });

  const run = formatRunStatsDisplay(snapshot.reminder);
  kpis.push({
    label: 'Nhắc hạn',
    value: run.chartStatus === 'MISSING' || run.chartStatus === 'EMPTY' ? '—' : run.chartDisplayValue,
    hint: run.chartStatus === 'MISSING' ? missingHint(snapshot.reminder.lastCollectedAt) : run.kpiHint
  });
  return kpis;
}

type RangeKey = '' | '24h' | '7d' | '30d';
const RANGE_MS: Readonly<Record<Exclude<RangeKey, ''>, number>> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000
};

export interface Ui20MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly pollIntervalMs?: number;
}

export function mountUi20Monitoring(options: Ui20MountOptions): () => void {
  const { container, api, pollIntervalMs = getClientRuntimeConfig().uiMonitorPollIntervalMs } = options;
  let disposed = false;
  let loadInFlight = false;
  let requestSeq = 0;

  let rangeKey: RangeKey = '';
  let severityFilter: '' | AlertSeverityDto = '';
  let subsystemFilter = '';
  let currentPage = 1;

  let snapshot: MonitoringSnapshotDto | null = null;
  let selectedAlert: AlertDetailDto | null = null;

  let draftNewStatus: '' | 'ACKNOWLEDGED' | 'RESOLVED' = '';
  let draftNote = '';
  let draftEvidence = '';

  const page = createAdminPage({ title: 'Giám sát', emptyDetail: 'Chọn một cảnh báo để ghi cách xử lý.' });
  clearChildren(container);
  container.appendChild(page.root);

  function renderTools(): void {
    clearChildren(page.tools);
    page.tools.appendChild(
      createAdminTools({
        filters: [
          {
            id: 'ui20-range',
            label: 'Khoảng thời gian',
            value: rangeKey,
            options: [
              { value: '', label: 'Gần đây' },
              { value: '24h', label: '24 giờ qua' },
              { value: '7d', label: '7 ngày qua' },
              { value: '30d', label: '30 ngày qua' }
            ]
          },
          {
            id: 'ui20-severity',
            label: 'Mức',
            value: severityFilter,
            options: [
              { value: '', label: 'Mọi mức' },
              ...(['INFO', 'WARNING', 'ERROR', 'CRITICAL'] as const).map((s) => ({ value: s, label: SEVERITY_LABEL[s] }))
            ]
          },
          {
            id: 'ui20-subsystem',
            label: 'Phần',
            value: subsystemFilter,
            options: [
              { value: '', label: 'Mọi phần' },
              { value: 'AI', label: 'Gợi ý món' },
              { value: 'REMINDER', label: 'Nhắc hạn' }
            ]
          }
        ],
        onApply: ({ filters }) => {
          rangeKey = (filters[0] ?? '') as RangeKey;
          severityFilter = (filters[1] ?? '') as '' | AlertSeverityDto;
          subsystemFilter = filters[2] ?? '';
          void loadDashboard(1);
        }
      })
    );
  }

  function rangeQuery(): { from?: string; to?: string } {
    if (!rangeKey) return {};
    const to = new Date();
    return { from: new Date(to.getTime() - RANGE_MS[rangeKey]).toISOString(), to: to.toISOString() };
  }

  async function loadDashboard(nextPage = currentPage, isAutoPoll = false): Promise<void> {
    if (isAutoPoll && loadInFlight) return;
    const seq = ++requestSeq;
    loadInFlight = true;
    currentPage = nextPage;
    if (!snapshot) {
      clearChildren(page.list);
      page.list.appendChild(createSkeletonPlaceholder('Đang tải số liệu…', 4));
    }
    try {
      const data = await api.getMonitoringDashboard({
        ...rangeQuery(),
        severity: severityFilter || undefined,
        subsystem: subsystemFilter || undefined,
        page: currentPage,
        pageSize: 20
      });
      if (disposed || seq !== requestSeq) return;
      snapshot = data;
      const at = formatAdminTime(data.generatedAt);
      page.setNote(at ? `Cập nhật ${at}` : '');
      renderKpis();
      renderAlerts();
      if (!isAutoPoll && selectedAlert) renderAlertDetail();
    } catch (error) {
      if (disposed || seq !== requestSeq) return;
      if (error instanceof ApiHttpError && error.status === 401) {
        poller.stop();
        return;
      }
      clearChildren(page.list);
      const text = adminErrorText(error, 'Chưa tải được số liệu giám sát.');
      if (text) showAdminFlash(page.flash, 'error', text);
    } finally {
      if (seq === requestSeq) loadInFlight = false;
    }
  }

  function renderKpis(): void {
    clearChildren(page.top);
    if (!snapshot) return;
    page.top.appendChild(
      createEl(
        'dl',
        { className: 'adm-kpis' },
        ...buildMonitoringKpis(snapshot).map((k) =>
          createEl(
            'div',
            { className: 'adm-kpi' },
            createEl('dt', {}, k.label),
            createEl('dd', {}, k.value),
            createEl('dd', { className: 'adm-kpi__hint' }, k.hint)
          )
        )
      )
    );
  }

  function renderAlerts(): void {
    clearChildren(page.list);
    if (!snapshot) return;
    if (snapshot.alerts === null) {
      page.list.appendChild(createEl('p', { className: 'notice' }, 'Chưa đọc được danh sách cảnh báo. Trang tự thử lại sau ít phút.'));
      return;
    }
    if (snapshot.alerts.items.length === 0) {
      page.list.appendChild(createEmptyRow('Không có cảnh báo nào trong khoảng đang xem.'));
      return;
    }
    page.list.appendChild(
      createAdminTable({
        caption: 'Danh sách cảnh báo',
        columns: [{ label: 'Cảnh báo' }, { label: 'Mức' }, { label: 'Lúc' }, { label: 'Trạng thái', minor: true }],
        rows: snapshot.alerts.items.map((a) => ({
          key: a.alertId,
          title: alertTitle(a),
          sub: subsystemLabel(a.subsystem),
          cells: [
            createStatusCell(severityTone(a.severity), SEVERITY_LABEL[a.severity]),
            formatAdminTime(a.occurredAt),
            createStatusCell(alertStatusTone(a.status), alertStatusLabel(a.status))
          ],
          selected: selectedAlert?.alert.alertId === a.alertId,
          onOpen: () => void openAlertDetail(a.alertId)
        }))
      })
    );
    const pager = createPaginationBar({
      page: snapshot.alerts.page,
      pageSize: snapshot.alerts.pageSize,
      total: snapshot.alerts.total,
      onPageChange: (next) => void loadDashboard(next)
    });
    if (pager) page.list.appendChild(pager);
  }

  /** Mở chi tiết; sau 409 giữ nháp đang gõ và hiện câu báo trong khung MỚI. */
  async function openAlertDetail(alertId: string, conflictNotice?: string): Promise<void> {
    try {
      const detail = await api.getMonitoringAlert(alertId);
      if (disposed) return;
      selectedAlert = detail;
      if (!conflictNotice) {
        draftNewStatus = '';
        draftNote = '';
        draftEvidence = '';
      }
      renderAlerts();
      renderAlertDetail(conflictNotice);
    } catch (error) {
      if (disposed) return;
      if (conflictNotice) page.detail.close();
      const text = adminErrorText(error, 'Chưa mở được cảnh báo này.');
      if (text) showAdminFlash(page.flash, 'error', text);
    }
  }

  function renderAlertDetail(notice?: string): void {
    const detail = selectedAlert;
    if (!detail) return;
    const formFlash = createEl('div', { className: 'adm-detail__flash' });

    const noteInput = createEl('textarea', {
      id: 'ui20-action-note',
      className: 'input',
      attrs: { rows: '3', placeholder: 'Ví dụ: tăng thời gian chờ, đã báo nhà cung cấp' },
      on: {
        input: () => {
          draftNote = noteInput.value;
        }
      }
    });
    noteInput.value = draftNote;

    const evidenceInput = createEl('input', {
      id: 'ui20-action-evidence',
      className: 'input',
      attrs: { type: 'text', value: draftEvidence },
      on: {
        input: () => {
          draftEvidence = evidenceInput.value;
        }
      }
    });
    const evidenceField = adminField('ui20-action-evidence', 'Cách đã kiểm tra là ổn', evidenceInput, 'Bắt buộc khi chọn Đã xong.');
    if (draftNewStatus !== 'RESOLVED') evidenceField.classList.add('is-hidden');

    const choices = createEl(
      'div',
      { className: 'choices' },
      ...ALERT_ACTION_OPTIONS.map((opt) => {
        const radio = createEl('input', {
          id: `ui20-act-${opt.value || 'keep'}`,
          attrs: { type: 'radio', name: 'ui20-alert-status', value: opt.value, checked: draftNewStatus === opt.value },
          on: {
            change: () => {
              if (!radio.checked) return;
              draftNewStatus = opt.value;
              if (draftNewStatus === 'RESOLVED') evidenceField.classList.remove('is-hidden');
              else evidenceField.classList.add('is-hidden');
            }
          }
        });
        return createEl('label', { className: 'choice' }, radio, createEl('span', {}, opt.title));
      })
    );

    const saveBtn: HTMLButtonElement = createButton('Lưu ghi chú', {
      kind: 'primary',
      block: true,
      onClick: () => {
        draftNote = noteInput.value;
        draftEvidence = evidenceInput.value;
        const nextStatus = draftNewStatus === '' ? null : draftNewStatus;
        const err = validateAlertActionInput({ note: draftNote, newStatus: nextStatus, verificationEvidence: draftEvidence });
        if (err) {
          showAdminFlash(formFlash, 'error', err);
          return;
        }
        const cmd: AlertActionCommandDto = {
          expectedVersion: detail.alert.version,
          note: draftNote.trim(),
          newStatus: nextStatus,
          verificationEvidence: draftEvidence.trim() || null
        };
        saveBtn.disabled = true;
        void (async () => {
          try {
            const updated = await api.recordMonitoringAlertAction(detail.alert.alertId, cmd);
            if (disposed) return;
            selectedAlert = updated;
            draftNewStatus = '';
            draftNote = '';
            draftEvidence = '';
            showAdminFlash(page.flash, 'success', 'Đã ghi cách xử lý.');
            // loadDashboard (không phải lượt tự làm mới) tự vẽ lại khung chi tiết.
            await loadDashboard(currentPage);
          } catch (error) {
            if (disposed) return;
            const text = adminErrorText(error, 'Chưa lưu được ghi chú.');
            if (error instanceof ApiHttpError && error.status === 409) {
              await loadDashboard(currentPage);
              await openAlertDetail(detail.alert.alertId, text ?? 'Chưa lưu được ghi chú.');
              return;
            }
            if (text) showAdminFlash(formFlash, 'error', text);
          } finally {
            saveBtn.disabled = false;
          }
        })();
      }
    });

    const history =
      detail.actions.length === 0
        ? createEl('p', { className: 'hint' }, 'Chưa có ghi chú xử lý nào.')
        : createEl(
            'ul',
            { className: 'adm-timeline' },
            ...detail.actions.map((act) =>
              createEl(
                'li',
                {},
                createEl('b', {}, formatAdminTime(act.createdAt)),
                `: ${act.note}${act.verificationEvidence ? ` (đã kiểm tra: ${act.verificationEvidence})` : ''}`
              )
            )
          );

    const affected = detail.affected.runId
      ? `Một lượt nhắc hạn${detail.affected.lotCount !== null ? `, ${detail.affected.lotCount} món đồ trong tủ` : ''}`
      : 'Không gắn với lượt chạy nào';

    page.detail.open({
      title: alertTitle(detail.alert),
      body: [
        formFlash,
        createFacts([
          ['Phần', subsystemLabel(detail.alert.subsystem)],
          ['Mức', SEVERITY_LABEL[detail.alert.severity]],
          ['Lúc', formatAdminTime(detail.alert.occurredAt)],
          ['Trạng thái', alertStatusLabel(detail.alert.status)],
          ['Ảnh hưởng', affected]
        ]),
        createEl(
          'details',
          { className: 'adm-more' },
          createEl('summary', {}, 'Chi tiết kỹ thuật'),
          createEl('p', { className: 'adm-snippet' }, detail.alert.summary)
        ),
        createEl('div', { className: 'field' }, createEl('span', { className: 'label' }, 'Đã ghi'), history),
        createEl(
          'div',
          { className: 'form' },
          createEl(
            'fieldset',
            { className: 'field adm-group' },
            createEl('legend', { className: 'label' }, 'Trạng thái'),
            choices
          ),
          adminField('ui20-action-note', 'Cách đã xử lý', noteInput),
          evidenceField
        )
      ],
      foot: [saveBtn],
      onClose: () => {
        selectedAlert = null;
        if (!disposed) renderAlerts();
      }
    });
    if (notice) showAdminFlash(formFlash, 'warn', notice);
  }

  const poller = new MonitoringPoller({
    intervalMs: pollIntervalMs,
    isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
    onTick: async () => {
      if (!disposed) await loadDashboard(currentPage, true);
    }
  });

  const handleVisibilityChange = (): void => {
    if (!disposed && typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
      void poller.tick();
    }
  };

  renderTools();
  void loadDashboard(1);

  poller.start();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return () => {
    disposed = true;
    poller.stop();
    page.dispose();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };
}
