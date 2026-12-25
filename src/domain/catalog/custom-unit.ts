import type { Id } from '../../contracts/common.js';
import type { NewCustomUnit } from '../../contracts/custom-unit.js';
import { AppError } from '../../contracts/errors.js';

export const MAX_CUSTOM_UNIT_NAME_LENGTH = 30;
export const MAX_CUSTOM_UNITS_PER_SCOPE = 50;

/** Chữ, số, dấu cách và vài dấu hay gặp ("hộp 1/2", "gói (lớn)"); phải có ít nhất một chữ cái. */
const NAME_PATTERN = /^(?=.*\p{L})[\p{L}\p{M}\p{N} ./()-]+$/u;

export function normalizeCustomUnitName(raw: string): string {
  const name = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (name.length < 1 || name.length > MAX_CUSTOM_UNIT_NAME_LENGTH || !NAME_PATTERN.test(name)) {
    throw AppError.validationFailed('Tên đơn vị chưa hợp lệ.', [
      {
        field: 'name',
        code: 'INVALID',
        message: `Tên đơn vị dài 1–${MAX_CUSTOM_UNIT_NAME_LENGTH} ký tự, có chữ cái, không dùng ký hiệu lạ.`
      }
    ]);
  }
  return name;
}

/**
 * Đơn vị tự tạo là một chiều đếm riêng nên không bao giờ bị cộng lẫn với đơn vị khác.
 * Mã có phần tên không dấu để AI hiểu nghĩa ("bo-1a2b3c4d"), phần đuôi giữ mã không trùng giữa các nhóm.
 */
export function createCustomUnit(scopeId: Id, name: string, unitId: Id, conversionId: Id): NewCustomUnit {
  const suffix = unitId.replace(/-/g, '').slice(0, 12);
  const slug = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return {
    unitId,
    conversionId,
    scopeId,
    name,
    code: `${slug || 'dv'}-${suffix}`,
    dimensionCode: `COUNT_U${suffix.toUpperCase()}`
  };
}
