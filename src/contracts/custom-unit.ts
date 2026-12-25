import type { CatalogOption } from './catalog.js';
import type { Id } from './common.js';
import type { TxContext } from './tx.js';

/** Đơn vị do người dùng tự tạo trong một phạm vi (cá nhân hoặc nhóm); quản trị viên không quản lý. */

export interface NewCustomUnit {
  readonly unitId: Id;
  readonly conversionId: Id;
  readonly scopeId: Id;
  readonly code: string;
  readonly name: string;
  readonly dimensionCode: string;
}

export interface CustomUnitRepository {
  /** Đơn vị đang dùng được trong phạm vi (hệ thống hoặc tự tạo) có đúng tên hay ký hiệu này. */
  findUsableByName(scopeId: Id, name: string, tx: TxContext): Promise<CatalogOption | null>;
  /** Khoá phạm vi để hai người cùng tạo không vượt giới hạn, rồi đếm đơn vị tự tạo. */
  lockAndCount(scopeId: Id, tx: TxContext): Promise<number>;
  insert(unit: NewCustomUnit, tx: TxContext): Promise<CatalogOption>;
  /** `IN_USE` khi còn món, lô hoặc công thức dùng đơn vị này. */
  delete(scopeId: Id, unitId: Id, tx: TxContext): Promise<'DELETED' | 'NOT_FOUND' | 'IN_USE'>;
}

export interface CreateCustomUnitResult {
  readonly unit: CatalogOption;
  /** `false` khi đơn vị cùng tên đã có sẵn và được trả lại để dùng luôn. */
  readonly created: boolean;
}
