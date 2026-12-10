import type { NextFunction, Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClient,
  ApiHttpError,
  type CatalogOptionDto,
  type CatalogRecordDetailDto,
  type LotViewDto,
  type MealPlanViewDto,
  type PageDto,
  type RecipeSummaryDto,
  type RecipeViewDto,
  type ReportViewDto,
  type RequirementsViewDto,
  type ShortagePreviewDto,
  type SuggestionViewDto
} from '../../../src/presentation/web/client/api-client.js';
import {
  findConversionIdForStandardUnit,
  resolveFoodLabel,
  resolveUnitLabel
} from '../../../src/presentation/web/client/components.js';
import {
  mountUi09StockChange,
  type Ui09UseNeedPrefill
} from '../../../src/presentation/web/client/ui-09-stock-change.js';
import { mountUi11MealPlan } from '../../../src/presentation/web/client/ui-11-meal-plan.js';
import { mountUi12Shortage } from '../../../src/presentation/web/client/ui-12-shortage.js';
import { mountUi13Recipes } from '../../../src/presentation/web/client/ui-13-recipes.js';
import { mountUi14AiSuggest } from '../../../src/presentation/web/client/ui-14-ai-suggest.js';
import { mountUi16Report } from '../../../src/presentation/web/client/ui-16-report.js';
import {
  mountUi17CatalogAdmin,
  validateConversionDraft
} from '../../../src/presentation/web/client/ui-17-catalog-admin.js';
import {
  formatGroupImpactLine,
  mountUi19AdminAccounts
} from '../../../src/presentation/web/client/ui-19-admin-accounts.js';
import { errorHandler } from '../../../src/presentation/web/middleware/error-handler.js';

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
    if (
      this.tagName === 'SELECT' &&
      child instanceof FakeElement &&
      child.tagName === 'OPTION' &&
      child.selected
    ) {
      this.value = child.value;
    }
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
    return this.findAll((el) => el.tagName === selector.toUpperCase());
  }
}

interface InstalledFakeDom {
  readonly root: FakeElement;
  readonly body: FakeElement;
  readonly cleanup: () => void;
}

function installFakeDom(): InstalledFakeDom {
  const g = globalThis as Record<string, unknown>;
  const prevDocument = g.document;
  const prevWindow = g.window;

  const body = new FakeElement('body');
  const root = new FakeElement('div');
  root.id = 'app';
  body.appendChild(root);

  const fakeWindow = {
    location: { hash: '' },
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  };

  const fakeDocument = {
    title: '',
    readyState: 'complete',
    body,
    activeElement: null,
    visibilityState: 'visible',
    createElement(tag: string): FakeElement {
      return new FakeElement(tag);
    },
    createElementNS(_ns: string, tag: string): FakeElement {
      return new FakeElement(tag);
    },
    createTextNode(text: string): FakeTextNode {
      return new FakeTextNode(text);
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  };

  g.document = fakeDocument;
  g.window = fakeWindow;

  return {
    root,
    body,
    cleanup: () => {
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
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve();
  }
}

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const UNIT_G_ID = '20000000-0000-4000-8000-000000000001';
const UNIT_QUA_ID = '20000000-0000-4000-8000-000000000005';
const CONV_QUA_ID = '30000000-0000-4000-8000-000000000005';
const CONV_G_ID = '30000000-0000-4000-8000-000000000001';
const FOOD_TOMATO_ID = '40000000-0000-4000-8000-000000000001';
const FOOD_EGG_ID = '40000000-0000-4000-8000-000000000002';
const CAT_VEG_ID = '10000000-0000-4000-8000-000000000001';
const RULE_ALLERGY_ID = '50000000-0000-4000-8000-000000000001';

const SAMPLE_FOODS: readonly CatalogOptionDto[] = [
  { id: FOOD_TOMATO_ID, label: 'Cà chua chín', categoryId: CAT_VEG_ID },
  { id: FOOD_EGG_ID, label: 'Trứng gà', categoryId: CAT_VEG_ID }
];

// Intentionally place `quả` FIRST so index 0 is NOT `g` (proves F1-03 matches standardUnitId!)
const SAMPLE_CONVERSIONS: readonly CatalogOptionDto[] = [
  {
    id: CONV_QUA_ID,
    label: 'Quả (qua)',
    fromUnitId: UNIT_QUA_ID,
    standardUnitId: UNIT_QUA_ID,
    dimensionCode: 'COUNT_PIECE'
  },
  {
    id: CONV_G_ID,
    label: 'Gram (g)',
    fromUnitId: UNIT_G_ID,
    standardUnitId: UNIT_G_ID,
    dimensionCode: 'MASS'
  }
];

function pageOf<T>(items: readonly T[]): PageDto<T> {
  return {
    items: [...items],
    page: 1,
    pageSize: 100,
    total: items.length,
    capturedAt: '2026-11-30T08:00:00Z'
  };
}

let activeDom: InstalledFakeDom | null = null;
let activeUnmount: (() => void) | null = null;

afterEach(() => {
  activeUnmount?.();
  activeUnmount = null;
  activeDom?.cleanup();
  activeDom = null;
  vi.restoreAllMocks();
});

// ============================================================================
// Shared catalog label helpers
// ============================================================================

describe('Shared catalog label & conversion resolution helpers', () => {
  it('resolves food labels, unit labels, and matching conversionId without exposing raw UUIDs', () => {
    expect(resolveFoodLabel(FOOD_TOMATO_ID, SAMPLE_FOODS)).toBe('Cà chua chín');
    expect(resolveFoodLabel(null, SAMPLE_FOODS, 'Mắm ruốc nhà làm')).toBe('Mắm ruốc nhà làm');
    expect(resolveUnitLabel(UNIT_G_ID, SAMPLE_CONVERSIONS)).toBe('Gram (g)');
    expect(resolveUnitLabel('99999999-9999-4999-8999-999999999999', SAMPLE_CONVERSIONS)).not.toMatch(
      UUID_REGEX
    );
    expect(findConversionIdForStandardUnit(UNIT_G_ID, SAMPLE_CONVERSIONS)).toBe(CONV_G_ID);
    expect(findConversionIdForStandardUnit(UNIT_QUA_ID, SAMPLE_CONVERSIONS)).toBe(CONV_QUA_ID);

    // Must NOT silently pick a non-identity multiplier (kg -> g) when identity g -> g is missing
    const nonIdentityOnly: readonly CatalogOptionDto[] = [
      SAMPLE_CONVERSIONS[0]!,
      {
        id: 'conv-kg-to-g',
        label: 'Kilogram (kg) -> Gram (g)',
        fromUnitId: 'unit-kg',
        standardUnitId: UNIT_G_ID,
        dimensionCode: 'MASS'
      }
    ];
    expect(findConversionIdForStandardUnit(UNIT_G_ID, nonIdentityOnly)).toBe(CONV_QUA_ID);
  });
});

// ============================================================================
// F1-01 & F1-02: UI-11 Meal Plan multi-dish picker, prefill append & D6 labels
// ============================================================================

describe('F1-01 & F1-02: UI-11 inline picker, prefill append, and D6 food/unit columns', () => {
  it('adds >= 2 dishes via inline "+ Thêm món từ thư viện" picker and submits both to createMealPlan', async () => {
    activeDom = installFakeDom();
    const createdPayloads: unknown[] = [];

    const sampleRecipes: readonly RecipeSummaryDto[] = [
      {
        recipeId: 'rec-1',
        recipeVersionId: 'rv-1',
        title: 'Trứng chiên cà chua',
        baseServings: '2',
        status: 'ACTIVE',
        sourceKind: 'CURATED',
        coverageRatio: '1',
        canCookNow: true,
        ingredients: []
      },
      {
        recipeId: 'rec-2',
        recipeVersionId: 'rv-2',
        title: 'Canh rau cải thịt bằm',
        baseServings: '3',
        status: 'ACTIVE',
        sourceKind: 'CURATED',
        coverageRatio: '0.8',
        canCookNow: false,
        ingredients: []
      }
    ];

    const stubApi = {
      listMealPlans: async () => pageOf([]),
      lookupActiveOptions: async (q: { kind: string }) =>
        q.kind === 'FOOD' ? pageOf(SAMPLE_FOODS) : pageOf(SAMPLE_CONVERSIONS),
      searchRecipes: async () => ({
        items: sampleRecipes,
        page: 1,
        pageSize: 20,
        total: sampleRecipes.length,
        capturedAt: '2026-11-30T08:00:00Z',
        inventoryCheckStatus: 'COMPLETED' as const,
        inventoryVersion: 1,
        warnings: []
      }),
      createMealPlan: async (_scopeId: string, body: unknown): Promise<MealPlanViewDto> => {
        createdPayloads.push(body);
        return {
          planId: 'plan-new',
          scopeId: 'scope-1',
          planType: 'DAY',
          startDate: '2026-11-30',
          endDate: '2026-11-30',
          status: 'DRAFT',
          isHidden: false,
          version: 1,
          slots: []
        };
      },
      getMealPlan: async (): Promise<MealPlanViewDto> => ({
        planId: 'plan-new',
        scopeId: 'scope-1',
        planType: 'DAY',
        startDate: '2026-11-30',
        endDate: '2026-11-30',
        status: 'DRAFT',
        isHidden: false,
        version: 1,
        slots: []
      })
    } as unknown as ApiClient;

    activeUnmount = mountUi11MealPlan({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Gia đình A',
      onOpenShortage: () => undefined,
      onOpenRecipes: () => undefined,
      onOpenSuggestions: () => undefined
    });
    await flushMicrotasks();

    const toggleBtn = activeDom.root.querySelector('#ui11-toggle-picker-btn');
    expect(toggleBtn).not.toBeNull();
    toggleBtn!.click();
    await flushMicrotasks();

    const addButtons = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.trim() === 'Thêm'
    );
    expect(addButtons.length).toBe(2);
    addButtons[0]!.click();
    addButtons[1]!.click();

    const dishCards = activeDom.root.querySelectorAll('.meal-dish-card');
    expect(dishCards.length).toBe(2);

    const saveBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Lưu bản nháp')
    )[0];
    expect(saveBtn).toBeDefined();
    saveBtn!.click();
    await flushMicrotasks();

    expect(createdPayloads.length).toBe(1);
    const sent = createdPayloads[0] as {
      startDate: string;
      endDate: string;
      slots: Array<{ mealDate: string; dishes: unknown[] }>;
    };
    const totalDishesSent = sent.slots.reduce((sum, s) => sum + s.dishes.length, 0);
    expect(totalDishesSent).toBe(2);
  });

  it('UI-11 syncs dish mealDate when changing startDate so POST/PUT stays within [startDate, endDate]', async () => {
    activeDom = installFakeDom();
    const createdPayloads: Array<{
      startDate: string;
      endDate: string;
      slots: Array<{ mealDate: string; dishes: unknown[] }>;
    }> = [];

    const stubApi = {
      listMealPlans: async () => pageOf([]),
      lookupActiveOptions: async (q: { kind: string }) =>
        q.kind === 'FOOD' ? pageOf(SAMPLE_FOODS) : pageOf(SAMPLE_CONVERSIONS),
      createMealPlan: async (
        _scopeId: string,
        body: { startDate: string; endDate: string; slots: Array<{ mealDate: string; dishes: unknown[] }> }
      ): Promise<MealPlanViewDto> => {
        createdPayloads.push(body);
        return {
          planId: 'plan-tomorrow',
          scopeId: 'scope-1',
          planType: 'DAY',
          startDate: body.startDate,
          endDate: body.endDate,
          status: 'DRAFT',
          isHidden: false,
          version: 1,
          slots: []
        };
      },
      getMealPlan: async (): Promise<MealPlanViewDto> => ({
        planId: 'plan-tomorrow',
        scopeId: 'scope-1',
        planType: 'DAY',
        startDate: '2026-12-05',
        endDate: '2026-12-05',
        status: 'DRAFT',
        isHidden: false,
        version: 1,
        slots: []
      })
    } as unknown as ApiClient;

    activeUnmount = mountUi11MealPlan({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Gia đình A',
      prefillDish: {
        recipeVersionId: 'rv-1',
        title: 'Trứng chiên cà chua',
        servings: '2'
      },
      onOpenShortage: () => undefined,
      onOpenRecipes: () => undefined,
      onOpenSuggestions: () => undefined
    });
    await flushMicrotasks();

    const startInput = activeDom.root.querySelector('#ui11-start-date');
    expect(startInput).not.toBeNull();
    startInput!.value = '2026-12-05';
    startInput!.dispatch('change');

    const saveBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Lưu bản nháp')
    )[0];
    saveBtn!.click();
    await flushMicrotasks();

    expect(createdPayloads.length).toBe(1);
    expect(createdPayloads[0]!.startDate).toBe('2026-12-05');
    expect(createdPayloads[0]!.endDate).toBe('2026-12-05');
    expect(createdPayloads[0]!.slots[0]!.mealDate).toBe('2026-12-05');
  });

  it('appends prefillDish when opening an existing plan and renders Food + Unit in D6 requirements table', async () => {
    activeDom = installFakeDom();

    const existingPlan: MealPlanViewDto = {
      planId: 'plan-1',
      scopeId: 'scope-1',
      planType: 'DAY',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      status: 'DRAFT',
      isHidden: false,
      version: 2,
      slots: [
        {
          mealDate: '2026-11-30',
          mealType: 'LUNCH',
          dishes: [
            {
              dishId: 'dish-1',
              title: 'Canh chua cá lóc',
              recipeVersionId: 'rv-existing',
              candidateId: null,
              servings: '2',
              usableForNew: true
            }
          ]
        }
      ]
    };

    const reqs: RequirementsViewDto = {
      planId: 'plan-1',
      planVersion: 2,
      inventoryVersion: 5,
      asOf: '2026-11-30T08:00:00Z',
      businessDate: '2026-11-30',
      lines: [
        {
          foodId: FOOD_TOMATO_ID,
          needDate: '2026-11-30',
          standardUnitId: UNIT_G_ID,
          requiredQuantity: '300',
          allocatedQuantity: '100',
          missingQuantity: '200',
          proposedPurchaseQuantity: '200'
        }
      ],
      warnings: []
    };

    const stubApi = {
      listMealPlans: async () =>
        pageOf([
          {
            planId: 'plan-1',
            scopeId: 'scope-1',
            planType: 'DAY',
            startDate: '2026-11-30',
            endDate: '2026-11-30',
            status: 'DRAFT',
            version: 2
          }
        ]),
      getMealPlan: async () => existingPlan,
      getPlanRequirements: async () => reqs,
      lookupActiveOptions: async (q: { kind: string }) =>
        q.kind === 'FOOD' ? pageOf(SAMPLE_FOODS) : pageOf(SAMPLE_CONVERSIONS)
    } as unknown as ApiClient;

    activeUnmount = mountUi11MealPlan({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Gia đình A',
      prefillDish: {
        recipeVersionId: 'rv-new',
        title: 'Trứng chiên cà chua',
        servings: '2'
      },
      onOpenShortage: () => undefined,
      onOpenRecipes: () => undefined,
      onOpenSuggestions: () => undefined
    });
    await flushMicrotasks();

    // Click "Mở" on existing plan -> must APPEND prefillDish (total 2 dishes)
    const openBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.trim() === 'Mở'
    )[0];
    expect(openBtn).toBeDefined();
    openBtn!.click();
    await flushMicrotasks();

    const dishCards = activeDom.root.querySelectorAll('.meal-dish-card');
    expect(dishCards.length).toBe(2);
    expect(activeDom.root.textContent).toContain('Canh chua cá lóc');
    expect(activeDom.root.textContent).toContain('Trứng chiên cà chua');

    // Click "Xem nhu cầu (D6)" -> must display food name & unit label, zero UUIDs
    const reqBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Xem nhu cầu (D6)')
    )[0];
    reqBtn!.click();
    await flushMicrotasks();

    expect(activeDom.root.textContent).toContain('Cà chua chín');
    expect(activeDom.root.textContent).toContain('Gram (g)');
    expect(activeDom.root.textContent).not.toMatch(UUID_REGEX);
  });
});

// ============================================================================
// F1-02: UI-12 Shortage tables display Food Name + Unit
// ============================================================================

describe('F1-02: UI-12 Shortage tables display Food Name + Unit', () => {
  it('renders Thực phẩm and Đơn vị columns in both E1 comparison and changes tables', async () => {
    activeDom = installFakeDom();
    const preview: ShortagePreviewDto = {
      planId: 'plan-1',
      target: { mode: 'NEW', newList: { name: 'Đi chợ', periodType: 'DAY', startDate: '2026-11-30', endDate: '2026-11-30' } },
      lines: [
        {
          foodId: FOOD_TOMATO_ID,
          needDate: '2026-11-30',
          standardUnitId: UNIT_G_ID,
          requiredQuantity: '375',
          allocatedQuantity: '0',
          missingQuantity: '375',
          proposedPurchaseQuantity: '375'
        }
      ],
      changes: [
        {
          action: 'CREATE',
          listId: null,
          itemId: null,
          foodId: FOOD_TOMATO_ID,
          needDate: '2026-11-30',
          standardUnitId: UNIT_G_ID,
          before: null,
          after: '375'
        }
      ],
      warnings: [],
      snapshot: {
        planVersion: 1,
        inventoryVersion: 3,
        businessDate: '2026-11-30',
        targetListVersion: null,
        sourceListVersions: []
      },
      previewFingerprint: 'fp-abc'
    };

    const stubApi = {
      listShoppingLists: async () => pageOf([]),
      lookupActiveOptions: async (q: { kind: string }) =>
        q.kind === 'FOOD' ? pageOf(SAMPLE_FOODS) : pageOf(SAMPLE_CONVERSIONS),
      previewMissingGeneration: async () => preview
    } as unknown as ApiClient;

    activeUnmount = mountUi12Shortage({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Gia đình A',
      planId: 'plan-1',
      onBackToPlan: () => undefined,
      onOpenList: () => undefined
    });
    await flushMicrotasks();

    const text = activeDom.root.textContent;
    expect(text).toContain('Thực phẩm');
    expect(text).toContain('Đơn vị');
    expect(text).toContain('Cà chua chín');
    expect(text).toContain('Gram (g)');
    expect(text).not.toMatch(UUID_REGEX);
  });
});

// ============================================================================
// F1-03: UI-13 & UI-14 -> UI-09 multi-ingredient handoff + matching conversionId
// ============================================================================

describe('F1-03: UI-13/UI-14 -> UI-09 full ingredient list & matching standardUnitId', () => {
  it('UI-13 passes all ingredients with standardUnitId to onOpenStockUse', async () => {
    activeDom = installFakeDom();
    const received: Array<{ needs?: readonly Ui09UseNeedPrefill[] }> = [];

    const detail: RecipeViewDto = {
      recipeId: 'rec-1',
      recipeVersionId: 'rv-1',
      title: 'Trứng chiên cà chua',
      baseServings: '2',
      servings: '2',
      status: 'ACTIVE',
      sourceKind: 'CURATED',
      coverageRatio: '1',
      canCookNow: true,
      cookDate: '2026-11-30',
      steps: ['Đánh trứng', 'Xào cà chua'],
      inventoryCheckStatus: 'COMPLETED',
      inventoryVersion: 1,
      capturedAt: '2026-11-30T08:00:00Z',
      warnings: [],
      ingredients: [
        {
          foodId: FOOD_TOMATO_ID,
          standardUnitId: UNIT_G_ID,
          foodName: 'Cà chua chín',
          unitLabel: 'g',
          requiredQuantity: '150',
          availableQuantity: '350',
          missingQuantity: '0',
          availability: 'ENOUGH'
        },
        {
          foodId: FOOD_EGG_ID,
          standardUnitId: UNIT_QUA_ID,
          foodName: 'Trứng gà',
          unitLabel: 'quả',
          requiredQuantity: '3',
          availableQuantity: '6',
          missingQuantity: '0',
          availability: 'ENOUGH'
        }
      ]
    };

    const stubApi = {
      lookupActiveOptions: async () => pageOf(SAMPLE_FOODS),
      searchRecipes: async () => ({
        items: [detail],
        page: 1,
        pageSize: 20,
        total: 1,
        capturedAt: '2026-11-30T08:00:00Z',
        inventoryCheckStatus: 'COMPLETED' as const,
        inventoryVersion: 1,
        warnings: []
      }),
      getRecipe: async () => detail,
      listRecipeCollection: async () => pageOf([])
    } as unknown as ApiClient;

    activeUnmount = mountUi13Recipes({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Gia đình A',
      initialRecipeId: 'rec-1',
      onOpenSuggestions: () => undefined,
      onOpenCollection: () => undefined,
      onAddToPlan: () => undefined,
      onOpenStockUse: (params) => {
        received.push(params);
      }
    });
    await flushMicrotasks();

    const cookedBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Đã nấu')
    )[0];
    expect(cookedBtn).toBeDefined();
    cookedBtn!.click();
    await flushMicrotasks();

    expect(received.length).toBe(1);
    expect(received[0]!.needs).toEqual([
      { foodId: FOOD_TOMATO_ID, quantity: '150', standardUnitId: UNIT_G_ID },
      { foodId: FOOD_EGG_ID, quantity: '3', standardUnitId: UNIT_QUA_ID }
    ]);
  });

  it('UI-14 renders "Đã nấu · Ghi đã dùng…" on candidate cards and passes all ingredients', async () => {
    activeDom = installFakeDom();
    const received: Array<{ needs: readonly Ui09UseNeedPrefill[] }> = [];

    const suggestion: SuggestionViewDto = {
      requestId: 'req-1',
      resultCode: 'OK',
      sourceKind: 'AI',
      usedFallback: false,
      cookDate: '2026-11-30',
      inventoryVersion: 2,
      capturedAt: '2026-11-30T08:00:00Z',
      warnings: [],
      candidates: [
        {
          candidateId: 'cand-1',
          title: 'Trứng xào cà chua',
          baseServings: '2',
          servings: '2',
          sourceKind: 'AI',
          checkedAt: '2026-11-30T08:00:00Z',
          reason: 'Ưu tiên cà chua sắp hết hạn',
          steps: ['Xào cà chua', 'Cho trứng vào'],
          ingredients: [
            {
              foodId: FOOD_TOMATO_ID,
              standardUnitId: UNIT_G_ID,
              foodName: 'Cà chua chín',
              unitLabel: 'g',
              requiredQuantity: '150',
              availableQuantity: '350',
              missingQuantity: '0',
              availability: 'ENOUGH'
            },
            {
              foodId: FOOD_EGG_ID,
              standardUnitId: UNIT_QUA_ID,
              foodName: 'Trứng gà',
              unitLabel: 'quả',
              requiredQuantity: '2',
              availableQuantity: '6',
              missingQuantity: '0',
              availability: 'ENOUGH'
            }
          ]
        }
      ]
    };

    const stubApi = {
      lookupActiveOptions: async () => pageOf([]),
      listGroupMembers: async () => pageOf([]),
      suggestRecipes: async () => suggestion
    } as unknown as ApiClient;

    activeUnmount = mountUi14AiSuggest({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Cá nhân',
      isGroupScope: false,
      currentAccountId: 'acc-1',
      currentDisplayName: 'Minh Anh',
      onOpenRecipes: () => undefined,
      onOpenCollection: () => undefined,
      onOpenProfile: () => undefined,
      onOpenInventory: () => undefined,
      onAddCandidateToPlan: () => undefined,
      onOpenStockUse: (params) => {
        received.push(params);
      }
    });
    await flushMicrotasks();

    const submitForm = activeDom.root.querySelector('form');
    expect(submitForm).not.toBeNull();
    submitForm!.dispatch('submit');
    await flushMicrotasks();

    const cookedBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Đã nấu · Ghi đã dùng')
    )[0];
    expect(cookedBtn).toBeDefined();
    cookedBtn!.click();

    expect(received.length).toBe(1);
    expect(received[0]!.needs).toEqual([
      { foodId: FOOD_TOMATO_ID, quantity: '150', standardUnitId: UNIT_G_ID },
      { foodId: FOOD_EGG_ID, quantity: '2', standardUnitId: UNIT_QUA_ID }
    ]);
  });

  it('UI-09 matches conversionId by standardUnitId (not conversions[0]) and sends all needs[] to previewUse', async () => {
    activeDom = installFakeDom();
    const previewPayloads: Array<{ needs: ReadonlyArray<{ foodId: string; quantity: string; conversionId: string }> }> = [];

    const stubApi = {
      lookupActiveOptions: async (q: { kind: string }) =>
        q.kind === 'FOOD' ? pageOf(SAMPLE_FOODS) : pageOf(SAMPLE_CONVERSIONS),
      listLots: async () => pageOf([]),
      previewUse: async (
        _scopeId: string,
        body: { needs: ReadonlyArray<{ foodId: string; quantity: string; conversionId: string }> }
      ) => {
        previewPayloads.push(body);
        return {
          inventoryVersion: 3,
          businessDate: '2026-11-30',
          allocations: [],
          shortages: [],
          lots: []
        };
      }
    } as unknown as ApiClient;

    activeUnmount = mountUi09StockChange({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Gia đình A',
      initialTab: 'USE',
      initialNeeds: [
        { foodId: FOOD_TOMATO_ID, quantity: '150', standardUnitId: UNIT_G_ID },
        { foodId: FOOD_EGG_ID, quantity: '3', standardUnitId: UNIT_QUA_ID }
      ],
      onBackToInventory: () => undefined
    });
    await flushMicrotasks();

    const form = activeDom.root.querySelector('form');
    expect(form).not.toBeNull();
    form!.dispatch('submit');
    await flushMicrotasks();

    expect(previewPayloads.length).toBe(1);
    expect(previewPayloads[0]!.needs).toEqual([
      { foodId: FOOD_TOMATO_ID, quantity: '150', conversionId: CONV_G_ID },
      { foodId: FOOD_EGG_ID, quantity: '3', conversionId: CONV_QUA_ID }
    ]);
  });

  it('UI-09 clears stale FEFO proposal when removing a row and keeps 409 error banner on reload', async () => {
    activeDom = installFakeDom();
    let previewCalls = 0;

    const stubApi = {
      lookupActiveOptions: async (q: { kind: string }) =>
        q.kind === 'FOOD' ? pageOf(SAMPLE_FOODS) : pageOf(SAMPLE_CONVERSIONS),
      listLots: async () => pageOf([]),
      previewUse: async () => {
        previewCalls += 1;
        return {
          inventoryVersion: previewCalls,
          businessDate: '2026-11-30',
          allocations: [
            { lotId: 'lot-11111111-1111-4111-8111-111111111111', expectedLotVersion: 1, quantity: '150' }
          ],
          shortages: [],
          lots: [
            {
              lotId: 'lot-11111111-1111-4111-8111-111111111111',
              foodId: FOOD_TOMATO_ID,
              enteredName: 'Cà chua chín',
              categoryId: CAT_VEG_ID,
              quantity: '300',
              conversionId: CONV_G_ID,
              unitId: UNIT_G_ID,
              standardUnitId: UNIT_G_ID,
              standardQuantity: '300',
              expiryDate: '2026-12-02',
              storageLocation: 'Ngăn mát',
              state: 'VALID' as const,
              lastChangeType: 'MANUAL_IN' as const,
              createdAt: '2026-11-29T08:00:00Z',
              version: 1
            }
          ]
        };
      },
      confirmUse: async () => {
        throw new ApiHttpError(409, {
          code: 'VERSION_CONFLICT',
          message: 'Kho đã thay đổi ở phiên khác.'
        });
      }
    } as unknown as ApiClient;

    activeUnmount = mountUi09StockChange({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Gia đình A',
      initialTab: 'USE',
      initialNeeds: [
        { foodId: FOOD_TOMATO_ID, quantity: '150', standardUnitId: UNIT_G_ID },
        { foodId: FOOD_EGG_ID, quantity: '3', standardUnitId: UNIT_QUA_ID }
      ],
      onBackToInventory: () => undefined
    });
    await flushMicrotasks();

    // 1. Run preview -> shows proposal
    activeDom.root.querySelector('form')!.dispatch('submit');
    await flushMicrotasks();
    expect(activeDom.root.textContent).toContain('Lô đề xuất dùng (hết hạn sớm trước)');

    // 2. Remove row 2 -> stale proposal MUST be cleared immediately
    const removeBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Gỡ')
    )[1];
    removeBtn!.click();
    expect(activeDom.root.textContent).not.toContain('Lô đề xuất dùng (hết hạn sớm trước)');

    // 3. Preview again and trigger 409 on confirmUse -> banner MUST survive preview reload
    activeDom.root.querySelector('form')!.dispatch('submit');
    await flushMicrotasks();
    const confirmBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Xác nhận sử dụng (I07)')
    )[0];
    confirmBtn!.click();
    await flushMicrotasks();

    expect(previewCalls).toBe(3);
    expect(activeDom.root.textContent).toContain('Kho đã thay đổi ở phiên khác.');
  });
});

// ============================================================================
// F1-04: UI-16 Report resolves unit labels & overdue food names (0 raw UUIDs)
// ============================================================================

describe('F1-04: UI-16 Report eliminates raw 36-char UUIDs', () => {
  it('renders unit labels on charts/tables and food names on overdue table (including free-text lots)', async () => {
    activeDom = installFakeDom();
    const lotStdId = 'd6000000-0000-4000-8000-000000000005';
    const lotFreeId = 'd6000000-0000-4000-8000-000000000099';

    const report: ReportViewDto = {
      scopeId: 'scope-1',
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      asOf: '2026-11-30',
      hasPeriodData: true,
      purchases: [
        {
          periodStart: '2026-11-01',
          foodId: FOOD_TOMATO_ID,
          categoryId: CAT_VEG_ID,
          name: 'Cà chua chín',
          unitId: UNIT_G_ID,
          standardUnitId: UNIT_G_ID,
          quantity: '500'
        }
      ],
      used: [
        {
          periodStart: '2026-11-01',
          foodId: FOOD_TOMATO_ID,
          categoryId: CAT_VEG_ID,
          name: 'Cà chua chín',
          unitId: UNIT_G_ID,
          standardUnitId: UNIT_G_ID,
          quantity: '300'
        }
      ],
      expiredDiscard: [],
      otherMovements: [],
      overdueStillInStock: [
        {
          lotId: lotStdId,
          foodId: FOOD_TOMATO_ID,
          categoryId: CAT_VEG_ID,
          expiryDate: '2026-11-28',
          unitId: UNIT_G_ID,
          standardUnitId: UNIT_G_ID,
          remainingQuantity: '200'
        },
        {
          lotId: lotFreeId,
          foodId: null,
          categoryId: CAT_VEG_ID,
          expiryDate: '2026-11-27',
          unitId: UNIT_G_ID,
          standardUnitId: UNIT_G_ID,
          remainingQuantity: '150'
        }
      ],
      warnings: []
    };

    const expiredLots: readonly LotViewDto[] = [
      {
        lotId: lotFreeId,
        foodId: null,
        enteredName: 'Mắm ruốc Huế nhà làm',
        categoryId: CAT_VEG_ID,
        quantity: '150',
        conversionId: CONV_G_ID,
        unitId: UNIT_G_ID,
        standardUnitId: UNIT_G_ID,
        standardQuantity: '150',
        expiryDate: '2026-11-27',
        storageLocation: 'Ngăn mát',
        state: 'EXPIRED',
        lastChangeType: 'MANUAL_IN',
        createdAt: '2026-11-20T08:00:00Z',
        version: 1
      }
    ];

    const stubApi = {
      lookupActiveOptions: async (q: { kind: string }) => {
        if (q.kind === 'FOOD') return pageOf(SAMPLE_FOODS);
        if (q.kind === 'CONVERSION') return pageOf(SAMPLE_CONVERSIONS);
        return pageOf([]);
      },
      listLots: async () => pageOf(expiredLots),
      getFoodReport: async () => report
    } as unknown as ApiClient;

    activeUnmount = mountUi16Report({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi,
      scopeId: 'scope-1',
      scopeLabel: 'Gia đình A'
    });
    await flushMicrotasks();

    const text = activeDom.root.textContent;
    expect(text).toContain('Biểu đồ theo kỳ (Đơn vị: Gram (g))');
    expect(text).toContain('Cà chua chín');
    expect(text).toContain('Mắm ruốc Huế nhà làm');
    expect(text).not.toMatch(UUID_REGEX);
  });
});

// ============================================================================
// F1-05: UI-17 <select> dropdowns & UI-19 A29 successor display name
// ============================================================================

describe('F1-05: UI-17 catalog <select> fields and UI-19 successor display name', () => {
  it('UI-17 uses <select> controls populated from admin catalog APIs for food, conversion, dietary-rule, and recipe', async () => {
    activeDom = installFakeDom();
    const catRec: CatalogRecordDetailDto = {
      ref: { type: 'CATEGORY', id: CAT_VEG_ID },
      code: 'VEG',
      name: 'Rau củ',
      status: 'ACTIVE',
      version: 1,
      referenceCount: 0,
      storageGuide: null
    };
    const unitRec: CatalogRecordDetailDto = {
      ref: { type: 'UNIT', id: UNIT_G_ID },
      code: 'g',
      name: 'Gram',
      status: 'ACTIVE',
      version: 1,
      referenceCount: 0,
      dimensionCode: 'MASS'
    };
    const foodRec: CatalogRecordDetailDto = {
      ref: { type: 'FOOD', id: FOOD_TOMATO_ID },
      code: 'TOMATO',
      name: 'Cà chua chín',
      status: 'ACTIVE',
      version: 1,
      referenceCount: 0,
      categoryId: CAT_VEG_ID,
      storageGuide: null,
      safetyReviewed: true,
      ruleAssessments: []
    };
    const convRec: CatalogRecordDetailDto = {
      ref: { type: 'CONVERSION', id: CONV_G_ID },
      code: 'g_to_g',
      name: 'Gram -> Gram',
      status: 'ACTIVE',
      version: 1,
      referenceCount: 0,
      fromUnitId: UNIT_G_ID,
      toUnitId: UNIT_G_ID,
      factor: '1',
      revisionNo: 1
    };
    const ruleRec: CatalogRecordDetailDto = {
      ref: { type: 'DIETARY_RULE', id: RULE_ALLERGY_ID },
      code: 'ALLERGY_TOMATO',
      name: 'Dị ứng cà chua',
      status: 'ACTIVE',
      version: 1,
      referenceCount: 0,
      ruleKind: 'ALLERGEN',
      allergenFoodId: FOOD_TOMATO_ID,
      allergenCategoryId: null,
      evaluatorKey: 'ALLERGEN_FOOD'
    };

    const stubApi = {
      listAdminCatalog: async (slug: string) => {
        if (slug === 'category') return pageOf([catRec]);
        if (slug === 'unit') return pageOf([unitRec]);
        if (slug === 'food') return pageOf([foodRec]);
        if (slug === 'conversion') return pageOf([convRec]);
        if (slug === 'dietary-rule') return pageOf([ruleRec]);
        return pageOf([]);
      },
      listAdminRecipes: async () => pageOf([])
    } as unknown as ApiClient;

    activeUnmount = mountUi17CatalogAdmin({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi
    });
    await flushMicrotasks();

    // Open "Thêm mới" on Food tab -> #ui17-cat-category-id must be a <select> with Rau củ
    const addBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Thêm mới')
    )[0];
    addBtn!.click();
    const catSelect = activeDom.root.querySelector('#ui17-cat-category-id');
    expect(catSelect).not.toBeNull();
    expect(catSelect!.tagName).toBe('SELECT');
    expect(catSelect!.textContent).toContain('Rau củ (VEG)');

    // Switch to Library tab and click "Thêm công thức thư viện" -> ingredients use <select> not CSV textarea
    const libTab = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Thư viện công thức')
    )[0];
    libTab!.click();
    await flushMicrotasks();

    const addRecBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Thêm công thức thư viện')
    )[0];
    addRecBtn!.click();
    const ingFoodSelect = activeDom.root.querySelector('#ui17-rec-ing-food-0');
    const ingConvSelect = activeDom.root.querySelector('#ui17-rec-ing-conv-0');
    expect(ingFoodSelect?.tagName).toBe('SELECT');
    expect(ingConvSelect?.tagName).toBe('SELECT');
    expect(ingFoodSelect?.textContent).toContain('Cà chua chín');
    expect(ingConvSelect?.textContent).toContain('Gram -> Gram');
  });

  it('UI-17 repopulates <select> after delayed loadReferenceOptions, preserves form inputs across C03 preview, and allows identity conversion factor=1', async () => {
    // Identity conversion for COUNT_* units (factor=1) must be allowed; factor!=1 rejected
    expect(
      validateConversionDraft({ fromUnitId: UNIT_QUA_ID, toUnitId: UNIT_QUA_ID, factor: '1' })
    ).toEqual({});
    expect(
      validateConversionDraft({ fromUnitId: UNIT_QUA_ID, toUnitId: UNIT_QUA_ID, factor: '2' })
    ).toHaveProperty('factor');

    activeDom = installFakeDom();
    const catRec: CatalogRecordDetailDto = {
      ref: { type: 'CATEGORY', id: CAT_VEG_ID },
      code: 'VEG',
      name: 'Rau củ',
      status: 'ACTIVE',
      version: 1,
      referenceCount: 0,
      storageGuide: null
    };

    let resolveCats!: (p: PageDto<CatalogRecordDetailDto>) => void;
    const delayedCats = new Promise<PageDto<CatalogRecordDetailDto>>((resolve) => {
      resolveCats = resolve;
    });
    const createdPayloads: unknown[] = [];

    const stubApi = {
      listAdminCatalog: async (slug: string) => {
        if (slug === 'category') return delayedCats;
        return pageOf([]);
      },
      previewAdminCatalogChange: async () => ({
        referenceCount: 0,
        newRevision: false,
        canDelete: true,
        warnings: ['Xem trước hợp lệ']
      }),
      createAdminCatalogRecord: async (_slug: string, payload: unknown) => {
        createdPayloads.push(payload);
        return {
          ref: { type: 'FOOD' as const, id: FOOD_TOMATO_ID },
          code: 'DRAGONFRUIT',
          name: 'Thanh long',
          categoryId: CAT_VEG_ID,
          storageGuide: null,
          safetyReviewed: true,
          ruleAssessments: [],
          status: 'ACTIVE' as const,
          version: 1,
          referenceCount: 0
        };
      }
    } as unknown as ApiClient;

    activeUnmount = mountUi17CatalogAdmin({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi
    });
    // loadList(1) resolves BEFORE loadReferenceOptions() finishes
    await flushMicrotasks();
    expect(activeDom.root.querySelector('#ui17-cat-category-id')?.textContent).not.toContain('Rau củ (VEG)');

    // Now delayed reference options arrive -> open <select> MUST repopulate automatically
    resolveCats(pageOf([catRec]));
    await flushMicrotasks();
    const catSelect = activeDom.root.querySelector('#ui17-cat-category-id');
    expect(catSelect?.textContent).toContain('Rau củ (VEG)');

    // Fill form, click C03 Preview, then click Save -> edited values MUST NOT be wiped by preview
    const codeInput = activeDom.root.querySelector('#ui17-cat-code')!;
    const nameInput = activeDom.root.querySelector('#ui17-cat-name')!;
    codeInput.value = 'DRAGONFRUIT';
    nameInput.value = 'Thanh long';
    catSelect!.value = CAT_VEG_ID;

    const previewBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.includes('Xem trước tác động')
    )[0];
    previewBtn!.click();
    await flushMicrotasks();

    expect(activeDom.root.textContent).toContain('Xem trước — chưa lưu');
    expect(activeDom.root.querySelector('#ui17-cat-code')?.value).toBe('DRAGONFRUIT');
    expect(activeDom.root.querySelector('#ui17-cat-name')?.value).toBe('Thanh long');

    const saveBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.trim() === 'Tạo mới'
    )[0];
    saveBtn!.click();
    await flushMicrotasks();

    expect(createdPayloads.length).toBe(1);
    expect(createdPayloads[0]).toMatchObject({
      code: 'DRAGONFRUIT',
      name: 'Thanh long',
      categoryId: CAT_VEG_ID
    });
  });

  it('UI-19 formats successorAccountId using displayName (@username) and avoids raw 36-char UUIDs', async () => {
    const groupId = 'd2000000-0000-4000-8000-000000000010';
    const succId = 'd1000000-0000-4000-8000-000000000002';

    const line = formatGroupImpactLine(
      { groupId, action: 'TRANSFER_LEADER', successorAccountId: succId },
      [{ accountId: succId, displayName: 'Quốc Bảo', username: 'quoc_bao' }]
    );
    expect(line).toContain('Quốc Bảo (@quoc_bao)');
    expect(line).not.toMatch(UUID_REGEX);

    // Also verify mountUi19AdminAccounts mounts cleanly and resolves successor in A29 dialog
    activeDom = installFakeDom();
    const stubApi = {
      listAdminAccounts: async () =>
        pageOf([
          {
            accountId: 'd1000000-0000-4000-8000-000000000001',
            username: 'minh_anh',
            email: 'minhanh@example.invalid',
            displayName: 'Minh Anh',
            role: 'USER' as const,
            status: 'ACTIVE' as const,
            version: 1
          },
          {
            accountId: succId,
            username: 'quoc_bao',
            email: 'quocbao@example.invalid',
            displayName: 'Quốc Bảo',
            role: 'USER' as const,
            status: 'ACTIVE' as const,
            version: 1
          }
        ]),
      getAdminAccount: async () => ({
        accountId: 'd1000000-0000-4000-8000-000000000001',
        username: 'minh_anh',
        email: 'minhanh@example.invalid',
        displayName: 'Minh Anh',
        role: 'USER' as const,
        status: 'ACTIVE' as const,
        version: 1,
        profileVersion: 1,
        activeSessionCount: 1
      }),
      previewAdminAccountDeactivation: async () => ({
        accountId: 'd1000000-0000-4000-8000-000000000001',
        accountVersion: 1,
        groupActions: [{ groupId, action: 'TRANSFER_LEADER' as const, successorAccountId: succId }],
        impactFingerprint: 'fp-123'
      })
    } as unknown as ApiClient;

    activeUnmount = mountUi19AdminAccounts({
      container: activeDom.root as unknown as HTMLElement,
      api: stubApi
    });
    await flushMicrotasks();

    const deactBtn = activeDom.root.findAll(
      (el) => el.tagName === 'BUTTON' && el.textContent.toLowerCase().includes('vô hiệu hóa')
    )[0];
    expect(deactBtn).toBeDefined();
    deactBtn!.click();
    await flushMicrotasks();

    expect(activeDom.body.textContent).toContain('Quốc Bảo (@quoc_bao)');
    expect(activeDom.body.textContent).not.toContain(succId);
  });
});

// ============================================================================
// F3-06: errorHandler logs minimal [500] correlationId=... to process.stderr
// ============================================================================

describe('F3-06: errorHandler 500 minimal stderr logging', () => {
  it('writes a single [500] correlationId=... line to stderr without leaking stack or secret', () => {
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    let capturedStatus = 0;
    let capturedBody: unknown = null;
    const headers: Record<string, string> = {};

    const fakeReq = {
      method: 'POST',
      path: '/api/v1/test-boom',
      correlationId: 'corr-500-test'
    } as unknown as Request;

    const fakeRes = {
      setHeader: (k: string, v: string) => {
        headers[k] = v;
      },
      status: (code: number) => {
        capturedStatus = code;
        return fakeRes;
      },
      json: (body: unknown) => {
        capturedBody = body;
        return fakeRes;
      }
    } as unknown as Response;

    const boom = new TypeError('SUPER_SECRET_DB_PASSWORD=xyz');
    errorHandler(boom, fakeReq, fakeRes, (() => undefined) as NextFunction);

    expect(capturedStatus).toBe(500);
    expect(headers['X-Correlation-Id']).toBe('corr-500-test');
    expect(capturedBody).toEqual({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Đã xảy ra lỗi hệ thống không mong muốn.',
      correlationId: 'corr-500-test'
    });
    expect(stderrSpy).toHaveBeenCalledTimes(1);
    const logged = String(stderrSpy.mock.calls[0]?.[0] ?? '');
    expect(logged).toContain('[500] correlationId=corr-500-test POST /api/v1/test-boom (TypeError)');
    expect(logged).not.toContain('SUPER_SECRET_DB_PASSWORD');
  });
});
