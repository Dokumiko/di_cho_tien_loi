/**
 * Shared Application Shell (ST-00, UF-05, UI-01..UI-20 orchestration).
 * - Maintains session state and RAM-only csrfToken via ApiClient.
 * - USER shell v4 (mockup-v4): thanh đầu (ảnh đại diện → Tài khoản, chip "Đang xem", chuông có
 *   số chưa đọc) ở tab chính, nút quay lại theo lịch sử ở màn con; thanh dưới 4 tab < 1024px,
 *   thanh bên ≥ 1024px (cùng HTML, khác CSS).
 * - ADMIN shell v4 (T08): cùng khung .app (lớp app--admin), thanh bên/thanh dưới 4 mục
 *   Kiểm duyệt · Dữ liệu nền · Tài khoản · Giám sát; không có tủ lạnh, đi chợ, chip "Đang xem".
 * - Handles 401 -> UI-02, 403/404 -> UF-05 (A07/A08 fallback to Personal scope).
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type ScopeSelectionDto,
  type SessionViewDto
} from './api-client.js';
import {
  createSkeletonPlaceholder,
  getInitials
} from './components.js';
import {
  clearChildren,
  createEl,
  type BannerKind
} from './dom-safe.js';
import { createIcon, type IconName } from './icons.js';
import { startInstallCapture } from './install-app.js';
import {
  ACCOUNT_TAB,
  HISTORY_DEPTH_KEY,
  ROUTES,
  ROUTE_PARENT,
  TOPBAR_HEADING_ROUTES,
  USER_MAIN_TABS,
  buildRouteHash,
  isChildRoute,
  parseHashParams,
  parseRouteFromHash,
  readHistoryDepth,
  resolveBackTarget,
  resolveRouteForSession,
  type RouteId
} from './router.js';
import { mountAccount } from './ui-account.js';
import { browserLocalStorage, clearSuggestionCache } from './home-today.js';
import { mountHome } from './ui-home.js';
import { closeOpenSheets, createButton, openSheet } from './ui-kit.js';
import { mountUi01Register } from './ui-01-register.js';
import { mountUi02Login } from './ui-02-login.js';
import { mountUi03Profile } from './ui-03-profile.js';
import { mountUi04Group } from './ui-04-group.js';
import { mountUi05Lists } from './ui-05-lists.js';
import { mountUi06ListDetail } from './ui-06-list-detail.js';
import { mountCleanFridge, mountUi08Inventory } from './ui-08-inventory.js';
import {
  mountUi09StockChange,
  type StockChangeTab
} from './ui-09-stock-change.js';
import { mountUi10Inbox } from './ui-10-inbox.js';
import { disablePushOnThisDevice, registerServiceWorker } from './push-client.js';
import { mountUi11MealPlan } from './ui-11-meal-plan.js';
import { mountUi12Shortage } from './ui-12-shortage.js';
import { mountRecipeDetail, mountUi13Recipes } from './ui-13-recipes.js';
import { mountUi14AiSuggest, parseSuggestParams } from './ui-14-ai-suggest.js';
import { mountUi15Collection } from './ui-15-collection.js';
import { mountUi16Report } from './ui-16-report.js';
import { mountUi17CatalogAdmin } from './ui-17-catalog-admin.js';
import { mountUi18Moderation } from './ui-18-moderation.js';
import { mountUi19AdminAccounts } from './ui-19-admin-accounts.js';
import { mountUi20Monitoring } from './ui-20-monitoring.js';

export interface ShellNotice {
  readonly kind: BannerKind;
  readonly message: string;
}

export type Uf05RecoveryResult =
  | {
      readonly outcome: 'ADMIN_SAFE_ROUTE';
      readonly targetRoute: RouteId;
      readonly notice: ShellNotice;
    }
  | {
      readonly outcome: 'SWITCHED_TO_PERSONAL';
      readonly selection: ScopeSelectionDto;
      readonly targetRoute: RouteId;
      readonly notice: ShellNotice;
    }
  | {
      readonly outcome: 'SCOPE_STILL_VALID';
      readonly selection: ScopeSelectionDto;
      readonly targetRoute: RouteId;
      readonly notice: ShellNotice;
    };

/**
 * UF-05 client recovery logic (TKCT-BT-1.0 §6.3, E2E-05):
 * - On 403/404, caller clears cached/visible scope data, calls A07 listScopes to check whether
 *   the previously active scope is still authorized; if lost, switches to PERSONAL via A08.
 */
export async function executeUf05Recovery(
  api: Pick<ApiClient, 'listScopes' | 'switchScope'>,
  session: Pick<SessionViewDto, 'account' | 'currentScopeId'>
): Promise<Uf05RecoveryResult> {
  if (session.account.role === 'ADMIN') {
    return {
      outcome: 'ADMIN_SAFE_ROUTE',
      targetRoute: 'ui-18',
      notice: {
        kind: 'warn',
        message: 'Mục này không còn nữa hoặc bạn không còn quyền xem.'
      }
    };
  }

  const previousScopeId = session.currentScopeId;
  const selection = await api.listScopes({ skipGlobalAuthHooks: true });
  const stillHasScope =
    previousScopeId !== null &&
    selection.scopes.some((s) => s.scopeId === previousScopeId);

  if (!stillHasScope) {
    const personal =
      selection.scopes.find((s) => s.type === 'PERSONAL') ?? selection.scopes[0];
    if (personal) {
      let resolvedSelection: ScopeSelectionDto = {
        ...selection,
        currentScopeId: personal.scopeId
      };
      try {
        resolvedSelection = await api.switchScope(
          {
            scopeId: personal.scopeId,
            expectedVersion: selection.profileVersion
          },
          { skipGlobalAuthHooks: true }
        );
      } catch (error) {
        if (error instanceof ApiHttpError && error.status === 401) {
          throw error;
        }
        // A07 already confirmed old scope is lost; still force cleanup & redirect to Personal
      }
      return {
        outcome: 'SWITCHED_TO_PERSONAL',
        selection: resolvedSelection,
        targetRoute: 'ui-03',
        notice: {
          kind: 'warn',
          message: 'Bạn không còn trong nhóm cũ. Đã dọn dữ liệu và quay về Của riêng tôi.'
        }
      };
    }
  }

  return {
    outcome: 'SCOPE_STILL_VALID',
    selection,
    targetRoute: 'ui-05',
    notice: {
      kind: 'warn',
      message:
        'Không tìm thấy mục này hoặc bạn không còn quyền xem. Đã quay về Đi chợ.'
    }
  };
}

interface SidebarNavItem {
  readonly id: RouteId;
  readonly label: string;
  readonly icon: IconName;
  readonly matches: readonly RouteId[];
}

/** Thanh bên admin (mockup-v4 admin-*.html): Kiểm duyệt là mục mặc định (việc có hàng đợi). */
const ADMIN_NAV: readonly SidebarNavItem[] = [
  { id: 'ui-18', label: 'Kiểm duyệt', icon: 'shield-check', matches: ['ui-18'] },
  { id: 'ui-17', label: 'Dữ liệu nền', icon: 'database', matches: ['ui-17'] },
  { id: 'ui-19', label: 'Tài khoản', icon: 'user-cog', matches: ['ui-19'] },
  { id: 'ui-20', label: 'Giám sát', icon: 'activity', matches: ['ui-20'] }
];

const USER_TAB_ICONS: Readonly<Partial<Record<RouteId, IconName>>> = {
  home: 'sun',
  'ui-05': 'basket',
  'ui-08': 'fridge',
  'ui-11': 'meal'
};

/** Câu báo của shell theo kiểu v4: lỗi là `.errbox`, thành công là `.flash`, còn lại là `.notice`. */
function createShellNotice(notice: ShellNotice): HTMLElement {
  const problem = notice.kind === 'error' || notice.kind === 'warn';
  return createEl(
    'div',
    {
      className: notice.kind === 'error' ? 'errbox' : notice.kind === 'success' ? 'flash' : 'notice',
      attrs: { role: problem ? 'alert' : 'status' }
    },
    createEl('p', {}, notice.message)
  );
}

/** Tiêu đề trên thanh đầu; Bộ sưu tập (ui-15) theo chip đang mở. */
function routeTitle(route: RouteId): string {
  if (route === 'ui-15') {
    return parseHashParams(window.location.hash).get('tab') === 'POPULAR' ? 'Nhà hay nấu' : 'Món yêu thích';
  }
  return ROUTES[route].title;
}

/** Tên nhóm hiển thị: nhóm cá nhân luôn là "Của riêng tôi" (chip và bảng chọn nói cùng một chữ). */
export function scopeDisplayLabel(scope: { readonly type: string; readonly label: string }): string {
  return scope.type === 'PERSONAL' ? 'Của riêng tôi' : scope.label;
}

export function shouldHandleHashChange(
  currentHash: string,
  lastRenderedHash: string | null
): boolean {
  return currentHash !== lastRenderedHash;
}

export function shouldRedirectOnUf05(result: Uf05RecoveryResult): boolean {
  return result.outcome === 'SWITCHED_TO_PERSONAL';
}

/** Focus vào h1 đầu tiên của màn (hoặc chính vùng main), không cuộn, không cướp focus khỏi bảng đang mở. */
export function focusRouteStart(main: HTMLElement): void {
  if (!main.isConnected) {
    return;
  }
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && typeof active.closest === 'function' && active.closest('.sheet')) {
    return;
  }
  const heading = main.querySelector<HTMLElement>('h1');
  const target = heading ?? main;
  if (heading && !heading.hasAttribute('tabindex')) {
    heading.setAttribute('tabindex', '-1');
  }
  if (typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
  }
}

export class AppShell {
  private session: SessionViewDto | null = null;
  private currentRoute: RouteId = 'ui-02';
  private pendingNotice: ShellNotice | null = null;
  /** Trang đang xem khi phiên hết; đăng nhập lại xong quay về đây (L0). */
  private returnHash: string | null = null;
  /** Tài khoản đang dùng lúc phiên hết; null khi không biết (mở lại app sau khi phiên đã hết). */
  private returnAccountId: string | null = null;
  private unmountView: (() => void) | null = null;
  private lastRenderedHash: string | null = null;
  private hashListenerBound = false;
  private recoveryInFlight = false;
  private loggingOut = false;
  private scopeSwitching = false;
  private lastHistoryDepth = -1;
  private unreadCount = 0;

  private readonly onHashChange = (): void => {
    if (!shouldHandleHashChange(window.location.hash, this.lastRenderedHash)) {
      return;
    }
    const next = resolveRouteForSession(window.location.hash, this.session);
    this.renderRoute(next);
  };

  constructor(
    private readonly root: HTMLElement,
    private readonly api: ApiClient = new ApiClient()
  ) {
    this.api.setHooks({
      onUnauthenticated: () => {
        this.handleUnauthorized();
      },
      onAccessRejected: (status) => {
        if (this.session) {
          void this.handleUf05AccessRejected(status);
        }
      }
    });
  }

  async start(): Promise<void> {
    this.renderBootLoading();
    try {
      const session = await this.api.getSession({ skipGlobalAuthHooks: true });
      this.session = session;
      // renderRoute tự sửa địa chỉ khi phải chuyển hướng; giữ nguyên tham số khi route đã đúng.
      this.renderRoute(resolveRouteForSession(window.location.hash, session));
    } catch (error) {
      this.session = null;
      this.api.clearSecurityState();
      if (!(error instanceof ApiHttpError && error.status === 401)) {
        this.pendingNotice = { kind: 'error', message: 'Chưa kết nối được máy chủ. Thử lại sau ít phút.' };
      }
      // Mở lại app ở một trang cần đăng nhập (phiên đã hết): đăng nhập xong quay về trang đó.
      if (this.isSignedInPage(window.location.hash)) {
        this.returnHash = window.location.hash;
      }
      this.renderRoute(resolveRouteForSession(window.location.hash, null));
    }

    if (!this.hashListenerBound) {
      this.hashListenerBound = true;
      window.addEventListener('hashchange', this.onHashChange);
    }
  }

  dispose(): void {
    if (this.hashListenerBound) {
      window.removeEventListener('hashchange', this.onHashChange);
      this.hashListenerBound = false;
    }
    closeOpenSheets();
    if (this.unmountView) {
      this.unmountView();
      this.unmountView = null;
    }
  }

  private renderBootLoading(): void {
    closeOpenSheets();
    clearChildren(this.root);
    this.root.appendChild(
      createEl(
        'main',
        { className: 'boot-screen' },
        createEl(
          'div',
          { className: 'boot-card' },
          createEl(
            'div',
            { className: 'boot-brand' },
            createEl('div', { className: 'auth-brand-badge' }, createIcon('brand-leaf', 'md')),
            createEl('span', {}, 'Đi chợ tiện lợi')
          ),
          createSkeletonPlaceholder('Đang kiểm tra phiên đăng nhập…', 2)
        )
      )
    );
  }

  /**
   * Đổi màn. `replace`: thay mục lịch sử hiện tại (chuyển hướng, đăng nhập/đăng xuất) để nút
   * quay lại không rơi vào màn vừa bị thay, vd không quay về #/login sau khi đã đăng nhập.
   */
  private navigate(
    route: RouteId,
    params?: Readonly<Record<string, string | undefined>>,
    options: { readonly replace?: boolean } = {}
  ): void {
    const targetHash = buildRouteHash(route, params);
    if (options.replace) {
      this.replaceHash(targetHash);
    } else if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    this.renderRoute(route);
  }

  /** location.replace giữ số thứ tự trang trong lịch sử (nút quay lại ở màn con vẫn đúng). */
  private replaceHash(hash: string): void {
    if (window.location.hash === hash) {
      return;
    }
    const depth = readHistoryDepth(window.history?.state);
    window.location.replace(hash);
    if (depth !== null) {
      try {
        window.history.replaceState({ [HISTORY_DEPTH_KEY]: depth }, '');
      } catch {
        // Trình duyệt chặn replaceState: nút quay lại rơi về trang cha theo route, vẫn dùng được.
      }
    }
  }

  private isSignedInPage(hash: string): boolean {
    const route = parseRouteFromHash(hash);
    return route !== null && ROUTES[route].audience !== 'GUEST';
  }

  private handleUnauthorized(): void {
    const hash = window.location.hash;
    if (!this.session && !this.isSignedInPage(hash)) {
      // Đã ở màn Đăng nhập/Đăng ký (nhiều lời gọi cùng hết phiên): giữ nguyên thông báo đang hiện.
      return;
    }
    const accountId = this.session?.account.accountId ?? null;
    this.clearSensitiveClientState();
    const from = parseRouteFromHash(hash);
    this.returnHash = this.isSignedInPage(hash) ? hash : null;
    this.returnAccountId = accountId;
    this.pendingNotice = {
      kind: 'info',
      message: from && this.returnHash
        ? `Phiên đăng nhập đã hết hạn. Đăng nhập lại để quay về ${ROUTES[from].title}, nơi bạn đang xem.`
        : 'Phiên đăng nhập đã hết hạn. Đăng nhập lại để tiếp tục.'
    };
    this.navigate('ui-02', undefined, { replace: true });
  }

  private async handleUf05AccessRejected(_status: 403 | 404): Promise<void> {
    if (this.recoveryInFlight || !this.session) {
      return;
    }
    this.recoveryInFlight = true;
    try {
      const result = await executeUf05Recovery(this.api, this.session);
      if (shouldRedirectOnUf05(result) && result.outcome === 'SWITCHED_TO_PERSONAL') {
        closeOpenSheets();
        if (this.unmountView) {
          this.unmountView();
          this.unmountView = null;
        }
        this.applyScopeSelection(result.selection);
        this.pendingNotice = result.notice;
        this.navigate(result.targetRoute);
      } else if (result.outcome === 'SCOPE_STILL_VALID') {
        this.applyScopeSelection(result.selection);
      }
    } catch (error) {
      if (error instanceof ApiHttpError && error.status === 401) {
        this.handleUnauthorized();
      }
    } finally {
      this.recoveryInFlight = false;
    }
  }

  private clearSensitiveClientState(): void {
    closeOpenSheets();
    if (this.unmountView) {
      this.unmountView();
      this.unmountView = null;
    }
    this.returnHash = null;
    this.returnAccountId = null;
    this.session = null;
    this.api.clearSecurityState();
    clearSuggestionCache(browserLocalStorage());
    // Giữ yêu cầu chờ gửi (stow-pending, fridge-add-pending): gắn accountId, xoá thì mất khoá chống lặp (BR-03).
    this.unreadCount = 0;
  }

  /** Đổi nhóm đang xem sang nhóm của đích; lỗi (403/404/mạng) ném ra để màn gọi báo bằng lời thường. */
  private async ensureScopeForTarget(targetScopeId: string): Promise<void> {
    if (!this.session || this.session.currentScopeId === targetScopeId) {
      return;
    }
    const latest = await this.api.listScopes({ skipGlobalAuthHooks: true });
    const switched = await this.api.switchScope(
      {
        scopeId: targetScopeId,
        expectedVersion: latest.profileVersion
      },
      { skipGlobalAuthHooks: true }
    );
    this.applyScopeSelection(switched);
  }

  private applyScopeSelection(selection: ScopeSelectionDto): void {
    if (!this.session) {
      return;
    }
    this.session = {
      ...this.session,
      currentScopeId: selection.currentScopeId,
      scopes: [...selection.scopes]
    };

    const matched = selection.scopes.find((s) => s.scopeId === selection.currentScopeId);
    const labelText = matched ? scopeDisplayLabel(matched) : 'Của riêng tôi';
    for (const el of Array.from(this.root.querySelectorAll<HTMLElement>('[data-shell-scope-label]'))) {
      el.textContent = labelText;
      const chip = el.parentNode as HTMLElement | null;
      if (chip?.classList?.contains('scope')) chip.setAttribute('title', `Đang xem: ${labelText}`);
    }
  }

  private async handleQuickScopeChange(nextScopeId: string): Promise<void> {
    if (this.scopeSwitching || !this.session) {
      return;
    }
    this.scopeSwitching = true;
    try {
      const latest = await this.api.listScopes();
      const switched = await this.api.switchScope({
        scopeId: nextScopeId,
        expectedVersion: latest.profileVersion
      });
      this.applyScopeSelection(switched);
      this.pendingNotice = {
        kind: 'success',
        message: 'Đã đổi nhóm đang xem.'
      };
      const targetRoute: RouteId =
        this.currentRoute === 'ui-06'
          ? 'ui-05'
          : this.currentRoute === 'ui-12'
            ? 'ui-11'
            : this.currentRoute;
      this.navigate(targetRoute);
    } catch (error) {
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        this.pendingNotice = {
          kind: 'error',
          message:
            error instanceof ApiNetworkError
              ? 'Chưa đổi được nhóm đang xem. Kiểm tra mạng rồi thử lại.'
              : 'Chưa đổi được nhóm đang xem. Tải lại trang rồi thử lại.'
        };
        this.renderRoute(this.currentRoute);
      }
    } finally {
      this.scopeSwitching = false;
    }
  }

  private async handleLogout(): Promise<void> {
    if (this.loggingOut) {
      return;
    }
    this.loggingOut = true;
    try {
      // Before logout (needs the session): stop pushing this account's reminders to this browser.
      await disablePushOnThisDevice(this.api);
      await this.api.logout();
      this.clearSensitiveClientState();
      this.pendingNotice = { kind: 'info', message: 'Bạn đã đăng xuất.' };
      this.navigate('ui-02', undefined, { replace: true });
    } catch (error) {
      // Logout network failure: still clear local session/UI, report unconfirmed server logout
      this.clearSensitiveClientState();
      if (error instanceof ApiNetworkError) {
        this.pendingNotice = {
          kind: 'warn',
          message: 'Chưa xác nhận đăng xuất trên máy chủ.'
        };
      } else {
        this.pendingNotice = {
          kind: 'warn',
          message: 'Đã dọn phiên cục bộ, nhưng máy chủ chưa xác nhận đăng xuất.'
        };
      }
      this.navigate('ui-02', undefined, { replace: true });
    } finally {
      this.loggingOut = false;
    }
  }

  /**
   * Thanh đầu admin: tên khu, tên quản trị viên và Đăng xuất (mọi khổ).
   * Mục đang mở hiện ở thanh bên / thanh dưới nên không lặp tên màn ở đây.
   */
  private buildAdminTopbar(activeSession: SessionViewDto): HTMLElement {
    return createEl(
      'header',
      { className: 'topbar topbar--admin' },
      createEl('span', { className: 'topbar__title' }, 'Quản trị'),
      createEl('span', { className: 'topbar__who' }, activeSession.account.displayName),
      createEl(
        'button',
        {
          className: 'btn btn--text btn--sm',
          attrs: { type: 'button' },
          on: { click: () => void this.handleLogout() }
        },
        createIcon('log-out', 'md'),
        'Đăng xuất'
      )
    );
  }

  /** Thanh bên admin (≥ 1024px) / thanh dưới 4 mục (< 1024px), cùng HTML với thanh của USER. */
  private buildAdminNav(resolved: RouteId): HTMLElement {
    return createEl(
      'nav',
      { className: 'tabbar tabbar--admin', attrs: { 'aria-label': 'Quản trị' } },
      createEl(
        'a',
        { className: 'brand tabbar__brand', attrs: { href: ROUTES['ui-18'].hash } },
        createEl('span', { className: 'brand__mark' }, createIcon('brand-leaf', 'lg')),
        createEl('span', {}, 'Đi chợ tiện lợi')
      ),
      ...ADMIN_NAV.map((item) =>
        createEl(
          'a',
          {
            className: 'tab',
            attrs: {
              href: ROUTES[item.id].hash,
              'aria-current': item.matches.includes(resolved) ? 'page' : undefined
            }
          },
          createIcon(item.icon, 'lg'),
          createEl('span', {}, item.label)
        )
      )
    );
  }

  private currentScopeLabel(activeSession: SessionViewDto): string {
    const scope = activeSession.scopes.find((s) => s.scopeId === activeSession.currentScopeId);
    return scope ? scopeDisplayLabel(scope) : 'Của riêng tôi';
  }

  /**
   * Thanh đầu USER. Tab chính: ảnh đại diện (→ Tài khoản), chip "Đang xem", chuông có số chưa đọc.
   * Màn con: nút quay lại (theo lịch sử) và tên màn.
   */
  private buildUserTopbar(activeSession: SessionViewDto, resolved: RouteId): HTMLElement {
    if (isChildRoute(resolved)) {
      const parent = ROUTE_PARENT[resolved];
      const backLabel = parent ? `Quay lại ${ROUTES[parent].title}` : 'Quay lại';
      return createEl(
        'header',
        { className: 'topbar' },
        createEl(
          'button',
          {
            className: 'iconbtn topbar__back',
            attrs: { type: 'button', 'aria-label': backLabel, title: backLabel },
            on: { click: () => this.goBack(resolved) }
          },
          createIcon('chevron-left', 'lg')
        ),
        createEl(TOPBAR_HEADING_ROUTES.has(resolved) ? 'h1' : 'span', { className: 'topbar__title' }, routeTitle(resolved))
      );
    }

    const name = activeSession.account.displayName;
    const countEl = createEl('span', { className: 'bell-count', attrs: { 'aria-hidden': 'true' } });
    const bell = createEl(
      'a',
      { className: 'iconbtn topbar__bell', attrs: { href: ROUTES['ui-10'].hash, title: 'Thông báo' } },
      createIcon('bell', 'lg'),
      countEl
    );
    this.paintUnread(bell, countEl, this.unreadCount);
    void this.refreshUnread(bell, countEl);

    const scopeChip =
      activeSession.scopes.length > 0
        ? createEl(
            'span',
            { className: 'topbar__scope' },
            createEl(
              'button',
              {
                className: 'scope',
                // Chữ dài bị rút gọn bằng "…" (L-08): title giữ tên đầy đủ.
                attrs: { type: 'button', 'aria-haspopup': 'dialog', title: `Đang xem: ${this.currentScopeLabel(activeSession)}` },
                on: { click: () => this.openScopeSheet() }
              },
              'Đang xem: ',
              createEl('b', { dataset: { shellScopeLabel: 'true' } }, this.currentScopeLabel(activeSession)),
              createIcon('chevron-down', 'sm')
            )
          )
        : createEl('span', { className: 'topbar__spacer' });

    return createEl(
      'header',
      { className: 'topbar' },
      createEl(
        'a',
        {
          className: 'iconbtn topbar__avatar',
          attrs: { href: ROUTES.account.hash, 'aria-label': `Tài khoản của ${name}`, title: 'Tài khoản' }
        },
        createEl(
          'span',
          { className: 'avatar', attrs: { 'aria-hidden': 'true' }, dataset: { shellUserAvatar: 'true' } },
          getInitials(name)
        )
      ),
      scopeChip,
      bell
    );
  }

  private paintUnread(bell: HTMLElement, countEl: HTMLElement, count: number): void {
    countEl.textContent = count > 99 ? '99+' : String(count);
    if (count > 0) {
      countEl.removeAttribute('hidden');
      bell.setAttribute('aria-label', `Thông báo, ${count} chưa đọc`);
    } else {
      countEl.setAttribute('hidden', '');
      bell.setAttribute('aria-label', 'Thông báo');
    }
  }

  /** Số chưa đọc = tổng của N01 lọc unreadOnly (một dòng mỗi trang, không thêm route API). */
  private async refreshUnread(bell: HTMLElement, countEl: HTMLElement): Promise<void> {
    try {
      const page = await this.api.listInbox({ unreadOnly: true, pageSize: 1 }, { skipGlobalAuthHooks: true });
      this.unreadCount = page.total;
      this.paintUnread(bell, countEl, page.total);
    } catch {
      // Chuông vẫn mở được màn Thông báo; lỗi mạng không chặn màn đang xem.
    }
  }

  /** Đếm lại số chưa đọc (sau "Đọc hết"); vẽ lên chuông nếu thanh đầu đang có chuông. */
  private async refreshUnreadCount(): Promise<void> {
    const bell = this.root.querySelector<HTMLElement>('.topbar__bell');
    const countEl = bell?.querySelector<HTMLElement>('.bell-count');
    if (bell && countEl) {
      await this.refreshUnread(bell, countEl);
      return;
    }
    try {
      this.unreadCount = (await this.api.listInbox({ unreadOnly: true, pageSize: 1 }, { skipGlobalAuthHooks: true })).total;
    } catch {
      // Lần vẽ thanh đầu sau sẽ đếm lại.
    }
  }

  /** Thanh dưới 4 tab (< 1024px); ≥ 1024px CSS biến thành thanh bên có tên app và Tài khoản. */
  private buildUserTabbar(activeSession: SessionViewDto, resolved: RouteId): HTMLElement {
    const tab = (id: RouteId, label: string, current: boolean, icon: Node, extra = ''): HTMLElement =>
      createEl(
        'a',
        {
          className: extra ? `tab ${extra}` : 'tab',
          attrs: { href: ROUTES[id].hash, 'aria-current': current ? 'page' : undefined }
        },
        icon,
        createEl('span', {}, label)
      );

    return createEl(
      'nav',
      { className: 'tabbar', attrs: { 'aria-label': 'Mục chính' } },
      createEl(
        'a',
        { className: 'brand tabbar__brand', attrs: { href: ROUTES.home.hash } },
        createEl('span', { className: 'brand__mark' }, createIcon('brand-leaf', 'lg')),
        createEl('span', {}, 'Đi chợ tiện lợi')
      ),
      ...USER_MAIN_TABS.map((t) =>
        tab(t.id, t.label, t.matches.includes(resolved), createIcon(USER_TAB_ICONS[t.id] ?? 'info', 'lg'))
      ),
      tab(
        ACCOUNT_TAB.id,
        ACCOUNT_TAB.label,
        ACCOUNT_TAB.matches.includes(resolved),
        createEl(
          'span',
          { className: 'avatar', attrs: { 'aria-hidden': 'true' }, dataset: { shellUserAvatar: 'true' } },
          getInitials(activeSession.account.displayName)
        ),
        'tab--account'
      )
    );
  }

  /** Bảng "Đang xem của ai?": chọn nhóm, một nút chính "Xem nhóm này". */
  private openScopeSheet(): void {
    if (!this.session) {
      return;
    }
    const session = this.session;
    let picked = session.currentScopeId ?? '';
    const choices = createEl(
      'div',
      { className: 'choices choices--stack' },
      ...session.scopes.map((scope) => {
        const input = createEl('input', {
          attrs: { type: 'radio', name: 'shell-scope', value: scope.scopeId },
          on: {
            change: () => {
              picked = scope.scopeId;
            }
          }
        });
        input.checked = scope.scopeId === session.currentScopeId;
        return createEl(
          'label',
          { className: 'choice' },
          input,
          createEl('span', {}, scopeDisplayLabel(scope)),
          createEl(
            'small',
            {},
            scope.type === 'PERSONAL'
              ? 'Danh sách và tủ lạnh chỉ mình bạn thấy'
              : 'Dùng chung với cả nhóm'
          )
        );
      })
    );
    const handle = openSheet({
      title: 'Đang xem của ai?',
      body: [
        createEl(
          'fieldset',
          { className: 'field' },
          createEl('legend', { className: 'label' }, 'Chọn nhóm'),
          choices
        ),
        createEl('p', { className: 'sheet-note' }, 'Mọi tab sẽ hiện danh sách, tủ lạnh và thực đơn của nhóm bạn chọn.')
      ],
      foot: [
        createButton('Xem nhóm này', {
          kind: 'primary',
          block: true,
          onClick: () => {
            handle.close();
            if (picked && picked !== session.currentScopeId) {
              void this.handleQuickScopeChange(picked);
            }
          }
        }),
        createButton('Tạo nhóm mới', {
          kind: 'text',
          block: true,
          onClick: () => {
            handle.close();
            this.navigate('ui-04');
          }
        })
      ]
    });
  }

  /** Đánh số trang trong lịch sử của app (history.state), để nút quay lại biết còn trang trước. */
  private syncHistoryDepth(): number {
    const history = typeof window !== 'undefined' ? window.history : undefined;
    if (!history || typeof history.replaceState !== 'function') {
      return 0;
    }
    const existing = readHistoryDepth(history.state);
    if (existing !== null) {
      this.lastHistoryDepth = existing;
      return existing;
    }
    const depth = this.lastHistoryDepth + 1;
    const base = history.state && typeof history.state === 'object' ? (history.state as object) : {};
    try {
      history.replaceState({ ...base, [HISTORY_DEPTH_KEY]: depth }, '');
    } catch {
      return depth;
    }
    this.lastHistoryDepth = depth;
    return depth;
  }

  private goBack(route: RouteId): void {
    const depth = readHistoryDepth(window.history?.state) ?? 0;
    const target = resolveBackTarget(route, depth);
    if (!target) {
      return;
    }
    if (target.kind === 'history') {
      window.history.back();
    } else {
      this.navigate(target.route);
    }
  }

  private renderRoute(route: RouteId): void {
    const resolved = resolveRouteForSession(ROUTES[route].hash, this.session);
    // Chuyển hướng (vd đã đăng nhập mà mở #/login, khách mở trang cần đăng nhập): sửa địa chỉ
    // cho khớp màn thật bằng location.replace, không để lại mục lịch sử của màn bị thay.
    if (parseRouteFromHash(window.location.hash) !== resolved) {
      this.replaceHash(ROUTES[resolved].hash);
    }
    this.lastRenderedHash = window.location.hash;
    this.currentRoute = resolved;
    document.title = `${ROUTES[resolved].title} · Đi chợ tiện lợi`;

    closeOpenSheets();
    if (this.unmountView) {
      this.unmountView();
      this.unmountView = null;
    }

    clearChildren(this.root);

    const notice = this.pendingNotice;
    this.pendingNotice = null;

    const viewHost = createEl('div', { className: 'view-host' });

    if (!this.session) {
      const guestMain = createEl('main', { className: 'guest-main' }, viewHost);
      this.root.appendChild(createEl('div', { className: 'guest-shell' }, guestMain));
    } else if (this.session.account.role === 'ADMIN') {
      // Cùng khung .app của USER (thanh bên ≥ 1024px, thanh dưới < 1024px), lớp app--admin mở rộng cột.
      const main = createEl('main', { className: 'main' });
      if (notice) {
        main.appendChild(createShellNotice(notice));
      }
      main.appendChild(viewHost);
      main.setAttribute('tabindex', '-1');
      void Promise.resolve().then(() => focusRouteStart(main));
      this.root.appendChild(
        createEl(
          'div',
          { className: 'app app--admin' },
          this.buildAdminTopbar(this.session),
          main,
          this.buildAdminNav(resolved)
        )
      );
    } else {
      this.syncHistoryDepth();
      const main = createEl('main', { className: 'main' });
      // Tủ lạnh tự hiện câu báo trong trang (dòng "Đã cất n món…", mockup inventory.html).
      if (notice && resolved !== 'ui-08') {
        main.appendChild(createShellNotice(notice));
      }
      main.appendChild(viewHost);
      main.setAttribute('tabindex', '-1');
      // Đổi màn xong (view đã mount đồng bộ) thì đưa focus về tiêu đề, để trình đọc màn hình và
      // bàn phím bắt đầu từ đầu trang mới thay vì ở nút vừa bấm (đã bị xoá khỏi DOM).
      void Promise.resolve().then(() => focusRouteStart(main));
      this.root.appendChild(
        createEl(
          'div',
          { className: isChildRoute(resolved) ? 'app no-tabs' : 'app' },
          this.buildUserTopbar(this.session, resolved),
          main,
          this.buildUserTabbar(this.session, resolved)
        )
      );
    }

    if (resolved === 'home' && this.session) {
      const homeScope = this.session.scopes.find((s) => s.scopeId === this.session!.currentScopeId);
      this.unmountView = mountHome({
        container: viewHost,
        displayName: this.session.account.displayName,
        api: this.api,
        accountId: this.session.account.accountId,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        isGroupScope: homeScope?.type === 'GROUP',
        onOpenScope: () => this.openScopeSheet(),
        onScopeSelectionUpdated: (selection) => this.applyScopeSelection(selection)
      });
      return;
    }

    if (resolved === 'account' && this.session) {
      const session = this.session;
      this.unmountView = mountAccount({
        container: viewHost,
        api: this.api,
        displayName: session.account.displayName,
        scopeLabel: this.currentScopeLabel(session),
        currentScopeId: session.currentScopeId,
        isGroupScope: session.scopes.some((s) => s.scopeId === session.currentScopeId && s.type === 'GROUP'),
        groupCount: session.scopes.filter((s) => s.type === 'GROUP').length,
        onLogout: () => void this.handleLogout()
      });
      return;
    }

    if (resolved === 'ui-01') {
      this.unmountView = mountUi01Register({
        container: viewHost,
        api: this.api,
        initialNotice: notice,
        onRegistered: (message) => {
          this.pendingNotice = { kind: 'success', message };
          this.navigate('ui-02', undefined, { replace: true });
        }
      });
      return;
    }

    if (resolved === 'ui-02') {
      this.unmountView = mountUi02Login({
        container: viewHost,
        api: this.api,
        initialNotice: notice,
        onLoggedIn: (session) => {
          this.session = session;
          // Hết phiên thì quay về đúng trang cũ (kể cả tham số); trang cũ ngoài quyền của tài khoản
          // vừa đăng nhập thì renderRoute tự chuyển về trang mặc định của vai trò.
          // Người khác đăng nhập trên máy này thì không mở trang của người trước, vào trang mặc định.
          const sameAccount = this.returnAccountId === null || this.returnAccountId === session.account.accountId;
          const back = sameAccount ? this.returnHash : null;
          const target = back ?? ROUTES[session.account.role === 'ADMIN' ? 'ui-18' : 'home'].hash;
          this.returnHash = null;
          this.returnAccountId = null;
          this.replaceHash(target);
          this.renderRoute(resolveRouteForSession(target, session));
        }
      });
      return;
    }

    if (resolved === 'ui-03') {
      this.unmountView = mountUi03Profile({
        container: viewHost,
        api: this.api,
        onScopeSelectionUpdated: (selection) => {
          this.applyScopeSelection(selection);
        },
        onDisplayNameUpdated: (displayName) => {
          if (this.session) {
            this.session = {
              ...this.session,
              account: {
                ...this.session.account,
                displayName
              }
            };
            for (const el of Array.from(this.root.querySelectorAll<HTMLElement>('[data-shell-user-avatar]'))) {
              el.textContent = getInitials(displayName);
            }
            this.root
              .querySelector<HTMLElement>('.topbar__avatar')
              ?.setAttribute('aria-label', `Tài khoản của ${displayName}`);
          }
        }
      });
      return;
    }

    if (resolved === 'ui-04' && this.session) {
      this.unmountView = mountUi04Group({
        container: viewHost,
        api: this.api,
        currentAccountId: this.session.account.accountId,
        currentScopeId: this.session.currentScopeId,
        onScopeSelectionUpdated: (selection) => {
          this.applyScopeSelection(selection);
        },
        onNavigateProfile: () => {
          this.navigate('ui-03');
        }
      });
      return;
    }

    if (resolved === 'ui-05' && this.session && this.session.currentScopeId) {
      this.unmountView = mountUi05Lists({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        onOpenList: (listId) => {
          this.navigate('ui-06', { listId });
        }
      });
      return;
    }

    if (resolved === 'ui-06' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      const listId = params.get('listId');
      if (!listId) {
        this.navigate('ui-05');
        return;
      }
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      this.unmountView = mountUi06ListDetail({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        isGroupScope: activeScope?.type === 'GROUP',
        availableScopes: this.session.scopes,
        listId,
        currentAccountId: this.session.account.accountId,
        onStowed: (message) => {
          this.pendingNotice = { kind: 'success', message };
          this.navigate('ui-08');
        },
        onBackToLists: () => {
          this.navigate('ui-05');
        },
        onOpenLot: (lotId) => {
          this.navigate('ui-08', { lotId });
        },
        onScopeChanged: (newScopeId) => {
          void (async () => {
            try {
              const latest = await this.api.listScopes();
              const switched = await this.api.switchScope({
                scopeId: newScopeId,
                expectedVersion: latest.profileVersion
              });
              this.applyScopeSelection(switched);
              this.pendingNotice = {
                kind: 'success',
                message: 'Đã chuyển danh sách sang nhóm mới và đổi nhóm đang xem.'
              };
              this.navigate('ui-06', { listId });
            } catch (error) {
              // 401: shell đã đưa về Đăng nhập. Lỗi khác: danh sách đã sang nhóm mới, nói rõ việc nào chưa xong.
              if (error instanceof ApiHttpError && error.status === 401) return;
              const target = this.session?.scopes.find((s) => s.scopeId === newScopeId);
              const name = target ? scopeDisplayLabel(target) : 'nhóm mới';
              this.pendingNotice = {
                kind: 'warn',
                message: `Đã chuyển danh sách sang ${name} nhưng chưa đổi được nhóm đang xem. Đổi ở dòng Đang xem để mở lại danh sách.`
              };
              this.navigate('ui-05');
            }
          })();
        }
      });
      return;
    }

    if (resolved === 'ui-08' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      this.unmountView = mountUi08Inventory({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        initialLotId: params.get('lotId'),
        initialFlash: notice?.message ?? null,
        accountId: this.session.account.accountId
      });
      return;
    }

    if (resolved === 'clean' && this.session && this.session.currentScopeId) {
      this.unmountView = mountCleanFridge({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        accountId: this.session.account.accountId
      });
      return;
    }

    if (resolved === 'ui-09' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      const rawTab = params.get('tab');
      const initialTab: StockChangeTab | undefined =
        rawTab === 'USE' || rawTab === 'DISCARD' || rawTab === 'CORRECTION'
          ? rawTab
          : undefined;
      this.unmountView = mountUi09StockChange({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        initialLotId: params.get('lotId'),
        initialFoodId: params.get('foodId'),
        initialQuantity: params.get('quantity'),
        initialStandardUnitId: params.get('standardUnitId'),
        initialTab,
        onBackToInventory: (lotId) => {
          this.navigate('ui-08', lotId ? { lotId } : undefined);
        }
      });
      return;
    }

    if (resolved === 'ui-10' && this.session) {
      this.unmountView = mountUi10Inbox({
        container: viewHost,
        api: this.api,
        onOpenLot: async (targetScopeId, lotId) => {
          await this.ensureScopeForTarget(targetScopeId);
          this.pendingNotice = {
            kind: 'info',
            message: 'Đang hiện món trong tủ lúc này (có thể khác lúc nhận nhắc).'
          };
          this.navigate('ui-08', { lotId });
        },
        onOpenListItem: async (targetScopeId, listId) => {
          await this.ensureScopeForTarget(targetScopeId);
          this.navigate('ui-06', { listId });
        },
        onOpenInvitation: () => {
          this.navigate('ui-04');
        },
        onOpenClean: async (targetScopeId) => {
          const before = this.session?.currentScopeId;
          await this.ensureScopeForTarget(targetScopeId);
          if (!this.session || this.session.currentScopeId !== targetScopeId) {
            throw new Error('Chưa đổi được sang nhóm của nhắc hạn');
          }
          if (before !== targetScopeId) {
            this.pendingNotice = { kind: 'info', message: `Đang xem: ${this.currentScopeLabel(this.session)}` };
          }
          this.navigate('clean');
        },
        scopeName: (scopeId) => {
          const scope = this.session?.scopes.find((s) => s.scopeId === scopeId);
          return scope ? scopeDisplayLabel(scope) : null;
        },
        onUnreadChanged: () => void this.refreshUnreadCount(),
        onUnauthorized: () => this.handleUnauthorized()
      });
      return;
    }

    if (resolved === 'ui-11' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      this.unmountView = mountUi11MealPlan({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        isGroupScope: activeScope?.type === 'GROUP',
        currentAccountId: this.session.account.accountId,
        currentDisplayName: this.session.account.displayName,
        initialPlanId: params.get('planId'),
        initialDate: params.get('date'),
        prefillDish: {
          recipeVersionId: params.get('recipeVersionId'),
          candidateId: params.get('candidateId'),
          title: params.get('title'),
          servings: params.get('servings')
        },
        onOpenShortage: (planId) => {
          this.navigate('ui-12', { planId });
        }
      });
      return;
    }

    if (resolved === 'ui-12' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      const planId = params.get('planId');
      if (!planId) {
        this.navigate('ui-11');
        return;
      }
      this.unmountView = mountUi12Shortage({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        planId,
        onBackToPlan: (pid) => {
          this.navigate('ui-11', { planId: pid });
        },
        onOpenList: (listId) => {
          this.navigate('ui-06', { listId });
        }
      });
      return;
    }

    if (resolved === 'ui-13' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      const legacyRecipeId = params.get('recipeId');
      if (legacyRecipeId) {
        // Liên kết cũ #/recipes?recipeId=… nay mở màn Chi tiết món (T06).
        this.navigate('recipe', { recipeId: legacyRecipeId });
        return;
      }
      this.unmountView = mountUi13Recipes({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        onOpenRecipe: (recipeId) => {
          this.navigate('recipe', { recipeId });
        }
      });
      return;
    }

    if (resolved === 'recipe' && this.session && this.session.currentScopeId) {
      const recipeId = parseHashParams(window.location.hash).get('recipeId');
      if (!recipeId) {
        this.navigate('ui-13');
        return;
      }
      this.unmountView = mountRecipeDetail({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        recipeId,
        onAddToPlan: (draft) => {
          this.navigate('ui-11', {
            recipeVersionId: draft.recipeVersionId,
            title: draft.title,
            servings: draft.servings
          });
        }
      });
      return;
    }

    if (resolved === 'ui-14' && this.session && this.session.currentScopeId) {
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      const suggestParams = parseSuggestParams(window.location.hash);
      this.unmountView = mountUi14AiSuggest({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        isGroupScope: activeScope?.type === 'GROUP',
        currentAccountId: this.session.account.accountId,
        currentDisplayName: this.session.account.displayName,
        preferFoodIds: suggestParams.preferFoodIds,
        prioritizeExpiry: suggestParams.prioritizeExpiry,
        onOpenProfile: () => {
          this.navigate('ui-03');
        },
        onAddCandidateToPlan: (draft) => {
          this.navigate('ui-11', {
            candidateId: draft.candidateId,
            title: draft.title,
            servings: draft.servings,
            date: draft.mealDate
          });
        }
      });
      return;
    }

    if (resolved === 'ui-15' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      this.unmountView = mountUi15Collection({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        initialTab: params.get('tab') === 'POPULAR' ? 'POPULAR' : 'FAVORITE',
        onOpenRecipe: (recipeId) => {
          this.navigate('recipe', { recipeId });
        }
      });
      return;
    }

    if (resolved === 'ui-16' && this.session && this.session.currentScopeId) {
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      this.unmountView = mountUi16Report({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: this.currentScopeLabel(this.session),
        isGroupScope: activeScope?.type === 'GROUP'
      });
      return;
    }

    if (resolved === 'ui-17' && this.session?.account.role === 'ADMIN') {
      this.unmountView = mountUi17CatalogAdmin({
        container: viewHost,
        api: this.api
      });
      return;
    }

    if (resolved === 'ui-18' && this.session?.account.role === 'ADMIN') {
      this.unmountView = mountUi18Moderation({
        container: viewHost,
        api: this.api
      });
      return;
    }

    if (resolved === 'ui-19' && this.session?.account.role === 'ADMIN') {
      this.unmountView = mountUi19AdminAccounts({
        container: viewHost,
        api: this.api
      });
      return;
    }

    if (resolved === 'ui-20' && this.session?.account.role === 'ADMIN') {
      this.unmountView = mountUi20Monitoring({
        container: viewHost,
        api: this.api
      });
      return;
    }

    const meta = ROUTES[resolved];
    viewHost.appendChild(
      createEl(
        'section',
        { className: 'card' },
        createEl('h1', {}, meta.title),
        createEl('p', { className: 'muted' }, 'Không có dữ liệu hiển thị cho màn hình này.')
      )
    );
  }
}

if (typeof document !== 'undefined') {
  const bootstrapShell = (): void => {
    const appRoot = document.getElementById('app');
    if (appRoot) {
      registerServiceWorker();
      startInstallCapture();
      const shell = new AppShell(appRoot);
      void shell.start();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrapShell);
  } else {
    bootstrapShell();
  }
}
