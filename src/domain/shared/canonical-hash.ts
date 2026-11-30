import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { AppError } from '../../contracts/errors.js';
import { formatCanonicalDecimal, isDecimalString } from './decimal.js';

/**
 * Canonical JSON serialization, SHA-256 hashing, requestHash, and Idempotency-Key validation
 * (TKCT-BT-1.0, H3 & H5).
 */

const IDEMPOTENCY_KEY_REGEX = /^[\x21-\x7E]{1,128}$/;

export interface CanonicalizeOptions {
  readonly normalizeDecimalStrings?: boolean;
}

export function canonicalizeValue(
  value: unknown,
  options: CanonicalizeOptions = {}
): unknown {
  const { normalizeDecimalStrings = false } = options;

  if (value === null || value === undefined) {
    return null;
  }

  if (value instanceof Decimal) {
    return formatCanonicalDecimal(value);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === 'string') {
    if (normalizeDecimalStrings && isDecimalString(value)) {
      return formatCanonicalDecimal(value);
    }
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (Array.isArray(value)) {
    // Preserve array order per H5; callers sort set-like arrays by business key beforehand.
    return value.map((item) => canonicalizeValue(item, options));
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const result: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const entry = record[key];
      if (entry !== undefined) {
        result[key] = canonicalizeValue(entry, options);
      }
    }
    return result;
  }

  throw new TypeError(`Unsupported value type for canonicalization: ${typeof value}`);
}

export function canonicalJson(value: unknown, options?: CanonicalizeOptions): string {
  return JSON.stringify(canonicalizeValue(value, options));
}

export function canonicalHash(value: unknown, options?: CanonicalizeOptions): string {
  const payload = canonicalJson(value, options);
  const digest = createHash('sha256').update(payload, 'utf8').digest('hex');
  return `sha256:${digest}`;
}

export interface RequestHashInput {
  readonly method: string;
  readonly operationId: string;
  readonly scopeId?: string | null;
  readonly pathParams?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

export function computeRequestHash(input: RequestHashInput): string {
  return canonicalHash(
    {
      method: input.method.toUpperCase(),
      operationId: input.operationId,
      scopeId: input.scopeId ?? null,
      pathParams: input.pathParams ?? {},
      body: input.body ?? null
    },
    { normalizeDecimalStrings: true }
  );
}

export function validateIdempotencyKey(raw: unknown): string {
  if (typeof raw !== 'string' || !IDEMPOTENCY_KEY_REGEX.test(raw)) {
    throw AppError.malformedRequest(
      'Header Idempotency-Key bắt buộc và phải gồm 1-128 ký tự ASCII in được (không chứa khoảng trắng).',
      [
        {
          field: 'Idempotency-Key',
          code: 'INVALID_IDEMPOTENCY_KEY',
          message: 'Cung cấp Idempotency-Key hợp lệ (1-128 ký tự ASCII in được).'
        }
      ]
    );
  }
  return raw;
}
