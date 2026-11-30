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
import type { ChangeReceipt } from './inventory.js';
import type { TxContext } from './tx.js';

/**
 * H3 Shopping List & Open Assignment contracts (TKCT-BT-1.0, Hop_Dong_Noi_Bo.md H3, API_Backend §5.2).
 *
 * Both `application.*` and `adapters.sql` depend strictly on `contracts`.
 * `IOpenAssignmentPort` is an internal-only port (no public HTTP route) invoked by
 * `MembershipService` and `AdminAccountService` inside TX-05 after authorization.
 */

export type PeriodType = 'DAY' | 'WEEK';
export type ListStatus = 'DRAFT' | 'SHOPPING' | 'COMPLETED';
export type PurchaseState = 'UNPURCHASED' | 'PURCHASED';

export interface AffectedList {
  readonly listId: Id;
  readonly version: Version;
  readonly clearedCount: number;
}

export interface IOpenAssignmentPort {
  /**
   * Clears `assigned_to` on all unpurchased shopping items (`NOT EXISTS PURCHASE_LINE`),
   * including hidden lists and hidden items, within `groupId` assigned to `memberId`.
   *
   * Never modifies `PURCHASE_LINE` or `assigned_to` of purchased items.
   * Locks affected `shopping_list` rows in deterministic UUID order inside the caller's TX,
   * increments `version_no` only on changed items and lists, and returns `[]` if nothing changed.
   */
  clearOpenAssignments(tx: TxContext, groupId: Id, memberId: Id): Promise<AffectedList[]>;
}

/**
 * H3 ShoppingListWritePort contracts (TV2 -> TV4 / UC-09, SQ-09, TX-03, DB-T11..DB-T13).
 */

export interface NewTargetListSpec {
  readonly name: string;
  readonly periodType: PeriodType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
}

export type TargetSelection =
  | { readonly mode: 'NEW'; readonly newList: NewTargetListSpec }
  | { readonly mode: 'MERGE'; readonly targetListId: Id };

export interface SourceListVersion {
  readonly listId: Id;
  readonly version: Version;
}

export interface OpenPlanSourceItem {
  readonly itemId: Id;
  readonly listId: Id;
  readonly listIsHidden: boolean;
  readonly listVersion: Version;
  readonly foodId: Id;
  readonly enteredName: string;
  readonly needDate: BusinessDate;
  readonly standardUnitId: Id;
  readonly conversionId: Id;
  readonly quantity: DecimalString;
  readonly standardQuantity: DecimalString;
  readonly version: Version;
}

export interface ManualItemHint {
  readonly itemId: Id;
  readonly listId: Id;
  readonly foodId: Id;
  readonly enteredName: string;
  readonly standardUnitId: Id;
  readonly standardQuantity: DecimalString;
}

export interface TargetSnapshot {
  readonly targetListVersion: Version | null;
  readonly sourceListVersions: readonly SourceListVersion[];
  readonly openSourceLines: readonly OpenPlanSourceItem[];
  readonly manualHints: readonly ManualItemHint[];
}

export interface DesiredLine {
  readonly foodId: Id;
  readonly enteredName: string;
  readonly needDate: BusinessDate;
  readonly standardUnitId: Id;
  readonly conversionId: Id;
  readonly quantity: DecimalString;
}

export type ShortageChangeAction = 'CREATE' | 'UPDATE' | 'HIDE' | 'NO_CHANGE';

export interface ShortageChange {
  readonly action: ShortageChangeAction;
  readonly listId: Id | null;
  readonly itemId: Id | null;
  readonly foodId: Id;
  readonly needDate: BusinessDate;
  readonly standardUnitId: Id;
  readonly before: DecimalString | null;
  readonly after: DecimalString | null;
}

export interface CheckedPreview {
  readonly targetSnapshot: TargetSnapshot;
  readonly changes: readonly ShortageChange[];
}

export interface ApplyPlanShortagesResult {
  readonly listId: Id | null;
  readonly touchedListIds: readonly Id[];
}

export interface ShoppingListWritePort {
  getTargetSnapshot(
    access: ScopeAccess,
    planId: Id,
    target: TargetSelection,
    tx?: TxContext
  ): Promise<TargetSnapshot>;

  lockListsForPlanGeneration(
    tx: TxContext,
    scopeId: Id,
    listIds: readonly Id[]
  ): Promise<readonly ShoppingListRecord[]>;

  applyPlanShortagesInTx(
    tx: TxContext,
    access: ScopeAccess,
    planId: Id,
    target: TargetSelection,
    desiredLines: readonly DesiredLine[],
    confirmedChanges: CheckedPreview
  ): Promise<ApplyPlanShortagesResult>;
}

/**
 * HTTP / Application DTOs for S00–S10 (API_Backend §5.2, API/stock.md).
 */

export interface FoodInput {
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryOverrideId?: Id | null;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
}

export interface CreateListInput {
  readonly name: string;
  readonly periodType: PeriodType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
  readonly items: readonly FoodInput[];
}

export interface EditListInput {
  readonly expectedListVersion: Version;
  readonly name: string;
  readonly periodType: PeriodType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
}

export interface HideListInput {
  readonly expectedListVersion: Version;
  readonly confirmed: boolean;
}

export interface AddItemInput extends FoodInput {
  readonly expectedListVersion: Version;
}

export interface EditItemInput extends FoodInput {
  readonly expectedListVersion: Version;
  readonly expectedItemVersion: Version;
}

export interface HideItemInput {
  readonly expectedListVersion: Version;
  readonly expectedItemVersion: Version;
  readonly confirmed: boolean;
}

export interface PreviewScopeChangeInput {
  readonly targetScopeId: Id;
}

export interface ChangeScopeInput {
  readonly expectedListVersion: Version;
  readonly targetScopeId: Id;
  readonly confirmDetachPlanSources?: boolean;
}

export interface AssignItemInput {
  readonly expectedListVersion: Version;
  readonly expectedItemVersion: Version;
  readonly assigneeId: Id | null;
}

export interface PurchaseCommand {
  readonly expectedListVersion: Version;
  readonly itemId: Id;
  readonly expectedItemVersion: Version;
  readonly actualQuantity: DecimalString;
  readonly conversionId: Id;
  readonly expiryDate: BusinessDate;
  readonly storageLocation: string;
  readonly confirmExcess?: boolean;
  readonly confirmed: boolean;
}

export interface ConfirmPurchaseResult {
  readonly receipt: ChangeReceipt;
  readonly replayed: boolean;
}

export interface ListFilter {
  readonly periodType?: PeriodType;
  readonly status?: ListStatus;
  readonly fromDate?: BusinessDate;
  readonly toDate?: BusinessDate;
}

export interface ItemFilter {
  readonly categoryId?: Id;
  readonly assignedTo?: Id;
  readonly purchaseState?: PurchaseState;
}

export interface ListSummary {
  readonly listId: Id;
  readonly name: string;
  readonly periodType: PeriodType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
  readonly status: ListStatus;
  readonly version: Version;
}

export interface ItemView {
  readonly itemId: Id;
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryId: Id;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  readonly unitId: Id;
  readonly purchaseState: PurchaseState;
  readonly sourcePlanId: Id | null;
  readonly needDate: BusinessDate | null;
  readonly assignedTo: Id | null;
  readonly version: Version;
  readonly lotId: Id | null;
}

export interface ShoppingListView extends ListSummary {
  readonly scopeId: Id;
  readonly items: readonly ItemView[];
  readonly capturedAt: Instant;
}

export interface ListWriteResult {
  readonly listId: Id;
  readonly version: Version;
}

export interface HiddenResult {
  readonly listId: Id;
  readonly version: Version;
  readonly isHidden: true;
}

export interface ItemWriteResult {
  readonly listId: Id;
  readonly version: Version;
  readonly itemId: Id;
}

export interface DetachItemPreview {
  readonly itemId: Id;
  readonly enteredName: string;
  readonly quantity: DecimalString;
  readonly unitId: Id;
}

export interface ScopeChangePreview {
  readonly listId: Id;
  readonly version: Version;
  readonly targetScopeId: Id;
  readonly detachItems: readonly DetachItemPreview[];
}

export interface ScopeWriteResult {
  readonly listId: Id;
  readonly version: Version;
  readonly scopeId: Id;
  readonly detachedItemIds: readonly Id[];
}

/**
 * Persistence records & ports for Shopping module (CD-02, SQ-05, TX-05).
 */

export interface ShoppingListRecord {
  readonly listId: Id;
  readonly scopeId: Id;
  readonly createdBy: Id;
  readonly name: string;
  readonly periodType: PeriodType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
  readonly status: ListStatus;
  readonly isHidden: boolean;
  readonly version: Version;
}

export interface ShoppingItemRecord {
  readonly itemId: Id;
  readonly listId: Id;
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryOverrideId: Id | null;
  readonly categoryId: Id;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  readonly unitId: Id;
  readonly standardUnitId: Id;
  readonly sourcePlanId: Id | null;
  readonly needDate: BusinessDate | null;
  readonly assignedTo: Id | null;
  readonly isHidden: boolean;
  readonly version: Version;
  readonly isPurchased: boolean;
  readonly lotId: Id | null;
}

export interface NewShoppingListRecord {
  readonly listId: Id;
  readonly scopeId: Id;
  readonly createdBy: Id;
  readonly name: string;
  readonly periodType: PeriodType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
  readonly status: ListStatus;
  readonly createdAt: Instant;
}

export interface NewShoppingItemRecord {
  readonly itemId: Id;
  readonly listId: Id;
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryOverrideId: Id | null;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
  readonly sourcePlanId: Id | null;
  readonly needDate: BusinessDate | null;
  readonly assignedTo: Id | null;
  readonly createdAt: Instant;
}

export interface UpdateShoppingItemRecord {
  readonly itemId: Id;
  readonly foodId: Id | null;
  readonly enteredName: string;
  readonly categoryOverrideId: Id | null;
  readonly quantity: DecimalString;
  readonly conversionId: Id;
}

export interface ListStatusCounts {
  readonly openUnpurchasedCount: number;
  readonly purchasedCount: number;
}

export interface AssignmentNotificationInput {
  readonly itemId: Id;
  readonly itemVersion: Version;
  readonly recipientAccountId: Id;
  readonly listName: string;
  readonly enteredName: string;
  readonly createdAt: Instant;
}

export interface AssignmentNotificationPort {
  notifyAssigned(tx: TxContext, input: AssignmentNotificationInput): Promise<Id>;
}

export interface ShoppingRepository {
  lockDataScopes(tx: TxContext, scopeIds: readonly Id[]): Promise<void>;

  listLists(
    scopeId: Id,
    filter: ListFilter,
    page: PageQuery,
    capturedAt: Instant,
    tx?: TxContext
  ): Promise<Page<ListSummary>>;

  findListView(
    scopeId: Id,
    listId: Id,
    filter: ItemFilter,
    capturedAt: Instant,
    tx?: TxContext
  ): Promise<ShoppingListView | null>;

  findListById(listId: Id, tx?: TxContext): Promise<ShoppingListRecord | null>;

  lockListForUpdate(tx: TxContext, listId: Id): Promise<ShoppingListRecord | null>;

  lockItemForUpdate(
    tx: TxContext,
    listId: Id,
    itemId: Id
  ): Promise<ShoppingItemRecord | null>;

  lockAllListItemsForUpdate(tx: TxContext, listId: Id): Promise<ShoppingItemRecord[]>;

  listOpenUnpurchasedItems(tx: TxContext, listId: Id): Promise<ShoppingItemRecord[]>;

  listPlanSourcedItems(listId: Id, tx?: TxContext): Promise<ShoppingItemRecord[]>;

  hasPurchases(listId: Id, tx?: TxContext): Promise<boolean>;

  countListStatusItems(tx: TxContext, listId: Id): Promise<ListStatusCounts>;

  insertList(tx: TxContext, list: NewShoppingListRecord): Promise<Version>;

  insertItems(tx: TxContext, items: readonly NewShoppingItemRecord[]): Promise<void>;

  updateListMetadata(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version,
    name: string,
    periodType: PeriodType,
    startDate: BusinessDate,
    endDate: BusinessDate
  ): Promise<Version | null>;

  hideList(tx: TxContext, listId: Id, expectedVersion: Version): Promise<Version | null>;

  updateItem(
    tx: TxContext,
    update: UpdateShoppingItemRecord,
    expectedItemVersion: Version
  ): Promise<Version | null>;

  hideItem(tx: TxContext, itemId: Id, expectedItemVersion: Version): Promise<Version | null>;

  updateItemAssignee(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version,
    assigneeId: Id | null
  ): Promise<Version | null>;

  updateListStatusAndBumpVersion(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version,
    status: ListStatus
  ): Promise<Version | null>;

  bumpListVersion(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version
  ): Promise<Version | null>;

  detachAndClearItemsForScopeChange(
    tx: TxContext,
    updates: readonly {
      readonly itemId: Id;
      readonly detachPlanSource: boolean;
      readonly clearAssignee: boolean;
    }[]
  ): Promise<void>;

  updateListScope(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version,
    targetScopeId: Id
  ): Promise<Version | null>;

  isActiveGroupMember(tx: TxContext, groupId: Id, accountId: Id): Promise<boolean>;

  listActiveGroupMemberIds(tx: TxContext, groupId: Id): Promise<Set<Id>>;

  updateItemQuantityForSplit(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version,
    remainingQuantity: DecimalString
  ): Promise<Version | null>;

  updateItemForFullPurchase(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version,
    actualQuantity: DecimalString,
    conversionId: Id
  ): Promise<Version | null>;

  insertPurchaseTransaction(tx: TxContext, changeId: Id, listId: Id): Promise<void>;

  insertPurchaseLine(tx: TxContext, itemId: Id, changeId: Id, lotId: Id): Promise<void>;

  lockListsForUpdate(tx: TxContext, listIds: readonly Id[]): Promise<ShoppingListRecord[]>;

  listOpenPlanSourcedItemsInScope(
    scopeId: Id,
    planId: Id,
    tx?: TxContext
  ): Promise<OpenPlanSourceItem[]>;

  listOpenManualItemsInList(listId: Id, tx?: TxContext): Promise<ManualItemHint[]>;

  updatePlanSourcedItem(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version,
    quantity: DecimalString,
    conversionId: Id,
    enteredName: string
  ): Promise<Version | null>;

  hideUnpurchasedItem(
    tx: TxContext,
    itemId: Id,
    expectedItemVersion: Version
  ): Promise<Version | null>;

  updateListStatusAndBumpVersionAllowHidden(
    tx: TxContext,
    listId: Id,
    expectedVersion: Version,
    status: ListStatus
  ): Promise<Version | null>;
}
