import type { NextFunction, Request, Response } from 'express';
import type { Caller, Id, Version } from '../../../contracts/common.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import { isUuid } from '../../../domain/shared/identifiers.js';

/**
 * Shared HTTP boundary request validators for all Express controllers
 * (TKCT-BT-1.0, API_Backend §3 & §5, B1-02, B3-10, B3-11, B3-12, B3-13).
 *
 * Flat, plain helpers without inheritance or generic framework magic.
 */

const NO_BODY_METHODS = new Set(['GET', 'HEAD', 'DELETE']);

export function rejectBodyOnNoPayloadMethods(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (NO_BODY_METHODS.has(req.method.toUpperCase())) {
    const body = req.body as unknown;
    const hasPayload =
      Array.isArray(body) ||
      (typeof body === 'object' && body !== null && Object.keys(body).length > 0) ||
      (body !== undefined && typeof body !== 'object');
    if (hasPayload) {
      next(
        AppError.malformedRequest(
          'Phương thức này không chấp nhận thân yêu cầu (request body).'
        )
      );
      return;
    }
  }
  next();
}

export function requireCaller(req: Request): Caller {
  if (!req.caller) {
    throw AppError.unauthenticated();
  }
  return req.caller;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertJsonContentType(req: Request): void {
  const contentType = req.header('content-type');
  if (!contentType || !contentType.toLowerCase().includes('application/json')) {
    throw AppError.malformedRequest('Yêu cầu bắt buộc Content-Type: application/json.');
  }
}

export function assertNoBodyPayload(req: Request): void {
  const body = req.body as unknown;
  if (body === undefined || body === null) {
    return;
  }
  if (!isPlainObject(body) || Object.keys(body).length > 0) {
    throw AppError.malformedRequest('Thao tác này không nhận dữ liệu trong body.');
  }
}

export function checkUnknownFields(
  obj: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>,
  prefix = ''
): FieldError[] {
  const errors: FieldError[] = [];
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      const field = prefix ? (prefix.endsWith('.') ? `${prefix}${key}` : `${prefix}.${key}`) : key;
      errors.push({
        field,
        code: 'UNKNOWN_FIELD',
        message: `Trường "${field}" không được phép trong yêu cầu này.`
      });
    }
  }
  return errors;
}

export function assertAllowedQueryKeys(
  query: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>
): void {
  const errors: FieldError[] = [];
  for (const key of Object.keys(query)) {
    if (!allowed.has(key)) {
      errors.push({
        field: key,
        code: 'UNKNOWN_FIELD',
        message: `Tham số truy vấn "${key}" không được hỗ trợ.`
      });
    }
  }
  if (errors.length > 0) {
    throw AppError.malformedRequest('Tham số truy vấn không hợp lệ.', errors);
  }
}

export function assertAllowedKeys(
  obj: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>,
  prefix = '',
  errorMessage = 'Yêu cầu chứa trường không hợp lệ.'
): void {
  const errors = checkUnknownFields(obj, allowed, prefix);
  if (errors.length > 0) {
    throw AppError.malformedRequest(errorMessage, errors);
  }
}

export function assertAllowedBodyKeys(
  body: Readonly<Record<string, unknown>>,
  allowed: ReadonlySet<string>,
  prefix = ''
): void {
  assertAllowedKeys(body, allowed, prefix, 'Yêu cầu chứa trường không được hỗ trợ.');
}

export function extractSingleStringQuery(
  query: Readonly<Record<string, unknown>>,
  key: string,
  trimEmpty = false
): string | undefined {
  const raw = query[key];
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    throw AppError.malformedRequest(`Tham số truy vấn "${key}" phải là chuỗi đơn.`, [
      {
        field: key,
        code: 'INVALID_TYPE',
        message: `Tham số "${key}" không hợp lệ.`
      }
    ]);
  }
  if (trimEmpty) {
    const trimmed = raw.trim();
    return trimmed.length === 0 ? undefined : trimmed;
  }
  return raw;
}

export function extractSingleUuidParam(raw: string | string[] | undefined, name: string): Id {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || !isUuid(value)) {
    throw AppError.malformedRequest(`Tham số "${name}" phải là UUID hợp lệ.`, [
      {
        field: name,
        code: 'INVALID_UUID',
        message: `Giá trị "${name}" không đúng định dạng UUID.`
      }
    ]);
  }
  return value.trim();
}

export function parsePositiveIntField(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw AppError.validationFailed(`Trường "${field}" phải là số nguyên >= 1.`, [
      {
        field,
        code: 'INVALID_VERSION',
        message: `Trường "${field}" phải là số nguyên dương >= 1.`
      }
    ]);
  }
  return value;
}

export function parseRequiredUuidField(value: unknown, field: string): Id {
  if (!isUuid(value)) {
    throw AppError.validationFailed(`Trường "${field}" phải là UUID hợp lệ.`, [
      {
        field,
        code: 'INVALID_UUID',
        message: `Trường "${field}" không đúng định dạng UUID.`
      }
    ]);
  }
  return value;
}

export function parseNullableUuidField(value: unknown, field: string): Id | null {
  if (value === undefined || value === null) {
    return null;
  }
  return parseRequiredUuidField(value, field);
}

export function parseRequiredStringField(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw AppError.validationFailed(`Trường "${field}" phải là chuỗi ký tự.`, [
      {
        field,
        code: 'INVALID_TYPE',
        message: `Trường "${field}" phải là chuỗi.`
      }
    ]);
  }
  return value;
}

export function parseExpectedVersionQuery(
  query: Readonly<Record<string, unknown>>,
  key = 'expectedVersion'
): Version {
  const raw = extractSingleStringQuery(query, key, true);
  if (raw === undefined || !/^[1-9]\d*$/.test(raw)) {
    throw AppError.malformedRequest(`Tham số truy vấn "${key}" phải là số nguyên dương.`, [
      {
        field: key,
        code: 'INVALID_VERSION',
        message: `Tham số "${key}" phải là số nguyên >= 1.`
      }
    ]);
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw AppError.malformedRequest(`Tham số truy vấn "${key}" không hợp lệ.`, [
      {
        field: key,
        code: 'INVALID_VERSION',
        message: `Tham số "${key}" phải là số nguyên >= 1.`
      }
    ]);
  }
  return parsed;
}
