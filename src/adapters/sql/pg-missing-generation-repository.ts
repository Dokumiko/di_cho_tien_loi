import type { Pool } from 'pg';
import type { Id } from '../../contracts/common.js';
import type {
  GenerationResultCode,
  MissingGenerationRepository,
  NewMissingGenerationRecord,
  StoredMissingGeneration
} from '../../contracts/meal.js';
import type { TxContext } from '../../contracts/tx.js';
import { acquireCatalogSharedLock } from './catalog-lock.js';
import { rethrowMappedUniqueViolation } from './pg-errors.js';
import { getPgClient } from './pg-tx-manager.js';

/**
 * PostgreSQL adapter for `MissingGenerationRepository` (TKCT-BT-1.0, CD-04, CSDL §5.3, TX-03).
 * Uses parameterized SQL exclusively; never commits or rolls back caller-provided `tx`.
 */

interface MissingGenerationRow {
  readonly generation_id: string;
  readonly requested_by: string;
  readonly scope_id: string;
  readonly plan_id: string;
  readonly target_list_id: string | null;
  readonly idempotency_key: string;
  readonly request_hash: string;
  readonly plan_version: number;
  readonly inventory_version: number;
  readonly target_version_before: number | null;
  readonly result_code: GenerationResultCode;
  readonly committed_at: Date;
}

export class PostgresMissingGenerationRepository implements MissingGenerationRepository {
  constructor(private readonly pool: Pool) {}

  async acquireCatalogSharedLock(tx: TxContext): Promise<void> {
    const client = getPgClient(tx);
    await acquireCatalogSharedLock(client);
  }

  async lockDataScope(tx: TxContext, scopeId: Id): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `SELECT scope_id
       FROM data_scope
       WHERE scope_id = $1
       FOR UPDATE`,
      [scopeId]
    );
  }

  async findCommitted(
    tx: TxContext,
    actorId: Id,
    idempotencyKey: string
  ): Promise<StoredMissingGeneration | null> {
    const client = getPgClient(tx);
    const res = await client.query<MissingGenerationRow>(
      `SELECT
         mg.generation_id,
         mg.requested_by,
         mp.scope_id,
         mg.plan_id,
         mg.target_list_id,
         mg.idempotency_key,
         mg.request_hash,
         mg.plan_version,
         mg.inventory_version,
         mg.target_version_before,
         mg.result_code,
         mg.committed_at
       FROM missing_generation mg
       JOIN meal_plan mp ON mp.plan_id = mg.plan_id
       WHERE mg.requested_by = $1
         AND mg.idempotency_key = $2
       LIMIT 1`,
      [actorId, idempotencyKey]
    );

    const row = res.rows[0];
    if (!row) {
      return null;
    }

    const committedAt = row.committed_at.toISOString();
    return {
      generationId: row.generation_id,
      requestedBy: row.requested_by,
      scopeId: row.scope_id,
      planId: row.plan_id,
      targetListId: row.target_list_id,
      idempotencyKey: row.idempotency_key,
      requestHash: row.request_hash,
      planVersion: row.plan_version,
      inventoryVersion: row.inventory_version,
      targetVersionBefore: row.target_version_before,
      resultCode: row.result_code,
      committedAt,
      receipt: {
        generationId: row.generation_id,
        resultCode: row.result_code,
        listId: row.result_code === 'UPDATED' ? row.target_list_id : null,
        committedAt
      }
    };
  }

  async insertCommitted(tx: TxContext, record: NewMissingGenerationRecord): Promise<void> {
    const client = getPgClient(tx);
    try {
      await client.query(
        `INSERT INTO missing_generation (
           generation_id,
           requested_by,
           plan_id,
           target_list_id,
           idempotency_key,
           request_hash,
           plan_version,
           inventory_version,
           target_version_before,
           result_code,
           committed_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz)`,
        [
          record.generationId,
          record.requestedBy,
          record.planId,
          record.targetListId,
          record.idempotencyKey,
          record.requestHash,
          record.planVersion,
          record.inventoryVersion,
          record.targetVersionBefore,
          record.resultCode,
          record.committedAt
        ]
      );
    } catch (error) {
      rethrowMappedUniqueViolation(error, ['MISSING_GENERATION_IDEMPOTENCY']);
    }
  }
}
