import crypto from 'node:crypto';
import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort, SafeAuditValue } from '../../contracts/audit.js';
import type { CatalogLookup, StorageGuide } from '../../contracts/catalog.js';
import type {
  Caller,
  Clock,
  Id,
  Page,
  PageQuery,
  ScopeAccess
} from '../../contracts/common.js';
import { AppError, isUniqueConstraintError } from '../../contracts/errors.js';
import type {
  ChangeReceipt,
  ChangeReceiptLine,
  CorrectionCommand,
  DiscardCommand,
  DiscardReason,
  EditLotCommand,
  FefoNeed,
  FoodInventoryRepository,
  IdempotentChangeResult,
  InventoryReadRepository,
  LotDetailView,
  LotFilter,
  LotView,
  ManualLotCommand,
  NewInventoryMovementRecord,
  PurchasedItemInput,
  PurchaseReceiverPort,
  ReceivedLotResult,
  ReminderWakePort,
  UseCommand,
  UseNeedCommand,
  UseProposal
} from '../../contracts/inventory.js';
import type { TransactionManager, TxContext } from '../../contracts/tx.js';
import {
  FefoAllocator,
  isLotEligibleForDate,
  sortLotsFefo
} from '../../domain/inventory/fefo-allocator.js';
import {
  formatStorageDecimal6,
  normalizeLotQuantity,
  validateLotFilterDateRange,
  validateManualExpiryDate,
  validateReasonNote,
  validateStorageLocation
} from '../../domain/inventory/lot.js';
import {
  computeAddLotRequestHash,
  computeConfirmUseRequestHash,
  computeCorrectionRequestHash,
  computeDiscardRequestHash,
  MAX_ITEMS_PER_INVENTORY_REQUEST,
  validateAllocationsInput,
  validateConfirmedFlag,
  validateCorrectionTargetBalance,
  validateDiscardReason
} from '../../domain/inventory/stock-change.js';
import { validateIdempotencyKey } from '../../domain/shared/canonical-hash.js';
import { ExactDecimal, parseDecimalInput } from '../../domain/shared/decimal.js';

/**
 * InventoryService (control) — T-14 (`receivePurchase`), T-15 (I01–I05, I10–I11),
 * and T-16 (I06–I09, FefoAllocator, TX-02)
 * (TKCT-BT-1.0, CD-02, H2, H5, SQ-06, SQ-07a, SQ-07b, SQ-07c, DB-T06, DB-T07, DB-T09).
 */

export class InventoryService implements PurchaseReceiverPort {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly readRepo: InventoryReadRepository,
    private readonly writeRepo: FoodInventoryRepository,
    private readonly catalogLookup: CatalogLookup,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock,
    private readonly reminderWakePort: ReminderWakePort,
    private readonly fefoAllocator: FefoAllocator = new FefoAllocator()
  ) {}

  // ---------------------------------------------------------------------------
  // Internal TX-01 handoff (T-14, SQ-06)
  // ---------------------------------------------------------------------------

  async receivePurchase(
    tx: TxContext,
    access: ScopeAccess,
    input: PurchasedItemInput
  ): Promise<ReceivedLotResult> {
    if (!tx) {
      throw new Error('InventoryService.receivePurchase requires an active TxContext.');
    }
    if (access.permission !== 'WRITE' || !access.accountId) {
      throw AppError.forbidden('Không đủ quyền ghi kho cho giao dịch mua hàng.');
    }

    const lotId = crypto.randomUUID();
    const lotVersionAfter = await this.writeRepo.insertLot(tx, {
      lotId,
      scopeId: access.scopeId,
      foodId: input.foodId,
      enteredName: input.enteredName,
      categoryAtEntryId: input.categoryAtEntryId,
      reportingConversionId: input.conversionId,
      expiryDate: input.expiryDate,
      storageLocation: input.storageLocation,
      createdBy: access.accountId,
      createdAt: input.occurredAt
    });

    const persistedMovements = await this.writeRepo.appendChange(
      tx,
      {
        changeId: input.changeId,
        scopeId: access.scopeId,
        actorId: access.accountId,
        type: 'PURCHASE_IN',
        key: input.idempotencyKey,
        requestHash: input.requestHash,
        reasonNote: null,
        occurredAt: input.occurredAt
      },
      [
        {
          lotId,
          quantityDelta: input.actualQuantity,
          lotVersionAfter
        }
      ]
    );

    const inventoryVersion = await this.writeRepo.bumpInventoryVersion(tx, access.scopeId);

    await this.writeRepo.upsertReminderTask(tx, {
      lotId,
      requestedLotVersion: lotVersionAfter,
      nextAttemptAt: input.occurredAt,
      correlationId: input.correlationId
    });

    const persistedDelta =
      persistedMovements[0]?.quantityDelta ?? formatStorageDecimal6(input.actualQuantity);

    return {
      lotId,
      changeId: input.changeId,
      itemId: input.itemId,
      quantityDelta: persistedDelta,
      unitId: input.unitId,
      lotVersionAfter,
      inventoryVersion
    };
  }

  // ---------------------------------------------------------------------------
  // I01 listLots (UC-07 A1, ST-18)
  // ---------------------------------------------------------------------------

  async listLots(
    caller: Caller,
    scopeId: Id,
    filter: LotFilter,
    page: PageQuery
  ): Promise<Page<LotView>> {
    const validatedDates = validateLotFilterDateRange(filter.expiryFrom, filter.expiryTo);
    const normalizedFilter: LotFilter = {
      ...filter,
      expiryFrom: validatedDates.expiryFrom,
      expiryTo: validatedDates.expiryTo
    };

    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    return this.readRepo.listLots(access, normalizedFilter, page);
  }

  // ---------------------------------------------------------------------------
  // I02 getLot (UC-07 A1/A8, ST-17/18/19)
  // ---------------------------------------------------------------------------

  async getLot(caller: Caller, scopeId: Id, lotId: Id): Promise<LotDetailView> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    const lot = await this.readRepo.getLot(access, lotId);
    if (!lot) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }

    return {
      ...lot,
      capturedAt: this.clock.nowInstant(),
      businessDate: this.clock.todayBusinessDate()
    };
  }

  // ---------------------------------------------------------------------------
  // I03 getStorageGuide (UC-07 A7, ST-22)
  // ---------------------------------------------------------------------------

  async getStorageGuide(caller: Caller, scopeId: Id, lotId: Id): Promise<StorageGuide> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    const lot = await this.readRepo.getLot(access, lotId);
    if (!lot) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }

    return this.catalogLookup.storageGuide(lot.foodId, lot.categoryId);
  }

  // ---------------------------------------------------------------------------
  // I04 addLot (UC-07 chính, ST-16, DB-T07)
  // ---------------------------------------------------------------------------

  async addLot(
    caller: Caller,
    scopeId: Id,
    cmd: ManualLotCommand,
    rawIdempotencyKey: string | undefined,
    correlationId: string
  ): Promise<IdempotentChangeResult> {
    const idempotencyKey = validateIdempotencyKey(rawIdempotencyKey);
    const requestHash = computeAddLotRequestHash(scopeId, cmd);

    const attempt = async (): Promise<{
      readonly result: IdempotentChangeResult;
      readonly wakeLotId: Id | null;
    }> =>
      this.txManager.withTransaction(async (tx) => {
        // Lock order: DATA_SCOPE -> authorize -> idempotency key/hash -> validate & write
        await this.writeRepo.lockScope(tx, scopeId);
        const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);

        const existing = await this.writeRepo.findChange(tx, caller.accountId, idempotencyKey);
        if (existing) {
          if (existing.scopeId !== scopeId || existing.requestHash !== requestHash) {
            throw AppError.conflict(
              'IDEMPOTENCY_MISMATCH',
              'Khóa đã dùng với nội dung khác.'
            );
          }
          return {
            result: { receipt: existing.receipt, replayed: true },
            wakeLotId: null
          };
        }

        // New manual lot: validate quantity, storageLocation, expiryDate & ACTIVE standard food
        const normalizedQuantity = normalizeLotQuantity(cmd.quantity, 'quantity');
        const storageLocation = validateStorageLocation(cmd.storageLocation, 'storageLocation');
        const businessDate = this.clock.todayBusinessDate();
        const { expiryDate, isExpired, reasonNote } = validateManualExpiryDate(
          cmd.expiryDate,
          businessDate,
          cmd.confirmExpired ?? false,
          cmd.reasonNote
        );

        const normalizedFood = await this.catalogLookup.normalize(
          {
            foodId: cmd.foodId,
            enteredName: cmd.enteredName,
            categoryOverrideId: cmd.categoryOverrideId ?? null,
            quantity: normalizedQuantity,
            conversionId: cmd.conversionId,
            scopeId
          },
          tx
        );

        if (normalizedFood.foodId === null) {
          throw AppError.validationFailed('Nhập lô thủ công bắt buộc chọn thực phẩm chuẩn ACTIVE.', [
            {
              field: 'foodId',
              code: 'REQUIRED',
              message: 'Chọn thực phẩm chuẩn đang hoạt động.'
            }
          ]);
        }

        const occurredAt = this.clock.nowInstant();
        const lotId = crypto.randomUUID();
        const changeId = crypto.randomUUID();

        const lotVersionAfter = await this.writeRepo.insertLot(tx, {
          lotId,
          scopeId: access.scopeId,
          foodId: normalizedFood.foodId,
          enteredName: normalizedFood.enteredName,
          categoryAtEntryId: normalizedFood.categoryId,
          reportingConversionId: normalizedFood.standardQuantity.conversionId,
          expiryDate,
          storageLocation,
          createdBy: caller.accountId,
          createdAt: occurredAt
        });

        const persistedMovements = await this.writeRepo.appendChange(
          tx,
          {
            changeId,
            scopeId: access.scopeId,
            actorId: caller.accountId,
            type: 'MANUAL_IN',
            key: idempotencyKey,
            requestHash,
            reasonNote,
            occurredAt
          },
          [
            {
              lotId,
              quantityDelta: normalizedQuantity,
              lotVersionAfter
            }
          ]
        );

        await this.writeRepo.bumpInventoryVersion(tx, access.scopeId);

        await this.writeRepo.upsertReminderTask(tx, {
          lotId,
          requestedLotVersion: lotVersionAfter,
          nextAttemptAt: occurredAt,
          correlationId
        });

        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId: access.scopeId,
          action: 'LOT_MANUAL_ADDED',
          targetType: 'INVENTORY_LOT',
          targetId: lotId,
          targetVersion: lotVersionAfter,
          metadata: {
            changeId,
            foodId: normalizedFood.foodId,
            expiryDate,
            isExpiredReconciliation: isExpired
          },
          correlationId
        });

        const persistedDelta =
          persistedMovements[0]?.quantityDelta ?? formatStorageDecimal6(normalizedQuantity);

        const receipt: ChangeReceipt = {
          changeId,
          scopeId: access.scopeId,
          type: 'MANUAL_IN',
          committedAt: occurredAt,
          lines: [
            {
              lotId,
              itemId: null,
              quantityDelta: persistedDelta,
              unitId: normalizedFood.standardQuantity.fromUnitId,
              lotVersionAfter
            }
          ]
        };

        return {
          result: { receipt, replayed: false },
          wakeLotId: lotId
        };
      });

    try {
      const { result, wakeLotId } = await attempt();
      if (wakeLotId) {
        await this.safeWake(wakeLotId);
      }
      return result;
    } catch (error) {
      if (isUniqueConstraintError(error, 'STOCK_CHANGE_IDEMPOTENCY')) {
        return this.resolveConcurrentIdempotencyReplay(
          caller,
          scopeId,
          idempotencyKey,
          requestHash
        );
      }
      throw error;
    }
  }

  private async resolveConcurrentIdempotencyReplay(
    caller: Caller,
    scopeId: Id,
    idempotencyKey: string,
    requestHash: string
  ): Promise<IdempotentChangeResult> {
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const existing = await this.writeRepo.findChange(tx, caller.accountId, idempotencyKey);
      if (!existing || existing.scopeId !== scopeId || existing.requestHash !== requestHash) {
        throw AppError.conflict(
          'IDEMPOTENCY_MISMATCH',
          'Khóa đã dùng với nội dung khác.'
        );
      }
      return { receipt: existing.receipt, replayed: true };
    });
  }

  // ---------------------------------------------------------------------------
  // I05 editLot (UC-07 A2, ST-17)
  // ---------------------------------------------------------------------------

  async editLot(
    caller: Caller,
    scopeId: Id,
    lotId: Id,
    cmd: EditLotCommand,
    correlationId: string
  ): Promise<LotDetailView> {
    const storageLocation = validateStorageLocation(cmd.storageLocation, 'storageLocation');
    const businessDate = this.clock.todayBusinessDate();
    const { expiryDate, isExpired, reasonNote } = validateManualExpiryDate(
      cmd.expiryDate,
      businessDate,
      cmd.confirmExpired ?? false,
      cmd.reasonNote
    );

    const { updatedView, expiryChanged } = await this.txManager.withTransaction(async (tx) => {
      await this.writeRepo.lockScope(tx, scopeId);
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);

      const lockedRows = await this.writeRepo.lockLots(tx, access.scopeId, [lotId]);
      const locked = lockedRows[0];
      if (!locked) {
        throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
      }

      if (locked.version !== cmd.expectedVersion) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      const nextVersion = await this.writeRepo.updateMetadata(tx, {
        lotId,
        scopeId: access.scopeId,
        expiryDate,
        storageLocation,
        expectedVersion: cmd.expectedVersion
      });
      if (nextVersion === null) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.'
        );
      }

      await this.writeRepo.bumpInventoryVersion(tx, access.scopeId);

      const didExpiryChange = locked.expiryDate !== expiryDate;
      const nowInstant = this.clock.nowInstant();

      if (didExpiryChange) {
        await this.writeRepo.upsertReminderTask(tx, {
          lotId,
          requestedLotVersion: nextVersion,
          nextAttemptAt: nowInstant,
          correlationId
        });
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: access.scopeId,
        action: 'LOT_METADATA_UPDATED',
        targetType: 'INVENTORY_LOT',
        targetId: lotId,
        targetVersion: nextVersion,
        metadata: {
          expiryChanged: didExpiryChange,
          expiryDate,
          isExpiredReconciliation: isExpired,
          hasReasonNote: reasonNote !== null
        },
        correlationId
      });

      const refreshed = await this.readRepo.getLot(access, lotId, tx);
      if (!refreshed) {
        throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
      }

      return {
        updatedView: {
          ...refreshed,
          capturedAt: nowInstant,
          businessDate: this.clock.todayBusinessDate()
        },
        expiryChanged: didExpiryChange
      };
    });

    if (expiryChanged) {
      await this.safeWake(lotId);
    }

    return updatedView;
  }

  // ---------------------------------------------------------------------------
  // I06 previewUse (UC-07 A3-A4/E2-E3, ST-20, SQ-07b — read-only, no reservation)
  // ---------------------------------------------------------------------------

  async previewUse(
    caller: Caller,
    scopeId: Id,
    cmd: UseNeedCommand
  ): Promise<UseProposal> {
    if (cmd.needs.length < 1 || cmd.needs.length > MAX_ITEMS_PER_INVENTORY_REQUEST) {
      throw AppError.validationFailed(
        `Danh sách nhu cầu phải có từ 1 đến ${MAX_ITEMS_PER_INVENTORY_REQUEST} mục.`,
        [
          {
            field: 'needs',
            code: 'INVALID_LENGTH',
            message: `Số lượng nhu cầu phải nằm trong khoảng 1..${MAX_ITEMS_PER_INVENTORY_REQUEST}.`
          }
        ]
      );
    }

    for (let i = 0; i < cmd.needs.length; i += 1) {
      parseDecimalInput(cmd.needs[i]!.quantity, `needs[${i}].quantity`, {
        allowZero: false,
        allowNegative: false
      });
    }

    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');

    const fefoNeeds: FefoNeed[] = [];
    const foodIdsSet = new Set<Id>();

    for (let i = 0; i < cmd.needs.length; i += 1) {
      const need = cmd.needs[i]!;
      try {
        const std = await this.catalogLookup.toStandardQuantity(
          need.foodId,
          need.quantity,
          need.conversionId,
          'NEW',
          undefined,
          scopeId
        );
        fefoNeeds.push({
          foodId: need.foodId,
          standardUnitId: std.standardUnitId,
          standardQuantity: std.value
        });
        foodIdsSet.add(need.foodId);
      } catch (error) {
        if (error instanceof AppError && error.statusCode === 422) {
          if (error.code === 'CONVERSION_UNAVAILABLE') {
            throw AppError.validationFailed(
              'Chọn đơn vị có quy đổi tương thích.',
              [
                {
                  field: `needs[${i}].conversionId`,
                  code: 'INVALID',
                  message: 'Chọn đơn vị có quy đổi tương thích.'
                }
              ],
              'CONVERSION_UNAVAILABLE'
            );
          }
          const remapped = error.fieldErrors?.map((fe) => ({
            ...fe,
            field: fe.field.startsWith('needs[') ? fe.field : `needs[${i}].${fe.field}`
          }));
          throw AppError.validationFailed(error.message, remapped, error.code);
        }
        throw error;
      }
    }

    const snapshot = await this.readRepo.snapshot(access, {
      foodIds: [...foodIdsSet]
    });

    const allocationResult = this.fefoAllocator.allocate(
      fefoNeeds,
      snapshot.lots,
      snapshot.businessDate
    );

    const eligibleLots = sortLotsFefo(
      snapshot.lots.filter((lot) => isLotEligibleForDate(lot, snapshot.businessDate))
    );

    return {
      inventoryVersion: snapshot.inventoryVersion,
      capturedAt: snapshot.capturedAt,
      businessDate: snapshot.businessDate,
      allocations: allocationResult.allocations,
      lots: eligibleLots,
      shortages: allocationResult.shortages
    };
  }

  // ---------------------------------------------------------------------------
  // I07 confirmUse (UC-07 A3-A4/E2-E3, ST-20, SQ-07b, TX-02, DB-T06, DB-T09)
  // ---------------------------------------------------------------------------

  async confirmUse(
    caller: Caller,
    scopeId: Id,
    cmd: UseCommand,
    rawIdempotencyKey: string | undefined,
    correlationId: string
  ): Promise<IdempotentChangeResult> {
    const idempotencyKey = validateIdempotencyKey(rawIdempotencyKey);
    const requestHash = computeConfirmUseRequestHash(scopeId, cmd);

    return this.executeLotDeductionTx({
      caller,
      scopeId,
      idempotencyKey,
      requestHash,
      correlationId,
      confirmed: cmd.confirmed,
      allocations: cmd.allocations,
      expectedInventoryVersion: cmd.expectedInventoryVersion ?? null,
      versionConflictMessage: 'Kho đã thay đổi. Tải lại đề xuất trước khi xác nhận.',
      changeType: 'USE',
      reasonNote: null,
      auditAction: 'STOCK_USED',
      buildAuditMetadata: (lotCount, inventoryVersion) => ({ lotCount, inventoryVersion }),
      validateLotRule: (lot, alloc, businessDate) => {
        if (lot.expiryDate < businessDate) {
          throw AppError.validationFailed(
            'Lô đã hết hạn, không thể ghi nhận sử dụng.',
            [
              {
                field: `allocations[${alloc.index}].lotId`,
                code: 'EXPIRED_LOT',
                message: 'Lô đã quá hạn sử dụng, không thể dùng.'
              }
            ],
            'EXPIRED_LOT'
          );
        }
        if (new ExactDecimal(alloc.quantity).gt(new ExactDecimal(lot.quantity))) {
          throw AppError.validationFailed(
            'Tải lại và xác nhận lượng thực dùng.',
            [
              {
                field: `allocations[${alloc.index}].quantity`,
                code: 'INVALID',
                message: 'Tải lại và xác nhận lượng thực dùng.'
              }
            ],
            'INSUFFICIENT_STOCK'
          );
        }
      }
    });
  }

  // ---------------------------------------------------------------------------
  // I08 discard (UC-07 A5, ST-21, SQ-07c, TX-02, DB-T06, DB-T09)
  // ---------------------------------------------------------------------------

  async discard(
    caller: Caller,
    scopeId: Id,
    cmd: DiscardCommand,
    rawIdempotencyKey: string | undefined,
    correlationId: string
  ): Promise<IdempotentChangeResult> {
    const idempotencyKey = validateIdempotencyKey(rawIdempotencyKey);
    const requestHash = computeDiscardRequestHash(scopeId, cmd);

    return this.executeLotDeductionTx({
      caller,
      scopeId,
      idempotencyKey,
      requestHash,
      correlationId,
      confirmed: cmd.confirmed,
      allocations: cmd.allocations,
      expectedInventoryVersion: null,
      versionConflictMessage: 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.',
      prepareCommand: () => {
        const reason = validateDiscardReason(cmd.reason);
        const reasonNote = validateReasonNote(cmd.reasonNote, {
          required: true,
          fieldName: 'reasonNote',
          requiredMessage: 'Vui lòng nhập lý do loại bỏ thực phẩm.'
        })!;
        return { changeType: reason, reasonNote };
      },
      auditAction: 'STOCK_DISCARDED',
      buildAuditMetadata: (lotCount, inventoryVersion, changeType) => ({
        reason: changeType,
        lotCount,
        inventoryVersion
      }),
      validateLotRule: (lot, alloc, businessDate, changeType) => {
        if (changeType === 'EXPIRED_DISCARD' && lot.expiryDate >= businessDate) {
          throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', [
            {
              field: 'reason',
              code: 'INVALID',
              message:
                'Lô chưa quá hạn sử dụng theo ngày nghiệp vụ hiện tại; không thể dùng lý do EXPIRED_DISCARD.'
            }
          ]);
        }
        if (new ExactDecimal(alloc.quantity).gt(new ExactDecimal(lot.quantity))) {
          throw AppError.validationFailed(
            'Số lượng loại bỏ vượt quá tồn hiện có của lô.',
            [
              {
                field: `allocations[${alloc.index}].quantity`,
                code: 'INVALID',
                message: 'Số lượng loại bỏ không được vượt quá tồn hiện tại.'
              }
            ],
            'INSUFFICIENT_STOCK'
          );
        }
      }
    });
  }

  /**
   * Shared TX-02 lot deduction flow for I07 confirmUse and I08 discard (B1-09, CSDL §8.1):
   * Lock order: DATA_SCOPE -> authorize -> idempotency key/hash -> lockLots (UUID) -> balances -> write.
   */
  private async executeLotDeductionTx(params: {
    readonly caller: Caller;
    readonly scopeId: Id;
    readonly idempotencyKey: string;
    readonly requestHash: string;
    readonly correlationId: string;
    readonly confirmed: boolean;
    readonly allocations: UseCommand['allocations'];
    readonly expectedInventoryVersion: number | null;
    readonly versionConflictMessage: string;
    readonly changeType?: 'USE' | DiscardReason;
    readonly reasonNote?: string | null;
    readonly prepareCommand?: () => {
      readonly changeType: 'USE' | DiscardReason;
      readonly reasonNote: string | null;
    };
    readonly auditAction: 'STOCK_USED' | 'STOCK_DISCARDED';
    readonly buildAuditMetadata: (
      lotCount: number,
      inventoryVersion: number,
      changeType: 'USE' | DiscardReason
    ) => Readonly<Record<string, SafeAuditValue>>;
    readonly validateLotRule: (
      lot: LotView,
      alloc: { readonly lotId: Id; readonly quantity: string; readonly index: number },
      businessDate: string,
      changeType: 'USE' | DiscardReason
    ) => void;
  }): Promise<IdempotentChangeResult> {
    const attempt = async (): Promise<IdempotentChangeResult> =>
      this.txManager.withTransaction(async (tx) => {
        const currentInventoryVersion = await this.writeRepo.lockScope(tx, params.scopeId);
        const access = await this.accessGuard.authorize(params.caller, params.scopeId, 'WRITE', tx);

        const existing = await this.writeRepo.findChange(
          tx,
          params.caller.accountId,
          params.idempotencyKey
        );
        if (existing) {
          if (existing.scopeId !== params.scopeId || existing.requestHash !== params.requestHash) {
            throw AppError.conflict(
              'IDEMPOTENCY_MISMATCH',
              'Khóa đã dùng với nội dung khác.'
            );
          }
          return { receipt: existing.receipt, replayed: true };
        }

        validateConfirmedFlag(params.confirmed, 'confirmed');
        const prepared = params.prepareCommand
          ? params.prepareCommand()
          : { changeType: params.changeType!, reasonNote: params.reasonNote ?? null };
        const normalizedAllocations = validateAllocationsInput(params.allocations);

        if (
          params.expectedInventoryVersion !== null &&
          currentInventoryVersion !== params.expectedInventoryVersion
        ) {
          throw AppError.conflict('VERSION_CONFLICT', params.versionConflictMessage);
        }

        const lotIds = normalizedAllocations.map((a) => a.lotId);
        const lockedLots = await this.writeRepo.lockLots(tx, access.scopeId, lotIds);
        if (lockedLots.length !== lotIds.length) {
          throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
        }

        const lotViews = await this.readRepo.balances(tx, access, lotIds);
        const lotById = new Map<Id, LotView>(lotViews.map((l) => [l.lotId, l]));
        if (lotById.size !== lotIds.length) {
          throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
        }

        // Check ALL lot versions before domain/balance errors so concurrent updates report 409 VERSION_CONFLICT.
        for (const alloc of normalizedAllocations) {
          const lot = lotById.get(alloc.lotId)!;
          if (lot.version !== alloc.expectedLotVersion) {
            throw AppError.conflict('VERSION_CONFLICT', params.versionConflictMessage);
          }
        }

        const businessDate = this.clock.todayBusinessDate();
        for (const alloc of normalizedAllocations) {
          const lot = lotById.get(alloc.lotId)!;
          params.validateLotRule(lot, alloc, businessDate, prepared.changeType);
        }

        const nextVersions = await this.writeRepo.bumpLotVersions(
          tx,
          access.scopeId,
          normalizedAllocations.map((a) => ({
            lotId: a.lotId,
            expectedVersion: a.expectedLotVersion
          }))
        );

        const sortedAllocs = [...normalizedAllocations].sort((a, b) =>
          a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0
        );
        const changeId = crypto.randomUUID();
        const occurredAt = this.clock.nowInstant();

        const movements: NewInventoryMovementRecord[] = sortedAllocs.map((alloc) => ({
          lotId: alloc.lotId,
          quantityDelta: formatStorageDecimal6(new ExactDecimal(alloc.quantity).neg().toFixed()),
          lotVersionAfter: nextVersions.get(alloc.lotId)!
        }));

        const persisted = await this.writeRepo.appendChange(
          tx,
          {
            changeId,
            scopeId: access.scopeId,
            actorId: params.caller.accountId,
            type: prepared.changeType,
            key: params.idempotencyKey,
            requestHash: params.requestHash,
            reasonNote: prepared.reasonNote,
            occurredAt
          },
          movements
        );

        const inventoryVersion = await this.writeRepo.bumpInventoryVersion(tx, access.scopeId);

        await this.auditPort.append(tx, {
          actorAccountId: params.caller.accountId,
          scopeId: access.scopeId,
          action: params.auditAction,
          targetType: 'STOCK_CHANGE',
          targetId: changeId,
          targetVersion: inventoryVersion,
          metadata: params.buildAuditMetadata(
            sortedAllocs.length,
            inventoryVersion,
            prepared.changeType
          ),
          correlationId: params.correlationId
        });

        const persistedDeltaByLot = new Map(persisted.map((p) => [p.lotId, p.quantityDelta]));
        const lines: ChangeReceiptLine[] = sortedAllocs.map((alloc) => {
          const lot = lotById.get(alloc.lotId)!;
          return {
            lotId: alloc.lotId,
            itemId: null,
            quantityDelta:
              persistedDeltaByLot.get(alloc.lotId) ??
              formatStorageDecimal6(new ExactDecimal(alloc.quantity).neg().toFixed()),
            unitId: lot.unitId,
            lotVersionAfter: nextVersions.get(alloc.lotId)!
          };
        });

        return {
          receipt: {
            changeId,
            scopeId: access.scopeId,
            type: prepared.changeType,
            committedAt: occurredAt,
            lines
          },
          replayed: false
        };
      });

    try {
      return await attempt();
    } catch (error) {
      if (isUniqueConstraintError(error, 'STOCK_CHANGE_IDEMPOTENCY')) {
        return this.resolveConcurrentIdempotencyReplay(
          params.caller,
          params.scopeId,
          params.idempotencyKey,
          params.requestHash
        );
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // I09 correct (UC-07 A6, ST-17, SQ-07c, TX-02, DB-T06, DB-T09)
  // ---------------------------------------------------------------------------

  async correct(
    caller: Caller,
    scopeId: Id,
    cmd: CorrectionCommand,
    rawIdempotencyKey: string | undefined,
    correlationId: string
  ): Promise<IdempotentChangeResult> {
    const idempotencyKey = validateIdempotencyKey(rawIdempotencyKey);
    const requestHash = computeCorrectionRequestHash(scopeId, cmd);

    const attempt = async (): Promise<IdempotentChangeResult> =>
      this.txManager.withTransaction(async (tx) => {
        await this.writeRepo.lockScope(tx, scopeId);
        const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);

        const existing = await this.writeRepo.findChange(tx, caller.accountId, idempotencyKey);
        if (existing) {
          if (existing.scopeId !== scopeId || existing.requestHash !== requestHash) {
            throw AppError.conflict(
              'IDEMPOTENCY_MISMATCH',
              'Khóa đã dùng với nội dung khác.'
            );
          }
          return { receipt: existing.receipt, replayed: true };
        }

        validateConfirmedFlag(cmd.confirmed, 'confirmed');
        const normalizedTarget = validateCorrectionTargetBalance(
          cmd.targetBalance,
          'targetBalance'
        );
        const reasonNote = validateReasonNote(cmd.reasonNote, {
          required: true,
          fieldName: 'reasonNote',
          requiredMessage: 'Kiểm tra lại giá trị trong yêu cầu.'
        })!;

        if (!Number.isInteger(cmd.expectedVersion) || cmd.expectedVersion < 1) {
          throw AppError.validationFailed('Phiên bản lô kỳ vọng không hợp lệ.', [
            {
              field: 'expectedVersion',
              code: 'INVALID_VERSION',
              message: 'expectedVersion phải là số nguyên >= 1.'
            }
          ]);
        }

        const lockedLots = await this.writeRepo.lockLots(tx, access.scopeId, [cmd.lotId]);
        if (lockedLots.length !== 1) {
          throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
        }

        const lotViews = await this.readRepo.balances(tx, access, [cmd.lotId]);
        const lot = lotViews[0];
        if (!lot) {
          throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
        }

        if (lot.version !== cmd.expectedVersion) {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.'
          );
        }

        const targetDec = new ExactDecimal(normalizedTarget);
        const currentDec = new ExactDecimal(lot.quantity);
        const deltaDec = targetDec.minus(currentDec);

        if (deltaDec.isZero()) {
          throw AppError.validationFailed(
            'Số dư đích trùng với số dư hiện tại, không có chênh lệch để điều chỉnh.',
            [
              {
                field: 'targetBalance',
                code: 'NON_ZERO_REQUIRED',
                message: 'targetBalance phải khác số dư hiện tại của lô.'
              }
            ]
          );
        }

        const deltaStr = formatStorageDecimal6(deltaDec.toFixed());
        const nextVersions = await this.writeRepo.bumpLotVersions(tx, access.scopeId, [
          { lotId: cmd.lotId, expectedVersion: cmd.expectedVersion }
        ]);
        const nextVersion = nextVersions.get(cmd.lotId)!;

        const changeId = crypto.randomUUID();
        const occurredAt = this.clock.nowInstant();

        const persisted = await this.writeRepo.appendChange(
          tx,
          {
            changeId,
            scopeId: access.scopeId,
            actorId: caller.accountId,
            type: 'CORRECTION',
            key: idempotencyKey,
            requestHash,
            reasonNote,
            occurredAt
          },
          [
            {
              lotId: cmd.lotId,
              quantityDelta: deltaStr,
              lotVersionAfter: nextVersion
            }
          ]
        );

        const inventoryVersion = await this.writeRepo.bumpInventoryVersion(tx, access.scopeId);

        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId: access.scopeId,
          action: 'STOCK_CORRECTED',
          targetType: 'INVENTORY_LOT',
          targetId: cmd.lotId,
          targetVersion: nextVersion,
          metadata: {
            changeId,
            inventoryVersion,
            direction: deltaDec.gt(0) ? 'INCREASE' : 'DECREASE'
          },
          correlationId
        });

        const persistedDelta = persisted[0]?.quantityDelta ?? deltaStr;

        return {
          receipt: {
            changeId,
            scopeId: access.scopeId,
            type: 'CORRECTION',
            committedAt: occurredAt,
            lines: [
              {
                lotId: cmd.lotId,
                itemId: null,
                quantityDelta: persistedDelta,
                unitId: lot.unitId,
                lotVersionAfter: nextVersion
              }
            ]
          },
          replayed: false
        };
      });

    try {
      return await attempt();
    } catch (error) {
      if (isUniqueConstraintError(error, 'STOCK_CHANGE_IDEMPOTENCY')) {
        return this.resolveConcurrentIdempotencyReplay(
          caller,
          scopeId,
          idempotencyKey,
          requestHash
        );
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // I10 getChange (UC-07 A5-A6/A8 & UC-05 A9, ST-17/21)
  // ---------------------------------------------------------------------------

  async getChange(caller: Caller, scopeId: Id, changeId: Id): Promise<ChangeReceipt> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    const receipt = await this.readRepo.getChange(access, changeId);
    if (!receipt) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }
    return receipt;
  }

  // ---------------------------------------------------------------------------
  // I11 listLotChanges (UC-07 A5-A6/A8 & UC-05 A9, ST-17/21)
  // ---------------------------------------------------------------------------

  async listLotChanges(
    caller: Caller,
    scopeId: Id,
    lotId: Id,
    page: PageQuery
  ): Promise<Page<ChangeReceipt>> {
    const access = await this.accessGuard.authorize(caller, scopeId, 'READ');
    const lot = await this.readRepo.getLot(access, lotId);
    if (!lot) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }
    return this.readRepo.listLotChanges(access, lotId, page);
  }

  private async safeWake(lotId: Id): Promise<void> {
    try {
      await this.reminderWakePort.wake(lotId);
    } catch {
      // Per SQ-06/SQ-07a: wake failure must never fail or roll back a committed lot change.
    }
  }
}
