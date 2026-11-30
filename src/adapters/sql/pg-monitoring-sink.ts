import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { Clock, Id } from '../../contracts/common.js';
import type {
  MonitoringSink,
  OperationSampleInput,
  SafeAlertEvent
} from '../../contracts/monitoring.js';

const MAX_CODE_LENGTH = 64;
const MAX_CORRELATION_LENGTH = 128;
const MAX_SUMMARY_LENGTH = 1000;

export interface MonitoringSinkOptions {
  readonly onInternalError?: (error: unknown, operation: 'recordSample' | 'raiseAlert') => void;
}

function clampString(value: string, maxLength: number, fallback: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return fallback;
  }
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

/**
 * PostgreSQL monitoring sink (TKCT-BT-1.0, Sequence/TV5).
 * Always writes on its own pool connection and swallows internal errors
 * so telemetry outages can never fail or roll back a business transaction.
 */
export class PostgresMonitoringSinkAdapter implements MonitoringSink {
  private readonly onInternalError?: (
    error: unknown,
    operation: 'recordSample' | 'raiseAlert'
  ) => void;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock,
    options: MonitoringSinkOptions = {}
  ) {
    this.onInternalError = options.onInternalError;
  }

  async recordSample(sample: OperationSampleInput): Promise<void> {
    try {
      const sampleId = randomUUID();
      const subsystem = clampString(sample.subsystem, MAX_CODE_LENGTH, 'UNKNOWN');
      const operationCode = clampString(sample.operationCode, MAX_CODE_LENGTH, 'UNKNOWN');
      const correlationId = clampString(sample.correlationId, MAX_CORRELATION_LENGTH, randomUUID());
      const responseMs =
        Number.isFinite(sample.responseMs) && sample.responseMs >= 0
          ? Math.round(sample.responseMs)
          : 0;
      const observedAt = sample.observedAt ?? this.clock.nowInstant();

      await this.pool.query(
        `INSERT INTO operation_sample (
           sample_id,
           subsystem,
           operation_code,
           observed_at,
           response_ms,
           outcome,
           correlation_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [sampleId, subsystem, operationCode, observedAt, responseMs, sample.outcome, correlationId]
      );
    } catch (error) {
      this.onInternalError?.(error, 'recordSample');
    }
  }

  async raiseAlert(safeEvent: SafeAlertEvent): Promise<Id | null> {
    try {
      const alertId = randomUUID();
      const subsystem = clampString(safeEvent.subsystem, MAX_CODE_LENGTH, 'UNKNOWN');
      const summary = clampString(safeEvent.summary, MAX_SUMMARY_LENGTH, 'System alert');
      const correlationId = clampString(
        safeEvent.correlationId,
        MAX_CORRELATION_LENGTH,
        randomUUID()
      );
      const occurredAt = safeEvent.occurredAt ?? this.clock.nowInstant();

      await this.pool.query(
        `INSERT INTO system_alert (
           alert_id,
           subsystem,
           severity,
           summary,
           status,
           correlation_id,
           occurred_at,
           version_no
         ) VALUES ($1, $2, $3, $4, 'OPEN', $5, $6, 1)`,
        [alertId, subsystem, safeEvent.severity, summary, correlationId, occurredAt]
      );

      return alertId;
    } catch (error) {
      this.onInternalError?.(error, 'raiseAlert');
      return null;
    }
  }
}
