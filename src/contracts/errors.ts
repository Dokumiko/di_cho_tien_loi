/**
 * Flat HTTP/Application error model (TKCT-BT-1.0, H5 & API_Backend §5).
 * Shape: { code, message, fieldErrors?, correlationId }
 */

export interface FieldError {
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

export interface ErrorPayload {
  readonly code: string;
  readonly message: string;
  readonly fieldErrors?: readonly FieldError[];
  readonly correlationId: string;
}

export interface AppErrorOptions {
  readonly statusCode: number;
  readonly code: string;
  readonly message: string;
  readonly fieldErrors?: readonly FieldError[];
  readonly retryAfterSec?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: unknown;
}

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly fieldErrors?: readonly FieldError[];
  readonly retryAfterSec?: number;
  readonly headers?: Readonly<Record<string, string>>;

  constructor(options: AppErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.statusCode = options.statusCode;
    this.code = options.code;
    if (options.fieldErrors && options.fieldErrors.length > 0) {
      this.fieldErrors = options.fieldErrors;
    }
    if (options.retryAfterSec !== undefined) {
      this.retryAfterSec = options.retryAfterSec;
    }
    if (options.headers) {
      this.headers = options.headers;
    }
  }

  static malformedRequest(message: string, fieldErrors?: readonly FieldError[]): AppError {
    return new AppError({
      statusCode: 400,
      code: 'MALFORMED_REQUEST',
      message,
      fieldErrors
    });
  }

  static unauthenticated(
    code: 'UNAUTHENTICATED' | 'INVALID_CREDENTIALS' = 'UNAUTHENTICATED',
    message = 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.'
  ): AppError {
    return new AppError({
      statusCode: 401,
      code,
      message
    });
  }

  static forbidden(
    message = 'Bạn không có quyền thực hiện thao tác này.',
    code = 'FORBIDDEN'
  ): AppError {
    return new AppError({
      statusCode: 403,
      code,
      message
    });
  }

  static notFound(message = 'Không tìm thấy tài nguyên yêu cầu.'): AppError {
    return new AppError({
      statusCode: 404,
      code: 'NOT_FOUND',
      message
    });
  }

  static conflict(
    code: string,
    message: string,
    fieldErrors?: readonly FieldError[]
  ): AppError {
    return new AppError({
      statusCode: 409,
      code,
      message,
      fieldErrors
    });
  }

  static validationFailed(
    message: string,
    fieldErrors?: readonly FieldError[],
    code = 'VALIDATION_FAILED'
  ): AppError {
    return new AppError({
      statusCode: 422,
      code,
      message,
      fieldErrors
    });
  }

  static rateLimited(
    retryAfterSec: number,
    message = 'Đã thử quá nhiều lần. Vui lòng chờ trước khi thử lại.'
  ): AppError {
    const safeRetryAfter = Math.max(1, Math.ceil(retryAfterSec));
    return new AppError({
      statusCode: 429,
      code: 'RATE_LIMITED',
      message,
      retryAfterSec: safeRetryAfter
    });
  }

  static serviceUnavailable(
    code = 'SERVICE_UNAVAILABLE',
    message = 'Hệ thống tạm thời không thể xử lý yêu cầu.'
  ): AppError {
    return new AppError({
      statusCode: 503,
      code,
      message
    });
  }
}

export type UniqueConstraintKey =
  | 'STOCK_CHANGE_IDEMPOTENCY'
  | 'MISSING_GENERATION_IDEMPOTENCY'
  | 'EXPIRY_REMINDER_DEDUP'
  | 'RECIPE_OWNER_SOURCE_CANDIDATE'
  | 'ACCOUNT_EMAIL'
  | 'ACCOUNT_USERNAME';

export class UniqueConstraintError extends Error {
  readonly constraint: UniqueConstraintKey;

  constructor(constraint: UniqueConstraintKey, cause?: unknown) {
    super(`Unique constraint violated: ${constraint}`, cause !== undefined ? { cause } : undefined);
    this.name = 'UniqueConstraintError';
    this.constraint = constraint;
  }
}

export function isUniqueConstraintError(
  error: unknown,
  constraint?: UniqueConstraintKey
): error is UniqueConstraintError {
  if (!(error instanceof UniqueConstraintError)) {
    return false;
  }
  return constraint === undefined || error.constraint === constraint;
}
