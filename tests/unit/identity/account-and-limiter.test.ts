import { describe, expect, it } from 'vitest';
import {
  buildLoginKey,
  LoginLimiter,
  normalizeClientIp
} from '../../../src/application/identity/login-limiter.js';
import {
  getPasswordByteLength,
  isValidEmail,
  isValidPasswordLength,
  isValidUsername,
  normalizeEmail,
  normalizeIdentifier,
  normalizeUsername,
  validateLoginInput,
  validateRegistrationInput
} from '../../../src/domain/identity/account.js';
import {
  buildClearSessionSetCookieHeader,
  buildSessionSetCookieHeader,
  computeSessionExpiresAt,
  deriveCsrfToken,
  generateSessionToken,
  hashSessionToken,
  isSessionActive,
  parseCookieValue
} from '../../../src/domain/identity/session.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

describe('domain/identity/account (partition & boundary value tests per slide/08)', () => {
  it('normalizes username, email, and identifier consistently', () => {
    expect(normalizeUsername('  ThanhVien.A_1-2  ')).toBe('thanhvien.a_1-2');
    expect(normalizeEmail('  User.Name+1@Example.INVALID  ')).toBe('user.name+1@example.invalid');
    expect(normalizeIdentifier('  USER_01  ')).toBe('user_01');
    expect(normalizeIdentifier('  A@Example.Local  ')).toBe('a@example.local');
  });

  it('validates username boundaries (2, 3, 64, 65 chars) and forbids @ or invalid chars', () => {
    expect(isValidUsername('ab')).toBe(false); // 2 chars (below min)
    expect(isValidUsername('abc')).toBe(true); // 3 chars (min boundary)
    expect(isValidUsername('a'.repeat(64))).toBe(true); // 64 chars (max boundary)
    expect(isValidUsername('a'.repeat(65))).toBe(false); // 65 chars (above max)
    expect(isValidUsername('user.name_1-2')).toBe(true);
    expect(isValidUsername('user@name')).toBe(false); // '@' forbidden
    expect(isValidUsername('user name')).toBe(false); // space forbidden
    expect(isValidUsername('người_dùng')).toBe(false); // non-ASCII forbidden
  });

  it('validates email syntax partitions', () => {
    expect(isValidEmail('a@example.invalid')).toBe(true);
    expect(isValidEmail('admin@dichotienloi.local')).toBe(true);
    expect(isValidEmail('user.name+tag@sub.domain.vn')).toBe(true);

    expect(isValidEmail('')).toBe(false);
    expect(isValidEmail('plain-username')).toBe(false);
    expect(isValidEmail('a@localhost')).toBe(false); // missing TLD dot
    expect(isValidEmail('.lead@example.com')).toBe(false);
    expect(isValidEmail('trail.@example.com')).toBe(false);
    expect(isValidEmail('double..dot@example.com')).toBe(false);
    expect(isValidEmail('two@@example.com')).toBe(false);
    expect(isValidEmail('space @example.com')).toBe(false);
    expect(isValidEmail(`${'a'.repeat(65)}@example.com`)).toBe(false); // local > 64
  });

  it('enforces UTF-8 password byte boundaries 7/8/72/73 without trimming', () => {
    // ASCII boundaries: 7, 8, 72, 73
    expect(getPasswordByteLength('1234567')).toBe(7);
    expect(isValidPasswordLength('1234567')).toBe(false);

    expect(getPasswordByteLength('12345678')).toBe(8);
    expect(isValidPasswordLength('12345678')).toBe(true);

    expect(getPasswordByteLength('a'.repeat(72))).toBe(72);
    expect(isValidPasswordLength('a'.repeat(72))).toBe(true);

    expect(getPasswordByteLength('a'.repeat(73))).toBe(73);
    expect(isValidPasswordLength('a'.repeat(73))).toBe(false);

    // Leading/trailing whitespace is preserved (NOT trimmed)
    expect(isValidPasswordLength('       ')).toBe(false); // 7 spaces
    expect(isValidPasswordLength('        ')).toBe(true); // 8 spaces
    expect(isValidPasswordLength(' 123456 ')).toBe(true); // 8 bytes with spaces

    // Multi-byte UTF-8 boundaries ('á' = 2 bytes, '😀' = 4 bytes)
    expect(getPasswordByteLength('á'.repeat(4))).toBe(8);
    expect(isValidPasswordLength('á'.repeat(4))).toBe(true);
    expect(getPasswordByteLength('á'.repeat(36))).toBe(72);
    expect(isValidPasswordLength('á'.repeat(36))).toBe(true);
    expect(getPasswordByteLength('á'.repeat(37))).toBe(74);
    expect(isValidPasswordLength('á'.repeat(37))).toBe(false);

    expect(getPasswordByteLength('😀'.repeat(18))).toBe(72);
    expect(isValidPasswordLength('😀'.repeat(18))).toBe(true);
    expect(getPasswordByteLength('😀'.repeat(19))).toBe(76);
    expect(isValidPasswordLength('😀'.repeat(19))).toBe(false);
  });

  it('validates registration input holistically and preserves untrimmed password', () => {
    const valid = validateRegistrationInput({
      displayName: '  Nguyễn Văn A  ',
      username: '  Nguyen.Van_A  ',
      email: '  Nguyen.A@Example.Invalid  ',
      password: '  pass1234  ',
      confirmPassword: '  pass1234  '
    });

    expect(valid).toEqual({
      displayName: 'Nguyễn Văn A',
      username: 'nguyen.van_a',
      email: 'nguyen.a@example.invalid',
      password: '  pass1234  '
    });

    // Rejects password mismatch even if only whitespace differs (no trim!)
    expect(() =>
      validateRegistrationInput({
        displayName: 'User',
        username: 'user_1',
        email: 'u1@example.invalid',
        password: 'password1',
        confirmPassword: ' password1 '
      })
    ).toThrowError(
      expect.objectContaining({
        statusCode: 422,
        code: 'VALIDATION_FAILED',
        fieldErrors: expect.arrayContaining([
          expect.objectContaining({ field: 'confirmPassword', code: 'PASSWORD_MISMATCH' })
        ])
      })
    );

    // Rejects 7-byte and 73-byte passwords with password fieldError
    for (const badPassword of ['1234567', 'p'.repeat(73)]) {
      expect(() =>
        validateRegistrationInput({
          displayName: 'User',
          username: 'user_2',
          email: 'u2@example.invalid',
          password: badPassword,
          confirmPassword: badPassword
        })
      ).toThrowError(
        expect.objectContaining({
          statusCode: 422,
          code: 'VALIDATION_FAILED',
          fieldErrors: expect.arrayContaining([
            expect.objectContaining({ field: 'password', code: 'INVALID_PASSWORD_LENGTH' })
          ])
        })
      );
    }
  });

  it('validates login input without trimming password', () => {
    const valid = validateLoginInput({
      identifier: '  Admin@Example.Local ',
      password: ' secret '
    });
    expect(valid).toEqual({
      identifier: 'admin@example.local',
      password: ' secret '
    });

    expect(() => validateLoginInput({ identifier: '   ', password: '' })).toThrowError(
      expect.objectContaining({
        statusCode: 422,
        code: 'VALIDATION_FAILED'
      })
    );
  });
});

describe('domain/identity/session (token hash, CSRF derivation, cookies & expiry)', () => {
  it('generates opaque tokens, hashes deterministically, and derives session-bound CSRF token', () => {
    const token1 = generateSessionToken();
    const token2 = generateSessionToken();
    expect(token1.length).toBeGreaterThanOrEqual(40);
    expect(token1).not.toBe(token2);

    const hash1 = hashSessionToken(token1);
    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    expect(hash1).toBe(hashSessionToken(token1));

    const csrfA = deriveCsrfToken(hash1, 'sess-1', 'acc-1');
    const csrfB = deriveCsrfToken(hash1, 'sess-1', 'acc-1');
    const csrfDifferentSession = deriveCsrfToken(hash1, 'sess-2', 'acc-1');
    expect(csrfA).toBe(csrfB);
    expect(csrfA).not.toBe(csrfDifferentSession);
    expect(csrfA).not.toBe(token1);
    expect(csrfA).not.toBe(hash1);
  });

  it('evaluates exact expiry boundary (now === expiresAt is expired) and revokedAt', () => {
    const createdAt = new Date('2026-11-25T00:00:00.000Z');
    const expiresAt = computeSessionExpiresAt(createdAt, 24);
    expect(expiresAt.toISOString()).toBe('2026-11-26T00:00:00.000Z');

    expect(
      isSessionActive({ expiresAt, revokedAt: null }, new Date('2026-11-25T23:59:59.999Z'))
    ).toBe(true);
    expect(
      isSessionActive({ expiresAt, revokedAt: null }, new Date('2026-11-26T00:00:00.000Z'))
    ).toBe(false);
    expect(
      isSessionActive(
        { expiresAt, revokedAt: '2026-11-25T01:00:00.000Z' },
        new Date('2026-11-25T02:00:00.000Z')
      )
    ).toBe(false);
  });

  it('builds and parses HttpOnly SameSite=Lax cookies cleanly', () => {
    const devCookie = buildSessionSetCookieHeader({
      name: 'dctl_sid',
      value: 'tok_abc123',
      maxAgeSec: 86400,
      secure: false
    });
    expect(devCookie).toBe('dctl_sid=tok_abc123; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400');

    const prodCookie = buildSessionSetCookieHeader({
      name: 'dctl_sid',
      value: 'tok_abc123',
      maxAgeSec: 86400,
      secure: true
    });
    expect(prodCookie).toContain('; Secure');

    const cleared = buildClearSessionSetCookieHeader({ name: 'dctl_sid', secure: false });
    expect(cleared).toContain('dctl_sid=;');
    expect(cleared).toContain('Max-Age=0');

    expect(parseCookieValue('other=1; dctl_sid=tok_abc123; theme=light', 'dctl_sid')).toBe(
      'tok_abc123'
    );
    expect(parseCookieValue('other=1', 'dctl_sid')).toBeNull();
    expect(parseCookieValue(undefined, 'dctl_sid')).toBeNull();
  });
});

describe('application/identity/login-limiter (sliding window 5/300s boundary tests)', () => {
  it('normalizes IPv4-mapped IPv6 and identifiers into consistent keys', () => {
    expect(normalizeClientIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(buildLoginKey('::ffff:127.0.0.1', '  User@Example.Invalid ')).toBe(
      buildLoginKey('127.0.0.1', 'user@example.invalid')
    );
  });

  it('allows up to 5 failures, blocks the 6th with 429 + Retry-After, and recovers after 300s', () => {
    const clock = new FixedClock('2026-11-25T01:00:00.000Z');
    const limiter = new LoginLimiter(clock, { maxAttempts: 5, windowSec: 300 });
    const keyA = buildLoginKey('10.0.0.1', 'alice@example.invalid');
    const keyB = buildLoginKey('10.0.0.1', 'bob@example.invalid');
    const keyOtherIp = buildLoginKey('10.0.0.2', 'alice@example.invalid');

    // Failures 1..5 are permitted to attempt and then recorded
    for (let i = 0; i < 5; i += 1) {
      expect(() => limiter.check(keyA)).not.toThrow();
      limiter.recordFailure(keyA);
      clock.advanceMs(10_000); // 10s between attempts
    }

    // At T+50s, oldest failure was at T+0s -> 250s remain; 6th attempt MUST fail with 429
    expect(() => limiter.check(keyA)).toThrowError(
      expect.objectContaining({
        statusCode: 429,
        code: 'RATE_LIMITED',
        retryAfterSec: 250
      })
    );

    // Different identifier or different IP is NOT blocked
    expect(() => limiter.check(keyB)).not.toThrow();
    expect(() => limiter.check(keyOtherIp)).not.toThrow();

    // Advance 249.5s (total 299.5s since first failure) -> still blocked with Retry-After=1
    clock.advanceMs(249_500);
    expect(() => limiter.check(keyA)).toThrowError(
      expect.objectContaining({
        statusCode: 429,
        retryAfterSec: 1
      })
    );

    // Advance 500ms (total 300.0s since first failure) -> oldest slot expires, attempt allowed!
    clock.advanceMs(500);
    expect(() => limiter.check(keyA)).not.toThrow();
    expect(limiter.getAttemptCount(keyA)).toBe(4);

    // Reset clears bucket immediately (on successful login)
    limiter.reset(keyA);
    expect(limiter.getAttemptCount(keyA)).toBe(0);
  });
});
