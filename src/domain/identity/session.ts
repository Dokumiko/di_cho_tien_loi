import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Id } from '../../contracts/common.js';

/**
 * Pure AccessSession domain helpers (TKCT-BT-1.0, CD-01 & H5).
 * - Opaque random cookie token (32 bytes base64url)
 * - Only SHA-256 hash stored in ACCESS_SESSION.token_hash
 * - Session-bound CSRF token derived deterministically from tokenHash + sessionId + accountId
 */

export const SESSION_TOKEN_BYTES = 32;
const CSRF_CONTEXT_PREFIX = 'dctl-csrf-v1';

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function deriveCsrfToken(tokenHash: string, sessionId: Id, accountId: Id): string {
  return createHmac('sha256', tokenHash)
    .update(`${CSRF_CONTEXT_PREFIX}:${sessionId}:${accountId}`, 'utf8')
    .digest('base64url');
}

export function isSessionActive(
  session: { readonly expiresAt: Date | string; readonly revokedAt: Date | string | null },
  now: Date
): boolean {
  if (session.revokedAt !== null) {
    return false;
  }
  const expiresMs =
    session.expiresAt instanceof Date
      ? session.expiresAt.getTime()
      : new Date(session.expiresAt).getTime();
  if (Number.isNaN(expiresMs)) {
    return false;
  }
  return expiresMs > now.getTime();
}

export function computeSessionExpiresAt(now: Date, ttlHours: number): Date {
  return new Date(now.getTime() + ttlHours * 60 * 60 * 1000);
}

export function parseCookieValue(
  cookieHeader: string | undefined,
  cookieName: string
): string | null {
  if (!cookieHeader || cookieHeader.length === 0) {
    return null;
  }

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const name = pair.slice(0, eqIndex).trim();
    if (name !== cookieName) {
      continue;
    }
    const rawValue = pair.slice(eqIndex + 1).trim();
    if (rawValue.length === 0) {
      return null;
    }
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }

  return null;
}

export interface SessionCookieOptions {
  readonly name: string;
  readonly value: string;
  readonly maxAgeSec: number;
  readonly secure: boolean;
}

export function buildSessionSetCookieHeader(options: SessionCookieOptions): string {
  const parts = [
    `${options.name}=${options.value}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSec))}`
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearSessionSetCookieHeader(options: {
  readonly name: string;
  readonly secure: boolean;
}): string {
  const parts = [
    `${options.name}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
