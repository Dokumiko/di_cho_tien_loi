import { afterEach, describe, expect, it } from 'vitest';
import {
  closeOpenSheets,
  countPrimaryButtons,
  createButton,
  createChipRow,
  createDot,
  createList,
  createListRow,
  openMenuSheet,
  openSheet
} from '../../../src/presentation/web/client/ui-kit.js';
import { installFakeDom, type FakeEl, type InstalledDom } from './support/fake-dom.js';

let dom: InstalledDom | null = null;

afterEach(() => {
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

function asFake(el: unknown): FakeEl {
  return el as FakeEl;
}

describe('v4 ui-kit — dòng danh sách (AC-06)', () => {
  it('AC-06: dòng chỉ có chấm, chữ, giá trị, › và không có nút nào khác', () => {
    dom = installFakeDom();
    let opened = 0;
    const row = asFake(
      createListRow({
        title: 'Đậu phụ',
        meta: 'Ngăn mát',
        value: '2 bìa',
        valueSub: 'hết hạn hôm nay',
        lead: createDot('soon'),
        onClick: () => {
          opened += 1;
        }
      })
    );
    expect(row.tagName).toBe('LI');
    const hit = row.querySelector('.row');
    expect(hit?.tagName).toBe('BUTTON');
    expect(row.querySelectorAll('button')).toHaveLength(1);
    expect(row.querySelector('.row__title')?.textContent).toBe('Đậu phụ');
    expect(row.querySelector('.row__meta')?.textContent).toBe('Ngăn mát');
    expect(row.querySelector('.row__value')?.textContent).toContain('2 bìa');
    expect(row.querySelector('.dot.dot--soon')).not.toBeNull();
    expect(row.querySelector('.chev')).not.toBeNull();
    hit?.click();
    expect(opened).toBe(1);
  });

  it('AC-06: dòng liên kết không chấm dùng row--nolead, dòng không đích bỏ ›', () => {
    dom = installFakeDom();
    const link = asFake(createListRow({ title: 'Hồ sơ ăn uống', href: '#/profile' }));
    const a = link.querySelector('a.row');
    expect(a?.getAttribute('href')).toBe('#/profile');
    expect(a?.classList.contains('row--nolead')).toBe(true);
    const plain = asFake(createListRow({ title: 'Chỉ đọc' }));
    expect(plain.querySelector('.row')?.classList.contains('row--nochev')).toBe(true);
    expect(plain.querySelector('.chev')).toBeNull();
    expect(plain.querySelector('.row__value')).toBeNull();
    const list = asFake(createList([link as unknown as HTMLLIElement, plain as unknown as HTMLLIElement]));
    expect(list.tagName).toBe('UL');
    expect(list.classList.contains('list')).toBe(true);
    expect(list.children).toHaveLength(2);
  });
});

describe('v4 ui-kit — một nút chính (AC-06)', () => {
  it('AC-06: createButton tạo đúng kiểu nút và countPrimaryButtons đếm nút đặc', () => {
    dom = installFakeDom();
    const host = asFake(document.createElement('div'));
    host.appendChild(asFake(createButton('Lưu', { kind: 'primary', block: true })));
    host.appendChild(asFake(createButton('Huỷ', { kind: 'text' })));
    host.appendChild(asFake(createButton('Sửa', { kind: 'secondary' })));
    const primary = host.querySelector('.btn--primary');
    expect(primary?.classList.contains('btn--block')).toBe(true);
    expect(primary?.getAttribute('type')).toBe('button');
    expect(countPrimaryButtons(host as unknown as ParentNode)).toBe(1);
    host.appendChild(asFake(createButton('Bỏ', { kind: 'danger' })));
    expect(countPrimaryButtons(host as unknown as ParentNode)).toBe(2);
  });
});

describe('v4 ui-kit — chip cuộn ngang (AC-13)', () => {
  it('AC-13: hàng chip là một dải .chips, chip đang chọn có aria-pressed=true', () => {
    dom = installFakeDom();
    const picked: string[] = [];
    const row = asFake(
      createChipRow(
        [
          { label: 'Tất cả', current: true, onSelect: () => picked.push('all') },
          { label: 'Ngăn mát', onSelect: () => picked.push('cool') }
        ],
        'Lọc theo chỗ cất'
      )
    );
    expect(row.classList.contains('chips')).toBe(true);
    expect(row.getAttribute('aria-label')).toBe('Lọc theo chỗ cất');
    const chips = row.querySelectorAll('.chip');
    expect(chips).toHaveLength(2);
    expect(chips[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(chips[1]?.getAttribute('aria-pressed')).toBe('false');
    chips[1]?.click();
    expect(picked).toEqual(['cool']);
  });
});

describe('v4 ui-kit — bảng trượt (AC-05)', () => {
  it('AC-05: bảng có tay kéo, tiêu đề, nút đóng, thân một cột và chân có nút chính trọn ngang', () => {
    dom = installFakeDom();
    const handle = openSheet({
      title: 'Sửa mặt hàng',
      body: [document.createElement('p')],
      foot: [createButton('Lưu', { kind: 'primary', block: true }), createButton('Huỷ', { kind: 'text', block: true })]
    });
    const sheet = asFake(handle.root);
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.querySelector('.sheet__handle')).not.toBeNull();
    expect(sheet.querySelector('h2')?.textContent).toBe('Sửa mặt hàng');
    expect(sheet.querySelector('.sheet__close')?.getAttribute('aria-label')).toBe('Đóng');
    expect(sheet.querySelector('.sheet__body')).not.toBeNull();
    const foot = sheet.querySelector('.sheet__foot');
    expect(foot?.querySelector('.btn--primary')?.classList.contains('btn--block')).toBe(true);
    expect(countPrimaryButtons(handle.panel)).toBe(1);
  });

  it('AC-05: mở bảng thì phần nền bị inert; Esc đóng, gỡ inert và trả focus về nút đã mở', () => {
    dom = installFakeDom();
    const page = dom.root;
    const opener = asFake(document.createElement('button'));
    page.appendChild(opener);
    opener.focus();
    let closed = 0;
    const handle = openSheet({ title: 'Đang xem của ai?', body: [], onClose: () => (closed += 1) });
    expect(page.hasAttribute('inert')).toBe(true);
    expect(asFake(handle.root).hasAttribute('inert')).toBe(false);
    expect(asFake(handle.root).isConnected).toBe(true);
    expect(dom.document.activeElement).not.toBe(opener);

    const evt = dom.pressKey('Escape');
    expect(evt.defaultPrevented).toBe(true);
    expect(asFake(handle.root).isConnected).toBe(false);
    expect(page.hasAttribute('inert')).toBe(false);
    expect(dom.document.activeElement).toBe(opener);
    expect(closed).toBe(1);
    expect(dom.document.listenerCount('keydown')).toBe(0);
  });

  it('AC-05: nút đóng và nền mờ đều đóng bảng; phần tử vốn inert vẫn giữ inert', () => {
    dom = installFakeDom();
    const already = asFake(document.createElement('div'));
    already.setAttribute('inert', '');
    dom.document.body.appendChild(already);

    const h1 = openSheet({ title: 'A', body: [] });
    asFake(h1.root).querySelector('.sheet__close')?.click();
    expect(asFake(h1.root).isConnected).toBe(false);
    expect(already.hasAttribute('inert')).toBe(true);

    const h2 = openSheet({ title: 'B', body: [] });
    asFake(h2.root).querySelector('.sheet__scrim')?.click();
    expect(asFake(h2.root).isConnected).toBe(false);
    expect(dom.root.hasAttribute('inert')).toBe(false);
  });

  it('AC-05: Esc chỉ đóng bảng trên cùng; #app chỉ hết inert khi không còn bảng modal nào', () => {
    dom = installFakeDom();
    const first = openSheet({ title: 'Thao tác', body: [] });
    const second = openSheet({ title: 'Xác nhận bỏ', body: [] });
    expect(asFake(first.root).hasAttribute('inert')).toBe(true);
    dom.pressKey('Escape');
    expect(asFake(second.root).isConnected).toBe(false);
    expect(asFake(first.root).isConnected).toBe(true);
    expect(asFake(first.root).hasAttribute('inert')).toBe(false);
    expect(dom.root.hasAttribute('inert')).toBe(true);
    dom.pressKey('Escape');
    expect(asFake(first.root).isConnected).toBe(false);
    expect(dom.root.hasAttribute('inert')).toBe(false);
  });

  it('AC-05: đóng bảng dưới trước khi đóng bảng trên vẫn giữ #app inert', () => {
    dom = installFakeDom();
    const first = openSheet({ title: 'A', body: [] });
    const second = openSheet({ title: 'B', body: [] });
    first.close();
    expect(dom.root.hasAttribute('inert')).toBe(true);
    second.close();
    expect(dom.root.hasAttribute('inert')).toBe(false);
  });
});

describe('v4 ui-kit — khung chi tiết bên phải (AC-16)', () => {
  function withAppGrid(d: InstalledDom): FakeEl {
    const app = d.document.createElement('div');
    app.className = 'app';
    d.root.appendChild(app);
    const list = d.document.createElement('button');
    app.appendChild(list);
    list.focus();
    return app;
  }

  it('AC-16: ≥ 1024px khung phải là cột cạnh danh sách: không modal, không inert, không nền mờ', () => {
    dom = installFakeDom();
    dom.setMedia((q) => q === '(min-width: 1024px)');
    const app = withAppGrid(dom);
    const handle = openSheet({ title: 'Cá lóc', body: [], variant: 'pane' });
    const root = asFake(handle.root);
    expect(handle.modal).toBe(false);
    expect(root.classList.contains('sheet--pane')).toBe(true);
    expect(root.getAttribute('role')).toBe('complementary');
    expect(root.hasAttribute('aria-modal')).toBe(false);
    expect(root.querySelector('.sheet__scrim')).toBeNull();
    expect(root.parentNode).toBe(app);
    expect(app.classList.contains('has-pane')).toBe(true);
    expect(dom.root.hasAttribute('inert')).toBe(false);
    expect(app.hasAttribute('inert')).toBe(false);

    // Bấm dòng khác: khung cũ được thay bằng khung mới, chỉ còn một khung.
    const next = openSheet({ title: 'Đậu phụ', body: [], variant: 'pane' });
    expect(root.isConnected).toBe(false);
    expect(app.querySelectorAll('.sheet--pane')).toHaveLength(1);
    expect(asFake(next.root).querySelector('h2')?.textContent).toBe('Đậu phụ');

    dom.pressKey('Escape');
    expect(asFake(next.root).isConnected).toBe(false);
    expect(app.classList.contains('has-pane')).toBe(false);
  });

  it('AC-16: dưới 1024px khung phải vẫn là bảng trượt modal', () => {
    dom = installFakeDom();
    dom.setMedia(() => false);
    withAppGrid(dom);
    const handle = openSheet({ title: 'Cá lóc', body: [], variant: 'pane' });
    const root = asFake(handle.root);
    expect(handle.modal).toBe(true);
    expect(root.classList.contains('sheet--pane')).toBe(false);
    expect(root.getAttribute('aria-modal')).toBe('true');
    expect(root.querySelector('.sheet__scrim')).not.toBeNull();
    expect(dom.root.hasAttribute('inert')).toBe(true);
  });
});

describe('v4 ui-kit — menu ⋯ (AC-06)', () => {
  it('AC-06: menu ⋯ là bảng trượt chứa ul.menu, mục nguy hiểm có class menu__item--danger, chọn mục thì đóng rồi chạy', () => {
    dom = installFakeDom();
    const ran: string[] = [];
    const handle = openMenuSheet('Thao tác với danh sách', [
      { label: 'Sửa tên', onSelect: () => ran.push('edit') },
      { label: 'Ẩn danh sách', danger: true, onSelect: () => ran.push('hide') }
    ]);
    const root = asFake(handle.root);
    const items = root.querySelectorAll('.menu__item');
    expect(root.querySelector('ul.menu')).not.toBeNull();
    expect(items).toHaveLength(2);
    expect(items[1]?.classList.contains('menu__item--danger')).toBe(true);
    expect(countPrimaryButtons(handle.panel)).toBe(0);
    items[1]?.click();
    expect(ran).toEqual(['hide']);
    expect(root.isConnected).toBe(false);
  });
});
