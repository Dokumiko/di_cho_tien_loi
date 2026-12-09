/**
 * Shared Application Shell (ST-00, UF-05, UI-01..UI-20 orchestration).
 * - Maintains session state and RAM-only csrfToken via ApiClient.
 * - USER shell: Sunlit Fresh Market sage sidebar with Indigo scope switcher (#shell-scope-select),
 *   3 grouped navigation sections, mobile topbar (#mobile-scope-select) + bottom nav & sheet.
 * - ADMIN shell: Dark Slate sidebar on same origin, NO inventory/shopping/scope switcher.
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
  createBadge,
  createSkeletonPlaceholder,
  getInitials
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  getFocusableElements,
  type BannerKind
} from './dom-safe.js';
import { createIcon, type IconName } from './icons.js';
import {
  ROUTES,
  buildRouteHash,
  parseHashParams,
  resolveRouteForSession,
  type RouteId
} from './router.js';
import { mountUi01Register } from './ui-01-register.js';
import { mountUi02Login } from './ui-02-login.js';
import { mountUi03Profile } from './ui-03-profile.js';
import { mountUi04Group } from './ui-04-group.js';
import { mountUi05Lists } from './ui-05-lists.js';
import { mountUi06ListDetail } from './ui-06-list-detail.js';
import { mountUi08Inventory } from './ui-08-inventory.js';
import {
  mountUi09StockChange,
  type StockChangeTab,
  type Ui09UseNeedPrefill
} from './ui-09-stock-change.js';
import { mountUi10Inbox } from './ui-10-inbox.js';
import { disablePushOnThisDevice, registerServiceWorker } from './push-client.js';
import { mountUi11MealPlan } from './ui-11-meal-plan.js';
import { mountUi12Shortage } from './ui-12-shortage.js';
import { mountUi13Recipes } from './ui-13-recipes.js';
import { mountUi14AiSuggest } from './ui-14-ai-suggest.js';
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
      targetRoute: 'ui-17',
      notice: {
        kind: 'warn',
        message: 'Đối tượng không còn tồn tại hoặc ngoài quyền truy cập.'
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
          message: 'Bạn không còn quyền ở phạm vi cũ. Đã dọn dữ liệu và quay về Cá nhân.'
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
        'Không tìm thấy đối tượng hoặc bạn không còn quyền truy cập. Đã quay về màn hình an toàn.'
    }
  };
}

interface SidebarNavItem {
  readonly id: RouteId;
  readonly label: string;
  readonly icon: IconName;
  readonly matches: readonly RouteId[];
}

interface SidebarNavGroup {
  readonly label: string;
  readonly items: readonly SidebarNavItem[];
}

const USER_SIDEBAR_GROUPS: readonly SidebarNavGroup[] = [
  {
    label: 'Đi chợ & Tủ lạnh',
    items: [
      { id: 'ui-05', label: 'Danh sách mua', icon: 'shopping-bag', matches: ['ui-05', 'ui-06'] },
      { id: 'ui-08', label: 'Kho thực phẩm', icon: 'package', matches: ['ui-08', 'ui-09'] },
      { id: 'ui-10', label: 'Thông báo', icon: 'bell', matches: ['ui-10'] }
    ]
  },
  {
    label: 'Bữa ăn & Công thức',
    items: [
      { id: 'ui-11', label: 'Kế hoạch bữa ăn', icon: 'calendar', matches: ['ui-11', 'ui-12'] },
      {
        id: 'ui-13',
        label: 'Công thức & Gợi ý',
        icon: 'book-open',
        matches: ['ui-13', 'ui-14', 'ui-15']
      }
    ]
  },
  {
    label: 'Thống kê & Gia đình',
    items: [
      { id: 'ui-16', label: 'Báo cáo thực phẩm', icon: 'bar-chart', matches: ['ui-16'] },
      { id: 'ui-03', label: 'Hồ sơ & Dị ứng', icon: 'user', matches: ['ui-03'] },
      { id: 'ui-04', label: 'Nhóm gia đình', icon: 'users', matches: ['ui-04'] }
    ]
  }
];

const ADMIN_SIDEBAR_GROUPS: readonly SidebarNavGroup[] = [
  {
    label: 'Quản trị hệ thống',
    items: [
      { id: 'ui-17', label: 'Dữ liệu nền', icon: 'database', matches: ['ui-17'] },
      { id: 'ui-18', label: 'Kiểm duyệt', icon: 'shield-check', matches: ['ui-18'] },
      { id: 'ui-19', label: 'Tài khoản', icon: 'user-cog', matches: ['ui-19'] },
      { id: 'ui-20', label: 'Giám sát', icon: 'activity', matches: ['ui-20'] }
    ]
  }
];

const USER_MOBILE_PRIMARY: readonly SidebarNavItem[] = [
  { id: 'ui-05', label: 'Đi chợ', icon: 'shopping-bag', matches: ['ui-05', 'ui-06'] },
  { id: 'ui-08', label: 'Kho', icon: 'package', matches: ['ui-08', 'ui-09'] },
  { id: 'ui-13', label: 'Món ăn', icon: 'book-open', matches: ['ui-13', 'ui-14', 'ui-15'] },
  { id: 'ui-11', label: 'Thực đơn', icon: 'calendar', matches: ['ui-11', 'ui-12'] }
];

const USER_MOBILE_MORE: readonly SidebarNavItem[] = [
  { id: 'ui-10', label: 'Thông báo', icon: 'bell', matches: ['ui-10'] },
  { id: 'ui-16', label: 'Báo cáo thực phẩm', icon: 'bar-chart', matches: ['ui-16'] },
  { id: 'ui-03', label: 'Hồ sơ & Dị ứng', icon: 'user', matches: ['ui-03'] },
  { id: 'ui-04', label: 'Nhóm gia đình', icon: 'users', matches: ['ui-04'] }
];

const ADMIN_MOBILE_PRIMARY: readonly SidebarNavItem[] = [
  { id: 'ui-17', label: 'Dữ liệu', icon: 'database', matches: ['ui-17'] },
  { id: 'ui-18', label: 'Kiểm duyệt', icon: 'shield-check', matches: ['ui-18'] },
  { id: 'ui-19', label: 'Tài khoản', icon: 'user-cog', matches: ['ui-19'] },
  { id: 'ui-20', label: 'Giám sát', icon: 'activity', matches: ['ui-20'] }
];

function bannerIconForKind(kind: BannerKind): SVGSVGElement {
  switch (kind) {
    case 'error':
      return createIcon('alert-circle', 'md');
    case 'warn':
      return createIcon('alert-triangle', 'md');
    case 'success':
      return createIcon('check-circle', 'md');
    default:
      return createIcon('info', 'md');
  }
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

export class AppShell {
  private session: SessionViewDto | null = null;
  private currentRoute: RouteId = 'ui-02';
  private pendingNotice: ShellNotice | null = null;
  private pendingStockUseNeeds: readonly Ui09UseNeedPrefill[] | null = null;
  private unmountView: (() => void) | null = null;
  private lastRenderedHash: string | null = null;
  private hashListenerBound = false;
  private recoveryInFlight = false;
  private loggingOut = false;
  private scopeSwitching = false;
  private closeMobileSheet: (() => void) | null = null;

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
      const targetRoute = resolveRouteForSession(window.location.hash, session);
      this.navigate(targetRoute);
    } catch (error) {
      this.session = null;
      this.api.clearSecurityState();
      if (error instanceof ApiHttpError && error.status !== 401) {
        this.pendingNotice = { kind: 'error', message: error.message };
      }
      const guestRoute = resolveRouteForSession(window.location.hash, null);
      this.navigate(guestRoute);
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
    this.dismissMobileSheet(false);
    if (this.unmountView) {
      this.unmountView();
      this.unmountView = null;
    }
  }

  private renderBootLoading(): void {
    this.dismissMobileSheet(false);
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

  private dismissMobileSheet(restoreFocus = false): void {
    if (this.closeMobileSheet) {
      const fn = this.closeMobileSheet;
      this.closeMobileSheet = null;
      fn();
      if (restoreFocus) {
        const moreBtn = this.root.querySelector<HTMLElement>('#mobile-more-btn');
        focusElement(moreBtn);
      }
    }
  }

  private navigate(
    route: RouteId,
    params?: Readonly<Record<string, string | undefined>>
  ): void {
    const targetHash = buildRouteHash(route, params);
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    this.renderRoute(route);
  }

  private handleUnauthorized(): void {
    this.clearSensitiveClientState();
    this.pendingNotice = {
      kind: 'warn',
      message: 'Phiên đăng nhập đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.'
    };
    this.navigate('ui-02');
  }

  private async handleUf05AccessRejected(_status: 403 | 404): Promise<void> {
    if (this.recoveryInFlight || !this.session) {
      return;
    }
    this.recoveryInFlight = true;
    try {
      const result = await executeUf05Recovery(this.api, this.session);
      if (shouldRedirectOnUf05(result) && result.outcome === 'SWITCHED_TO_PERSONAL') {
        this.dismissMobileSheet(false);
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
    this.dismissMobileSheet(false);
    if (this.unmountView) {
      this.unmountView();
      this.unmountView = null;
    }
    this.pendingStockUseNeeds = null;
    this.session = null;
    this.api.clearSecurityState();
  }

  private async ensureScopeForTarget(targetScopeId: string): Promise<void> {
    if (!this.session || this.session.currentScopeId === targetScopeId) {
      return;
    }
    try {
      const latest = await this.api.listScopes({ skipGlobalAuthHooks: true });
      const switched = await this.api.switchScope(
        {
          scopeId: targetScopeId,
          expectedVersion: latest.profileVersion
        },
        { skipGlobalAuthHooks: true }
      );
      this.applyScopeSelection(switched);
    } catch {
      // Keep current scope if switch fails; target page will enforce server authorization
    }
  }

  private syncScopeSelectElement(
    select: HTMLSelectElement | null,
    selection: ScopeSelectionDto
  ): void {
    if (!select) {
      return;
    }
    clearChildren(select);
    for (const scope of selection.scopes) {
      const opt = createEl('option', { attrs: { value: scope.scopeId } }, scope.label);
      if (scope.scopeId === selection.currentScopeId) {
        opt.selected = true;
      }
      select.appendChild(opt);
    }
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
    const labelText = matched?.label ?? 'Cá nhân';

    const headerScope = this.root.querySelector<HTMLElement>('header .scope');
    if (headerScope) {
      headerScope.textContent = labelText;
    }

    const sidebarScopeSub = this.root.querySelector<HTMLElement>('[data-shell-scope-label]');
    if (sidebarScopeSub) {
      sidebarScopeSub.textContent = labelText;
    }

    this.syncScopeSelectElement(
      this.root.querySelector<HTMLSelectElement>('#shell-scope-select'),
      selection
    );
    this.syncScopeSelectElement(
      this.root.querySelector<HTMLSelectElement>('#mobile-scope-select'),
      selection
    );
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
        message: 'Đã đổi phạm vi làm việc.'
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
        this.pendingNotice = { kind: 'error', message: error.message };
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
      this.pendingNotice = { kind: 'info', message: 'Bạn đã đăng xuất khỏi hệ thống.' };
      this.navigate('ui-02');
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
      this.navigate('ui-02');
    } finally {
      this.loggingOut = false;
    }
  }

  private buildScopeSelect(
    activeSession: SessionViewDto,
    id: string,
    compact = false
  ): HTMLSelectElement {
    const select = createEl('select', {
      id,
      className: compact ? 'scope-select scope-select--compact' : 'scope-select',
      attrs: { 'aria-label': 'Chọn phạm vi làm việc' }
    });
    for (const s of activeSession.scopes) {
      const opt = createEl('option', { attrs: { value: s.scopeId } }, s.label);
      if (s.scopeId === activeSession.currentScopeId) {
        opt.selected = true;
      }
      select.appendChild(opt);
    }
    select.addEventListener('change', () => {
      void this.handleQuickScopeChange(select.value);
    });
    return select;
  }

  private buildSidebar(activeSession: SessionViewDto, resolved: RouteId): HTMLElement {
    const isAdmin = activeSession.account.role === 'ADMIN';
    const groups = isAdmin ? ADMIN_SIDEBAR_GROUPS : USER_SIDEBAR_GROUPS;
    const currentScope = activeSession.scopes.find(
      (s) => s.scopeId === activeSession.currentScopeId
    );
    const scopeLabel = currentScope?.label ?? 'Cá nhân';

    const nav = createEl(
      'nav',
      {
        className: 'sidebar-nav',
        attrs: { 'aria-label': isAdmin ? 'Điều hướng quản trị' : 'Điều hướng người dùng' }
      },
      ...groups.map((group) =>
        createEl(
          'div',
          { className: 'nav-group' },
          createEl('div', { className: 'nav-group__label' }, group.label),
          ...group.items.map((item) => {
            const isCurrent = item.matches.includes(resolved);
            return createEl(
              'a',
              {
                className: 'nav-item',
                attrs: {
                  href: ROUTES[item.id].hash,
                  'aria-current': isCurrent ? 'page' : undefined
                }
              },
              createEl(
                'span',
                { className: 'nav-item__left' },
                createIcon(item.icon, 'md'),
                item.label
              )
            );
          })
        )
      )
    );

    const scopeBox =
      !isAdmin && activeSession.scopes.length > 0
        ? createEl(
            'div',
            { className: 'sidebar-scope' },
            createEl(
              'label',
              { className: 'sidebar-scope__label', attrs: { for: 'shell-scope-select' } },
              'Không gian đang xem'
            ),
            this.buildScopeSelect(activeSession, 'shell-scope-select', false)
          )
        : null;

    const sidebarTop = createEl(
      'div',
      { className: 'sidebar-top' },
      createEl(
        'div',
        { className: 'sidebar-brand' },
        createEl(
          'div',
          { className: 'sidebar-brand__logo' },
          createIcon(isAdmin ? 'shield-check' : 'brand-leaf', 'lg')
        ),
        createEl(
          'div',
          {},
          createEl('span', { className: 'sidebar-brand__name' }, 'Đi chợ tiện lợi'),
          createEl(
            'span',
            { className: 'sidebar-brand__role' },
            isAdmin ? 'Khu quản trị riêng' : 'Bếp nhà thông minh'
          )
        )
      ),
      scopeBox,
      nav
    );

    const avatarText = isAdmin ? 'QT' : getInitials(activeSession.account.displayName);
    const sidebarFooter = createEl(
      'div',
      { className: 'sidebar-footer' },
      createEl(
        'div',
        { className: 'user-row' },
        createEl(
          'span',
          {
            className: isAdmin ? 'user-avatar user-avatar--admin' : 'user-avatar',
            dataset: { shellUserAvatar: 'true' }
          },
          avatarText
        ),
        createEl(
          'div',
          { className: 'user-meta' },
          createEl(
            'span',
            { className: 'user-meta__name', dataset: { shellUserName: 'true' } },
            activeSession.account.displayName
          ),
          createEl(
            'span',
            {
              className: 'user-meta__sub',
              dataset: isAdmin ? undefined : { shellScopeLabel: 'true' }
            },
            isAdmin ? 'Toàn hệ thống' : scopeLabel
          )
        )
      ),
      createEl(
        'button',
        {
          className: 'logout-btn',
          attrs: { type: 'button' },
          on: { click: () => void this.handleLogout() }
        },
        createIcon('log-out', 'sm'),
        'Đăng xuất'
      )
    );

    return createEl(
      'aside',
      { className: isAdmin ? 'app-sidebar app-sidebar--admin' : 'app-sidebar' },
      sidebarTop,
      sidebarFooter
    );
  }

  private buildMobileTopbar(activeSession: SessionViewDto, resolved: RouteId): HTMLElement {
    const isAdmin = activeSession.account.role === 'ADMIN';
    return createEl(
      'header',
      { className: 'mobile-topbar' },
      createEl(
        'span',
        { className: 'mobile-topbar__brand' },
        createIcon(isAdmin ? 'shield-check' : 'brand-leaf', 'md'),
        createEl('span', { className: 'mobile-topbar__title' }, ROUTES[resolved].title)
      ),
      createEl(
        'div',
        { className: 'mobile-topbar__right' },
        isAdmin
          ? createBadge('Quản trị', 'muted')
          : activeSession.scopes.length > 0
            ? this.buildScopeSelect(activeSession, 'mobile-scope-select', true)
            : createBadge('Cá nhân', 'family')
      )
    );
  }

  private openMobileMoreSheet(triggerEl: HTMLElement): void {
    this.dismissMobileSheet(false);

    const titleId = 'mobile-sheet-title';
    const closeBtn = createEl(
      'button',
      {
        className: 'btn btn--sm',
        attrs: { type: 'button' }
      },
      createIcon('x', 'sm'),
      'Đóng'
    );

    const grid = createEl(
      'div',
      { className: 'mobile-drawer__grid' },
      ...USER_MOBILE_MORE.map((item) =>
        createEl(
          'a',
          {
            className: 'mobile-drawer__item',
            attrs: { href: ROUTES[item.id].hash },
            on: {
              click: () => {
                this.dismissMobileSheet(false);
              }
            }
          },
          createIcon(item.icon, 'md'),
          item.label
        )
      ),
      createEl(
        'button',
        {
          className: 'mobile-drawer__item',
          attrs: { type: 'button' },
          on: {
            click: () => {
              this.dismissMobileSheet(false);
              void this.handleLogout();
            }
          }
        },
        createIcon('log-out', 'md'),
        'Đăng xuất'
      )
    );

    const dialog = createEl(
      'div',
      {
        className: 'sheet-dialog',
        attrs: {
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': titleId
        }
      },
      createEl(
        'div',
        { className: 'drawer-head' },
        createEl('h2', { id: titleId }, 'Mục khác'),
        closeBtn
      ),
      grid
    );

    const backdrop = createEl('div', { className: 'sheet-backdrop' }, dialog);

    const cleanup = (): void => {
      document.removeEventListener('keydown', onKeyDown);
      if (backdrop.parentNode) {
        backdrop.parentNode.removeChild(backdrop);
      }
      triggerEl.setAttribute('aria-expanded', 'false');
    };

    const closeAndRestore = (): void => {
      this.closeMobileSheet = null;
      cleanup();
      focusElement(triggerEl);
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAndRestore();
        return;
      }
      if (event.key === 'Tab') {
        const focusables = getFocusableElements(dialog);
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (first && last) {
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            focusElement(last);
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            focusElement(first);
          }
        }
      }
    };

    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) {
        closeAndRestore();
      }
    });
    closeBtn.addEventListener('click', closeAndRestore);

    this.closeMobileSheet = cleanup;
    triggerEl.setAttribute('aria-expanded', 'true');
    document.addEventListener('keydown', onKeyDown);
    document.body.appendChild(backdrop);
    focusElement(closeBtn);
  }

  private buildMobileBottomNav(activeSession: SessionViewDto, resolved: RouteId): HTMLElement {
    const isAdmin = activeSession.account.role === 'ADMIN';
    const nav = createEl('nav', {
      className: 'mobile-bottom-nav',
      attrs: { 'aria-label': isAdmin ? 'Điều hướng quản trị di động' : 'Điều hướng di động' }
    });

    if (isAdmin) {
      const list = createEl(
        'div',
        { className: 'mobile-bottom-nav__list mobile-bottom-nav__list--admin' },
        ...ADMIN_MOBILE_PRIMARY.map((item) =>
          createEl(
            'a',
            {
              className: 'mobile-nav-btn',
              attrs: {
                href: ROUTES[item.id].hash,
                'aria-current': item.matches.includes(resolved) ? 'page' : undefined
              }
            },
            createIcon(item.icon, 'md'),
            item.label
          )
        )
      );
      nav.appendChild(list);
      return nav;
    }

    const isMoreActive = USER_MOBILE_MORE.some((item) => item.matches.includes(resolved));
    const moreBtn = createEl(
      'button',
      {
        id: 'mobile-more-btn',
        className: 'mobile-nav-btn',
        attrs: {
          type: 'button',
          'aria-expanded': 'false',
          'aria-current': isMoreActive ? 'page' : undefined
        }
      },
      createIcon('menu', 'md'),
      'Thêm'
    );
    moreBtn.addEventListener('click', () => {
      if (this.closeMobileSheet) {
        this.dismissMobileSheet(true);
      } else {
        this.openMobileMoreSheet(moreBtn);
      }
    });

    const list = createEl(
      'div',
      { className: 'mobile-bottom-nav__list' },
      ...USER_MOBILE_PRIMARY.map((item) =>
        createEl(
          'a',
          {
            className: 'mobile-nav-btn',
            attrs: {
              href: ROUTES[item.id].hash,
              'aria-current': item.matches.includes(resolved) ? 'page' : undefined
            }
          },
          createIcon(item.icon, 'md'),
          item.label
        )
      ),
      moreBtn
    );

    nav.appendChild(list);
    return nav;
  }

  private renderRoute(route: RouteId): void {
    this.lastRenderedHash = window.location.hash;
    const resolved = resolveRouteForSession(ROUTES[route].hash, this.session);
    this.currentRoute = resolved;
    document.title = `${ROUTES[resolved].title} · Đi chợ tiện lợi`;

    this.dismissMobileSheet(false);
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
    } else {
      const appMain = createEl('main', { className: 'app-main' });
      if (notice) {
        appMain.appendChild(
          createBanner(notice.kind, notice.message, { icon: bannerIconForKind(notice.kind) })
        );
      }
      appMain.appendChild(viewHost);

      const shellEl = createEl(
        'div',
        { className: 'app-shell' },
        this.buildSidebar(this.session, resolved),
        createEl(
          'div',
          { className: 'app-body' },
          this.buildMobileTopbar(this.session, resolved),
          appMain,
          this.buildMobileBottomNav(this.session, resolved)
        )
      );
      this.root.appendChild(shellEl);
    }

    if (resolved === 'ui-01') {
      this.unmountView = mountUi01Register({
        container: viewHost,
        api: this.api,
        onRegistered: (message) => {
          this.pendingNotice = { kind: 'success', message };
          this.navigate('ui-02');
        },
        onNavigateLogin: () => {
          this.navigate('ui-02');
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
          const landing: RouteId = session.account.role === 'ADMIN' ? 'ui-17' : 'ui-05';
          this.navigate(landing);
        },
        onNavigateRegister: () => {
          this.navigate('ui-01');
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
            const nameEl = this.root.querySelector<HTMLElement>('[data-shell-user-name]');
            if (nameEl) {
              nameEl.textContent = displayName;
            }
            const avatarEl = this.root.querySelector<HTMLElement>('[data-shell-user-avatar]');
            if (avatarEl && this.session.account.role !== 'ADMIN') {
              avatarEl.textContent = getInitials(displayName);
            }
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
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      this.unmountView = mountUi05Lists({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: activeScope?.label ?? 'Cá nhân',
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
        scopeLabel: activeScope?.label ?? 'Cá nhân',
        isGroupScope: activeScope?.type === 'GROUP',
        availableScopes: this.session.scopes,
        listId,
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
                message: 'Đã chuyển phạm vi danh sách và chuyển sang phạm vi đích.'
              };
              this.navigate('ui-06', { listId });
            } catch {
              this.navigate('ui-05');
            }
          })();
        }
      });
      return;
    }

    if (resolved === 'ui-08' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      this.unmountView = mountUi08Inventory({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: activeScope?.label ?? 'Cá nhân',
        initialLotId: params.get('lotId'),
        onOpenStockChange: (lotId, tab) => {
          this.navigate('ui-09', { lotId, tab });
        }
      });
      return;
    }

    if (resolved === 'ui-09' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      const rawTab = params.get('tab');
      const initialTab: StockChangeTab | undefined =
        rawTab === 'USE' || rawTab === 'DISCARD' || rawTab === 'CORRECTION'
          ? rawTab
          : undefined;
      const initialNeeds = this.pendingStockUseNeeds;
      this.pendingStockUseNeeds = null;
      this.unmountView = mountUi09StockChange({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: activeScope?.label ?? 'Cá nhân',
        initialLotId: params.get('lotId'),
        initialFoodId: params.get('foodId'),
        initialQuantity: params.get('quantity'),
        initialStandardUnitId: params.get('standardUnitId'),
        initialNeeds,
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
            message: 'Đang hiển thị thông tin lô hiện tại (thông tin lúc nhắc có thể khác).'
          };
          this.navigate('ui-08', { lotId });
        },
        onOpenListItem: async (targetScopeId, listId) => {
          await this.ensureScopeForTarget(targetScopeId);
          this.navigate('ui-06', { listId });
        },
        onOpenInvitation: () => {
          this.navigate('ui-04');
        }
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
        scopeLabel: activeScope?.label ?? 'Cá nhân',
        initialPlanId: params.get('planId'),
        prefillDish: {
          recipeVersionId: params.get('recipeVersionId'),
          candidateId: params.get('candidateId'),
          title: params.get('title'),
          servings: params.get('servings')
        },
        onOpenShortage: (planId) => {
          this.navigate('ui-12', { planId });
        },
        onOpenRecipes: () => {
          this.navigate('ui-13');
        },
        onOpenSuggestions: () => {
          this.navigate('ui-14');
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
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      this.unmountView = mountUi12Shortage({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: activeScope?.label ?? 'Cá nhân',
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
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      this.unmountView = mountUi13Recipes({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: activeScope?.label ?? 'Cá nhân',
        initialRecipeId: params.get('recipeId'),
        onOpenSuggestions: () => {
          this.navigate('ui-14');
        },
        onOpenCollection: () => {
          this.navigate('ui-15');
        },
        onAddToPlan: (draft) => {
          this.navigate('ui-11', {
            recipeVersionId: draft.recipeVersionId,
            title: draft.title,
            servings: draft.servings
          });
        },
        onOpenStockUse: ({ foodId, quantity, standardUnitId, needs }) => {
          this.pendingStockUseNeeds = needs && needs.length > 0 ? needs : null;
          this.navigate('ui-09', {
            tab: 'USE',
            ...(this.pendingStockUseNeeds ? {} : { foodId, quantity, standardUnitId })
          });
        }
      });
      return;
    }

    if (resolved === 'ui-14' && this.session && this.session.currentScopeId) {
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      this.unmountView = mountUi14AiSuggest({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: activeScope?.label ?? 'Cá nhân',
        isGroupScope: activeScope?.type === 'GROUP',
        currentAccountId: this.session.account.accountId,
        currentDisplayName: this.session.account.displayName,
        onOpenRecipes: () => {
          this.navigate('ui-13');
        },
        onOpenCollection: () => {
          this.navigate('ui-15');
        },
        onOpenProfile: () => {
          this.navigate('ui-03');
        },
        onOpenInventory: () => {
          this.navigate('ui-08');
        },
        onAddCandidateToPlan: (draft) => {
          this.navigate('ui-11', {
            candidateId: draft.candidateId,
            title: draft.title,
            servings: draft.servings
          });
        },
        onOpenStockUse: ({ needs }) => {
          this.pendingStockUseNeeds = needs.length > 0 ? needs : null;
          this.navigate('ui-09', { tab: 'USE' });
        }
      });
      return;
    }

    if (resolved === 'ui-15' && this.session && this.session.currentScopeId) {
      const params = parseHashParams(window.location.hash);
      const activeScope = this.session.scopes.find(
        (s) => s.scopeId === this.session!.currentScopeId
      );
      const rawTab = params.get('tab');
      const initialTab = rawTab === 'POPULAR' ? 'POPULAR' : 'FAVORITE';
      this.unmountView = mountUi15Collection({
        container: viewHost,
        api: this.api,
        scopeId: this.session.currentScopeId,
        scopeLabel: activeScope?.label ?? 'Cá nhân',
        initialTab,
        onOpenRecipes: (recipeId) => {
          this.navigate('ui-13', recipeId ? { recipeId } : undefined);
        },
        onOpenSuggestions: () => {
          this.navigate('ui-14');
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
        scopeLabel: activeScope?.label ?? 'Cá nhân'
      });
      return;
    }

    if (resolved === 'ui-17' && this.session?.account.role === 'ADMIN') {
      this.unmountView = mountUi17CatalogAdmin({
        container: viewHost,
        api: this.api,
        onOpenModeration: () => {
          this.navigate('ui-18');
        }
      });
      return;
    }

    if (resolved === 'ui-18' && this.session?.account.role === 'ADMIN') {
      this.unmountView = mountUi18Moderation({
        container: viewHost,
        api: this.api,
        onOpenCatalog: () => {
          this.navigate('ui-17');
        }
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
        api: this.api,
        onOpenCatalog: () => {
          this.navigate('ui-17');
        },
        onOpenAccounts: () => {
          this.navigate('ui-19');
        }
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
