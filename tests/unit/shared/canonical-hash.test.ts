import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import {
  canonicalHash,
  canonicalJson,
  computeRequestHash,
  validateIdempotencyKey
} from '../../../src/domain/shared/canonical-hash.js';
import { ExactDecimal } from '../../../src/domain/shared/decimal.js';

describe('domain/shared/canonical-hash (H3 & H5)', () => {
  it('sorts object keys recursively and omits undefined fields', () => {
    const a = { z: 1, a: { d: 4, b: 2, ignored: undefined }, m: 'x' };
    const b = { m: 'x', a: { b: 2, d: 4 }, z: 1 };

    expect(canonicalJson(a)).toBe('{"a":{"b":2,"d":4},"m":"x","z":1}');
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(canonicalHash(a)).toBe(canonicalHash(b));
    expect(canonicalHash(a)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('preserves array order because array order can carry meaning', () => {
    const h1 = canonicalHash({ steps: ['Rửa', 'Cắt'] });
    const h2 = canonicalHash({ steps: ['Cắt', 'Rửa'] });
    expect(h1).not.toBe(h2);
  });

  it('normalizes Decimal instances and decimal strings in computeRequestHash', () => {
    const h1 = computeRequestHash({
      method: 'post',
      operationId: 'S11',
      scopeId: '20000000-0000-4000-8000-000000000001',
      pathParams: { listId: '20000000-0000-4000-8000-000000000002' },
      body: { actualQuantity: '300.000000', confirmed: true }
    });
    const h2 = computeRequestHash({
      method: 'POST',
      operationId: 'S11',
      scopeId: '20000000-0000-4000-8000-000000000001',
      pathParams: { listId: '20000000-0000-4000-8000-000000000002' },
      body: { confirmed: true, actualQuantity: new ExactDecimal('300') }
    });

    expect(h1).toBe(h2);
  });

  it('produces different requestHash when body or scope differs', () => {
    const base = {
      method: 'POST',
      operationId: 'S11',
      scopeId: '20000000-0000-4000-8000-000000000001',
      body: { actualQuantity: '300', confirmed: true }
    };
    const diffQty = computeRequestHash({ ...base, body: { actualQuantity: '301', confirmed: true } });
    const diffScope = computeRequestHash({
      ...base,
      scopeId: '20000000-0000-4000-8000-000000000099'
    });

    expect(computeRequestHash(base)).not.toBe(diffQty);
    expect(computeRequestHash(base)).not.toBe(diffScope);
  });

  describe('validateIdempotencyKey boundaries (1..128 printable ASCII)', () => {
    it('accepts length 1 and length 128 printable ASCII keys', () => {
      expect(validateIdempotencyKey('k')).toBe('k');
      const key128 = 'a'.repeat(128);
      expect(validateIdempotencyKey(key128)).toBe(key128);
    });

    it('rejects empty, 129 chars, whitespace, non-ASCII, and missing keys with 400 MALFORMED_REQUEST', () => {
      const invalid: unknown[] = [undefined, null, '', 'a'.repeat(129), 'key with space', 'key\n', 'khóa-việt'];
      for (const raw of invalid) {
        try {
          validateIdempotencyKey(raw);
          expect.fail(`Expected AppError for ${String(raw)}`);
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          const appErr = err as AppError;
          expect(appErr.statusCode).toBe(400);
          expect(appErr.code).toBe('MALFORMED_REQUEST');
        }
      }
    });
  });
});
