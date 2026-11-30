import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { IAccessGuard } from '../../../contracts/access.js';
import type { Caller } from '../../../contracts/common.js';
import { AppError } from '../../../contracts/errors.js';
import { parseCookieValue } from '../../../domain/identity/session.js';
import './correlation.js';

/**
 * Same-Origin, session authentication, and CSRF token protection (TKCT-BT-1.0, H5).
 * - Safe methods (GET, HEAD, OPTIONS) pass through Origin/CSRF checks.
 * - Mutating methods (POST, PUT, PATCH, DELETE) must match the configured allowed origin
 *   via Origin header (or Referer origin if Origin is omitted).
 * - When an authenticated session caller is attached (req.caller), X-CSRF-Token must
 *   match req.caller.csrfToken using constant-time comparison.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface OriginCsrfOptions {
  readonly allowedOrigin: string;
}

function normalizeOrigin(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function verifyCsrfForCaller(req: Request, caller: Caller): void {
  const csrfHeader = req.header('x-csrf-token');
  if (
    typeof csrfHeader !== 'string' ||
    csrfHeader.length === 0 ||
    !constantTimeEquals(csrfHeader, caller.csrfToken)
  ) {
    throw AppError.forbidden('Thiếu hoặc sai mã CSRF token.');
  }
}

export function createAuthMiddleware(
  accessGuard: IAccessGuard,
  sessionCookieName: string
): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const finish = (caller: Caller): void => {
      req.caller = caller;
      if (!SAFE_METHODS.has(req.method.toUpperCase())) {
        verifyCsrfForCaller(req, caller);
      }
      next();
    };

    if (req.caller) {
      try {
        finish(req.caller);
      } catch (error) {
        next(error);
      }
      return;
    }

    const rawCookie = parseCookieValue(req.headers.cookie, sessionCookieName);
    accessGuard.authenticate(rawCookie).then(finish).catch(next);
  };
}

export function createOriginAndCsrfMiddleware(options: OriginCsrfOptions): RequestHandler {
  const expectedOrigin = normalizeOrigin(options.allowedOrigin);
  if (!expectedOrigin) {
    throw new Error(`Invalid allowedOrigin configuration: ${options.allowedOrigin}`);
  }

  return (req: Request, _res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const originHeader = req.header('origin');
    const refererHeader = req.header('referer');

    let requestOrigin: string | null = null;
    if (typeof originHeader === 'string' && originHeader.length > 0) {
      requestOrigin = normalizeOrigin(originHeader);
    } else if (typeof refererHeader === 'string' && refererHeader.length > 0) {
      requestOrigin = normalizeOrigin(refererHeader);
    }

    if (!requestOrigin || requestOrigin !== expectedOrigin) {
      next(AppError.forbidden('Yêu cầu không hợp lệ về nguồn gốc (same-origin).'));
      return;
    }

    if (req.caller) {
      try {
        verifyCsrfForCaller(req, req.caller);
      } catch (error) {
        next(error);
        return;
      }
    }

    next();
  };
}
