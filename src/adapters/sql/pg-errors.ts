import { UniqueConstraintError, type UniqueConstraintKey } from '../../contracts/errors.js';

/**
 * Canonical PostgreSQL unique constraint names matching SQL migrations 001 & 002.
 */
export const PG_UNIQUE_CONSTRAINTS: Readonly<Record<UniqueConstraintKey, string>> = {
  STOCK_CHANGE_IDEMPOTENCY: 'uq_stock_change_actor_idempotency',
  MISSING_GENERATION_IDEMPOTENCY: 'uq_missing_generation_requester_key',
  EXPIRY_REMINDER_DEDUP: 'uq_expiry_reminder_lot_date',
  RECIPE_OWNER_SOURCE_CANDIDATE: 'uq_recipe_owner_source_candidate',
  ACCOUNT_EMAIL: 'uq_account_email',
  ACCOUNT_USERNAME: 'uq_account_username'
};

interface PgErrorLike {
  readonly code?: unknown;
  readonly constraint?: unknown;
}

export function isPgErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as PgErrorLike).code === code
  );
}

export function rethrowMappedUniqueViolation(
  error: unknown,
  keys: readonly UniqueConstraintKey[]
): never {
  if (isPgErrorCode(error, '23505')) {
    const constraint = (error as PgErrorLike).constraint;
    for (const key of keys) {
      if (constraint === PG_UNIQUE_CONSTRAINTS[key]) {
        throw new UniqueConstraintError(key, error);
      }
    }
  }
  throw error;
}
