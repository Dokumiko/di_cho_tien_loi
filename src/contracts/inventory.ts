import type {
  BusinessDate,
  DecimalString,
  Id,
  Instant,
  Page,
  PageQuery,
  ScopeAccess,
  Version
} from './common.js';
import type { TxContext } from './tx.js';

/**
 * H2 Inventory & Stock Change contracts (TKCT-BT-1.0, CD-02, H2, H5, API_Backend §5.2).
 * Both `application.*` and `adapters.sql` depend strictly on `contracts`.
 * Read-only consumers (Reminders, Recipes, Meal Plans) depend only on `InventoryReadRepository` (ISP).
 */

export type ChangeType =
  | 'PURCHASE_IN'
  | 'MANUAL_IN'
  | 'USE'
  | 'EXPIRED_DISCARD'
  | 'OTHER_DISCARD'
  | 'CORRECTION';

export type LotState = 'VALID' | 'EXPIRING' | 'EXPIRED' | 'USED_UP' | 'DISCARDED';

export interface ChangeReceiptLine {
  readonly lotId: Id;
  readonly itemId: Id | null;
  readonly quantityDelta: DecimalString;
  readonly unitId: Id;
  readonly lotVersionAfter: Version;
}

export interface ChangeReceipt {
  readonly changeId: Id;
  readonly scopeId: Id;
  readonly type: ChangeType;
  readonly committedAt: Instant;
  readonly lines: readonly ChangeReceiptLine[];
}

export interface IdempotentChangeResult {
  readonly receipt: ChangeReceipt;
  readonly replayed: boolean;
}

export interface LotView {
  readonly lotId: Id;
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryId: Id;
  readonly quantity: DecimalString;
  readonly unitId: Id;
  readonly standardQuantity: DecimalString | null;
  readonly standardUnitId: Id | null;
  readonly conversionId: Id;
  readonly expiryDate: BusinessDate;
  readonly storageLocation: string;
  readonly version: Version;
  readonly state: LotState;
  readonly lastChangeType: ChangeType;
  readonly createdAt: Instant;
}

export interface LotDetailView extends LotView {
  readonly capturedAt: Instant;
  readonly businessDate: BusinessDate;
}

export interface LotFilter {
  readonly q?: string;
  readonly categoryId?: Id;
  readonly location?: string;
  readonly state?: LotState;
  readonly expiryFrom?: BusinessDate;
  readonly expiryTo?: BusinessDate;
  readonly foodIds?: readonly Id[];
  readonly lotIds?: readonly Id[];
}

export interface InventorySnapshot {
  readonly scopeId: Id;
  readonly inventoryVersion: Version;
  readonly businessDate: BusinessDate;
  readonly capturedAt: Instant;
  readonly lots: readonly LotView[];
}

export interface ManualLotCommand {
  readonly foodId: Id;
  readonly enteredName: string;
  readonly categoryOverrideId?: Id | null;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  readonly expiryDate: BusinessDate;
  readonly storageLocation: string;
  readonly confirmExpired?: boolean;
  readonly reasonNote?: string | null;
}

export interface EditLotCommand {
  readonly expectedVersion: Version;
  readonly expiryDate: BusinessDate;
  readonly storageLocation: string;
  readonly confirmExpired?: boolean;
  readonly reasonNote?: string | null;
}

export interface UseNeedItem {
  readonly foodId: Id;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
}

export interface UseNeedCommand {
  readonly needs: readonly UseNeedItem[];
}

export interface LotAllocation {
  readonly lotId: Id;
  readonly expectedLotVersion: Version;
  readonly quantity: DecimalString;
}

export interface UseShortage {
  readonly foodId: Id;
  readonly quantity: DecimalString;
  readonly unitId: Id;
}

export interface UseProposal {
  readonly inventoryVersion: Version;
  readonly capturedAt: Instant;
  readonly businessDate: BusinessDate;
  readonly allocations: readonly LotAllocation[];
  readonly lots: readonly LotView[];
  readonly shortages: readonly UseShortage[];
}

export interface FefoNeed {
  readonly foodId: Id;
  readonly standardUnitId: Id;
  readonly standardQuantity: DecimalString;
}

export interface FefoAllocationDetail extends LotAllocation {
  readonly foodId: Id;
  readonly unitId: Id;
  readonly standardUnitId: Id;
  readonly standardQuantity: DecimalString;
}

export interface FefoAllocationResult {
  readonly allocations: readonly LotAllocation[];
  readonly detailedAllocations: readonly FefoAllocationDetail[];
  readonly shortages: readonly UseShortage[];
  readonly exactShortages: readonly UseShortage[];
  readonly remainingLots: readonly LotView[];
}

export interface UseCommand {
  readonly allocations: readonly LotAllocation[];
  readonly expectedInventoryVersion?: Version | null;
  readonly confirmed: boolean;
}

export type DiscardReason = 'EXPIRED_DISCARD' | 'OTHER_DISCARD';

export interface DiscardCommand {
  readonly allocations: readonly LotAllocation[];
  readonly reason: DiscardReason;
  readonly reasonNote: string;
  readonly confirmed: boolean;
}

export interface CorrectionCommand {
  readonly lotId: Id;
  readonly expectedVersion: Version;
  readonly targetBalance: DecimalString;
  readonly reasonNote: string;
  readonly confirmed: boolean;
}

export interface LotVersionExpectation {
  readonly lotId: Id;
  readonly expectedVersion: Version;
}

export interface StoredStockChange {
  readonly changeId: Id;
  readonly scopeId: Id;
  readonly actorId: Id;
  readonly type: ChangeType;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly reasonNote: string | null;
  readonly occurredAt: Instant;
  readonly receipt: ChangeReceipt;
}

export interface NewInventoryLotRecord {
  readonly lotId: Id;
  readonly scopeId: Id;
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryAtEntryId: Id;
  readonly reportingConversionId: Id;
  readonly expiryDate: BusinessDate;
  readonly storageLocation: string;
  readonly createdBy: Id;
  readonly createdAt: Instant;
}

export interface LockedLotRow {
  readonly lotId: Id;
  readonly scopeId: Id;
  readonly version: Version;
  readonly expiryDate: BusinessDate;
  readonly storageLocation: string;
}

export interface UpdateLotMetadataInput {
  readonly lotId: Id;
  readonly scopeId: Id;
  readonly expiryDate: BusinessDate;
  readonly storageLocation: string;
  readonly expectedVersion: Version;
}

export interface NewStockChangeRecord {
  readonly changeId: Id;
  readonly scopeId: Id;
  readonly actorId: Id;
  readonly type: ChangeType;
  readonly key: string;
  readonly requestHash: string;
  readonly reasonNote: string | null;
  readonly occurredAt: Instant;
}

export interface NewInventoryMovementRecord {
  readonly lotId: Id;
  readonly quantityDelta: DecimalString;
  readonly lotVersionAfter: Version;
}

export interface UpsertReminderTaskInput {
  readonly lotId: Id;
  readonly requestedLotVersion: Version;
  readonly nextAttemptAt: Instant;
  readonly correlationId: string;
}

/**
 * Internal handoff input from ShoppingService to InventoryService.receivePurchase
 * within TX-01 (CD-02, SQ-06).
 */
export interface PurchasedItemInput {
  readonly changeId: Id;
  readonly itemId: Id;
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryAtEntryId: Id;
  readonly actualQuantity: DecimalString;
  readonly conversionId: Id;
  readonly unitId: Id;
  readonly expiryDate: BusinessDate;
  readonly storageLocation: string;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly occurredAt: Instant;
  readonly correlationId: string;
}

export interface ReceivedLotResult {
  readonly lotId: Id;
  readonly changeId: Id;
  readonly itemId: Id;
  readonly quantityDelta: DecimalString;
  readonly unitId: Id;
  readonly lotVersionAfter: Version;
  readonly inventoryVersion: Version;
}

export interface PurchaseReceiverPort {
  receivePurchase(
    tx: TxContext,
    access: ScopeAccess,
    input: PurchasedItemInput
  ): Promise<ReceivedLotResult>;
}

/**
 * Post-commit wake signal to ReminderScheduler (R02, SQ-06, TX-01).
 * Failure to wake must never roll back a committed purchase/lot mutation.
 */
export interface ReminderWakePort {
  wake(lotId: Id): void | Promise<void>;
}

/**
 * H2 read-only inventory port (ISP): shared with InventoryService, ExpiryReminderService,
 * RecipeService, AIRecipeContextService, and MealPlan/ShortageCalculator.
 * Read failures MUST throw 503 `INVENTORY_SOURCE_UNAVAILABLE` (never fake `[]` or `0`).
 */
export interface InventoryReadRepository {
  snapshot(
    access: ScopeAccess,
    filter?: LotFilter,
    tx?: TxContext
  ): Promise<InventorySnapshot>;

  listLots(
    access: ScopeAccess,
    filter: LotFilter,
    page: PageQuery,
    tx?: TxContext
  ): Promise<Page<LotView>>;

  getLot(
    access: ScopeAccess,
    lotId: Id,
    tx?: TxContext
  ): Promise<LotView | null>;

  balances(
    tx: TxContext,
    access: ScopeAccess,
    lotIds: readonly Id[]
  ): Promise<readonly LotView[]>;

  getChange(
    access: ScopeAccess,
    changeId: Id,
    tx?: TxContext
  ): Promise<ChangeReceipt | null>;

  listLotChanges(
    access: ScopeAccess,
    lotId: Id,
    page: PageQuery,
    tx?: TxContext
  ): Promise<Page<ChangeReceipt>>;
}

export interface FoodInventoryRepository {
  lockScope(tx: TxContext, scopeId: Id): Promise<Version | null>;

  lockLots(
    tx: TxContext,
    scopeId: Id,
    lotIds: readonly Id[]
  ): Promise<readonly LockedLotRow[]>;

  bumpLotVersions(
    tx: TxContext,
    scopeId: Id,
    expectations: readonly LotVersionExpectation[]
  ): Promise<ReadonlyMap<Id, Version>>;

  findChange(
    tx: TxContext,
    actorId: Id,
    idempotencyKey: string
  ): Promise<StoredStockChange | null>;

  insertLot(tx: TxContext, lot: NewInventoryLotRecord): Promise<Version>;

  updateMetadata(
    tx: TxContext,
    input: UpdateLotMetadataInput
  ): Promise<Version | null>;

  appendChange(
    tx: TxContext,
    change: NewStockChangeRecord,
    movements: readonly NewInventoryMovementRecord[]
  ): Promise<readonly { readonly lotId: Id; readonly quantityDelta: DecimalString }[]>;

  bumpInventoryVersion(tx: TxContext, scopeId: Id): Promise<Version>;

  upsertReminderTask(tx: TxContext, task: UpsertReminderTaskInput): Promise<void>;
}
