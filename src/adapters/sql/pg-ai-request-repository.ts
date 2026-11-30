import { randomUUID } from 'node:crypto';
import { Decimal } from 'decimal.js';
import type { Pool } from 'pg';
import type {
  AiRequestRepository,
  AiStats,
  AiSuggestionSourceKind,
  AiUsageReader,
  FinishAiRequestInput,
  StartAiRequestInput,
  SuggestedCandidateView,
  SuggestionView
} from '../../contracts/ai-recipes.js';
import type { Clock, Id, Instant } from '../../contracts/common.js';
import type { TxContext } from '../../contracts/tx.js';
import { ExactDecimal, formatCanonicalDecimal } from '../../domain/shared/decimal.js';
import { acquireCatalogSharedLock } from './catalog-lock.js';
import { getPgClient } from './pg-tx-manager.js';

/**
 * PostgreSQL adapter for the 6 AI tables (`[BT-R02]`, CSDL §5.5, SQ-11) and H4 `AiUsageReader`:
 * - `ai_request`
 * - `ai_request_diner` (`profile_version`, `grant_version`, `membership_version`)
 * - `ai_request_rule` (`rule_id`, `strength`)
 * - `ai_request_excluded_food` (`food_id`)
 * - `ai_candidate` (`instructions` JSONB `string[]`)
 * - `ai_candidate_ingredient`
 *
 * Strictly stores minimal post-validation metadata; never persists prompts or raw provider payloads.
 */

const MAX_ERROR_CODE_LENGTH = 64;
const MAX_CORRELATION_ID_LENGTH = 128;

function clampText(value: string, maxLen: number, fallback: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return fallback;
  }
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export class PostgresAiRequestRepository implements AiRequestRepository, AiUsageReader {
  private lastKnownCollectedAt: Instant | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock
  ) {}

  async start(input: StartAiRequestInput): Promise<Id> {
    const requestId = randomUUID();
    const safeCorrelationId = clampText(
      input.correlationId,
      MAX_CORRELATION_ID_LENGTH,
      requestId
    );

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `INSERT INTO ai_request (
           request_id,
           requested_by,
           scope_id,
           servings,
           cook_date,
           prioritize_expiry,
           started_at,
           completed_at,
           inventory_version,
           status,
           used_fallback,
           error_code,
           correlation_id
         ) VALUES (
           $1, $2, $3, $4::numeric, $5::date, $6, $7::timestamptz, NULL, $8, 'RUNNING', FALSE, NULL, $9
         )`,
        [
          requestId,
          input.requestedBy,
          input.scopeId,
          input.servings,
          input.cookDate,
          input.prioritizeExpiry,
          input.startedAt,
          input.inventoryVersion,
          safeCorrelationId
        ]
      );

      if (input.diners.length > 0) {
        await client.query(
          `INSERT INTO ai_request_diner (
             request_id,
             account_id,
             profile_version,
             grant_version,
             membership_version
           )
           SELECT $1::uuid, u.account_id, u.profile_version, u.grant_version, u.membership_version
           FROM UNNEST($2::uuid[], $3::int[], $4::int[], $5::int[])
             AS u(account_id, profile_version, grant_version, membership_version)`,
          [
            requestId,
            input.diners.map((d) => d.accountId),
            input.diners.map((d) => d.profileVersion),
            input.diners.map((d) => d.grantVersion),
            input.diners.map((d) => d.membershipVersion)
          ]
        );
      }

      if (input.additionalRules.length > 0) {
        await client.query(
          `INSERT INTO ai_request_rule (request_id, rule_id, strength)
           SELECT $1::uuid, u.rule_id, u.strength
           FROM UNNEST($2::uuid[], $3::text[]) AS u(rule_id, strength)`,
          [
            requestId,
            input.additionalRules.map((r) => r.ruleId),
            input.additionalRules.map((r) => r.strength)
          ]
        );
      }

      if (input.excludedFoodIds.length > 0) {
        await client.query(
          `INSERT INTO ai_request_excluded_food (request_id, food_id)
           SELECT $1::uuid, u.food_id
           FROM UNNEST($2::uuid[]) AS u(food_id)`,
          [requestId, [...input.excludedFoodIds]]
        );
      }

      await client.query('COMMIT');
      return requestId;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore secondary rollback failure
      }
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Acquires shared post-validation locks in global deadlock-free order (Hop_Dong_Noi_Bo §3):
   * 1. `account` rows sorted by UUID (`FOR SHARE`)
   * 2. `catalog` shared transaction advisory lock (`pg_advisory_xact_lock_shared`)
   * 3. `data_scope` row (`FOR SHARE`)
   */
  async acquirePostCheckLocks(
    tx: TxContext,
    scopeId: Id,
    accountIds: readonly Id[]
  ): Promise<void> {
    const client = getPgClient(tx);
    const sortedAccounts = [...new Set(accountIds)].sort();

    if (sortedAccounts.length > 0) {
      await client.query(
        `SELECT account_id
         FROM account
         WHERE account_id = ANY($1::uuid[])
         ORDER BY account_id ASC
         FOR SHARE`,
        [sortedAccounts]
      );
    }

    await acquireCatalogSharedLock(client);

    await client.query(
      `SELECT scope_id
       FROM data_scope
       WHERE scope_id = $1
       FOR SHARE`,
      [scopeId]
    );
  }

  async finish(tx: TxContext, input: FinishAiRequestInput): Promise<SuggestionView> {
    const client = getPgClient(tx);
    const safeErrorCode =
      input.errorCode !== null
        ? clampText(input.errorCode, MAX_ERROR_CODE_LENGTH, 'PROVIDER_ERROR')
        : null;

    await client.query(
      `UPDATE ai_request
       SET completed_at = GREATEST(started_at, $2::timestamptz),
           inventory_version = $3,
           status = 'SUCCEEDED',
           used_fallback = $4,
           error_code = $5
       WHERE request_id = $1`,
      [
        input.requestId,
        input.completedAt,
        input.context.snapshot.inventoryVersion,
        input.usedFallback,
        safeErrorCode
      ]
    );

    // Sync diner stamps at checked_at in case a diner updated their profile (profileVersion)
    // while grantVersion and membershipVersion remained valid ([BT-R01], [BT-R02]).
    const stamps = input.context.constraintBundle.stamps;
    if (stamps.length > 0) {
      await client.query(
        `UPDATE ai_request_diner d
         SET profile_version = u.profile_version,
             grant_version = u.grant_version,
             membership_version = u.membership_version
         FROM UNNEST($2::uuid[], $3::int[], $4::int[], $5::int[])
           AS u(account_id, profile_version, grant_version, membership_version)
         WHERE d.request_id = $1 AND d.account_id = u.account_id`,
        [
          input.requestId,
          stamps.map((s) => s.accountId),
          stamps.map((s) => s.profileVersion),
          stamps.map((s) => s.grantVersion),
          stamps.map((s) => s.membershipVersion)
        ]
      );
    }

    // Persist validated candidates (both ACCEPTED and REJECTED) in deterministic order
    if (input.candidates.length > 0) {
      await client.query(
        `INSERT INTO ai_candidate (
           candidate_id,
           request_id,
           candidate_no,
           source_kind,
           fallback_recipe_version_id,
           title,
           base_servings,
           instructions,
           validation_status,
           safe_reason,
           checked_at
         )
         SELECT
           u.candidate_id,
           $1::uuid,
           u.candidate_no,
           u.source_kind,
           u.fallback_recipe_version_id,
           u.title,
           u.base_servings,
           u.instructions,
           u.validation_status,
           u.safe_reason,
           u.checked_at
         FROM UNNEST(
           $2::uuid[],
           $3::int[],
           $4::text[],
           $5::uuid[],
           $6::text[],
           $7::numeric[],
           $8::jsonb[],
           $9::text[],
           $10::text[],
           $11::timestamptz[]
         ) AS u(
           candidate_id,
           candidate_no,
           source_kind,
           fallback_recipe_version_id,
           title,
           base_servings,
           instructions,
           validation_status,
           safe_reason,
           checked_at
         )`,
        [
          input.requestId,
          input.candidates.map((c) => c.candidateId),
          input.candidates.map((_, idx) => idx + 1),
          input.candidates.map((c) => c.sourceKind),
          input.candidates.map((c) => c.fallbackRecipeVersionId),
          input.candidates.map((c) => c.title),
          input.candidates.map((c) => c.baseServings),
          input.candidates.map((c) =>
            c.instructions !== null ? JSON.stringify(c.instructions) : null
          ),
          input.candidates.map((c) => c.validationStatus),
          input.candidates.map((c) => c.safeReason),
          input.candidates.map((c) => c.checkedAt)
        ]
      );

      const flatIngs: {
        candidateId: Id;
        ingredientNo: number;
        rawName: string;
        foodId: Id | null;
        quantity: string | null;
        conversionId: Id | null;
        availableStandardQty: string | null;
        missingStandardQty: string | null;
      }[] = [];
      for (const cand of input.candidates) {
        for (const ing of cand.persistedIngredients) {
          flatIngs.push({
            candidateId: cand.candidateId,
            ingredientNo: ing.ingredientNo,
            rawName: ing.rawName,
            foodId: ing.foodId,
            quantity: ing.quantity,
            conversionId: ing.conversionId,
            availableStandardQty: ing.availableStandardQty,
            missingStandardQty: ing.missingStandardQty
          });
        }
      }

      if (flatIngs.length > 0) {
        await client.query(
          `INSERT INTO ai_candidate_ingredient (
             candidate_id,
             ingredient_no,
             raw_name,
             food_id,
             quantity,
             conversion_id,
             available_standard_qty,
             missing_standard_qty
           )
           SELECT
             u.candidate_id,
             u.ingredient_no,
             u.raw_name,
             u.food_id,
             u.quantity,
             u.conversion_id,
             u.available_standard_qty,
             u.missing_standard_qty
           FROM UNNEST(
             $1::uuid[],
             $2::int[],
             $3::text[],
             $4::uuid[],
             $5::numeric[],
             $6::uuid[],
             $7::numeric[],
             $8::numeric[]
           ) AS u(
             candidate_id,
             ingredient_no,
             raw_name,
             food_id,
             quantity,
             conversion_id,
             available_standard_qty,
             missing_standard_qty
           )`,
          [
            flatIngs.map((i) => i.candidateId),
            flatIngs.map((i) => i.ingredientNo),
            flatIngs.map((i) => i.rawName),
            flatIngs.map((i) => i.foodId),
            flatIngs.map((i) => i.quantity),
            flatIngs.map((i) => i.conversionId),
            flatIngs.map((i) => i.availableStandardQty),
            flatIngs.map((i) => i.missingStandardQty)
          ]
        );
      }
    }

    // Response exposes ONLY ACCEPTED candidates (API_Backend §5.3)
    const candidateViews: SuggestedCandidateView[] = input.accepted.map((cand) => ({
      candidateId: cand.candidateId,
      sourceKind: cand.sourceKind,
      title: cand.title,
      baseServings: cand.baseServings!,
      servings: cand.servings,
      steps: cand.instructions!,
      ingredients: cand.groupedIngredients,
      reason: cand.safeReason,
      checkedAt: cand.checkedAt
    }));

    const sourceKind: AiSuggestionSourceKind | null =
      input.resultCode === 'EMPTY_INVENTORY'
        ? null
        : input.usedFallback
          ? 'FALLBACK'
          : 'AI';

    return {
      requestId: input.requestId,
      sourceKind,
      usedFallback: input.usedFallback,
      resultCode: input.resultCode,
      inventoryVersion: input.context.snapshot.inventoryVersion,
      capturedAt: input.context.snapshot.capturedAt,
      cookDate: input.context.cookDate,
      candidates: candidateViews,
      warnings: input.warnings
    };
  }

  async fail(
    requestId: Id,
    errorCode: string,
    usedFallback: boolean,
    completedAt: Instant
  ): Promise<void> {
    const safeCode = clampText(errorCode, MAX_ERROR_CODE_LENGTH, 'AI_REQUEST_FAILED');
    await this.pool.query(
      `UPDATE ai_request
       SET completed_at = GREATEST(started_at, $2::timestamptz),
           status = 'FAILED',
           used_fallback = $3,
           error_code = $4
       WHERE request_id = $1`,
      [requestId, completedAt, usedFallback, safeCode]
    );
  }

  /**
   * H4 AiUsageReader.fallbackStats — read-only aggregated fallback ratio in `[from, to)`
   * by `completed_at`.
   * - `0` completed requests -> `status: 'EMPTY'`, `rate: null`
   * - `>0` completed requests -> `status: 'AVAILABLE'`, `rate` in `0..1` (may be `"0"`)
   * - Query error -> `status: 'MISSING'`, `requests: null`, `fallbackRequests: null`, `rate: null` (never fake `0`)
   */
  async fallbackStats(from: Instant, to: Instant): Promise<AiStats> {
    try {
      const capturedAt = this.clock.nowInstant();
      const res = await this.pool.query<{
        total_requests: number;
        fallback_requests: number;
      }>(
        `SELECT
           COUNT(*)::int AS total_requests,
           COUNT(*) FILTER (WHERE used_fallback = TRUE)::int AS fallback_requests
         FROM ai_request
         WHERE status IN ('SUCCEEDED', 'FAILED')
           AND completed_at IS NOT NULL
           AND completed_at >= $1::timestamptz
           AND completed_at < $2::timestamptz`,
        [from, to]
      );

      const row = res.rows[0];
      const total = row?.total_requests ?? 0;
      const fallbackCount = row?.fallback_requests ?? 0;
      this.lastKnownCollectedAt = capturedAt;

      if (total === 0) {
        return {
          status: 'EMPTY',
          requests: 0,
          fallbackRequests: 0,
          rate: null,
          lastCollectedAt: capturedAt
        };
      }

      const rateDec = new ExactDecimal(fallbackCount)
        .div(total)
        .toDecimalPlaces(6, Decimal.ROUND_HALF_UP);

      return {
        status: 'AVAILABLE',
        requests: total,
        fallbackRequests: fallbackCount,
        rate: formatCanonicalDecimal(rateDec),
        lastCollectedAt: capturedAt
      };
    } catch {
      return {
        status: 'MISSING',
        requests: null,
        fallbackRequests: null,
        rate: null,
        lastCollectedAt: this.lastKnownCollectedAt
      };
    }
  }
}
