/**
 * Hash-based client route definitions & role guards (TKCT-BT-1.0 §6.3, ST-00).
 * Server always enforces authorization on every API call; client routing only manages UX navigation.
 */

import type { SessionViewDto } from './api-client.js';

export type RouteId =
  | 'home'
  | 'account'
  | 'ui-01'
  | 'ui-02'
  | 'ui-03'
  | 'ui-04'
  | 'ui-05'
  | 'ui-06'
  | 'ui-08'
  | 'clean'
  | 'ui-09'
  | 'ui-10'
  | 'ui-11'
  | 'ui-12'
  | 'ui-13'
  | 'recipe'
  | 'ui-14'
  | 'ui-15'
  | 'ui-16'
  | 'ui-17'
  | 'ui-18'
  | 'ui-19'
  | 'ui-20';

export interface RouteMeta {
  readonly id: RouteId;
  readonly hash: string;
  readonly title: string;
  readonly audience: 'GUEST' | 'USER' | 'ADMIN';
}

export const ROUTES: Readonly<Record<RouteId, RouteMeta>> = {
  home: { id: 'home', hash: '#/home', title: 'Hôm nay', audience: 'USER' },
  account: { id: 'account', hash: '#/account', title: 'Tài khoản', audience: 'USER' },
  'ui-01': { id: 'ui-01', hash: '#/register', title: 'Đăng ký', audience: 'GUEST' },
  'ui-02': { id: 'ui-02', hash: '#/login', title: 'Đăng nhập', audience: 'GUEST' },
  'ui-03': { id: 'ui-03', hash: '#/profile', title: 'Hồ sơ ăn uống', audience: 'USER' },
  'ui-04': { id: 'ui-04', hash: '#/groups', title: 'Gia đình', audience: 'USER' },
  'ui-05': { id: 'ui-05', hash: '#/lists', title: 'Đi chợ', audience: 'USER' },
  'ui-06': { id: 'ui-06', hash: '#/lists/detail', title: 'Danh sách đi chợ', audience: 'USER' },
  'ui-08': { id: 'ui-08', hash: '#/inventory', title: 'Tủ lạnh', audience: 'USER' },
  clean: { id: 'clean', hash: '#/inventory/clean', title: 'Dọn tủ', audience: 'USER' },
  'ui-09': { id: 'ui-09', hash: '#/inventory/change', title: 'Dùng hoặc bỏ đồ', audience: 'USER' },
  'ui-10': { id: 'ui-10', hash: '#/notifications', title: 'Thông báo', audience: 'USER' },
  'ui-11': { id: 'ui-11', hash: '#/plans', title: 'Thực đơn', audience: 'USER' },
  'ui-12': { id: 'ui-12', hash: '#/plans/shortage', title: 'Nguyên liệu còn thiếu', audience: 'USER' },
  'ui-13': { id: 'ui-13', hash: '#/recipes', title: 'Món ăn', audience: 'USER' },
  recipe: { id: 'recipe', hash: '#/recipes/detail', title: 'Chi tiết món', audience: 'USER' },
  'ui-14': { id: 'ui-14', hash: '#/recipes/suggestions', title: 'Gợi ý món', audience: 'USER' },
  'ui-15': { id: 'ui-15', hash: '#/recipes/collection', title: 'Món yêu thích', audience: 'USER' },
  'ui-16': { id: 'ui-16', hash: '#/reports', title: 'Thống kê', audience: 'USER' },
  'ui-17': { id: 'ui-17', hash: '#/admin/catalog', title: 'Dữ liệu nền', audience: 'ADMIN' },
  'ui-18': { id: 'ui-18', hash: '#/admin/moderation', title: 'Kiểm duyệt nội dung', audience: 'ADMIN' },
  'ui-19': { id: 'ui-19', hash: '#/admin/accounts', title: 'Quản trị tài khoản', audience: 'ADMIN' },
  'ui-20': { id: 'ui-20', hash: '#/admin/monitoring', title: 'Giám sát hệ thống', audience: 'ADMIN' }
};

const HASH_TO_ROUTE: Readonly<Record<string, RouteId>> = Object.fromEntries(
  Object.values(ROUTES).map((route) => [route.hash, route.id])
);

export function parseHashParams(hash: string): URLSearchParams {
  const qIndex = hash.indexOf('?');
  if (qIndex < 0) {
    return new URLSearchParams();
  }
  return new URLSearchParams(hash.slice(qIndex + 1));
}

export function buildRouteHash(
  route: RouteId,
  params?: Readonly<Record<string, string | undefined>>
): string {
  const base = ROUTES[route].hash;
  if (!params) {
    return base;
  }
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, v);
    }
  }
  const qs = sp.toString();
  return qs ? `${base}?${qs}` : base;
}

export function parseRouteFromHash(hash: string): RouteId | null {
  const normalized = hash.trim().split('?')[0] ?? '';
  if (normalized === '' || normalized === '#' || normalized === '#/') {
    return null;
  }
  return HASH_TO_ROUTE[normalized] ?? null;
}

export function resolveRouteForSession(
  hash: string,
  session: SessionViewDto | null
): RouteId {
  const requested = parseRouteFromHash(hash);

  if (!session) {
    if (requested === 'ui-01' || requested === 'ui-02') {
      return requested;
    }
    return 'ui-02';
  }

  if (session.account.role === 'ADMIN') {
    if (requested && ROUTES[requested].audience === 'ADMIN') {
      return requested;
    }
    // Admin mặc định vào Kiểm duyệt: việc có hàng đợi (spec mục 6, T08).
    return 'ui-18';
  }

  if (requested && ROUTES[requested].audience === 'USER') {
    return requested;
  }
  return 'home';
}

export interface NavTab {
  readonly id: RouteId;
  readonly label: string;
  /** Các route làm sáng mục này (màn con sáng mục cha trên thanh bên). */
  readonly matches: readonly RouteId[];
}

/** Thanh dưới (< 1024px) và thanh bên (≥ 1024px) của USER: đúng 4 mục (spec 7 quy tắc 6). */
export const USER_MAIN_TABS: readonly NavTab[] = [
  { id: 'home', label: 'Hôm nay', matches: ['home', 'ui-10'] },
  { id: 'ui-05', label: 'Đi chợ', matches: ['ui-05', 'ui-06'] },
  { id: 'ui-08', label: 'Tủ lạnh', matches: ['ui-08', 'clean', 'ui-09'] },
  { id: 'ui-11', label: 'Bữa ăn', matches: ['ui-11', 'ui-12', 'ui-13', 'recipe', 'ui-14', 'ui-15'] }
];

/** Mục thứ 5 chỉ hiện ở thanh bên máy tính; điện thoại mở Tài khoản qua ảnh đại diện. */
export const ACCOUNT_TAB: NavTab = {
  id: 'account',
  label: 'Tài khoản',
  matches: ['account', 'ui-03', 'ui-04', 'ui-16']
};

/** Màn con → trang cha, dùng khi nút quay lại không có trang trước trong app. */
export const ROUTE_PARENT: Readonly<Partial<Record<RouteId, RouteId>>> = {
  'ui-06': 'ui-05',
  'ui-09': 'ui-08',
  clean: 'ui-08',
  'ui-10': 'home',
  'ui-12': 'ui-11',
  'ui-14': 'ui-13',
  recipe: 'ui-13',
  'ui-15': 'ui-13',
  'ui-03': 'account',
  'ui-04': 'account',
  'ui-16': 'account'
};

/** Màn con không tự vẽ h1: tiêu đề trên thanh đầu là h1 của màn (T07). */
export const TOPBAR_HEADING_ROUTES: ReadonlySet<RouteId> = new Set<RouteId>(['account', 'ui-03', 'ui-04', 'ui-10', 'ui-16', 'clean']);

export function isChildRoute(route: RouteId): boolean {
  return ROUTE_PARENT[route] !== undefined;
}

/** Khoá trong history.state đánh số thứ tự trang của app (0 = trang đầu tiên mở trong tab). */
export const HISTORY_DEPTH_KEY = 'dctlDepth';

export function readHistoryDepth(state: unknown): number | null {
  if (state && typeof state === 'object') {
    const depth = (state as Record<string, unknown>)[HISTORY_DEPTH_KEY];
    if (typeof depth === 'number' && Number.isInteger(depth) && depth >= 0) {
      return depth;
    }
  }
  return null;
}

export type BackTarget = { readonly kind: 'history' } | { readonly kind: 'route'; readonly route: RouteId };

/**
 * Nút quay lại ở màn con: còn trang trước thuộc app thì lùi lịch sử (về đúng chỗ người dùng
 * vừa đứng), không thì về trang cha theo route. Màn gốc không có nút quay lại (null).
 */
export function resolveBackTarget(route: RouteId, historyDepth: number): BackTarget | null {
  const parent = ROUTE_PARENT[route];
  if (!parent) {
    return null;
  }
  return historyDepth > 0 ? { kind: 'history' } : { kind: 'route', route: parent };
}
