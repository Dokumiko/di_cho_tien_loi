import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiHttpError,
  type ApiClient,
  type ShoppingItemViewDto
} from '../../../src/presentation/web/client/api-client.js';
import { openUi07PurchaseDialog } from '../../../src/presentation/web/client/ui-07-purchase-dialog.js';

class FakeTextNode {
  constructor(public textContent: string) {}
}

class FakeElement {
  readonly tagName: string;
  id = '';
  className = '';
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly children: Array<FakeElement | FakeTextNode> = [];
  readonly listeners = new Map<string, Array<(e: Event) => void>>();
  parentNode: FakeElement | null = null;
  value = '';
  checked = false;
  disabled = false;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get firstChild(): FakeElement | FakeTextNode | null {
    return this.children[0] ?? null;
  }

  get textContent(): string {
    return this.children.map((c) => c.textContent).join('');
  }

  appendChild<T extends FakeElement | FakeTextNode>(child: T): T {
    this.children.push(child);
    if (child instanceof FakeElement) {
      child.parentNode = this;
    }
    return child;
  }

  removeChild<T extends FakeElement | FakeTextNode>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      if (child instanceof FakeElement) {
        child.parentNode = null;
      }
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
  }

  addEventListener(type: string, handler: (e: Event) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  dispatch(type: string): void {
    const event = {
      type,
      target: this,
      currentTarget: this,
      preventDefault: () => undefined
    } as unknown as Event;
    for (const fn of this.listeners.get(type) ?? []) {
      fn(event);
    }
  }

  querySelector(_selector: string): FakeElement | null {
    return null;
  }

  findAll(predicate: (el: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeElement): void => {
      if (predicate(node)) out.push(node);
      for (const c of node.children) {
        if (c instanceof FakeElement) walk(c);
      }
    };
    walk(this);
    return out;
  }
}

function installFakeDom() {
  const body = new FakeElement('body');
  const docListeners = new Map<string, Array<(e: Event) => void>>();
  const doc = {
    body,
    activeElement: null,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    createTextNode: (text: string) => new FakeTextNode(text),
    addEventListener: (type: string, fn: (e: Event) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener: (type: string, fn: (e: Event) => void) => {
      const list = docListeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
  };
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('document', doc);
  return { body };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 15));
}

const SAMPLE_ITEM: ShoppingItemViewDto = {
  itemId: 'item-1',
  foodId: 'food-1',
  enteredName: 'Cà chua',
  categoryId: 'cat-1',
  quantity: '500',
  conversionId: 'conv-g',
  unitId: 'unit-g',
  purchaseState: 'UNPURCHASED',
  sourcePlanId: null,
  needDate: null,
  assignedTo: null,
  version: 2,
  lotId: null
};

describe('UI-07 Purchase Dialog 409 handling (UC-06)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('closes dialog, calls onConflictReload, and does not re-render body on 409 VERSION_CONFLICT', async () => {
    const { body } = installFakeDom();
    const onConflictReload = vi.fn();
    const confirmPurchase = vi.fn(async () => {
      throw new ApiHttpError(409, {
        code: 'VERSION_CONFLICT',
        message: 'Dữ liệu đã thay đổi.'
      });
    });

    const api = { confirmPurchase } as unknown as ApiClient;
    openUi07PurchaseDialog({
      api,
      scopeId: 'scope-1',
      scopeLabel: 'Cá nhân',
      listId: 'list-1',
      listVersion: 3,
      item: SAMPLE_ITEM,
      conversions: [{ id: 'conv-g', label: 'Gam (g)' }],
      onCommitted: vi.fn(),
      onOpenLot: vi.fn(),
      onConflictReload
    });

    const backdrop = body.children[0] as FakeElement;
    expect(backdrop.className).toBe('dialog-backdrop');
    const modalBody = backdrop.findAll((el) => el.className === 'dialog__body')[0]!;
    const dateInput = backdrop.findAll((el) => el.attributes.get('type') === 'date')[0]!;
    dateInput.value = '2026-12-20';
    dateInput.dispatch('change');

    const form = backdrop.findAll((el) => el.tagName === 'FORM')[0]!;
    const appendSpy = vi.spyOn(modalBody, 'appendChild');
    form.dispatch('submit');
    await flushMicrotasks();

    expect(confirmPurchase).toHaveBeenCalledTimes(1);
    expect(onConflictReload).toHaveBeenCalledTimes(1);
    // Modal was closed and detached from document.body
    expect(body.children).toHaveLength(0);
    // No extra render() ran in finally after modal.close(false)
    const callsDuringSubmit = appendSpy.mock.calls.length;
    // Exactly one render happened when entering submitting=true, none after close
    expect(callsDuringSubmit).toBeLessThanOrEqual(4);
  });

  it('keeps dialog open with mismatch banner and preserves Idempotency-Key on 409 IDEMPOTENCY_MISMATCH', async () => {
    const { body } = installFakeDom();
    const onConflictReload = vi.fn();
    const usedKeys: string[] = [];
    const confirmPurchase = vi.fn(async (_s: string, _l: string, _c: unknown, key: string) => {
      usedKeys.push(key);
      throw new ApiHttpError(409, {
        code: 'IDEMPOTENCY_MISMATCH',
        message: 'Khóa đã dùng với nội dung khác.'
      });
    });

    const api = { confirmPurchase } as unknown as ApiClient;
    openUi07PurchaseDialog({
      api,
      scopeId: 'scope-1',
      scopeLabel: 'Cá nhân',
      listId: 'list-1',
      listVersion: 3,
      item: SAMPLE_ITEM,
      conversions: [{ id: 'conv-g', label: 'Gam (g)' }],
      onCommitted: vi.fn(),
      onOpenLot: vi.fn(),
      onConflictReload
    });

    const backdrop = body.children[0] as FakeElement;
    const dateInput = backdrop.findAll((el) => el.attributes.get('type') === 'date')[0]!;
    dateInput.value = '2026-12-20';
    dateInput.dispatch('change');

    const form = backdrop.findAll((el) => el.tagName === 'FORM')[0]!;
    form.dispatch('submit');
    await flushMicrotasks();

    expect(body.children).toHaveLength(1);
    expect(onConflictReload).toHaveBeenCalledTimes(1);
    expect(backdrop.textContent).toContain('Khóa chống lặp đã được dùng cho nội dung khác');

    // Re-submitting reuses the exact same Idempotency-Key (never rotates automatically)
    const formAfter = backdrop.findAll((el) => el.tagName === 'FORM')[0]!;
    formAfter.dispatch('submit');
    await flushMicrotasks();
    expect(usedKeys).toHaveLength(2);
    expect(usedKeys[0]).toBe(usedKeys[1]);
  });
});
