import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import { AppError, type ErrorPayload } from '../../../contracts/errors.js';
import { getCorrelationId } from './correlation.js';

/**
 * Flat HTTP error handler (TKCT-BT-1.0, H5 & API_Backend §5).
 * Always emits: { code, message, fieldErrors?, correlationId }.
 * Maps Express JSON body-parser SyntaxError to 400 MALFORMED_REQUEST.
 */

interface BodyParserSyntaxError extends SyntaxError {
  status?: number;
  statusCode?: number;
  body?: unknown;
  type?: string;
}

function isMalformedJsonError(err: unknown): err is BodyParserSyntaxError {
  if (!(err instanceof SyntaxError)) {
    return false;
  }
  const candidate = err as BodyParserSyntaxError;
  return (
    candidate.status === 400 ||
    candidate.statusCode === 400 ||
    candidate.type === 'entity.parse.failed' ||
    'body' in candidate
  );
}

export const errorHandler: ErrorRequestHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void => {
  const correlationId = getCorrelationId(req);
  res.setHeader('X-Correlation-Id', correlationId);

  if (isMalformedJsonError(err)) {
    const payload: ErrorPayload = {
      code: 'MALFORMED_REQUEST',
      message: 'Dữ liệu JSON gửi lên không đúng cú pháp.',
      correlationId
    };
    res.status(400).json(payload);
    return;
  }

  if (err instanceof AppError) {
    if (err.retryAfterSec !== undefined) {
      res.setHeader('Retry-After', String(err.retryAfterSec));
    }
    if (err.headers) {
      for (const [key, value] of Object.entries(err.headers)) {
        res.setHeader(key, value);
      }
    }

    const payload: ErrorPayload = {
      code: err.code,
      message: err.message,
      ...(err.fieldErrors && err.fieldErrors.length > 0 ? { fieldErrors: err.fieldErrors } : {}),
      correlationId
    };
    res.status(err.statusCode).json(payload);
    return;
  }

  const errLabel = err instanceof Error ? err.name : typeof err;
  process.stderr.write(
    `[500] correlationId=${correlationId} ${req.method} ${req.path} (${errLabel})\n`
  );

  const payload: ErrorPayload = {
    code: 'INTERNAL_SERVER_ERROR',
    message: 'Đã xảy ra lỗi hệ thống không mong muốn.',
    correlationId
  };
  res.status(500).json(payload);
};
