import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Id, Instant, Version } from '../../contracts/common.js';

/**
 * Shared SQL helper for upserting a PENDING `reminder_task` row inside an open transaction
 * (TKCT-BT-1.0, CSDL §5.5, SQ-06/SQ-07a, B1-08).
 */

const MAX_CORRELATION_LENGTH = 100;

export interface UpsertPendingReminderTaskParams {
  readonly lotId: Id;
  readonly requestedLotVersion: Version;
  readonly nextAttemptAt: Instant;
  readonly correlationId: string;
}

export async function upsertPendingReminderTask(
  client: PoolClient,
  params: UpsertPendingReminderTaskParams
): Promise<void> {
  const trimmedCorr = params.correlationId.trim();
  const safeCorr =
    trimmedCorr.length > 0 ? trimmedCorr.slice(0, MAX_CORRELATION_LENGTH) : randomUUID();

  await client.query(
    `INSERT INTO reminder_task (
       lot_id,
       requested_lot_version,
       status,
       attempts,
       next_attempt_at,
       last_error_code,
       correlation_id,
       version_no
     ) VALUES (
       $1, $2, 'PENDING', 0, $3::timestamptz, NULL, $4, 1
     )
     ON CONFLICT (lot_id) DO UPDATE
     SET requested_lot_version = EXCLUDED.requested_lot_version,
         status = 'PENDING',
         attempts = 0,
         next_attempt_at = EXCLUDED.next_attempt_at,
         last_error_code = NULL,
         correlation_id = EXCLUDED.correlation_id,
         version_no = reminder_task.version_no + 1`,
    [params.lotId, params.requestedLotVersion, params.nextAttemptAt, safeCorr]
  );
}
