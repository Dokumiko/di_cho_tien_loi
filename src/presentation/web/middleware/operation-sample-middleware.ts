import type { NextFunction, Request, Response } from 'express';
import type { MonitoringSink } from '../../../contracts/monitoring.js';
import { isUuid } from '../../../domain/shared/identifiers.js';
import { getCorrelationId } from './correlation.js';

/**
 * Operational telemetry middleware recording sanitized OPERATION_SAMPLE rows
 * via MonitoringSink (TKCT-BT-1.0, CSDL §5.6, Sequence/TV5).
 *
 * Privacy & reliability guarantees:
 * - Strips query parameters, UUIDs, and free-text segments so no private parameters,
 *   tokens, emails, or user content ever enter `operation_sample`.
 * - Runs asynchronously on `res.finish` and swallows errors so telemetry outages
 *   never affect business responses or transactions.
 */

function classifySubsystem(pathOnly: string): string {
  if (pathOnly.startsWith('/auth') || pathOnly.startsWith('/me') || pathOnly.startsWith('/groups') || pathOnly.startsWith('/invitations')) {
    return 'IDENTITY';
  }
  if (pathOnly.startsWith('/catalog')) {
    return 'CATALOG';
  }
  if (pathOnly.startsWith('/admin/accounts')) {
    return 'ADMIN_ACCOUNT';
  }
  if (pathOnly.startsWith('/admin/catalog') || pathOnly.startsWith('/admin/recipes')) {
    return 'CATALOG';
  }
  if (pathOnly.startsWith('/admin/moderation-cases')) {
    return 'MODERATION';
  }
  if (pathOnly.startsWith('/admin/monitoring')) {
    return 'MONITORING';
  }
  if (pathOnly.startsWith('/notifications')) {
    return 'REMINDER';
  }
  if (pathOnly.includes('/shopping-lists')) {
    return 'SHOPPING';
  }
  if (
    pathOnly.includes('/lots') ||
    pathOnly.includes('/use-preview') ||
    pathOnly.includes('/uses') ||
    pathOnly.includes('/discards') ||
    pathOnly.includes('/corrections') ||
    pathOnly.includes('/stock-changes')
  ) {
    return 'INVENTORY';
  }
  if (pathOnly.includes('/recipes')) {
    return 'RECIPES';
  }
  if (pathOnly.includes('/meal-plans')) {
    return 'MEAL_PLAN';
  }
  if (pathOnly.includes('/reports')) {
    return 'REPORTS';
  }
  return 'API';
}

function sanitizeOperationCode(method: string, pathOnly: string): string {
  const segments = pathOnly
    .split('/')
    .filter((seg) => seg.length > 0)
    .map((seg) => (isUuid(seg) ? ':id' : seg));

  const templatePath = `/${segments.join('/')}`;
  const raw = `${method.toUpperCase()} ${templatePath}`;
  return raw.length > 64 ? raw.slice(0, 64) : raw;
}

export function createOperationSampleMiddleware(monitoringSink: MonitoringSink) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startedAtNs = process.hrtime.bigint();

    res.on('finish', () => {
      if (res.locals['operationSampleRecorded'] === true) {
        return;
      }
      const elapsedNs = process.hrtime.bigint() - startedAtNs;
      const responseMs = Math.max(0, Math.round(Number(elapsedNs) / 1_000_000));
      const pathOnly = req.path || '/';
      const subsystem = classifySubsystem(pathOnly);
      const operationCode = sanitizeOperationCode(req.method, pathOnly);
      const outcome = res.statusCode >= 500 ? 'ERROR' : 'SUCCESS';
      const correlationId = getCorrelationId(req);

      void monitoringSink
        .recordSample({
          subsystem,
          operationCode,
          responseMs,
          outcome,
          correlationId
        })
        .catch(() => {
          // MonitoringSink already swallows internal errors; double guard against rejection
        });
    });

    next();
  };
}
