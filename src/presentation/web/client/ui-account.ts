/**
 * Tài khoản (#/account, route client; mockup-v4 account.html; AC-02, AC-08b, AC-15).
 * Tên, nhóm đang xem; dòng phụ bằng dữ liệu thật: hồ sơ ăn uống tóm tắt, nhóm và số người.
 * Mục Thông báo: công tắc nhắc hạn trên máy này (xin quyền, iPhone chưa cài thì hướng dẫn cài trước).
 * Cài app ẩn khi đã cài. Đăng xuất là nút viền ở cuối.
 * Không hiện email: máy chủ không trả email của tài khoản cho trình duyệt.
 */

import type { ApiClient } from './api-client.js';
import { getInitials } from './components.js';
import { createEl } from './dom-safe.js';
import { currentInstallMode, runInstall } from './install-app.js';
import { createPushSetting } from './push-client.js';
import { ROUTES } from './router.js';
import { describeDiet } from './ui-03-profile.js';
import { createButton, createList, createListRow } from './ui-kit.js';
import { createIcon } from './icons.js';

export interface AccountMountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly displayName: string;
  readonly scopeLabel: string;
  readonly currentScopeId: string | null;
  /** Nhóm đang xem là một nhóm (không phải "Của riêng tôi"). */
  readonly isGroupScope: boolean;
  /** Số nhóm bạn đang ở. */
  readonly groupCount: number;
  readonly onLogout: () => void;
}

function section(title: string, ...children: (HTMLElement | null)[]): HTMLElement {
  return createEl('section', { className: 'sec' }, createEl('h2', {}, title), ...children);
}

export function mountAccount(options: AccountMountOptions): () => void {
  const { api } = options;
  let disposed = false;

  const dietRow = createListRow({ title: 'Hồ sơ ăn uống', meta: 'Dị ứng và món không ăn', href: ROUTES['ui-03'].hash });
  const groupMeta =
    options.groupCount === 0
      ? 'Chưa ở nhóm nào. Tạo nhóm hoặc nhận lời mời'
      : options.isGroupScope
        ? options.scopeLabel
        : `Bạn ở ${options.groupCount} nhóm`;
  const groupRow = createListRow({ title: 'Gia đình', meta: groupMeta, href: ROUTES['ui-04'].hash });
  const rows = [
    dietRow,
    groupRow,
    createListRow({ title: 'Thống kê', meta: 'Đồ đã dùng và đã bỏ theo tháng', href: ROUTES['ui-16'].hash })
  ];
  if (currentInstallMode() !== 'hidden') {
    rows.push(
      createListRow({
        title: currentInstallMode() === 'desktop' ? 'Cài app lên máy tính' : 'Cài app lên điện thoại',
        meta: 'Mở nhanh từ màn hình chính, nhận nhắc hạn ngay trên máy',
        lead: createIcon('download', 'md'),
        onClick: () => void runInstall()
      })
    );
  }

  const setMeta = (row: HTMLElement, meta: string): void => {
    const el = row.querySelector('.row__meta');
    if (el) el.textContent = meta;
  };

  const root = createEl(
    'div',
    { className: 'account' },
    createEl('div', { className: 'head' }, createEl('h1', { attrs: { tabindex: '-1' } }, 'Tài khoản')),
    createEl(
      'div',
      { className: 'me' },
      createEl('span', { className: 'avatar avatar--lg', attrs: { 'aria-hidden': 'true' } }, getInitials(options.displayName)),
      createEl(
        'div',
        {},
        createEl('p', { className: 'row__title' }, options.displayName),
        createEl('p', { className: 'note' }, `Đang xem: ${options.scopeLabel}`)
      )
    ),
    createList(rows),
    section(
      'Thông báo',
      createList([
        createPushSetting(api, { onInstall: () => void runInstall() }) as HTMLLIElement,
        createListRow({ title: 'Xem thông báo', meta: 'Nhắc hạn, món được giao, lời mời', href: ROUTES['ui-10'].hash })
      ])
    ),
    createButton('Đăng xuất', { kind: 'secondary', block: true, onClick: () => options.onLogout() })
  );
  options.container.appendChild(root);

  // Dòng phụ bằng dữ liệu thật; lỗi tải thì giữ câu mặc định.
  void Promise.all([api.getProfile(), api.lookupActiveOptions({ kind: 'DIETARY_RULE', pageSize: 100 })])
    .then(([profile, rules]) => {
      if (!disposed && Array.isArray(profile?.constraints)) setMeta(dietRow, describeDiet(profile, rules.items ?? []));
    })
    .catch(() => undefined);
  if (options.isGroupScope && options.currentScopeId) {
    void api
      .listGroupMembers(options.currentScopeId, { page: 1, pageSize: 100 })
      .then((members) => {
        const count = (members.items ?? []).filter((m) => m.membershipStatus === 'ACTIVE').length;
        if (!disposed && count > 0) setMeta(groupRow, `${options.scopeLabel}, ${count} người`);
      })
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
  };
}
