/**
 * DOM giả tối thiểu cho test client v4 (Node, không thêm phụ thuộc).
 * Hỗ trợ: cây phần tử, class/attr/dataset, sự kiện, focus, querySelector đơn giản
 * (tag, .class, #id, [attr], [attr="v"], ghép tag.class, tổ tiên "A B", danh sách cách bằng dấu phẩy).
 */

type Listener = (event: FakeEvent) => void;

export interface FakeEvent {
  readonly type: string;
  readonly target: unknown;
  readonly key?: string;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export function makeEvent(type: string, target: unknown, extra: { key?: string } = {}): FakeEvent {
  return {
    type,
    target,
    key: extra.key,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      /* không lan truyền trong DOM giả */
    }
  };
}

export class FakeText {
  parentNode: FakeEl | null = null;
  constructor(public data: string) {}
  get textContent(): string {
    return this.data;
  }
  set textContent(v: string) {
    this.data = v;
  }
}

type FakeNode = FakeEl | FakeText;

interface SimpleSelector {
  readonly tag?: string;
  readonly id?: string;
  readonly classes: readonly string[];
  readonly attr?: { readonly name: string; readonly value?: string };
}

function parseSimple(raw: string): SimpleSelector {
  let rest = raw.trim();
  let attr: SimpleSelector['attr'];
  const attrMatch = /\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(rest);
  if (attrMatch) {
    attr = { name: attrMatch[1] ?? '', value: attrMatch[2] };
    rest = rest.slice(0, attrMatch.index);
  }
  let id: string | undefined;
  const idMatch = /#([a-zA-Z0-9_-]+)/.exec(rest);
  if (idMatch) {
    id = idMatch[1];
    rest = rest.replace(idMatch[0], '');
  }
  const parts = rest.split('.');
  const tag = parts[0] && parts[0] !== '*' ? parts[0].toUpperCase() : undefined;
  return { tag, id, classes: parts.slice(1).filter(Boolean), attr };
}

export class FakeEl {
  readonly tagName: string;
  id = '';
  private cls = new Set<string>();
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly childNodes: FakeNode[] = [];
  parentNode: FakeEl | null = null;
  readonly listeners = new Map<string, Listener[]>();
  value = '';
  checked = false;
  disabled = false;
  type = '';
  name = '';
  tabIndex = 0;

  constructor(
    tag: string,
    private readonly doc: FakeDocument
  ) {
    this.tagName = tag.toUpperCase();
  }

  get className(): string {
    return Array.from(this.cls).join(' ');
  }

  set className(v: string) {
    this.cls = new Set(v.split(/\s+/).filter(Boolean));
  }

  readonly classList = {
    add: (...t: string[]): void => t.forEach((x) => this.cls.add(x)),
    remove: (...t: string[]): void => t.forEach((x) => this.cls.delete(x)),
    contains: (t: string): boolean => this.cls.has(t),
    toggle: (t: string, force?: boolean): boolean => {
      const on = force ?? !this.cls.has(t);
      if (on) this.cls.add(t);
      else this.cls.delete(t);
      return on;
    }
  };

  get children(): FakeEl[] {
    return this.childNodes.filter((c): c is FakeEl => c instanceof FakeEl);
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get isConnected(): boolean {
    let node: FakeEl | null = this;
    while (node) {
      if (node === this.doc.documentElement) return true;
      node = node.parentNode;
    }
    return false;
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(v: string) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes.length = 0;
    if (v) this.appendChild(new FakeText(v));
  }

  get hidden(): boolean {
    return this.attributes.has('hidden');
  }

  set hidden(v: boolean) {
    if (v) this.attributes.set('hidden', '');
    else this.attributes.delete('hidden');
  }

  appendChild<T extends FakeNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    this.childNodes.push(child);
    child.parentNode = this;
    return child;
  }

  removeChild<T extends FakeNode>(child: T): T {
    const i = this.childNodes.indexOf(child);
    if (i >= 0) this.childNodes.splice(i, 1);
    child.parentNode = null;
    return child;
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  replaceChildren(...nodes: FakeNode[]): void {
    this.textContent = '';
    for (const n of nodes) this.appendChild(n);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    if (name === 'id') this.id = value;
    if (name === 'class') this.className = value;
    if (name === 'type') this.type = value;
    if (name === 'name') this.name = value;
    if (name === 'value') this.value = value;
    if (name === 'checked') this.checked = true;
    if (name === 'disabled') this.disabled = true;
  }

  getAttribute(name: string): string | null {
    if (name === 'id') return this.id || null;
    if (name === 'class') return this.className || null;
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name === 'disabled') this.disabled = false;
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (list) {
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    }
  }

  dispatchEvent(evt: FakeEvent): boolean {
    for (const fn of [...(this.listeners.get(evt.type) ?? [])]) fn(evt);
    return !evt.defaultPrevented;
  }

  click(): void {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && (this.type === 'radio' || this.type === 'checkbox')) {
      this.checked = this.type === 'radio' ? true : !this.checked;
      this.dispatchEvent(makeEvent('change', this));
    }
    this.dispatchEvent(makeEvent('click', this));
  }

  focus(): void {
    this.doc.activeElement = this;
  }

  private matchesSimple(s: SimpleSelector): boolean {
    if (s.tag && s.tag !== this.tagName) return false;
    if (s.id && s.id !== this.id) return false;
    if (!s.classes.every((c) => this.cls.has(c))) return false;
    if (s.attr) {
      const name = s.attr.name;
      let v: string | null;
      if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
        v = this.dataset[key] ?? this.getAttribute(name);
      } else {
        v = this.getAttribute(name);
      }
      if (v === null) return false;
      if (s.attr.value !== undefined && v !== s.attr.value) return false;
    }
    return true;
  }

  matches(selector: string): boolean {
    return selector.split(',').some((part) => {
      // Hỗ trợ tổ tiên cách bằng khoảng trắng ("A B"), bỏ qua khoảng trắng trong [attr="…"].
      const steps = part.trim().match(/(?:[^\s[]+|\[[^\]]*\])+/g) ?? [];
      const last = steps.pop();
      if (!last || !this.matchesSimple(parseSimple(last))) return false;
      let node = this.parentNode;
      for (let i = steps.length - 1; i >= 0; i -= 1) {
        const want = parseSimple(steps[i] ?? '');
        while (node && !node.matchesSimple(want)) node = node.parentNode;
        if (!node) return false;
        node = node.parentNode;
      }
      return true;
    });
  }

  closest(selector: string): FakeEl | null {
    let node: FakeEl | null = this;
    while (node) {
      if (node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeEl[] {
    const out: FakeEl[] = [];
    const visit = (n: FakeEl): void => {
      for (const c of n.children) {
        if (c.matches(selector)) out.push(c);
        visit(c);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): FakeEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

export class FakeDocument {
  title = '';
  readyState = 'complete';
  activeElement: FakeEl | null = null;
  readonly documentElement: FakeEl;
  readonly body: FakeEl;
  private readonly listeners = new Map<string, Listener[]>();

  constructor() {
    this.documentElement = new FakeEl('html', this);
    this.body = new FakeEl('body', this);
    this.documentElement.appendChild(this.body);
  }

  createElement(tag: string): FakeEl {
    return new FakeEl(tag, this);
  }

  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(tag, this);
  }

  createTextNode(text: string): FakeText {
    return new FakeText(text);
  }

  getElementById(id: string): FakeEl | null {
    return this.documentElement.querySelector(`#${id}`);
  }

  querySelector(sel: string): FakeEl | null {
    return this.documentElement.querySelector(sel);
  }

  querySelectorAll(sel: string): FakeEl[] {
    return this.documentElement.querySelectorAll(sel);
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (list) {
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.length ?? 0;
  }

  dispatch(evt: FakeEvent): void {
    for (const fn of [...(this.listeners.get(evt.type) ?? [])]) fn(evt);
  }
}

export interface InstalledDom {
  readonly document: FakeDocument;
  readonly root: FakeEl;
  readonly historyBackCalls: () => number;
  /** Các hash trong lịch sử từ đầu tới mục hiện tại (nút quay lại đi ngược danh sách này). */
  historyHashes(): string[];
  /** Mô phỏng người dùng/trình duyệt đổi hash: tạo mục lịch sử mới (state null) rồi bắn hashchange. */
  setHashAndFire(hash: string): void;
  fireHashChange(): void;
  /** Bắn sự kiện lên window (vd beforeinstallprompt, appinstalled). */
  fireWindowEvent(type: string, event?: unknown): void;
  /** Giả lập khổ màn cho window.matchMedia (vd '(min-width: 1024px)'). */
  setMedia(matches: (query: string) => boolean): void;
  pressKey(key: string): FakeEvent;
  cleanup(): void;
}

export function installFakeDom(initialHash = ''): InstalledDom {
  const g = globalThis as Record<string, unknown>;
  const prevDocument = g.document;
  const prevWindow = g.window;
  const doc = new FakeDocument();
  const root = doc.createElement('div');
  root.id = 'app';
  doc.body.appendChild(root);

  type WinListener = (event?: unknown) => void;
  const winListeners = new Map<string, WinListener[]>();
  let media: (query: string) => boolean = () => false;
  const entries: Array<{ hash: string; state: unknown }> = [{ hash: initialHash, state: null }];
  let index = 0;
  let backCalls = 0;

  const fire = (type: string, event?: unknown): void => {
    for (const fn of [...(winListeners.get(type) ?? [])]) fn(event);
  };

  const pushEntry = (hash: string): void => {
    entries.splice(index + 1);
    entries.push({ hash, state: null });
    index = entries.length - 1;
  };

  const fakeWindow = {
    location: {
      get hash(): string {
        return entries[index]?.hash ?? '';
      },
      set hash(v: string) {
        if (v !== entries[index]?.hash) pushEntry(v);
      },
      /** Như trình duyệt: thay mục lịch sử hiện tại (state về null), không tạo mục mới; hash đổi thì hashchange bắn sau (bất đồng bộ). */
      replace(url: string): void {
        const i = url.indexOf('#');
        const hash = i >= 0 ? url.slice(i) : '';
        const changed = hash !== entries[index]?.hash;
        entries[index] = { hash, state: null };
        if (changed) setTimeout(() => fire('hashchange'), 0);
      },
      host: 'dichotienloi.test'
    },
    history: {
      get state(): unknown {
        return entries[index]?.state ?? null;
      },
      /** Như trình duyệt: có `url` thì đổi hash của mục hiện tại, không bắn hashchange. */
      replaceState(state: unknown, _title?: string, url?: string): void {
        const e = entries[index];
        if (!e) return;
        e.state = state;
        if (url !== undefined) {
          const i = url.indexOf('#');
          if (i >= 0) e.hash = url.slice(i);
        }
      },
      back(): void {
        backCalls += 1;
        if (index > 0) {
          index -= 1;
          fire('hashchange');
        }
      }
    },
    matchMedia(query: string): { matches: boolean; media: string } {
      return { matches: media(query), media: query };
    },
    addEventListener(type: string, fn: WinListener): void {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener(type: string, fn: WinListener): void {
      const list = winListeners.get(type);
      if (list) {
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      }
    }
  };

  g.window = fakeWindow;
  g.document = doc;

  return {
    document: doc,
    root,
    historyBackCalls: () => backCalls,
    historyHashes: () => entries.slice(0, index + 1).map((e) => e.hash),
    setHashAndFire(hash: string): void {
      pushEntry(hash);
      fire('hashchange');
    },
    fireHashChange(): void {
      fire('hashchange');
    },
    fireWindowEvent(type: string, event?: unknown): void {
      fire(type, event);
    },
    setMedia(matches: (query: string) => boolean): void {
      media = matches;
    },
    pressKey(key: string): FakeEvent {
      const evt = makeEvent('keydown', doc.activeElement, { key });
      doc.dispatch(evt);
      return evt;
    },
    cleanup(): void {
      if (prevDocument === undefined) delete g.document;
      else g.document = prevDocument;
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
    }
  };
}

export async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}
