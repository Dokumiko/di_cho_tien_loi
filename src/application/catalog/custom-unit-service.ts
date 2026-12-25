import { randomUUID } from 'node:crypto';
import type { IAccessGuard } from '../../contracts/access.js';
import type { Caller, Id } from '../../contracts/common.js';
import type { CreateCustomUnitResult, CustomUnitRepository } from '../../contracts/custom-unit.js';
import { AppError } from '../../contracts/errors.js';
import type { TransactionManager } from '../../contracts/tx.js';
import {
  createCustomUnit,
  MAX_CUSTOM_UNITS_PER_SCOPE,
  normalizeCustomUnitName
} from '../../domain/catalog/custom-unit.js';

/** Người dùng tự tạo và xoá đơn vị của nhà mình, không qua kiểm duyệt. */
export class CustomUnitService {
  constructor(
    private readonly accessGuard: Pick<IAccessGuard, 'authorize'>,
    private readonly txManager: TransactionManager,
    private readonly repo: CustomUnitRepository
  ) {}

  async create(caller: Caller, scopeId: Id, rawName: string): Promise<CreateCustomUnitResult> {
    const name = normalizeCustomUnitName(rawName);
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const count = await this.repo.lockAndCount(scopeId, tx);
      const existing = await this.repo.findUsableByName(scopeId, name, tx);
      if (existing) {
        return { unit: existing, created: false };
      }
      if (count >= MAX_CUSTOM_UNITS_PER_SCOPE) {
        throw AppError.conflict(
          'UNIT_LIMIT_REACHED',
          `Mỗi nhóm có tối đa ${MAX_CUSTOM_UNITS_PER_SCOPE} đơn vị tự tạo.`
        );
      }
      const unit = await this.repo.insert(createCustomUnit(scopeId, name, randomUUID(), randomUUID()), tx);
      return { unit, created: true };
    });
  }

  async delete(caller: Caller, scopeId: Id, unitId: Id): Promise<void> {
    await this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const outcome = await this.repo.delete(scopeId, unitId, tx);
      if (outcome === 'NOT_FOUND') {
        throw AppError.notFound();
      }
      if (outcome === 'IN_USE') {
        throw AppError.conflict('UNIT_IN_USE', 'Đơn vị này đang được dùng nên chưa xoá được.');
      }
    });
  }
}
