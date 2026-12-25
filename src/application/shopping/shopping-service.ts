import crypto from 'node:crypto';
import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { CatalogLookup } from '../../contracts/catalog.js';
import type { Caller, Clock, Id, Page, PageQuery, ScopeAccess } from '../../contracts/common.js';
import type { ContentFlagPort } from '../../contracts/content-flag.js';
import { AppError, isUniqueConstraintError, type FieldError } from '../../contracts/errors.js';
import type {
  ChangeReceipt,
  FoodInventoryRepository,
  PurchaseReceiverPort,
  ReminderWakePort
} from '../../contracts/inventory.js';
import type {
  AddItemInput,
  ApplyPlanShortagesResult,
  AssignItemInput,
  AssignmentNotificationPort,
  ChangeScopeInput,
  CheckedPreview,
  ConfirmPurchaseResult,
  CreateListInput,
  DesiredLine,
  EditItemInput,
  EditListInput,
  HiddenResult,
  HideItemInput,
  HideListInput,
  ItemFilter,
  ItemWriteResult,
  ListFilter,
  ListSummary,
  ListWriteResult,
  ManualItemHint,
  NewShoppingItemRecord,
  OpenPlanSourceItem,
  PreviewScopeChangeInput,
  PurchaseCommand,
  ScopeChangePreview,
  ScopeWriteResult,
  ShoppingItemRecord,
  ShoppingListRecord,
  ShoppingListView,
  ShoppingListWritePort,
  ShoppingRepository,
  SourceListVersion,
  TargetSelection,
  TargetSnapshot
} from '../../contracts/shopping.js';
import type { TransactionManager, TxContext } from '../../contracts/tx.js';
import type { Version } from '../../contracts/common.js';
import {
  planLineBusinessKey,
  validateTargetSelection
} from '../../domain/meal/shortage-calculator.js';
import {
  evaluatePurchaseSplit,
  normalizeLotQuantity,
  validatePurchaseExpiryDate,
  validateStorageLocation
} from '../../domain/inventory/lot.js';
import { computeConfirmPurchaseRequestHash } from '../../domain/inventory/stock-change.js';
import { validateIdempotencyKey } from '../../domain/shared/canonical-hash.js';
import {
  assertNoDuplicateOpenItemKey,
  assertPlanSourceRequiresStandardFood,
  computeOpenItemBusinessKey,
  normalizeShoppingItemQuantity,
  validateItemEnteredName
} from '../../domain/shopping/shopping-item.js';
import {
  deriveListStatus,
  MAX_SHOPPING_ITEMS_PER_REQUEST,
  validateListFilterDateRange,
  validateListName,
  validateListPeriod
} from '../../domain/shopping/shopping-list.js';

/**
 * ShoppingService (control) implementing UC-05 S00–S10 (TKCT-BT-1.0, CD-02, SQ-05, DB-T17).
 *
 * - All mutations execute inside `TransactionManager` with deterministic lock order.
 * - Server-side authorization via H1 `IAccessGuard` (`authorize`, `authorizeShare`).
 * - Purchased items (`PURCHASE_LINE` exists) cannot be edited, hidden, or reassigned here.
 * - Scope changes (S00/S09) are locked once any purchase exists and require explicit
 *   confirmation when detaching plan-sourced items (`source_plan_id`, `need_date` -> NULL).
 */

const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.';
const ALREADY_PURCHASED_MESSAGE = 'Dòng đã mua chỉ được đối soát qua kho.';
const PURCHASE_SCOPE_LOCKED_MESSAGE = 'Danh sách đã có giao dịch mua, không thể đổi phạm vi.';
const IDEMPOTENCY_MISMATCH_MESSAGE = 'Khóa đã dùng với nội dung khác.';

function prefixFieldErrors(error: unknown, prefix: string): never {
  if (error instanceof AppError && error.fieldErrors && error.fieldErrors.length > 0) {
    const prefixed: FieldError[] = error.fieldErrors.map((fe) => ({
      field: `${prefix}${fe.field}`,
      code: fe.code,
      message: fe.message
    }));
    throw new AppError({
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
      fieldErrors: prefixed
    });
  }
  throw error;
}

const PREVIEW_CHANGED_MESSAGE =
  'Kế hoạch, kho hoặc danh sách đã thay đổi. Xem lại phần thiếu.';

export class ShoppingService implements ShoppingListWritePort {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly shoppingRepo: ShoppingRepository,
    private readonly foodInventoryRepo: FoodInventoryRepository,
    private readonly inventoryService: PurchaseReceiverPort,
    private readonly assignmentNotifier: AssignmentNotificationPort,
    private readonly catalogLookup: CatalogLookup,
    private readonly contentFlagPort: ContentFlagPort,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock,
    private readonly reminderWakePort?: ReminderWakePort
  ) {}

  // S01: GET /api/v1/scopes/:scopeId/shopping-lists
  async listLists(
    caller: Caller,
    scopeId: Id,
    filter: ListFilter,
    page: PageQuery
  ): Promise<Page<ListSummary>> {
    validateListFilterDateRange(filter.fromDate, filter.toDate);
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorize(caller, scopeId, 'READ', tx);
      return this.shoppingRepo.listLists(scopeId, filter, page, this.clock.nowInstant(), tx);
    });
  }

  // S02: GET /api/v1/scopes/:scopeId/shopping-lists/:listId
  async getList(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    filter: ItemFilter
  ): Promise<ShoppingListView> {
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorize(caller, scopeId, 'READ', tx);
      const view = await this.shoppingRepo.findListView(
        scopeId,
        listId,
        filter,
        this.clock.nowInstant(),
        tx
      );
      if (!view) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      return view;
    });
  }

  // S03: POST /api/v1/scopes/:scopeId/shopping-lists
  async createList(
    caller: Caller,
    scopeId: Id,
    input: CreateListInput,
    correlationId: string
  ): Promise<ListWriteResult> {
    const name = validateListName(input.name);
    const period = validateListPeriod(input.periodType, input.startDate, input.endDate);

    if (!Array.isArray(input.items) || input.items.length < 1) {
      throw AppError.validationFailed('Danh sách mua sắm phải có ít nhất 1 mặt hàng.', [
        {
          field: 'items',
          code: 'REQUIRED',
          message: 'Cần nhập ít nhất 1 mặt hàng hợp lệ.'
        }
      ]);
    }
    if (input.items.length > MAX_SHOPPING_ITEMS_PER_REQUEST) {
      throw AppError.validationFailed(
        `Mỗi yêu cầu chỉ được chứa tối đa ${MAX_SHOPPING_ITEMS_PER_REQUEST} mặt hàng.`,
        [
          {
            field: 'items',
            code: 'MAX_ITEMS_EXCEEDED',
            message: `Tối đa ${MAX_SHOPPING_ITEMS_PER_REQUEST} mặt hàng mỗi lần tạo.`
          }
        ]
      );
    }

    return this.txManager.withTransaction(async (tx) => {
      await this.shoppingRepo.lockDataScopes(tx, [scopeId]);
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);

      const nowInstant = this.clock.nowInstant();
      const listId = crypto.randomUUID();
      const seenKeys = new Set<string>();
      const newItems: NewShoppingItemRecord[] = [];
      const moderationItems: { readonly itemId: Id; readonly rawValue: string }[] = [];

      for (let i = 0; i < input.items.length; i += 1) {
        const rawItem = input.items[i]!;
        const prefix = `items[${i}].`;
        try {
          const enteredName = validateItemEnteredName(rawItem.enteredName);
          const roundedQty = normalizeShoppingItemQuantity(rawItem.quantity);
          const normalized = await this.catalogLookup.normalize(
            {
              foodId: rawItem.foodId,
              enteredName,
              categoryOverrideId: rawItem.categoryOverrideId ?? null,
              quantity: roundedQty,
              conversionId: rawItem.conversionId,
              scopeId
            },
            tx
          );

          const key = computeOpenItemBusinessKey({
            sourcePlanId: null,
            foodId: normalized.foodId,
            needDate: null,
            standardUnitId: normalized.standardQuantity.standardUnitId,
            enteredName: normalized.enteredName
          });
          assertNoDuplicateOpenItemKey(seenKeys, key, 'foodId');
          seenKeys.add(key);

          const itemId = crypto.randomUUID();
          newItems.push({
            itemId,
            listId,
            foodId: normalized.foodId,
            enteredName: normalized.enteredName,
            categoryOverrideId: rawItem.categoryOverrideId ?? null,
            quantity: roundedQty,
            conversionId: normalized.standardQuantity.conversionId,
            sourcePlanId: null,
            needDate: null,
            assignedTo: null,
            createdAt: nowInstant
          });

          if (normalized.needsModerationFlag) {
            moderationItems.push({ itemId, rawValue: normalized.enteredName });
          }
        } catch (error) {
          prefixFieldErrors(error, prefix);
        }
      }

      const version = await this.shoppingRepo.insertList(tx, {
        listId,
        scopeId,
        createdBy: caller.accountId,
        name,
        periodType: input.periodType,
        startDate: period.startDate,
        endDate: period.endDate,
        status: 'DRAFT',
        createdAt: nowInstant
      });

      await this.shoppingRepo.insertItems(tx, newItems);

      for (const flag of moderationItems) {
        await this.contentFlagPort.flagPending(tx, {
          submittedBy: caller.accountId,
          scopeId,
          targetType: 'SHOPPING_ITEM',
          targetId: flag.itemId,
          targetVersion: 1,
          rawValue: flag.rawValue
        });
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'SHOPPING_LIST_CREATED',
        targetType: 'SHOPPING_LIST',
        targetId: listId,
        targetVersion: version,
        correlationId,
        metadata: {
          periodType: input.periodType,
          itemCount: newItems.length
        }
      });

      return { listId, version };
    });
  }

  // S04: PATCH /api/v1/scopes/:scopeId/shopping-lists/:listId
  async updateList(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    input: EditListInput,
    correlationId: string
  ): Promise<ListWriteResult> {
    const name = validateListName(input.name);
    const period = validateListPeriod(input.periodType, input.startDate, input.endDate);

    return this.txManager.withTransaction(async (tx) => {
      await this.shoppingRepo.lockDataScopes(tx, [scopeId]);
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const list = await this.shoppingRepo.lockListForUpdate(tx, listId);
      if (!list || list.scopeId !== scopeId || list.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      if (list.version !== input.expectedListVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const nextVersion = await this.shoppingRepo.updateListMetadata(
        tx,
        listId,
        input.expectedListVersion,
        name,
        input.periodType,
        period.startDate,
        period.endDate
      );
      if (nextVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'SHOPPING_LIST_UPDATED',
        targetType: 'SHOPPING_LIST',
        targetId: listId,
        targetVersion: nextVersion,
        correlationId,
        metadata: {
          periodType: input.periodType
        }
      });

      return { listId, version: nextVersion };
    });
  }

  // S05: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/hide
  async hideList(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    input: HideListInput,
    correlationId: string
  ): Promise<HiddenResult> {
    if (input.confirmed !== true) {
      throw AppError.validationFailed('Cần xác nhận trước khi ẩn danh sách mua sắm.', [
        {
          field: 'confirmed',
          code: 'CONFIRMATION_REQUIRED',
          message: 'Trường confirmed phải là true.'
        }
      ]);
    }

    return this.txManager.withTransaction(async (tx) => {
      await this.shoppingRepo.lockDataScopes(tx, [scopeId]);
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const list = await this.shoppingRepo.lockListForUpdate(tx, listId);
      if (!list || list.scopeId !== scopeId || list.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      if (list.version !== input.expectedListVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const nextVersion = await this.shoppingRepo.hideList(tx, listId, input.expectedListVersion);
      if (nextVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'SHOPPING_LIST_HIDDEN',
        targetType: 'SHOPPING_LIST',
        targetId: listId,
        targetVersion: nextVersion,
        correlationId
      });

      return { listId, version: nextVersion, isHidden: true };
    });
  }

  // S06: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/items
  async addItem(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    input: AddItemInput,
    correlationId: string
  ): Promise<ItemWriteResult> {
    const enteredName = validateItemEnteredName(input.enteredName);
    const roundedQty = normalizeShoppingItemQuantity(input.quantity);

    return this.txManager.withTransaction(async (tx) => {
      await this.shoppingRepo.lockDataScopes(tx, [scopeId]);
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const list = await this.shoppingRepo.lockListForUpdate(tx, listId);
      if (!list || list.scopeId !== scopeId || list.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      if (list.version !== input.expectedListVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const normalized = await this.catalogLookup.normalize(
        {
          foodId: input.foodId,
          enteredName,
          categoryOverrideId: input.categoryOverrideId ?? null,
          quantity: roundedQty,
          conversionId: input.conversionId,
          scopeId
        },
        tx
      );

      const existingOpen = await this.shoppingRepo.listOpenUnpurchasedItems(tx, listId);
      const existingKeys = new Set(
        existingOpen.map((item) =>
          computeOpenItemBusinessKey({
            sourcePlanId: item.sourcePlanId,
            foodId: item.foodId,
            needDate: item.needDate,
            standardUnitId: item.standardUnitId,
            enteredName: item.enteredName
          })
        )
      );
      const candidateKey = computeOpenItemBusinessKey({
        sourcePlanId: null,
        foodId: normalized.foodId,
        needDate: null,
        standardUnitId: normalized.standardQuantity.standardUnitId,
        enteredName: normalized.enteredName
      });
      assertNoDuplicateOpenItemKey(existingKeys, candidateKey, 'foodId');

      const itemId = crypto.randomUUID();
      await this.shoppingRepo.insertItems(tx, [
        {
          itemId,
          listId,
          foodId: normalized.foodId,
          enteredName: normalized.enteredName,
          categoryOverrideId: input.categoryOverrideId ?? null,
          quantity: roundedQty,
          conversionId: normalized.standardQuantity.conversionId,
          sourcePlanId: null,
          needDate: null,
          assignedTo: null,
          createdAt: this.clock.nowInstant()
        }
      ]);

      if (normalized.needsModerationFlag) {
        await this.contentFlagPort.flagPending(tx, {
          submittedBy: caller.accountId,
          scopeId,
          targetType: 'SHOPPING_ITEM',
          targetId: itemId,
          targetVersion: 1,
          rawValue: normalized.enteredName
        });
      }

      const counts = await this.shoppingRepo.countListStatusItems(tx, listId);
      const nextStatus = deriveListStatus(counts.openUnpurchasedCount, counts.purchasedCount);
      const nextVersion = await this.shoppingRepo.updateListStatusAndBumpVersion(
        tx,
        listId,
        input.expectedListVersion,
        nextStatus
      );
      if (nextVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'SHOPPING_ITEM_ADDED',
        targetType: 'SHOPPING_ITEM',
        targetId: itemId,
        targetVersion: 1,
        correlationId,
        metadata: {
          listId,
          listVersion: nextVersion,
          listStatus: nextStatus
        }
      });

      return { listId, version: nextVersion, itemId };
    });
  }

  // S07: PATCH /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId
  async updateItem(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    itemId: Id,
    input: EditItemInput,
    correlationId: string
  ): Promise<ItemWriteResult> {
    const enteredName = validateItemEnteredName(input.enteredName);
    const roundedQty = normalizeShoppingItemQuantity(input.quantity);

    return this.txManager.withTransaction(async (tx) => {
      await this.shoppingRepo.lockDataScopes(tx, [scopeId]);
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const list = await this.shoppingRepo.lockListForUpdate(tx, listId);
      if (!list || list.scopeId !== scopeId || list.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const item = await this.shoppingRepo.lockItemForUpdate(tx, listId, itemId);
      if (!item || item.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (item.isPurchased) {
        throw AppError.conflict('ALREADY_PURCHASED', ALREADY_PURCHASED_MESSAGE);
      }
      if (list.version !== input.expectedListVersion || item.version !== input.expectedItemVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      assertPlanSourceRequiresStandardFood(item.sourcePlanId, input.foodId);

      const normalized = await this.catalogLookup.normalize(
        {
          foodId: input.foodId,
          enteredName,
          categoryOverrideId: input.categoryOverrideId ?? null,
          quantity: roundedQty,
          conversionId: input.conversionId,
          scopeId
        },
        tx
      );

      const existingOpen = await this.shoppingRepo.listOpenUnpurchasedItems(tx, listId);
      const otherKeys = new Set(
        existingOpen
          .filter((other) => other.itemId !== itemId)
          .map((other) =>
            computeOpenItemBusinessKey({
              sourcePlanId: other.sourcePlanId,
              foodId: other.foodId,
              needDate: other.needDate,
              standardUnitId: other.standardUnitId,
              enteredName: other.enteredName
            })
          )
      );
      const candidateKey = computeOpenItemBusinessKey({
        sourcePlanId: item.sourcePlanId,
        foodId: normalized.foodId,
        needDate: item.needDate,
        standardUnitId: normalized.standardQuantity.standardUnitId,
        enteredName: normalized.enteredName
      });
      assertNoDuplicateOpenItemKey(otherKeys, candidateKey, 'foodId');

      const nextItemVersion = await this.shoppingRepo.updateItem(
        tx,
        {
          itemId,
          foodId: normalized.foodId,
          enteredName: normalized.enteredName,
          categoryOverrideId: input.categoryOverrideId ?? null,
          quantity: roundedQty,
          conversionId: normalized.standardQuantity.conversionId
        },
        input.expectedItemVersion
      );
      if (nextItemVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      if (normalized.needsModerationFlag) {
        await this.contentFlagPort.flagPending(tx, {
          submittedBy: caller.accountId,
          scopeId,
          targetType: 'SHOPPING_ITEM',
          targetId: itemId,
          targetVersion: nextItemVersion,
          rawValue: normalized.enteredName
        });
      }

      const nextListVersion = await this.shoppingRepo.bumpListVersion(
        tx,
        listId,
        input.expectedListVersion
      );
      if (nextListVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'SHOPPING_ITEM_UPDATED',
        targetType: 'SHOPPING_ITEM',
        targetId: itemId,
        targetVersion: nextItemVersion,
        correlationId,
        metadata: {
          listId,
          listVersion: nextListVersion
        }
      });

      return { listId, version: nextListVersion, itemId };
    });
  }

  // S08: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId/hide
  async hideItem(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    itemId: Id,
    input: HideItemInput,
    correlationId: string
  ): Promise<ItemWriteResult> {
    if (input.confirmed !== true) {
      throw AppError.validationFailed('Cần xác nhận trước khi ẩn mặt hàng.', [
        {
          field: 'confirmed',
          code: 'CONFIRMATION_REQUIRED',
          message: 'Trường confirmed phải là true.'
        }
      ]);
    }

    return this.txManager.withTransaction(async (tx) => {
      await this.shoppingRepo.lockDataScopes(tx, [scopeId]);
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const list = await this.shoppingRepo.lockListForUpdate(tx, listId);
      if (!list || list.scopeId !== scopeId || list.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const item = await this.shoppingRepo.lockItemForUpdate(tx, listId, itemId);
      if (!item || item.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (item.isPurchased) {
        throw AppError.conflict('ALREADY_PURCHASED', ALREADY_PURCHASED_MESSAGE);
      }
      if (list.version !== input.expectedListVersion || item.version !== input.expectedItemVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const nextItemVersion = await this.shoppingRepo.hideItem(
        tx,
        itemId,
        input.expectedItemVersion
      );
      if (nextItemVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const counts = await this.shoppingRepo.countListStatusItems(tx, listId);
      const nextStatus = deriveListStatus(counts.openUnpurchasedCount, counts.purchasedCount);
      const nextListVersion = await this.shoppingRepo.updateListStatusAndBumpVersion(
        tx,
        listId,
        input.expectedListVersion,
        nextStatus
      );
      if (nextListVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: 'SHOPPING_ITEM_HIDDEN',
        targetType: 'SHOPPING_ITEM',
        targetId: itemId,
        targetVersion: nextItemVersion,
        correlationId,
        metadata: {
          listId,
          listVersion: nextListVersion,
          listStatus: nextStatus
        }
      });

      return { listId, version: nextListVersion, itemId };
    });
  }

  // S00 [BT-R03]: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/scope-preview (read-only)
  async previewListScopeChange(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    input: PreviewScopeChangeInput
  ): Promise<ScopeChangePreview> {
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorizeShare(
        caller,
        { listId, currentScopeId: scopeId },
        input.targetScopeId,
        tx
      );

      const list = await this.shoppingRepo.findListById(listId, tx);
      if (!list || list.scopeId !== scopeId || list.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const hasPurchases = await this.shoppingRepo.hasPurchases(listId, tx);
      if (hasPurchases) {
        throw AppError.conflict('PURCHASE_SCOPE_LOCKED', PURCHASE_SCOPE_LOCKED_MESSAGE);
      }

      const detachItems =
        input.targetScopeId === scopeId
          ? []
          : (await this.shoppingRepo.listPlanSourcedItems(listId, tx)).map((item) => ({
              itemId: item.itemId,
              enteredName: item.enteredName,
              quantity: item.quantity,
              unitId: item.unitId
            }));

      return {
        listId: list.listId,
        version: list.version,
        targetScopeId: input.targetScopeId,
        detachItems
      };
    });
  }

  // S09: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/scope (TX-05)
  async changeListScope(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    input: ChangeScopeInput,
    correlationId: string
  ): Promise<ScopeWriteResult> {
    const confirmDetach = input.confirmDetachPlanSources === true;

    return this.txManager.withTransaction(async (tx) => {
      // Lock involved DATA_SCOPE rows in deterministic UUID order before list/items (H1 / TX-05)
      await this.shoppingRepo.lockDataScopes(tx, [scopeId, input.targetScopeId]);

      const targetAccess = await this.accessGuard.authorizeShare(
        caller,
        { listId, currentScopeId: scopeId },
        input.targetScopeId,
        tx
      );

      const list = await this.shoppingRepo.lockListForUpdate(tx, listId);
      if (!list || list.scopeId !== scopeId || list.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const hasPurchases = await this.shoppingRepo.hasPurchases(listId, tx);
      if (hasPurchases) {
        throw AppError.conflict('PURCHASE_SCOPE_LOCKED', PURCHASE_SCOPE_LOCKED_MESSAGE);
      }

      if (list.version !== input.expectedListVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      // No-op if targetScopeId equals current scopeId
      if (input.targetScopeId === scopeId) {
        return {
          listId: list.listId,
          version: list.version,
          scopeId: list.scopeId,
          detachedItemIds: []
        };
      }

      const allItems = await this.shoppingRepo.lockAllListItemsForUpdate(tx, listId);
      const planSourcedItems = allItems.filter((item) => item.sourcePlanId !== null);

      if (planSourcedItems.length > 0 && !confirmDetach) {
        throw AppError.validationFailed(
          'Xem các dòng bị tách và xác nhận.',
          [
            {
              field: 'confirmDetachPlanSources',
              code: 'INVALID',
              message: 'Xem các dòng bị tách và xác nhận.'
            }
          ],
          'DETACH_CONFIRMATION_REQUIRED'
        );
      }

      const validTargetMembers =
        targetAccess.scopeType === 'GROUP'
          ? await this.shoppingRepo.listActiveGroupMemberIds(tx, input.targetScopeId)
          : new Set<Id>();

      const itemUpdates: {
        readonly itemId: Id;
        readonly detachPlanSource: boolean;
        readonly clearAssignee: boolean;
      }[] = [];

      for (const item of allItems) {
        const detachPlanSource = item.sourcePlanId !== null;
        const clearAssignee =
          !item.isPurchased &&
          item.assignedTo !== null &&
          (targetAccess.scopeType === 'PERSONAL' || !validTargetMembers.has(item.assignedTo));

        if (detachPlanSource || clearAssignee) {
          itemUpdates.push({
            itemId: item.itemId,
            detachPlanSource,
            clearAssignee
          });
        }
      }

      if (itemUpdates.length > 0) {
        await this.shoppingRepo.detachAndClearItemsForScopeChange(tx, itemUpdates);
      }

      const nextVersion = await this.shoppingRepo.updateListScope(
        tx,
        listId,
        input.expectedListVersion,
        input.targetScopeId
      );
      if (nextVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const detachedItemIds = planSourcedItems
        .filter((item) => !item.isHidden)
        .map((item) => item.itemId);

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: input.targetScopeId,
        action: 'SHOPPING_LIST_SCOPE_CHANGED',
        targetType: 'SHOPPING_LIST',
        targetId: listId,
        targetVersion: nextVersion,
        correlationId,
        metadata: {
          fromScopeId: scopeId,
          toScopeId: input.targetScopeId,
          detachedCount: planSourcedItems.length
        }
      });

      return {
        listId,
        version: nextVersion,
        scopeId: input.targetScopeId,
        detachedItemIds
      };
    });
  }

  // S10: PUT /api/v1/scopes/:scopeId/shopping-lists/:listId/items/:itemId/assignee
  async assignItem(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    itemId: Id,
    input: AssignItemInput,
    correlationId: string
  ): Promise<ItemWriteResult> {
    return this.txManager.withTransaction(async (tx) => {
      await this.shoppingRepo.lockDataScopes(tx, [scopeId]);
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const list = await this.shoppingRepo.lockListForUpdate(tx, listId);
      if (!list || list.scopeId !== scopeId || list.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const item = await this.shoppingRepo.lockItemForUpdate(tx, listId, itemId);
      if (!item || item.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      if (item.isPurchased) {
        throw AppError.conflict('ALREADY_PURCHASED', ALREADY_PURCHASED_MESSAGE);
      }
      if (list.version !== input.expectedListVersion || item.version !== input.expectedItemVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      if (input.assigneeId !== null) {
        if (access.scopeType !== 'GROUP') {
          throw AppError.validationFailed('Chỉ có thể phân công mặt hàng trong phạm vi nhóm.', [
            {
              field: 'assigneeId',
              code: 'INVALID',
              message: 'Phạm vi cá nhân không hỗ trợ phân công cho người khác.'
            }
          ]);
        }
        const isActiveMember = await this.shoppingRepo.isActiveGroupMember(
          tx,
          scopeId,
          input.assigneeId
        );
        if (!isActiveMember) {
          throw AppError.validationFailed('Người được phân công không hợp lệ.', [
            {
              field: 'assigneeId',
              code: 'INVALID',
              message: 'Kiểm tra lại giá trị trong yêu cầu.'
            }
          ]);
        }
      }

      // No-op when assigning to the exact same assignee at current version (API_Backend §5.2)
      if (item.assignedTo === input.assigneeId) {
        return { listId, version: list.version, itemId };
      }

      const nextItemVersion = await this.shoppingRepo.updateItemAssignee(
        tx,
        itemId,
        input.expectedItemVersion,
        input.assigneeId
      );
      if (nextItemVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const nextListVersion = await this.shoppingRepo.bumpListVersion(
        tx,
        listId,
        input.expectedListVersion
      );
      if (nextListVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      if (input.assigneeId !== null) {
        await this.assignmentNotifier.notifyAssigned(tx, {
          itemId,
          itemVersion: nextItemVersion,
          recipientAccountId: input.assigneeId,
          listName: list.name,
          enteredName: item.enteredName,
          createdAt: this.clock.nowInstant()
        });
      }

      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId,
        action: input.assigneeId !== null ? 'SHOPPING_ITEM_ASSIGNED' : 'SHOPPING_ITEM_UNASSIGNED',
        targetType: 'SHOPPING_ITEM',
        targetId: itemId,
        targetVersion: nextItemVersion,
        correlationId,
        metadata: {
          listId,
          listVersion: nextListVersion,
          assigneeId: input.assigneeId
        }
      });

      return { listId, version: nextListVersion, itemId };
    });
  }

  // S11: POST /api/v1/scopes/:scopeId/shopping-lists/:listId/purchases (TX-01, SQ-06, DB-T04–T06)
  async confirmPurchase(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    cmd: PurchaseCommand,
    rawKey: string,
    correlationId: string
  ): Promise<ConfirmPurchaseResult> {
    const idempotencyKey = validateIdempotencyKey(rawKey);
    const requestHash = computeConfirmPurchaseRequestHash(scopeId, listId, cmd);

    let outcome: {
      readonly receipt: ChangeReceipt;
      readonly replayed: boolean;
      readonly wakeLotId: Id | null;
    };

    try {
      outcome = await this.txManager.withTransaction(async (tx) => {
        // Lock order: DATA_SCOPE -> authorization -> idempotency check -> list/item -> lot (H1/H5/TX-01)
        await this.shoppingRepo.lockDataScopes(tx, [scopeId]);
        const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
        await this.accessGuard.requireObject(access, { kind: 'SHOPPING_LIST', id: listId }, tx);

        // Step 2: Check idempotency key/hash BEFORE mutable guards (version, hidden, purchased)
        const existing = await this.foodInventoryRepo.findChange(
          tx,
          caller.accountId,
          idempotencyKey
        );
        if (existing !== null) {
          if (
            existing.requestHash !== requestHash ||
            existing.scopeId !== scopeId ||
            existing.type !== 'PURCHASE_IN'
          ) {
            throw AppError.conflict('IDEMPOTENCY_MISMATCH', IDEMPOTENCY_MISMATCH_MESSAGE);
          }
          return {
            receipt: existing.receipt,
            replayed: true,
            wakeLotId: null
          };
        }

        // Step 3: Mutable guards for new purchase command
        const list = await this.shoppingRepo.lockListForUpdate(tx, listId);
        if (!list || list.scopeId !== scopeId || list.isHidden) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }

        const item = await this.shoppingRepo.lockItemForUpdate(tx, listId, cmd.itemId);
        if (!item || item.isHidden) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }

        if (list.version !== cmd.expectedListVersion || item.version !== cmd.expectedItemVersion) {
          throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
        }
        if (item.isPurchased) {
          throw AppError.conflict('ALREADY_PURCHASED', ALREADY_PURCHASED_MESSAGE);
        }

        const applied = await this.applyPurchase(
          tx,
          access,
          list,
          item,
          cmd,
          idempotencyKey,
          requestHash,
          correlationId
        );

        return {
          receipt: applied.receipt,
          replayed: false,
          wakeLotId: applied.lotId
        };
      });
    } catch (error) {
      // H5: Concurrent same (actor, idempotency_key) across scopes hits UQ -> rollback & re-read
      if (isUniqueConstraintError(error, 'STOCK_CHANGE_IDEMPOTENCY')) {
        const replayedReceipt = await this.resolveIdempotencyRace(
          caller,
          scopeId,
          listId,
          idempotencyKey,
          requestHash
        );
        return { receipt: replayedReceipt, replayed: true };
      }
      throw error;
    }

    // Post-commit wake signal to ReminderScheduler (TX-01 / SQ-06 / DB-T20)
    if (outcome.wakeLotId !== null && this.reminderWakePort) {
      try {
        await this.reminderWakePort.wake(outcome.wakeLotId);
      } catch {
        // Wake failure must never roll back or fail an already-committed purchase.
        // Durable REMINDER_TASK remains PENDING in DB for periodic drain.
      }
    }

    return {
      receipt: outcome.receipt,
      replayed: outcome.replayed
    };
  }

  private async resolveIdempotencyRace(
    caller: Caller,
    scopeId: Id,
    listId: Id,
    idempotencyKey: string,
    requestHash: string
  ): Promise<ChangeReceipt> {
    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      await this.accessGuard.requireObject(access, { kind: 'SHOPPING_LIST', id: listId }, tx);

      const existing = await this.foodInventoryRepo.findChange(
        tx,
        caller.accountId,
        idempotencyKey
      );
      if (!existing) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }
      if (
        existing.requestHash !== requestHash ||
        existing.scopeId !== scopeId ||
        existing.type !== 'PURCHASE_IN'
      ) {
        throw AppError.conflict('IDEMPOTENCY_MISMATCH', IDEMPOTENCY_MISMATCH_MESSAGE);
      }
      return existing.receipt;
    });
  }

  private async applyPurchase(
    tx: TxContext,
    access: ScopeAccess,
    list: ShoppingListRecord,
    item: ShoppingItemRecord,
    cmd: PurchaseCommand,
    idempotencyKey: string,
    requestHash: string,
    correlationId: string
  ): Promise<{ readonly receipt: ChangeReceipt; readonly lotId: Id }> {
    if (cmd.confirmed !== true) {
      throw AppError.validationFailed('Cần xác nhận trước khi hoàn tất mua hàng.', [
        {
          field: 'confirmed',
          code: 'CONFIRMATION_REQUIRED',
          message: 'Trường confirmed phải là true.'
        }
      ]);
    }

    const storageLocation = validateStorageLocation(cmd.storageLocation);
    const businessDate = this.clock.todayBusinessDate();
    const expiryDate = validatePurchaseExpiryDate(cmd.expiryDate, businessDate);
    const actualQuantity = normalizeLotQuantity(cmd.actualQuantity, 'actualQuantity');

    const actualStd = await this.catalogLookup.toStandardQuantity(
      item.foodId,
      actualQuantity,
      cmd.conversionId,
      'NEW',
      tx,
      access.scopeId
    );
    const neededStd = await this.catalogLookup.toStandardQuantity(
      item.foodId,
      item.quantity,
      item.conversionId,
      'HISTORICAL',
      tx
    );

    const split = evaluatePurchaseSplit({
      itemQuantity: item.quantity,
      neededStandardQuantity: neededStd.value,
      itemConversionId: item.conversionId,
      itemStandardUnitId: neededStd.standardUnitId,
      actualQuantity,
      actualStandardQuantity: actualStd.value,
      actualConversionId: actualStd.conversionId,
      actualStandardUnitId: actualStd.standardUnitId,
      confirmExcess: cmd.confirmExcess === true
    });

    const nowInstant = this.clock.nowInstant();
    const changeId = crypto.randomUUID();

    let purchasedItemId: Id;
    if (split.kind === 'PARTIAL') {
      const nextOpenVersion = await this.shoppingRepo.updateItemQuantityForSplit(
        tx,
        item.itemId,
        cmd.expectedItemVersion,
        split.remainingOpenQuantity
      );
      if (nextOpenVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      purchasedItemId = crypto.randomUUID();
      await this.shoppingRepo.insertItems(tx, [
        {
          itemId: purchasedItemId,
          listId: list.listId,
          foodId: item.foodId,
          enteredName: item.enteredName,
          categoryOverrideId: item.categoryOverrideId,
          quantity: actualQuantity,
          conversionId: actualStd.conversionId,
          sourcePlanId: item.sourcePlanId,
          needDate: item.needDate,
          assignedTo: item.assignedTo,
          createdAt: nowInstant
        }
      ]);
    } else {
      purchasedItemId = item.itemId;
      const nextItemVersion = await this.shoppingRepo.updateItemForFullPurchase(
        tx,
        item.itemId,
        cmd.expectedItemVersion,
        actualQuantity,
        actualStd.conversionId
      );
      if (nextItemVersion === null) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }
    }

    const received = await this.inventoryService.receivePurchase(tx, access, {
      changeId,
      itemId: purchasedItemId,
      foodId: item.foodId,
      enteredName: item.enteredName,
      categoryAtEntryId: item.categoryId,
      actualQuantity,
      conversionId: actualStd.conversionId,
      unitId: actualStd.fromUnitId,
      expiryDate,
      storageLocation,
      idempotencyKey,
      requestHash,
      occurredAt: nowInstant,
      correlationId
    });

    await this.shoppingRepo.insertPurchaseTransaction(tx, changeId, list.listId);
    await this.shoppingRepo.insertPurchaseLine(tx, purchasedItemId, changeId, received.lotId);

    const counts = await this.shoppingRepo.countListStatusItems(tx, list.listId);
    const nextStatus = deriveListStatus(counts.openUnpurchasedCount, counts.purchasedCount);
    const nextListVersion = await this.shoppingRepo.updateListStatusAndBumpVersion(
      tx,
      list.listId,
      cmd.expectedListVersion,
      nextStatus
    );
    if (nextListVersion === null) {
      throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
    }

    await this.auditPort.append(tx, {
      actorAccountId: access.accountId,
      scopeId: access.scopeId,
      action: 'PURCHASE_CONFIRMED',
      targetType: 'STOCK_CHANGE',
      targetId: changeId,
      targetVersion: received.lotVersionAfter,
      correlationId,
      metadata: {
        listId: list.listId,
        listVersion: nextListVersion,
        listStatus: nextStatus,
        sourceItemId: item.itemId,
        purchasedItemId,
        lotId: received.lotId,
        splitKind: split.kind,
        inventoryVersion: received.inventoryVersion
      }
    });

    const receipt: ChangeReceipt = {
      changeId,
      scopeId: access.scopeId,
      type: 'PURCHASE_IN',
      committedAt: nowInstant,
      lines: [
        {
          lotId: received.lotId,
          itemId: purchasedItemId,
          quantityDelta: received.quantityDelta,
          unitId: received.unitId,
          lotVersionAfter: received.lotVersionAfter
        }
      ]
    };

    return {
      receipt,
      lotId: received.lotId
    };
  }

  // ============================================================================
  // H3 ShoppingListWritePort implementation (TV2 -> TV4 / UC-09, SQ-09, TX-03)
  // ============================================================================

  async getTargetSnapshot(
    access: ScopeAccess,
    planId: Id,
    target: TargetSelection,
    tx?: TxContext
  ): Promise<TargetSnapshot> {
    const normalizedTarget = validateTargetSelection(target);

    let targetListVersion: Version | null = null;
    let manualHints: ManualItemHint[] = [];

    if (normalizedTarget.mode === 'MERGE') {
      const targetList = await this.shoppingRepo.findListById(normalizedTarget.targetListId, tx);
      if (!targetList || targetList.scopeId !== access.scopeId || targetList.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
      targetListVersion = targetList.version;
      manualHints = await this.shoppingRepo.listOpenManualItemsInList(
        normalizedTarget.targetListId,
        tx
      );
    }

    const openSourceLines = await this.shoppingRepo.listOpenPlanSourcedItemsInScope(
      access.scopeId,
      planId,
      tx
    );

    const sourceListMap = new Map<Id, Version>();
    for (const item of openSourceLines) {
      if (!sourceListMap.has(item.listId)) {
        sourceListMap.set(item.listId, item.listVersion);
      }
    }

    const sourceListVersions: SourceListVersion[] = Array.from(sourceListMap.entries())
      .map(([listId, version]) => ({ listId, version }))
      .sort((a, b) => (a.listId < b.listId ? -1 : a.listId > b.listId ? 1 : 0));

    return {
      targetListVersion,
      sourceListVersions,
      openSourceLines,
      manualHints
    };
  }

  async lockListsForPlanGeneration(
    tx: TxContext,
    scopeId: Id,
    listIds: readonly Id[]
  ): Promise<readonly ShoppingListRecord[]> {
    const locked = await this.shoppingRepo.lockListsForUpdate(tx, listIds);
    for (const list of locked) {
      if (list.scopeId !== scopeId) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }
    }
    return locked;
  }

  async applyPlanShortagesInTx(
    tx: TxContext,
    access: ScopeAccess,
    planId: Id,
    target: TargetSelection,
    desiredLines: readonly DesiredLine[],
    confirmedChanges: CheckedPreview
  ): Promise<ApplyPlanShortagesResult> {
    if (!access.accountId) {
      throw AppError.forbidden('Thao tác ghi danh sách yêu cầu ngữ cảnh người dùng hợp lệ.');
    }

    const normalizedTarget = validateTargetSelection(target);
    const nowInstant = this.clock.nowInstant();

    const openByItemId = new Map<Id, OpenPlanSourceItem>();
    for (const item of confirmedChanges.targetSnapshot.openSourceLines) {
      openByItemId.set(item.itemId, item);
    }

    const desiredByKey = new Map<string, DesiredLine>();
    for (const desired of desiredLines) {
      desiredByKey.set(
        planLineBusinessKey(desired.foodId, desired.needDate, desired.standardUnitId),
        desired
      );
    }

    const expectedListVersions = new Map<Id, Version>();
    for (const sv of confirmedChanges.targetSnapshot.sourceListVersions) {
      expectedListVersions.set(sv.listId, sv.version);
    }
    if (
      normalizedTarget.mode === 'MERGE' &&
      confirmedChanges.targetSnapshot.targetListVersion !== null
    ) {
      expectedListVersions.set(
        normalizedTarget.targetListId,
        confirmedChanges.targetSnapshot.targetListVersion
      );
    }

    const mutatedListIds = new Set<Id>();
    const touchedListIds = new Set<Id>();

    if (normalizedTarget.mode === 'NEW') {
      // 1. Hide all open plan-sourced items from previous/old lists (including hidden lists)
      for (const change of confirmedChanges.changes) {
        if (change.action !== 'HIDE') {
          continue;
        }
        if (!change.itemId || !change.listId) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        const openItem = openByItemId.get(change.itemId);
        if (!openItem || openItem.listId !== change.listId) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        const nextItemVersion = await this.shoppingRepo.hideUnpurchasedItem(
          tx,
          openItem.itemId,
          openItem.version
        );
        if (nextItemVersion === null) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        mutatedListIds.add(openItem.listId);
      }

      // 2. Recompute status & bump version for every mutated old list (without unhiding hidden lists)
      const sortedMutated = Array.from(mutatedListIds).sort();
      for (const listId of sortedMutated) {
        const expectedVersion = expectedListVersions.get(listId);
        if (expectedVersion === undefined) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        const counts = await this.shoppingRepo.countListStatusItems(tx, listId);
        const nextStatus = deriveListStatus(counts.openUnpurchasedCount, counts.purchasedCount);
        const nextListVersion = await this.shoppingRepo.updateListStatusAndBumpVersionAllowHidden(
          tx,
          listId,
          expectedVersion,
          nextStatus
        );
        if (nextListVersion === null) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        touchedListIds.add(listId);
      }

      // 3. When no positive shortages remain, do NOT create an empty list (H3 / CSDL §5.3)
      if (desiredLines.length === 0) {
        return {
          listId: null,
          touchedListIds: Array.from(touchedListIds).sort()
        };
      }

      // 4. Create the new shopping list and insert all desired lines
      const newListId = crypto.randomUUID();
      await this.shoppingRepo.insertList(tx, {
        listId: newListId,
        scopeId: access.scopeId,
        createdBy: access.accountId,
        name: normalizedTarget.newList.name,
        periodType: normalizedTarget.newList.periodType,
        startDate: normalizedTarget.newList.startDate,
        endDate: normalizedTarget.newList.endDate,
        status: 'DRAFT',
        createdAt: nowInstant
      });

      const newItems: NewShoppingItemRecord[] = desiredLines.map((line) => ({
        itemId: crypto.randomUUID(),
        listId: newListId,
        foodId: line.foodId,
        enteredName: line.enteredName,
        categoryOverrideId: null,
        quantity: line.quantity,
        conversionId: line.conversionId,
        sourcePlanId: planId,
        needDate: line.needDate,
        assignedTo: null,
        createdAt: nowInstant
      }));

      await this.shoppingRepo.insertItems(tx, newItems);
      touchedListIds.add(newListId);

      return {
        listId: newListId,
        touchedListIds: Array.from(touchedListIds).sort()
      };
    }

    // normalizedTarget.mode === 'MERGE'
    const targetList = await this.shoppingRepo.findListById(normalizedTarget.targetListId, tx);
    if (!targetList || targetList.scopeId !== access.scopeId || targetList.isHidden) {
      throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
    }
    if (targetList.version !== confirmedChanges.targetSnapshot.targetListVersion) {
      throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
    }

    const itemsToInsert: NewShoppingItemRecord[] = [];

    for (const change of confirmedChanges.changes) {
      if (change.action === 'NO_CHANGE') {
        continue;
      }

      if (change.action === 'HIDE') {
        if (!change.itemId || !change.listId) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        const openItem = openByItemId.get(change.itemId);
        if (!openItem || openItem.listId !== change.listId) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        const nextItemVersion = await this.shoppingRepo.hideUnpurchasedItem(
          tx,
          openItem.itemId,
          openItem.version
        );
        if (nextItemVersion === null) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        mutatedListIds.add(openItem.listId);
        continue;
      }

      const key = planLineBusinessKey(change.foodId, change.needDate, change.standardUnitId);
      const desired = desiredByKey.get(key);
      if (!desired) {
        throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
      }

      if (change.action === 'UPDATE') {
        if (!change.itemId || change.listId !== normalizedTarget.targetListId) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        const openItem = openByItemId.get(change.itemId);
        if (!openItem || openItem.listId !== normalizedTarget.targetListId) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        // Replace target quantity (never add!) and never touch manual or purchased items
        const nextItemVersion = await this.shoppingRepo.updatePlanSourcedItem(
          tx,
          openItem.itemId,
          openItem.version,
          desired.quantity,
          desired.conversionId,
          desired.enteredName
        );
        if (nextItemVersion === null) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        mutatedListIds.add(normalizedTarget.targetListId);
        continue;
      }

      if (change.action === 'CREATE') {
        if (change.listId !== normalizedTarget.targetListId) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }
        itemsToInsert.push({
          itemId: crypto.randomUUID(),
          listId: normalizedTarget.targetListId,
          foodId: desired.foodId,
          enteredName: desired.enteredName,
          categoryOverrideId: null,
          quantity: desired.quantity,
          conversionId: desired.conversionId,
          sourcePlanId: planId,
          needDate: desired.needDate,
          assignedTo: null,
          createdAt: nowInstant
        });
        mutatedListIds.add(normalizedTarget.targetListId);
      }
    }

    if (itemsToInsert.length > 0) {
      await this.shoppingRepo.insertItems(tx, itemsToInsert);
    }

    // Recompute status (GT-04) & bump version ONLY on lists that actually changed
    const sortedMutated = Array.from(mutatedListIds).sort();
    for (const listId of sortedMutated) {
      const expectedVersion = expectedListVersions.get(listId);
      if (expectedVersion === undefined) {
        throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
      }
      const counts = await this.shoppingRepo.countListStatusItems(tx, listId);
      const nextStatus = deriveListStatus(counts.openUnpurchasedCount, counts.purchasedCount);
      const nextListVersion = await this.shoppingRepo.updateListStatusAndBumpVersionAllowHidden(
        tx,
        listId,
        expectedVersion,
        nextStatus
      );
      if (nextListVersion === null) {
        throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
      }
      touchedListIds.add(listId);
    }

    return {
      listId: desiredLines.length > 0 ? normalizedTarget.targetListId : null,
      touchedListIds: Array.from(touchedListIds).sort()
    };
  }
}
