import type { AiStats } from './ai-recipes.js';
import type {
  DecimalString,
  Id,
  Instant,
  Page,
  PageQuery,
  Version
} from './common.js';
import type { RunStats } from './reminders.js';
import type { TxContext } from './tx.js';

/**
 * Operational monitoring sink & query/alert contracts
 * (TKCT-BT-1.0, CD-05, Sequence/TV5 SQ-16a/SQ-16b, API_Backend §5.5 O01–O03, DB-T19).
 * Telemetry failures must never abort or roll back business transactions.
 */

export type SampleOutcome = 'SUCCESS' | 'ERROR';
export type AlertSeverity = 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
export type MetricStatus = 'AVAILABLE' | 'EMPTY' | 'MISSING';

export const ALERT_SEVERITIES: readonly AlertSeverity[] = [
  'INFO',
  'WARNING',
  'ERROR',
  'CRITICAL'
];

export interface OperationSampleInput {
  readonly subsystem: string;
  readonly operationCode: string;
  readonly responseMs: number;
  readonly outcome: SampleOutcome;
  readonly correlationId: string;
  readonly observedAt?: Instant;
}

export interface SafeAlertEvent {
  readonly subsystem: string;
  readonly severity: AlertSeverity;
  readonly summary: string;
  readonly correlationId: string;
  readonly occurredAt?: Instant;
}

export interface MonitoringSink {
  recordSample(sample: OperationSampleInput): Promise<void>;
  raiseAlert(safeEvent: SafeAlertEvent): Promise<Id | null>;
}

// ============================================================================
// Monitoring Query & Alert Management DTOs (O01–O03)
// ============================================================================

export interface MetricSample {
  readonly responseMs: number;
  readonly outcome: SampleOutcome;
  readonly observedAt: Instant;
}

export interface MetricSamplesResult {
  readonly status: 'OK' | 'MISSING';
  readonly samples: readonly MetricSample[];
  readonly lastCollectedAt: Instant | null;
}

export interface MetricView {
  readonly code: 'API_P95' | 'API_ERROR_RATE';
  readonly value: DecimalString | null;
  readonly unit: 'ms' | 'ratio';
  readonly status: MetricStatus;
  readonly lastCollectedAt: Instant | null;
  readonly source: 'OPERATION_SAMPLE';
}

export interface AlertSummary {
  readonly alertId: Id;
  readonly subsystem: string;
  readonly severity: AlertSeverity;
  readonly summary: string;
  readonly status: AlertStatus;
  readonly version: Version;
  readonly occurredAt: Instant;
}

export interface AlertActionView {
  readonly actionId: Id;
  readonly note: string;
  readonly verificationEvidence: string | null;
  readonly createdAt: Instant;
}

export interface AlertAffectedProjection {
  readonly runId: Id | null;
  readonly lotCount: number | null;
  readonly retryStatus: string | null;
}

export interface AlertDetail {
  readonly alert: AlertSummary;
  readonly actions: readonly AlertActionView[];
  readonly affected: AlertAffectedProjection;
}

export interface MonitoringFilter {
  readonly from: Instant;
  readonly to: Instant;
  readonly severity?: AlertSeverity;
  readonly subsystem?: string;
}

export interface MonitoringSnapshot {
  readonly generatedAt: Instant;
  readonly metrics: readonly MetricView[];
  readonly ai: AiStats;
  readonly reminder: RunStats;
  readonly alerts: Page<AlertSummary> | null;
}

export interface AlertActionCommand {
  readonly expectedVersion: Version;
  readonly note: string;
  readonly newStatus: 'ACKNOWLEDGED' | 'RESOLVED' | null;
  readonly verificationEvidence?: string | null;
}

export interface AlertRecord extends AlertSummary {
  readonly correlationId: string;
}

export interface InsertAlertActionInput {
  readonly alertId: Id;
  readonly actorId: Id;
  readonly note: string;
  readonly verificationEvidence: string | null;
  readonly createdAt: Instant;
}

export interface MonitoringRepository {
  readSamples(from: Instant, to: Instant): Promise<MetricSamplesResult>;

  findAlerts(filter: MonitoringFilter, page: PageQuery): Promise<Page<AlertSummary> | null>;

  getAlertDetail(alertId: Id, tx?: TxContext): Promise<AlertDetail | null>;

  lockAlert(tx: TxContext, alertId: Id): Promise<AlertRecord | null>;

  updateStatus(
    tx: TxContext,
    alertId: Id,
    nextStatus: AlertStatus,
    expectedVersion: Version
  ): Promise<boolean>;

  insertAction(tx: TxContext, action: InsertAlertActionInput): Promise<Id>;
}
