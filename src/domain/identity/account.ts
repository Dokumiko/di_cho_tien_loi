import type { LoginInput, RegisterInput } from '../../contracts/access.js';
import { AppError, type FieldError } from '../../contracts/errors.js';

/**
 * Pure domain validation & normalization rules for Account identity (TKCT-BT-1.0, API_Backend §5 & H5).
 * Passwords are NEVER trimmed and are bounded strictly by UTF-8 byte length [8..72].
 */

export const MIN_USERNAME_LENGTH = 3;
export const MAX_USERNAME_LENGTH = 64;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_EMAIL_LOCAL_LENGTH = 64;
export const MIN_DISPLAY_NAME_LENGTH = 1;
export const MAX_DISPLAY_NAME_LENGTH = 200;
export const MIN_PASSWORD_BYTES = 8;
export const MAX_PASSWORD_BYTES = 72;

const USERNAME_REGEX = /^[a-z0-9._-]{3,64}$/;
const EMAIL_LOCAL_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const EMAIL_DOMAIN_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export interface ValidatedRegistration {
  readonly displayName: string;
  readonly username: string;
  readonly email: string;
  readonly password: string;
}

export interface ValidatedLogin {
  readonly identifier: string;
  readonly password: string;
}

export function normalizeDisplayName(raw: string): string {
  return raw.trim();
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeIdentifier(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidDisplayName(normalized: string): boolean {
  return (
    normalized.length >= MIN_DISPLAY_NAME_LENGTH &&
    normalized.length <= MAX_DISPLAY_NAME_LENGTH
  );
}

export function isValidUsername(normalized: string): boolean {
  if (normalized.includes('@')) {
    return false;
  }
  return USERNAME_REGEX.test(normalized);
}

export function isValidEmail(normalized: string): boolean {
  if (normalized.length < 3 || normalized.length > MAX_EMAIL_LENGTH) {
    return false;
  }
  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
    return false;
  }

  const localPart = normalized.slice(0, atIndex);
  const domainPart = normalized.slice(atIndex + 1);

  if (
    localPart.length === 0 ||
    localPart.length > MAX_EMAIL_LOCAL_LENGTH ||
    localPart.startsWith('.') ||
    localPart.endsWith('.') ||
    localPart.includes('..') ||
    !EMAIL_LOCAL_REGEX.test(localPart)
  ) {
    return false;
  }

  const labels = domainPart.split('.');
  if (labels.length < 2) {
    return false;
  }
  return labels.every((label) => EMAIL_DOMAIN_LABEL_REGEX.test(label));
}

export function getPasswordByteLength(password: string): number {
  return Buffer.byteLength(password, 'utf8');
}

export function isValidPasswordLength(password: string): boolean {
  const bytes = getPasswordByteLength(password);
  return bytes >= MIN_PASSWORD_BYTES && bytes <= MAX_PASSWORD_BYTES;
}

export function validateRegistrationInput(input: RegisterInput): ValidatedRegistration {
  const fieldErrors: FieldError[] = [];

  const displayName = normalizeDisplayName(input.displayName);
  if (!isValidDisplayName(displayName)) {
    fieldErrors.push({
      field: 'displayName',
      code: 'INVALID_DISPLAY_NAME',
      message: `Tên hiển thị phải từ ${MIN_DISPLAY_NAME_LENGTH} đến ${MAX_DISPLAY_NAME_LENGTH} ký tự.`
    });
  }

  const username = normalizeUsername(input.username);
  if (!isValidUsername(username)) {
    fieldErrors.push({
      field: 'username',
      code: 'INVALID_USERNAME',
      message: `Tên đăng nhập phải từ ${MIN_USERNAME_LENGTH} đến ${MAX_USERNAME_LENGTH} ký tự gồm chữ, số hoặc . _ - và không chứa @.`
    });
  }

  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) {
    fieldErrors.push({
      field: 'email',
      code: 'INVALID_EMAIL',
      message: 'Email không đúng định dạng hợp lệ.'
    });
  }

  // Password must NOT be trimmed; measure exact UTF-8 bytes [8..72].
  const passwordBytes = getPasswordByteLength(input.password);
  if (passwordBytes < MIN_PASSWORD_BYTES || passwordBytes > MAX_PASSWORD_BYTES) {
    fieldErrors.push({
      field: 'password',
      code: 'INVALID_PASSWORD_LENGTH',
      message: `Mật khẩu phải có độ dài từ ${MIN_PASSWORD_BYTES} đến ${MAX_PASSWORD_BYTES} bytes UTF-8.`
    });
  }

  if (input.confirmPassword !== input.password) {
    fieldErrors.push({
      field: 'confirmPassword',
      code: 'PASSWORD_MISMATCH',
      message: 'Mật khẩu xác nhận không khớp.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin đăng ký chưa hợp lệ.', fieldErrors);
  }

  return {
    displayName,
    username,
    email,
    password: input.password
  };
}

export function validateLoginInput(input: LoginInput): ValidatedLogin {
  const fieldErrors: FieldError[] = [];

  const identifier = normalizeIdentifier(input.identifier);
  if (identifier.length === 0 || identifier.length > MAX_EMAIL_LENGTH) {
    fieldErrors.push({
      field: 'identifier',
      code: 'REQUIRED',
      message: 'Vui lòng nhập email hoặc tên đăng nhập.'
    });
  }

  if (input.password.length === 0) {
    fieldErrors.push({
      field: 'password',
      code: 'REQUIRED',
      message: 'Vui lòng nhập mật khẩu.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin đăng nhập chưa hợp lệ.', fieldErrors);
  }

  return {
    identifier,
    password: input.password
  };
}
