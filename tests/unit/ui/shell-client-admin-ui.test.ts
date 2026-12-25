import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiStats } from '../../../src/contracts/ai-recipes.js';
import type { CatalogStatus, DietaryRuleKind, FoodRuleAssessment } from '../../../src/contracts/catalog.js';
import type { Page } from '../../../src/contracts/common.js';
import type { RecipeLibrarySummary } from '../../../src/contracts/recipes.js';
import type { RunStats } from '../../../src/contracts/reminders.js';
import {
  ApiClient,
  ApiNetworkError,
  DEFAULT_API_TIMEOUT_MS,
  type AiStatsDto,
  type CatalogPreviewInputDto,
  type DietaryRuleKindDto,
  type FoodRuleAssessmentDto,
  type MonitoringSnapshotDto,
  type PageDto,
  type RecipeLibrarySummaryDto,
  type RunStatsDto
} from '../../../src/presentation/web/client/api-client.js';
import {
  computeTotalPages,
  createPaginationBar
} from '../../../src/presentation/web/client/components.js';
import {
  AppShell,
  shouldHandleHashChange,
  shouldRedirectOnUf05,
  type Uf05RecoveryResult
} from '../../../src/presentation/web/client/shell.js';
import {
  DIETARY_RULE_KIND_OPTIONS,
  FOOD_RULE_ASSESSMENT_OPTIONS,
  buildFlatCatalogPreviewInput,
  mountUi17CatalogAdmin,
  validateDietaryRuleDraft
} from '../../../src/presentation/web/client/ui-17-catalog-admin.js';
import {
  MonitoringPoller,
  formatAiStatsDisplay,
  formatRunStatsDisplay,
  mountUi20Monitoring
} from '../../../src/presentation/web/client/ui-20-monitoring.js';

// ============================================================================
// Minimal typed DOM / Window stub for Node Vitest (zero external deps, 0 `as any`)
// ============================================================================

class FakeTextNode {
  constructor(public textContent: string) {}
}

type FakeChild = FakeElement | FakeTextNode;

class FakeClassList {
  private readonly items = new Set<string>();
  constructor(private readonly owner: FakeElement) {}

  syncFromString(raw: string): void {
    this.items.clear();
    for (const part of raw.split(/\s+/)) {
      if (part) this.items.add(part);
    }
  }

  add(...tokens: string[]): void {
    for (const t of tokens) {
      if (t) this.items.add(t);
    }
    this.owner.syncClassNameFromSet(this.items);
  }

  remove(...tokens: string[]): void {
    for (const t of tokens) {
      this.items.delete(t);
    }
    this.owner.syncClassNameFromSet(this.items);
  }

  contains(token: string): boolean {
    return this.items.has(token);
  }
}

class FakeElement {
  readonly tagName: string;
  id = '';
  private _className = '';
  readonly classList: FakeClassList;
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly children: FakeChild[] = [];
  readonly listeners = new Map<string, Array<(event: Event) => void>>();
  value = '';
  checked = false;
  selected = false;
  disabled = false;
  tabIndex = 0;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.classList = new FakeClassList(this);
  }

  get className(): string {
    return this._className;
  }

  set className(val: string) {
    this._className = val;
    this.classList.syncFromString(val);
  }

  syncClassNameFromSet(set: ReadonlySet<string>): void {
    this._className = Array.from(set).join(' ');
  }

  get firstChild(): FakeChild | null {
    return this.children[0] ?? null;
  }

  get textContent(): string {
    return this.children.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    this.children.length = 0;
    if (val) {
      this.children.push(new FakeTextNode(val));
    }
  }

  appendChild<T extends FakeChild>(child: T): T {
    this.children.push(child);
    return child;
  }

  removeChild<T extends FakeChild>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
    }
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
    if (name === 'class') this.className = value;
    if (name === 'value') this.value = value;
    if (name === 'disabled') this.disabled = true;
    if (name === 'checked') this.checked = true;
    if (name === 'selected') this.selected = true;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(listener);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatch(type: string): void {
    const list = this.listeners.get(type) ?? [];
    const evt = {
      type,
      target: this,
      currentTarget: this,
      preventDefault: () => undefined,
      stopPropagation: () => undefined
    } as unknown as Event;
    for (const fn of [...list]) {
      fn(evt);
    }
  }

  click(): void {
    if (!this.disabled) {
      this.dispatch('click');
    }
  }

  focus(): void {
    // no-op
  }

  findAll(predicate: (el: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (child instanceof FakeElement) {
          if (predicate(child)) out.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    if (selector.startsWith('#')) {
      const id = selector.slice(1);
      return this.findAll((el) => el.id === id);
    }
    if (selector.startsWith('.')) {
      const cls = selector.slice(1);
      return this.findAll((el) => el.classList.contains(cls));
    }
    if (selector.startsWith('[') && selector.endsWith(']')) {
      const attr = selector.slice(1, -1);
      return this.findAll((el) => el.hasAttribute(attr));
    }
    return this.findAll((el) => el.tagName === selector.toUpperCase());
  }
}

interface InstalledFakeDom {
  readonly root: FakeElement;
  readonly setHashAndFire: (nextHash: string) => void;
  readonly fireHashChange: () => void;
  readonly setVisibilityState: (state: 'visible' | 'hidden') => void;
  readonly cleanup: () => void;
}

function installFakeDom(initialHash = ''): InstalledFakeDom {
  const g = globalThis as Record<string, unknown>;
  const prevDocument = g.document;
  const prevWindow = g.window;

  const winListeners = new Map<string, Array<() => void>>();
  const docListeners = new Map<string, Array<() => void>>();
  let currentHash = initialHash;
  let visibilityState: 'visible' | 'hidden' = 'visible';

  const body = new FakeElement('body');
  const root = new FakeElement('div');
  root.id = 'app';
  body.appendChild(root);

  const fireWindowEvent = (type: string): void => {
    for (const fn of [...(winListeners.get(type) ?? [])]) {
      fn();
    }
  };

  const fakeWindow = {
    location: {
      get hash(): string {
        return currentHash;
      },
      set hash(val: string) {
        currentHash = val;
      },
      replace(url: string): void {
        const i = url.indexOf('#');
        currentHash = i >= 0 ? url.slice(i) : '';
      }
    },
    addEventListener(type: string, fn: () => void): void {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, fn: () => void): void {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
  };

  const fakeDocument = {
    title: '',
    readyState: 'complete',
    body,
    activeElement: null,
    get visibilityState(): 'visible' | 'hidden' {
      return visibilityState;
    },
    createElement(tag: string): FakeElement {
      return new FakeElement(tag);
    },
    createElementNS(_ns: string, tag: string): FakeElement {
      return new FakeElement(tag);
    },
    createTextNode(text: string): FakeTextNode {
      return new FakeTextNode(text);
    },
    getElementById(id: string): FakeElement | null {
      return id === 'app' ? root : body.querySelector(`#${id}`);
    },
    addEventListener(type: string, fn: () => void): void {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: () => void): void {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
  };

  g.window = fakeWindow;
  g.document = fakeDocument;

  return {
    root,
    setHashAndFire(nextHash: string): void {
      currentHash = nextHash;
      fireWindowEvent('hashchange');
    },
    fireHashChange(): void {
      fireWindowEvent('hashchange');
    },
    setVisibilityState(state: 'visible' | 'hidden'): void {
      visibilityState = state;
      for (const fn of [...(docListeners.get('visibilitychange') ?? [])]) {
        fn();
      }
    },
    cleanup(): void {
      if (prevDocument === undefined) {
        delete g.document;
      } else {
        g.document = prevDocument;
      }
      if (prevWindow === undefined) {
        delete g.window;
      } else {
        g.window = prevWindow;
      }
    }
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

// ============================================================================
// Tests for Phiên 1 fixes (F3-01, F3-05, F3-02/F2-10, F2-01/F3-04, F2-02/F2-04, F2-03/F3-03)
// ============================================================================

describe('Phiên 1 — F3-01 & F3-05: AppShell navigation dedup & UF-05 recovery', () => {
  let dom: InstalledFakeDom | null = null;

  afterEach(() => {
    dom?.cleanup();
    dom = null;
  });

  it('shouldHandleHashChange ignores matching hash and allows genuine hash changes', () => {
    expect(shouldHandleHashChange('#/login', '#/login')).toBe(false);
    expect(shouldHandleHashChange('#/lists', '#/inventory')).toBe(true);
    expect(shouldHandleHashChange('#/login', null)).toBe(true);
  });

  it('shouldRedirectOnUf05 redirects ONLY on SWITCHED_TO_PERSONAL', () => {
    const adminRes: Uf05RecoveryResult = {
      outcome: 'ADMIN_SAFE_ROUTE',
      targetRoute: 'ui-17',
      notice: { kind: 'warn', message: 'msg' }
    };
    const stillValidRes: Uf05RecoveryResult = {
      outcome: 'SCOPE_STILL_VALID',
      selection: { currentScopeId: 's1', scopes: [], profileVersion: 1 },
      targetRoute: 'ui-05',
      notice: { kind: 'warn', message: 'msg' }
    };
    const switchedRes: Uf05RecoveryResult = {
      outcome: 'SWITCHED_TO_PERSONAL',
      selection: { currentScopeId: 's1', scopes: [], profileVersion: 2 },
      targetRoute: 'ui-03',
      notice: { kind: 'warn', message: 'msg' }
    };

    expect(shouldRedirectOnUf05(adminRes)).toBe(false);
    expect(shouldRedirectOnUf05(stillValidRes)).toBe(false);
    expect(shouldRedirectOnUf05(switchedRes)).toBe(true);
  });

  it('F3-01: AppShell.navigate() + async hashchange does NOT double-mount, double-fetch, or drop pendingNotice', async () => {
    dom = installFakeDom('#/lists');
    let shoppingListFetches = 0;

    const api = new ApiClient({
      fetchImpl: async (url) => {
        if (url === '/api/v1/auth/session') {
          return jsonResponse({
            account: {
              accountId: 'acc-1',
              displayName: 'Minh Anh',
              role: 'USER',
              status: 'ACTIVE'
            },
            expiresAt: '2026-11-30T23:59:59.000Z',
            csrfToken: 'csrf-1',
            currentScopeId: 'scope-personal',
            scopes: [{ scopeId: 'scope-personal', type: 'PERSONAL', label: 'Cá nhân' }]
          });
        }
        if (url.startsWith('/api/v1/scopes/scope-personal/shopping-lists')) {
          shoppingListFetches += 1;
          return jsonResponse({
            items: [],
            page: 1,
            pageSize: 50,
            total: 0,
            capturedAt: '2026-11-30T04:00:00.000Z'
          });
        }
        if (url.startsWith('/api/v1/catalog/options')) {
          return jsonResponse({
            items: [],
            page: 1,
            pageSize: 100,
            total: 0,
            capturedAt: '2026-11-30T04:00:00.000Z'
          });
        }
        if (url === '/api/v1/me/scopes') {
          return jsonResponse({
            code: 'UNAUTHENTICATED',
            message: 'Phiên đã hết hạn.'
          }, 401);
        }
        return jsonResponse({ code: 'NOT_FOUND', message: 'Không tìm thấy.' }, 404);
      }
    });

    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    await flushMicrotasks();

    // Simulate the browser's async hashchange right after start()'s navigate('ui-05')
    dom.fireHashChange();
    await flushMicrotasks();

    // Must fetch shopping lists only ONCE (not doubled by hashchange)
    expect(shoppingListFetches).toBe(1);

    // Trigger 401 -> sets pendingNotice and navigates to #/login
    await expect(api.listScopes()).rejects.toThrow();
    // Simulate async hashchange fired by browser after window.location.hash = '#/login'
    dom.fireHashChange();
    await flushMicrotasks();

    // Pending notice banner must survive the async hashchange!
    expect(dom.root.textContent).toContain('Phiên đăng nhập đã hết hạn');
    shell.dispose();
  });

  it('F3-05: Admin 403/404 local error keeps Admin on UI-19 instead of redirecting to UI-17', async () => {
    dom = installFakeDom('#/admin/accounts');

    const api = new ApiClient({
      fetchImpl: async (url) => {
        if (url === '/api/v1/auth/session') {
          return jsonResponse({
            account: {
              accountId: 'admin-1',
              displayName: 'Quản trị',
              role: 'ADMIN',
              status: 'ACTIVE'
            },
            expiresAt: '2026-11-30T23:59:59.000Z',
            csrfToken: 'csrf-admin',
            currentScopeId: null,
            scopes: []
          });
        }
        if (url.startsWith('/api/v1/admin/accounts?')) {
          return jsonResponse({
            items: [
              {
                accountId: 'admin-1',
                displayName: 'Quản trị',
                username: 'admin',
                email: 'admin@dichotienloi.local',
                role: 'ADMIN',
                status: 'ACTIVE',
                version: 1,
                profileVersion: 1
              }
            ],
            page: 1,
            pageSize: 20,
            total: 1,
            capturedAt: '2026-11-30T04:00:00.000Z'
          });
        }
        if (url === '/api/v1/admin/accounts/admin-1') {
          return jsonResponse({
            accountId: 'admin-1',
            displayName: 'Quản trị',
            username: 'admin',
            email: 'admin@dichotienloi.local',
            role: 'ADMIN',
            status: 'ACTIVE',
            version: 1,
            profileVersion: 1,
            activeSessionCount: 1
          });
        }
        if (url === '/api/v1/admin/accounts/admin-1/lock') {
          return jsonResponse(
            { code: 'FORBIDDEN', message: 'Không thể tự khóa tài khoản quản trị.' },
            403
          );
        }
        return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
      }
    });

    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    await flushMicrotasks();

    expect(window.location.hash).toBe('#/admin/accounts');

    // Admin triggers a local 403 action
    await expect(
      api.lockAdminAccount('admin-1', { expectedVersion: 1, reason: 'Thử khóa' })
    ).rejects.toThrow('Không thể tự khóa tài khoản quản trị.');
    await flushMicrotasks();

    // Must remain on UI-19 (#/admin/accounts), NOT kicked to #/admin/catalog
    expect(window.location.hash).toBe('#/admin/accounts');
    expect(dom.root.textContent).toContain('Danh sách tài khoản');
    shell.dispose();
  });

  it('F3-05: USER losing GROUP scope triggers SWITCHED_TO_PERSONAL and preserves UF-05 notice', async () => {
    dom = installFakeDom('#/lists');
    let switchedScopeCalled = false;

    const api = new ApiClient({
      fetchImpl: async (url, init) => {
        if (url === '/api/v1/auth/session') {
          return jsonResponse({
            account: {
              accountId: 'acc-2',
              displayName: 'Quốc Bảo',
              role: 'USER',
              status: 'ACTIVE'
            },
            expiresAt: '2026-11-30T23:59:59.000Z',
            csrfToken: 'csrf-2',
            currentScopeId: 'scope-group-removed',
            scopes: [
              { scopeId: 'scope-personal', type: 'PERSONAL', label: 'Cá nhân' },
              { scopeId: 'scope-group-removed', type: 'GROUP', label: 'Nhóm cũ' }
            ]
          });
        }
        if (url.startsWith('/api/v1/scopes/scope-group-removed/')) {
          return jsonResponse({ code: 'NOT_FOUND', message: 'Không tìm thấy phạm vi.' }, 404);
        }
        if (url === '/api/v1/me/scopes') {
          return jsonResponse({
            currentScopeId: 'scope-personal',
            scopes: [{ scopeId: 'scope-personal', type: 'PERSONAL', label: 'Cá nhân' }],
            profileVersion: 3
          });
        }
        if (url === '/api/v1/me/current-scope' && init?.method === 'PUT') {
          switchedScopeCalled = true;
          return jsonResponse({
            currentScopeId: 'scope-personal',
            scopes: [{ scopeId: 'scope-personal', type: 'PERSONAL', label: 'Cá nhân' }],
            profileVersion: 4
          });
        }
        if (url === '/api/v1/me/profile') {
          return jsonResponse({
            accountId: 'acc-2',
            displayName: 'Quốc Bảo',
            constraints: [],
            constraintsConfirmedAt: null,
            version: 4,
            grants: []
          });
        }
        if (url === '/api/v1/me/profile/grants') {
          return jsonResponse({ items: [], profileVersion: 4 });
        }
        if (url.startsWith('/api/v1/catalog/options')) {
          return jsonResponse({
            items: [],
            page: 1,
            pageSize: 100,
            total: 0,
            capturedAt: '2026-11-30T04:00:00.000Z'
          });
        }
        return jsonResponse({ code: 'NOT_FOUND', message: 'Not found' }, 404);
      }
    });

    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    await flushMicrotasks();

    // Trigger async hashchange after UF-05 navigates to #/profile
    dom.fireHashChange();
    await flushMicrotasks();

    expect(switchedScopeCalled).toBe(true);
    expect(window.location.hash).toBe('#/profile');
    expect(dom.root.textContent).toContain('Bạn không còn trong nhóm cũ');
    shell.dispose();
  });
});

describe('Phiên 1 — F3-05, F3-02, F2-10, F2-02: ApiClient timeout, flat C03 & DTO contract lock', () => {
  it('gợi ý món chờ theo aiSuggestTimeoutMs của máy chủ, các lệnh khác giữ mức mặc định', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal('__DCTL_CLIENT_CONFIG__', { aiSuggestTimeoutMs: 35_000 });
    try {
      const client = new ApiClient({ fetchImpl: async () => jsonResponse({}) });
      await client.suggestRecipes('s1', {} as Parameters<ApiClient['suggestRecipes']>[1]);
      expect(timeoutSpy).toHaveBeenLastCalledWith(35_000);

      await client.listScopes();
      expect(timeoutSpy).toHaveBeenLastCalledWith(DEFAULT_API_TIMEOUT_MS);

      vi.stubGlobal('__DCTL_CLIENT_CONFIG__', undefined);
      await client.suggestRecipes('s1', {} as Parameters<ApiClient['suggestRecipes']>[1]);
      expect(timeoutSpy).toHaveBeenLastCalledWith(20_000);
    } finally {
      vi.unstubAllGlobals();
      timeoutSpy.mockRestore();
    }
  });

  it('attaches default AbortSignal.timeout and maps timeout aborts to ApiNetworkError', async () => {
    expect(DEFAULT_API_TIMEOUT_MS).toBe(20_000);

    let capturedSignal: AbortSignal | null | undefined;
    const client = new ApiClient({
      timeoutMs: 1500,
      fetchImpl: async (_url, init) => {
        capturedSignal = init?.signal;
        return jsonResponse({
          currentScopeId: 's1',
          scopes: [],
          profileVersion: 1
        });
      }
    });

    await client.listScopes();
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal).toBeInstanceOf(AbortSignal);

    const timeoutClient = new ApiClient({
      timeoutMs: 10,
      fetchImpl: async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }
    });

    await expect(timeoutClient.listScopes()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ApiNetworkError && err.message.includes('Hết thời gian chờ')
    );
  });

  it('F2-02: C03 previewAdminCatalogChange sends FLAT body without { payload } wrapper', async () => {
    let sentBody: unknown;
    const client = new ApiClient({
      fetchImpl: async (url, init) => {
        expect(url).toBe('/api/v1/admin/catalog/category/preview');
        expect(init?.method).toBe('POST');
        sentBody = JSON.parse(String(init?.body));
        return jsonResponse({
          referenceCount: 2,
          newRevision: false,
          canDelete: false,
          warnings: []
        });
      }
    });

    const input: CatalogPreviewInputDto = {
      targetId: 'cat-1',
      expectedVersion: 3,
      code: 'VEG',
      name: 'Rau củ',
      storageGuide: 'Ngăn mát'
    };
    await client.previewAdminCatalogChange('category', input);

    expect(sentBody).toEqual({
      targetId: 'cat-1',
      expectedVersion: 3,
      code: 'VEG',
      name: 'Rau củ',
      storageGuide: 'Ngăn mát'
    });
    expect(sentBody).not.toHaveProperty('payload');
  });

  it('F3-02 & F2-10: DTO aliases match src/contracts types exactly (no totalPages/totalItems)', () => {
    // Compile-time type parity assertions (if contracts drift, tsc fails immediately)
    const page: PageDto<string> = {
      items: ['a'],
      page: 1,
      pageSize: 20,
      total: 1,
      capturedAt: '2026-11-30T00:00:00.000Z'
    };
    const exactPage: Page<string> = page;
    expect(exactPage.total).toBe(1);
    expect('totalPages' in page).toBe(false);
    expect('totalItems' in page).toBe(false);

    const ruleKind: DietaryRuleKind = 'ALLERGEN' satisfies DietaryRuleKindDto;
    const assessment: FoodRuleAssessment = 'CONTAINS' satisfies FoodRuleAssessmentDto;
    const status: CatalogStatus = 'ACTIVE';
    const summary: RecipeLibrarySummary = {
      recipeId: 'r-1',
      title: 'Trứng chiên',
      currentRevisionId: 'rv-1',
      revisionNo: 1,
      status,
      version: 1
    } satisfies RecipeLibrarySummaryDto;
    const ai: AiStats = {
      status: 'EMPTY',
      requests: 0,
      fallbackRequests: 0,
      rate: null,
      lastCollectedAt: null
    } satisfies AiStatsDto;
    const run: RunStats = {
      status: 'MISSING',
      lastCollectedAt: null,
      runs: null,
      pendingTaskCount: null
    } satisfies RunStatsDto;

    expect(ruleKind).toBe('ALLERGEN');
    expect(assessment).toBe('CONTAINS');
    expect(summary.currentRevisionId).toBe('rv-1');
    expect(ai.status).toBe('EMPTY');
    expect(run.status).toBe('MISSING');
  });

  it('F3-02: transpiled api-client.ts has ZERO runtime imports from contracts/ (even without dist/)', () => {
    const srcPath = path.resolve(process.cwd(), 'src/presentation/web/client/api-client.ts');
    const source = fs.readFileSync(srcPath, 'utf8');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ES2022,
        target: ts.ScriptTarget.ES2022,
        verbatimModuleSyntax: true
      }
    });
    expect(transpiled.outputText.length).toBeGreaterThan(0);
    expect(transpiled.outputText).not.toMatch(/from\s+['"][^'"]*contracts\//);
  });
});

describe('Phiên 1 — F2-03 & F3-03: computeTotalPages & createPaginationBar', () => {
  let dom: InstalledFakeDom | null = null;

  afterEach(() => {
    dom?.cleanup();
    dom = null;
  });

  it('computes totalPages accurately across boundary values without NaN', () => {
    expect(computeTotalPages(0, 20)).toBe(1);
    expect(computeTotalPages(1, 20)).toBe(1);
    expect(computeTotalPages(20, 20)).toBe(1);
    expect(computeTotalPages(21, 20)).toBe(2);
    expect(computeTotalPages(40, 20)).toBe(2);
    expect(computeTotalPages(41, 20)).toBe(3);
    expect(computeTotalPages(-5, 20)).toBe(1);
    expect(computeTotalPages(Number.NaN, 20)).toBe(1);
    expect(computeTotalPages(10, 0)).toBe(10);
  });

  it('returns null on single-page datasets and renders working Prev/Next buttons on multi-page datasets', () => {
    dom = installFakeDom();

    expect(
      createPaginationBar({
        page: 1,
        pageSize: 20,
        total: 15,
        onPageChange: () => undefined
      })
    ).toBeNull();

    const visited: number[] = [];
    const bar1 = createPaginationBar({
      page: 1,
      pageSize: 20,
      total: 45,
      onPageChange: (next) => visited.push(next)
    }) as unknown as FakeElement | null;

    expect(bar1).not.toBeNull();
    expect(bar1?.textContent).toContain('Trang 1 / 3 (45 mục)');
    expect(bar1?.textContent).not.toContain('NaN');

    const buttons1 = bar1!.querySelectorAll('button');
    expect(buttons1).toHaveLength(2);
    expect(buttons1[0]?.disabled).toBe(true);
    expect(buttons1[1]?.disabled).toBe(false);

    buttons1[1]?.click();
    expect(visited).toEqual([2]);

    const barLast = createPaginationBar({
      page: 3,
      pageSize: 20,
      total: 45,
      onPageChange: (next) => visited.push(next)
    }) as unknown as FakeElement | null;

    const buttonsLast = barLast!.querySelectorAll('button');
    expect(buttonsLast[0]?.disabled).toBe(false);
    expect(buttonsLast[1]?.disabled).toBe(true);
    buttonsLast[0]?.click();
    expect(visited).toEqual([2, 2]);
  });
});

describe('Phiên 1 — F2-02 & F2-04: UI-17 catalog admin enums, allergen links & flat preview', () => {
  let dom: InstalledFakeDom | null = null;

  afterEach(() => {
    dom?.cleanup();
    dom = null;
  });

  it('exposes exact backend enums for DietaryRuleKind and FoodRuleAssessment', () => {
    expect(DIETARY_RULE_KIND_OPTIONS.map((o) => o.value)).toEqual(['ALLERGEN', 'DIET', 'TASTE']);
    expect(FOOD_RULE_ASSESSMENT_OPTIONS.map((o) => o.value)).toEqual([
      'CONTAINS',
      'COMPATIBLE',
      'INCOMPATIBLE'
    ]);
  });

  it('validates dietary rule allergenFoodId / allergenCategoryId mutual exclusivity', () => {
    expect(
      validateDietaryRuleDraft({
        code: 'PEANUT',
        name: 'Dị ứng đậu phộng',
        ruleKind: 'ALLERGEN',
        allergenFoodId: 'food-uuid',
        allergenCategoryId: ''
      })
    ).toEqual({});

    expect(
      validateDietaryRuleDraft({
        code: 'PEANUT',
        name: 'Dị ứng đậu phộng',
        ruleKind: 'ALLERGEN',
        allergenFoodId: 'food-uuid',
        allergenCategoryId: 'cat-uuid'
      })
    ).toHaveProperty('allergenCategoryId');

    expect(
      validateDietaryRuleDraft({
        code: 'VEGAN',
        name: 'Ăn chay',
        ruleKind: 'DIET',
        allergenFoodId: 'food-uuid',
        allergenCategoryId: ''
      })
    ).toHaveProperty('allergenFoodId');
  });

  it('buildFlatCatalogPreviewInput omits wrapper and includes targetId/expectedVersion only on edit', () => {
    const createPreview = buildFlatCatalogPreviewInput(
      { code: 'SPICE', name: 'Gia vị', storageGuide: null },
      null
    );
    expect(createPreview).toEqual({ code: 'SPICE', name: 'Gia vị', storageGuide: null });
    expect('payload' in createPreview).toBe(false);

    const editPreview = buildFlatCatalogPreviewInput(
      { code: 'SPICE', name: 'Gia vị khô', storageGuide: 'Khô ráo' },
      { ref: { type: 'CATEGORY', id: 'cat-1' }, version: 4 }
    );
    expect(editPreview).toEqual({
      code: 'SPICE',
      name: 'Gia vị khô',
      storageGuide: 'Khô ráo',
      targetId: 'cat-1',
      expectedVersion: 4
    });
    expect('payload' in editPreview).toBe(false);
  });

  it('mounts UI-17 without rendering "NaN" pagination on single-page results and renders Trang 1 / 2 when total > 20', async () => {
    dom = installFakeDom();
    const api = new ApiClient({
      fetchImpl: async (url) => {
        if (url.startsWith('/api/v1/admin/catalog/food')) {
          return jsonResponse({
            items: [
              {
                ref: { type: 'FOOD', id: 'f-1' },
                code: 'TOMATO',
                name: 'Cà chua',
                categoryId: 'c-1',
                storageGuide: null,
                safetyReviewed: true,
                ruleAssessments: [],
                status: 'ACTIVE',
                version: 1,
                referenceCount: 0
              }
            ],
            page: 1,
            pageSize: 20,
            total: 25,
            capturedAt: '2026-11-30T04:00:00.000Z'
          });
        }
        return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0, capturedAt: '2026-11-30T04:00:00.000Z' });
      }
    });

    const unmount = mountUi17CatalogAdmin({
      container: dom.root as unknown as HTMLElement,
      api
    });
    await flushMicrotasks();

    expect(dom.root.textContent).toContain('Trang 1 / 2 (25 mục)');
    expect(dom.root.textContent).not.toContain('NaN');
    unmount();
  });
});

describe('Phiên 1 — F2-01 & F3-04: UI-20 O01 AiStats/RunStats formatting & MonitoringPoller', () => {
  let dom: InstalledFakeDom | null = null;

  afterEach(() => {
    dom?.cleanup();
    dom = null;
  });

  it('formats AiStats accurately for AVAILABLE, EMPTY, and MISSING without undefined/NaN', () => {
    const avail = formatAiStatsDisplay({
      status: 'AVAILABLE',
      requests: 10,
      fallbackRequests: 2,
      rate: '0.2',
      lastCollectedAt: '2026-11-30T04:00:00.000Z'
    });
    expect(avail.kpiValue).toBe('10');
    expect(avail.chartDisplayValue).toBe('8/10 trực tiếp');
    expect(avail.kpiHint).toContain('Fallback 2 (20.00%)');
    expect(avail.kpiHint).not.toContain('undefined');
    expect(avail.kpiHint).not.toContain('NaN');

    const empty = formatAiStatsDisplay({
      status: 'EMPTY',
      requests: 0,
      fallbackRequests: 0,
      rate: null,
      lastCollectedAt: null
    });
    expect(empty.kpiValue).toBe('—');
    expect(empty.chartStatus).toBe('EMPTY');
    expect(empty.statusLabel).toBe('Chưa có mẫu');

    const missing = formatAiStatsDisplay({
      status: 'MISSING',
      requests: null,
      fallbackRequests: null,
      rate: null,
      lastCollectedAt: '2026-11-29T01:00:00.000Z'
    });
    expect(missing.kpiValue).toBe('—');
    expect(missing.chartStatus).toBe('MISSING');
    expect(missing.statusLabel).toContain('Thiếu nguồn');
    expect(missing.statusLabel).toContain('2026-11-29T01:00:00.000Z');
  });

  it('formats RunStats accurately for AVAILABLE, EMPTY, and MISSING without undefined/NaN', () => {
    const avail = formatRunStatsDisplay({
      status: 'AVAILABLE',
      lastCollectedAt: '2026-11-30T01:00:00.000Z',
      pendingTaskCount: 1,
      runs: {
        items: [
          {
            runId: 'r1',
            triggerType: 'SCHEDULED',
            businessDate: '2026-11-30',
            status: 'SUCCEEDED',
            startedAt: '2026-11-30T01:00:00.000Z',
            finishedAt: '2026-11-30T01:00:02.000Z',
            scannedCount: 5,
            notifiedCount: 1,
            failedCount: 0,
            correlationId: 'c1'
          },
          {
            runId: 'r2',
            triggerType: 'RETRY',
            businessDate: '2026-11-30',
            status: 'PARTIAL',
            startedAt: '2026-11-30T01:05:00.000Z',
            finishedAt: '2026-11-30T01:05:02.000Z',
            scannedCount: 2,
            notifiedCount: 1,
            failedCount: 1,
            correlationId: 'c2'
          }
        ],
        page: 1,
        pageSize: 20,
        total: 2,
        capturedAt: '2026-11-30T01:06:00.000Z'
      }
    });
    expect(avail.kpiValue).toBe('2');
    expect(avail.chartStatus).toBe('PARTIAL');
    expect(avail.chartDisplayValue).toBe('1/2 hoàn tất');
    expect(avail.kpiHint).toContain('Hoàn tất 1 · Một phần 1 · Lỗi 0 · Hàng đợi 1');
    expect(avail.kpiHint).not.toContain('undefined');
    expect(avail.kpiHint).not.toContain('NaN');

    const empty = formatRunStatsDisplay({
      status: 'EMPTY',
      lastCollectedAt: null,
      runs: {
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
        capturedAt: '2026-11-30T01:06:00.000Z'
      },
      pendingTaskCount: 0
    });
    expect(empty.kpiValue).toBe('—');
    expect(empty.chartStatus).toBe('EMPTY');

    const missing = formatRunStatsDisplay({
      status: 'MISSING',
      lastCollectedAt: '2026-11-28T01:00:00.000Z',
      runs: null,
      pendingTaskCount: null
    });
    expect(missing.kpiValue).toBe('—');
    expect(missing.chartStatus).toBe('MISSING');
    expect(missing.statusLabel).toContain('Thiếu nguồn');
  });

  it('F3-04: MonitoringPoller pauses when hidden and prevents overlapping ticks', async () => {
    let visible = true;
    let tickCount = 0;
    let releaseFirst!: () => void;

    const poller = new MonitoringPoller({
      intervalMs: 60_000,
      isVisible: () => visible,
      onTick: async () => {
        tickCount += 1;
        if (tickCount === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
      }
    });

    poller.start();

    // First tick stays in-flight
    const firstPromise = poller.tick();
    expect(poller.isInFlight()).toBe(true);

    // Second concurrent tick must be skipped while first is in-flight
    const overlapped = await poller.tick();
    expect(overlapped).toBe(false);
    expect(tickCount).toBe(1);

    releaseFirst();
    expect(await firstPromise).toBe(true);
    expect(poller.isInFlight()).toBe(false);

    // Hidden tab must skip tick
    visible = false;
    expect(await poller.tick()).toBe(false);
    expect(tickCount).toBe(1);

    // Visible again -> resumes ticking
    visible = true;
    expect(await poller.tick()).toBe(true);
    expect(tickCount).toBe(2);

    poller.stop();
    expect(await poller.tick()).toBe(false);
  });

  it('mounts UI-20 on real O01 snapshot shape with zero undefined/NaN and paginates alerts', async () => {
    dom = installFakeDom();
    const snapshot: MonitoringSnapshotDto = {
      generatedAt: '2026-11-30T04:00:00.000Z',
      metrics: [
        {
          code: 'API_P95',
          value: '12.50',
          unit: 'ms',
          status: 'AVAILABLE',
          lastCollectedAt: '2026-11-30T04:00:00.000Z',
          source: 'OPERATION_SAMPLE'
        }
      ],
      ai: {
        status: 'AVAILABLE',
        requests: 5,
        fallbackRequests: 1,
        rate: '0.2000',
        lastCollectedAt: '2026-11-30T03:55:00.000Z'
      },
      reminder: {
        status: 'EMPTY',
        lastCollectedAt: null,
        runs: {
          items: [],
          page: 1,
          pageSize: 20,
          total: 0,
          capturedAt: '2026-11-30T04:00:00.000Z'
        },
        pendingTaskCount: 0
      },
      alerts: {
        items: [
          {
            alertId: 'al-1',
            subsystem: 'reminder',
            severity: 'WARNING',
            summary: 'Thử lại nhắc hạn chậm',
            status: 'OPEN',
            version: 1,
            occurredAt: '2026-11-30T03:50:00.000Z'
          }
        ],
        page: 1,
        pageSize: 20,
        total: 25,
        capturedAt: '2026-11-30T04:00:00.000Z'
      }
    };

    const api = new ApiClient({
      fetchImpl: async () => jsonResponse(snapshot)
    });

    const unmount = mountUi20Monitoring({
      container: dom.root as unknown as HTMLElement,
      api,
      pollIntervalMs: 60_000
    });
    await flushMicrotasks();

    const text = dom.root.textContent;
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('NaN');
    expect(text).toContain('4/5 trực tiếp');
    expect(text).toContain('Chưa có lượt chạy nhắc hạn trong kỳ');
    expect(text).toContain('Trang 1 / 2 (25 mục)');
    unmount();
  });

  it('UI-20 preserves typed O03 alert note & evidence across visibilitychange auto-poll', async () => {
    dom = installFakeDom();
    const snapshot: MonitoringSnapshotDto = {
      generatedAt: '2026-11-30T04:00:00.000Z',
      metrics: [],
      ai: { status: 'EMPTY', requests: 0, fallbackRequests: 0, rate: null, lastCollectedAt: null },
      reminder: { status: 'EMPTY', lastCollectedAt: null, runs: null, pendingTaskCount: 0 },
      alerts: {
        items: [
          {
            alertId: 'al-9',
            subsystem: 'reminder',
            severity: 'WARNING',
            summary: 'Cảnh báo mẫu',
            status: 'OPEN',
            version: 1,
            occurredAt: '2026-11-30T03:50:00.000Z'
          }
        ],
        page: 1,
        pageSize: 20,
        total: 1,
        capturedAt: '2026-11-30T04:00:00.000Z'
      }
    };

    const api = new ApiClient({
      fetchImpl: async (url) => {
        if (url.includes('/admin/monitoring/alerts/al-9')) {
          return jsonResponse({
            alert: snapshot.alerts!.items[0],
            affected: { runId: null, lotCount: null, retryStatus: null },
            actions: []
          });
        }
        return jsonResponse(snapshot);
      }
    });

    const unmount = mountUi20Monitoring({
      container: dom.root as unknown as HTMLElement,
      api,
      pollIntervalMs: 60_000
    });
    await flushMicrotasks();

    // T08 (v4): cảnh báo là dòng bảng; bấm nút tiêu đề của dòng mở chi tiết (không còn nút "Mở cảnh báo");
    // tiêu đề dựng từ phần hệ thống + mức (AC-12), câu tóm tắt gốc nằm trong "Chi tiết kỹ thuật".
    const openBtn = dom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Sự cố nhắc hạn')
    )[0];
    openBtn!.click();
    await flushMicrotasks();

    const noteEl = dom.root.querySelector('#ui20-action-note');
    expect(noteEl).not.toBeNull();
    noteEl!.value = 'Đang kiểm tra log reminder';
    noteEl!.dispatch('input');

    // Simulate switching away and returning to tab -> triggers visibilitychange auto-poll
    dom.setVisibilityState('hidden');
    dom.setVisibilityState('visible');
    await flushMicrotasks();

    expect(dom.root.querySelector('#ui20-action-note')?.value).toBe('Đang kiểm tra log reminder');
    unmount();
  });
});
