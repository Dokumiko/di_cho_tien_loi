/**
 * Hash-based client route definitions & role guards (TKCT-BT-1.0 §6.3, ST-00).
 * Server always enforces authorization on every API call; client routing only manages UX navigation.
 */

import type { SessionViewDto } from './api-client.js';

export type RouteId =
  | 'ui-01'
  | 'ui-02'
  | 'ui-03'
  | 'ui-04'
  | 'ui-05'
  | 'ui-06'
  | 'ui-08'
  | 'ui-09'
  | 'ui-10'
  | 'ui-11'
  | 'ui-12'
  | 'ui-13'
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
  'ui-01': { id: 'ui-01', hash: '#/register', title: 'Đăng ký', audience: 'GUEST' },
  'ui-02': { id: 'ui-02', hash: '#/login', title: 'Đăng nhập', audience: 'GUEST' },
  'ui-03': { id: 'ui-03', hash: '#/profile', title: 'Hồ sơ và phạm vi', audience: 'USER' },
  'ui-04': { id: 'ui-04', hash: '#/groups', title: 'Nhóm gia đình', audience: 'USER' },
  'ui-05': { id: 'ui-05', hash: '#/lists', title: 'Danh sách mua sắm', audience: 'USER' },
  'ui-06': { id: 'ui-06', hash: '#/lists/detail', title: 'Chi tiết danh sách', audience: 'USER' },
  'ui-08': { id: 'ui-08', hash: '#/inventory', title: 'Kho thực phẩm', audience: 'USER' },
  'ui-09': { id: 'ui-09', hash: '#/inventory/change', title: 'Ghi biến động kho', audience: 'USER' },
  'ui-10': { id: 'ui-10', hash: '#/notifications', title: 'Thông báo', audience: 'USER' },
  'ui-11': { id: 'ui-11', hash: '#/plans', title: 'Kế hoạch bữa ăn', audience: 'USER' },
  'ui-12': { id: 'ui-12', hash: '#/plans/shortage', title: 'Nguyên liệu còn thiếu', audience: 'USER' },
  'ui-13': { id: 'ui-13', hash: '#/recipes', title: 'Công thức', audience: 'USER' },
  'ui-14': { id: 'ui-14', hash: '#/recipes/suggestions', title: 'Gợi ý món ăn', audience: 'USER' },
  'ui-15': { id: 'ui-15', hash: '#/recipes/collection', title: 'Bộ sưu tập', audience: 'USER' },
  'ui-16': { id: 'ui-16', hash: '#/reports', title: 'Báo cáo thực phẩm', audience: 'USER' },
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
    return 'ui-17';
  }

  if (requested && ROUTES[requested].audience === 'USER') {
    return requested;
  }
  return 'ui-05';
}
