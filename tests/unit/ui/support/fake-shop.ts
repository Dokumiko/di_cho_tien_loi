/**
 * API đi chợ giả lập trong bộ nhớ cho test client v4 (ui-05, ui-06, màn Cất vào tủ).
 * Mô phỏng đúng các luật máy chủ mà client dựa vào:
 * - BR-03: khoá chống lặp được xét TRƯỚC kiểm phiên bản; cùng khoá + cùng nội dung thì phát lại (200), khác nội dung thì 409.
 * - BR-12: expectedListVersion/expectedItemVersion lệch thì 409 VERSION_CONFLICT.
 * - GT-04: mua thiếu thì phần còn lại thành một dòng Chưa mua mới.
 * Mỗi lần nhập kho thành công tạo đúng một lô (đếm ở `lots`).
 */

import { vi } from 'vitest';
import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type CatalogOptionDto,
  type PurchaseCommandDto,
  type ShoppingItemViewDto,
  type ShoppingListViewDto
} from '../../../../src/presentation/web/client/api-client.js';

export const CATEGORIES: CatalogOptionDto[] = [
  { id: 'cat-veg', label: 'Rau củ quả' },
  { id: 'cat-meat', label: 'Thịt & Hải sản' },
  { id: 'cat-other', label: 'Khác' }
];

export const CONVERSIONS: CatalogOptionDto[] = [
  { id: 'conv-g', label: 'Gam (g)', fromUnitId: 'u-g', standardUnitId: 'u-g', dimensionCode: 'MASS' },
  { id: 'conv-bo', label: 'Bó (bo)', fromUnitId: 'u-bo', standardUnitId: 'u-bo', dimensionCode: 'COUNT_BUNCH' },
  { id: 'conv-khuc', label: 'Khúc (khuc)', fromUnitId: 'u-khuc', standardUnitId: 'u-khuc', dimensionCode: 'COUNT_PIECE' }
];

export const FOODS: CatalogOptionDto[] = [{ id: 'food-rau', label: 'Rau muống', categoryId: 'cat-veg' }];

export function item(partial: Partial<ShoppingItemViewDto> & { itemId: string; enteredName: string }): ShoppingItemViewDto {
  return {
    foodId: null,
    categoryId: 'cat-other',
    quantity: '1',
    conversionId: 'conv-bo',
    unitId: 'u-bo',
    purchaseState: 'UNPURCHASED',
    sourcePlanId: null,
    needDate: null,
    assignedTo: null,
    version: 1,
    lotId: null,
    ...partial
  };
}

export function sampleList(): ShoppingListViewDto {
  return {
    listId: 'L1',
    scopeId: 'scope-fam',
    name: 'Đi chợ cuối tuần',
    periodType: 'DAY',
    startDate: '2026-12-19',
    endDate: '2026-12-19',
    status: 'DRAFT',
    version: 5,
    capturedAt: '2026-12-11T03:00:00.000Z',
    items: [
      item({ itemId: 'i1', enteredName: 'Rau muống', foodId: 'food-rau', categoryId: 'cat-veg', quantity: '2.000000', conversionId: 'conv-bo' }),
      item({ itemId: 'i2', enteredName: 'Thịt ba chỉ', categoryId: 'cat-meat', quantity: '500', conversionId: 'conv-g', unitId: 'u-g', assignedTo: 'acc-me' }),
      item({ itemId: 'i3', enteredName: 'Cá thu', categoryId: 'cat-meat', quantity: '2', conversionId: 'conv-khuc', unitId: 'u-khuc', assignedTo: 'acc-lan' }),
      item({ itemId: 'i4', enteredName: 'Trứng gà', categoryId: 'cat-other', quantity: '10', purchaseState: 'PURCHASED', lotId: 'lot-4' })
    ]
  };
}

/** Cách món bị lỗi ở lần gửi thứ `attempt` (đếm từ 1) của món đó. */
export type PurchaseFault =
  | 'http-422'
  | 'network-before-commit'
  | 'network-after-commit'
  /** 422 EXCESS_CONFIRMATION_REQUIRED khi lệnh chưa có confirmExcess. */
  | 'excess-required'
  | 'idempotency-mismatch'
  /** Máy chủ đã nhập kho nhưng trả lời không bao giờ tới (trang bị tải lại giữa lúc gửi). */
  | 'hang-after-commit';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type MutableItem = Mutable<ShoppingItemViewDto>;
export type MutableList = Omit<Mutable<ShoppingListViewDto>, 'items'> & { items: MutableItem[] };

type FnName =
  | 'getShoppingList'
  | 'confirmPurchase'
  | 'lookupActiveOptions'
  | 'listGroupMembers'
  | 'updateShoppingItem'
  | 'assignShoppingItem'
  | 'hideShoppingItem'
  | 'addShoppingItem'
  | 'updateShoppingList'
  | 'hideShoppingList'
  | 'previewShoppingListScopeChange'
  | 'changeShoppingListScope';

export interface FakeShop {
  readonly api: ApiClient;
  list: MutableList;
  readonly purchaseCalls: Array<{ readonly cmd: PurchaseCommandDto; readonly key: string }>;
  /** Mỗi phần tử là một lô đã nhập kho (itemId). */
  readonly lots: string[];
  readonly faults: Map<string, PurchaseFault[]>;
  readonly fns: Record<FnName, ReturnType<typeof vi.fn>>;
  /** Người khác sửa danh sách (tăng version) trước lần gửi kế tiếp. */
  bumpVersion(): void;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function makeFakeShop(initial: ShoppingListViewDto = sampleList()): FakeShop {
  const committed = new Map<string, { readonly hash: string; readonly lotId: string }>();
  const attempts = new Map<string, number>();
  const shop = {
    list: clone(initial) as MutableList,
    purchaseCalls: [] as Array<{ cmd: PurchaseCommandDto; key: string }>,
    lots: [] as string[],
    faults: new Map<string, PurchaseFault[]>(),
    bumpVersion(): void {
      shop.list.version += 1;
    }
  };

  const recomputeStatus = (): void => {
    const open = shop.list.items.filter((i) => i.purchaseState === 'UNPURCHASED').length;
    const bought = shop.list.items.filter((i) => i.purchaseState === 'PURCHASED').length;
    shop.list.status = open === 0 ? 'COMPLETED' : bought > 0 ? 'SHOPPING' : 'DRAFT';
  };

  const confirmPurchase = vi.fn(async (_scopeId: string, _listId: string, cmd: PurchaseCommandDto, key: string) => {
    shop.purchaseCalls.push({ cmd: clone(cmd), key });
    const hash = JSON.stringify(cmd);
    const prev = committed.get(key);
    if (prev) {
      if (prev.hash !== hash) {
        throw new ApiHttpError(409, { code: 'IDEMPOTENCY_MISMATCH', message: 'Khoá đã dùng cho nội dung khác.' });
      }
      return { data: receipt(prev.lotId, cmd.itemId), status: 200, replayed: true };
    }
    const n = (attempts.get(cmd.itemId) ?? 0) + 1;
    attempts.set(cmd.itemId, n);
    const fault = shop.faults.get(cmd.itemId)?.[n - 1];
    if (fault === 'http-422') {
      throw new ApiHttpError(422, { code: 'VALIDATION_FAILED', message: 'Hạn dùng không hợp lệ.' });
    }
    if (fault === 'excess-required' && !cmd.confirmExcess) {
      throw new ApiHttpError(422, { code: 'EXCESS_CONFIRMATION_REQUIRED', message: 'Cần xác nhận mua vượt.' });
    }
    if (fault === 'idempotency-mismatch') {
      throw new ApiHttpError(409, { code: 'IDEMPOTENCY_MISMATCH', message: 'Khoá đã dùng cho nội dung khác.' });
    }
    if (fault === 'network-before-commit') {
      throw new ApiNetworkError();
    }
    const target = shop.list.items.find((i) => i.itemId === cmd.itemId);
    if (!target) {
      throw new ApiHttpError(404, { code: 'NOT_FOUND', message: 'Không tìm thấy.' });
    }
    if (shop.list.version !== cmd.expectedListVersion || target.version !== cmd.expectedItemVersion) {
      throw new ApiHttpError(409, { code: 'VERSION_CONFLICT', message: 'Dữ liệu đã thay đổi.' });
    }
    if (target.purchaseState === 'PURCHASED') {
      throw new ApiHttpError(409, { code: 'ALREADY_PURCHASED', message: 'Đã mua.' });
    }
    const lotId = `lot-${shop.lots.length + 1}`;
    shop.lots.push(cmd.itemId);
    const need = Number(target.quantity);
    const got = Number(cmd.actualQuantity);
    if (cmd.conversionId === target.conversionId && got < need) {
      // Như shopping-service (mua thiếu): món gốc giữ itemId, vẫn Chưa mua với phần còn lại;
      // phần đã mua thành một món mới Đã mua.
      shop.list.items.push(
        item({ ...target, itemId: `${target.itemId}-bought`, quantity: cmd.actualQuantity, purchaseState: 'PURCHASED', lotId, version: 1 })
      );
      target.quantity = String(need - got);
    } else {
      target.purchaseState = 'PURCHASED';
      target.lotId = lotId;
    }
    target.version += 1;
    shop.list.version += 1;
    recomputeStatus();
    committed.set(key, { hash, lotId });
    if (fault === 'network-after-commit') {
      throw new ApiNetworkError();
    }
    if (fault === 'hang-after-commit') {
      return new Promise<never>(() => undefined);
    }
    return { data: receipt(lotId, cmd.itemId), status: 201, replayed: false };
  });

  const fns: Record<FnName, ReturnType<typeof vi.fn>> = {
    getShoppingList: vi.fn(async () => clone(shop.list)),
    confirmPurchase,
    lookupActiveOptions: vi.fn(async (q: { kind: string }) => ({
      items: q.kind === 'CATEGORY' ? CATEGORIES : q.kind === 'CONVERSION' ? CONVERSIONS : q.kind === 'FOOD' ? FOODS : [],
      page: 1,
      pageSize: 100,
      total: 3,
      capturedAt: '2026-12-11T03:00:00.000Z'
    })),
    listGroupMembers: vi.fn(async () => ({
      items: [
        { accountId: 'acc-me', displayName: 'Minh Anh', joinedAt: '', isLeader: true, membershipStatus: 'ACTIVE', version: 1 },
        { accountId: 'acc-lan', displayName: 'Lan', joinedAt: '', isLeader: false, membershipStatus: 'ACTIVE', version: 1 }
      ],
      page: 1,
      pageSize: 100,
      total: 2,
      capturedAt: ''
    })),
    updateShoppingItem: vi.fn(async (_s: string, _l: string, itemId: string, input: { expectedListVersion: number; expectedItemVersion: number; enteredName: string; quantity: string; conversionId: string }) => {
      const target = shop.list.items.find((i) => i.itemId === itemId)!;
      if (shop.list.version !== input.expectedListVersion || target.version !== input.expectedItemVersion) {
        throw new ApiHttpError(409, { code: 'VERSION_CONFLICT', message: 'Dữ liệu đã thay đổi.' });
      }
      Object.assign(target, { enteredName: input.enteredName, quantity: input.quantity, conversionId: input.conversionId });
      target.version += 1;
      shop.list.version += 1;
      return { listId: 'L1', version: shop.list.version, itemId };
    }),
    assignShoppingItem: vi.fn(async (_s: string, _l: string, itemId: string, input: { expectedListVersion: number; expectedItemVersion: number; assigneeId: string | null }) => {
      const target = shop.list.items.find((i) => i.itemId === itemId)!;
      if (shop.list.version !== input.expectedListVersion || target.version !== input.expectedItemVersion) {
        throw new ApiHttpError(409, { code: 'VERSION_CONFLICT', message: 'Dữ liệu đã thay đổi.' });
      }
      target.assignedTo = input.assigneeId;
      target.version += 1;
      shop.list.version += 1;
      return { listId: 'L1', version: shop.list.version, itemId };
    }),
    hideShoppingItem: vi.fn(async (_s: string, _l: string, itemId: string) => {
      shop.list.items = shop.list.items.filter((i) => i.itemId !== itemId);
      shop.list.version += 1;
      return { listId: 'L1', version: shop.list.version, itemId };
    }),
    addShoppingItem: vi.fn(async (_s: string, _l: string, input: { enteredName: string; quantity: string; conversionId: string; foodId: string | null }) => {
      const id = `new-${shop.list.items.length + 1}`;
      shop.list.items.push(
        item({ itemId: id, enteredName: input.enteredName, quantity: input.quantity, conversionId: input.conversionId, foodId: input.foodId })
      );
      shop.list.version += 1;
      return { listId: 'L1', version: shop.list.version, itemId: id };
    }),
    updateShoppingList: vi.fn(async () => {
      shop.list.version += 1;
      return { listId: 'L1', version: shop.list.version };
    }),
    hideShoppingList: vi.fn(async () => ({ listId: 'L1', version: shop.list.version + 1, isHidden: true })),
    previewShoppingListScopeChange: vi.fn(async (_s: string, _l: string, input: { targetScopeId: string }) => ({
      listId: 'L1',
      version: shop.list.version,
      targetScopeId: input.targetScopeId,
      detachItems: [{ itemId: 'i2', enteredName: 'Thịt ba chỉ', quantity: '500' }]
    })),
    changeShoppingListScope: vi.fn(async (_s: string, _l: string, input: { targetScopeId: string }) => ({
      listId: 'L1',
      version: shop.list.version + 1,
      scopeId: input.targetScopeId
    }))
  };

  return Object.assign(shop, { api: fns as unknown as ApiClient, fns }) as FakeShop;
}

function receipt(lotId: string, itemId: string) {
  return {
    changeId: `chg-${lotId}`,
    scopeId: 'scope-fam',
    type: 'PURCHASE',
    committedAt: '2026-12-11T03:00:00.000Z',
    lines: [{ lotId, itemId, quantityDelta: '1', unitId: 'u', lotVersionAfter: 1 }]
  };
}

/** localStorage giả (Map) để kiểm dấu tích còn sau khi tải lại. */
export function memoryStorage(): Storage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v))
  };
}
