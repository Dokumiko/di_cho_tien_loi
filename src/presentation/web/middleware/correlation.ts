import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Caller } from '../../../contracts/common.js';

declare global {
  namespace Express {
    interface Request {
      correlationId?: string;
      caller?: Caller;
    }
  }
}

const CORRELATION_ID_REGEX = /^[\x21-\x7E]{1,128}$/;

export function getCorrelationId(req: Request): string {
  if (!req.correlationId) {
    req.correlationId = randomUUID();
  }
  return req.correlationId;
}

export const correlationMiddleware: RequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const incoming = req.header('x-correlation-id');
  const correlationId =
    typeof incoming === 'string' && CORRELATION_ID_REGEX.test(incoming)
      ? incoming
      : randomUUID();

  req.correlationId = correlationId;
  res.setHeader('X-Correlation-Id', correlationId);
  next();
};

export const noStoreMiddleware: RequestHandler = (
  _req: Request,
  res: Response,
  next: NextFunction
): void => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
};
