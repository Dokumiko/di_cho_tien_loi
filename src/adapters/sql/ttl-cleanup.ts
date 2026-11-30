import type { Pool } from 'pg';
import type { Clock } from '../../contracts/common.js';

/**
 * Operational TTL cleanup job (TKCT-BT-1.0, Q7).
 *
 * Cleans ONLY:
 * - Expired/revoked ACCESS_SESSION older than `sessionRetentionDays` (default 7)
 * - OPERATION_SAMPLE older than `sampleRetentionDays` (default 30)
 * - Unreferenced terminal AI_REQUEST (+ cascaded AI_CANDIDATE/child tables) older than
 *   `unreferencedAiRetentionDays` (default 30)
 *
 * NEVER deletes inventory ledger, purchase records, meal plans, missing generations,
 * expiry reminders, or audit events.
 */

export interface TtlCleanupPolicy {
  readonly sessionRetentionDays: number;
  readonly sampleRetentionDays: number;
  readonly unreferencedAiRetentionDays: number;
}

export interface TtlCleanupResult {
  readonly deletedSessions: number;
  readonly deletedSamples: number;
  readonly deletedAiRequests: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const TTL_CLEANUP_ADVISORY_LOCK_KEY = 910002;

function assertPositiveDays(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer, got ${value}`);
  }
}

export async function runTtlCleanup(
  pool: Pool,
  clock: Clock,
  policy: TtlCleanupPolicy
): Promise<TtlCleanupResult> {
  assertPositiveDays(policy.sessionRetentionDays, 'sessionRetentionDays');
  assertPositiveDays(policy.sampleRetentionDays, 'sampleRetentionDays');
  assertPositiveDays(policy.unreferencedAiRetentionDays, 'unreferencedAiRetentionDays');

  const nowMs = clock.now().getTime();
  const sessionCutoff = new Date(nowMs - policy.sessionRetentionDays * MS_PER_DAY).toISOString();
  const sampleCutoff = new Date(nowMs - policy.sampleRetentionDays * MS_PER_DAY).toISOString();
  const aiCutoff = new Date(nowMs - policy.unreferencedAiRetentionDays * MS_PER_DAY).toISOString();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const lockRes = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_xact_lock($1) AS acquired',
      [TTL_CLEANUP_ADVISORY_LOCK_KEY]
    );
    if (!lockRes.rows[0]?.acquired) {
      await client.query('COMMIT');
      return {
        deletedSessions: 0,
        deletedSamples: 0,
        deletedAiRequests: 0
      };
    }

    const sessionRes = await client.query(
      `DELETE FROM access_session
       WHERE (revoked_at IS NOT NULL AND revoked_at < $1::timestamptz)
          OR expires_at < $1::timestamptz`,
      [sessionCutoff]
    );

    const sampleRes = await client.query(
      `DELETE FROM operation_sample
       WHERE observed_at < $1::timestamptz`,
      [sampleCutoff]
    );

    const aiRes = await client.query(
      `DELETE FROM ai_request r
       WHERE r.status IN ('SUCCEEDED', 'FAILED')
         AND COALESCE(r.completed_at, r.started_at) < $1::timestamptz
         AND NOT EXISTS (
           SELECT 1
           FROM ai_candidate c
           JOIN meal_dish md ON md.candidate_id = c.candidate_id
           WHERE c.request_id = r.request_id
         )
         AND NOT EXISTS (
           SELECT 1
           FROM ai_candidate c
           JOIN recipe rec ON rec.source_candidate_id = c.candidate_id
           WHERE c.request_id = r.request_id
         )`,
      [aiCutoff]
    );

    await client.query('COMMIT');

    return {
      deletedSessions: sessionRes.rowCount ?? 0,
      deletedSamples: sampleRes.rowCount ?? 0,
      deletedAiRequests: aiRes.rowCount ?? 0
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
