/**
 * Dò lỗi trình bày trên mọi màn, mọi bảng ở 3 cỡ máy (360, 412, 1366px): nhãn gãy dòng, chữ tràn hoặc lòi khung,
 * dòng lệch lề, chữ dính nhau, một chữ rớt xuống dòng cuối. Có lỗi thì thoát mã 1.
 *
 * Cần Chrome, server đang chạy với dữ liệu `npm run seed:demo`, và: npm i --no-save playwright-core
 *   node scripts/ui-audit.mjs [địa chỉ] [lọc tên màn]     ảnh chụp nằm ở .ui-audit/
 */
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const [base = 'http://localhost:3000', only = ''] = process.argv.slice(2);
const B = base.replace(/\/+$/, '') + '/';
const OUT = '.ui-audit';
fs.mkdirSync(OUT, { recursive: true });
const L = '#/lists/detail?listId=d5000000-0000-4000-8000-000000000001', R = '#/recipes/detail?recipeId=60000000-0000-4000-8000-000000000003', PL = 'd8000000-0000-4000-8000-000000000001';
const T = t => async p => { await p.locator(`button:has-text("${t}"),a:has-text("${t}"),[aria-label*="${t}"]`).filter({ visible: true }).first().click(); await p.waitForTimeout(500); };
const S = {
  guest: [['login', '#/login'], ['register', '#/register']],
  truongnhom: [['home', '#/home'], ['scope', '#/home', T('Đang xem')], ['account', '#/account'], ['profile', '#/profile'], ['diet-add', '#/profile', T('Thêm dị ứng')], ['group', '#/groups'], ['group-member', '#/groups', T('Trần Quốc Bảo')], ['invite', '#/groups', T('Mời người nhà')],
    ['lists', '#/lists'], ['list-new', '#/lists', T('Danh sách mới')], ['list', L], ['item', L, async p => { await p.locator('button:has-text("Mắm ruốc")').click(); await p.waitForTimeout(500); }],
    ['unit-new', L, async p => { await p.locator('button:has-text("Mắm ruốc")').click(); await p.locator('#item-conv').selectOption('new-unit'); await p.waitForTimeout(500); }],
    ['stow', L, async p => { for (const n of ['Thịt bò', 'Mắm ruốc']) await p.locator(`input[aria-label*="${n}"]`).check({ force: true }); await p.locator('button:has-text("Cất vào tủ (")').click(); await p.waitForTimeout(500); }],
    ['stow-edit', L, async p => { for (const n of ['Thịt bò']) await p.locator(`input[aria-label*="${n}"]`).check({ force: true }); await p.locator('button:has-text("Cất vào tủ (")').click(); await p.locator('main button:has-text("Thịt bò thăn")').click(); await p.waitForTimeout(500); }],
    ['fridge', '#/inventory'], ['fridge-add', '#/inventory', T('Thêm đồ')], ['lot', '#/inventory', T('Trứng gà ta')], ['clean', '#/inventory/clean'], ['notif', '#/notifications'],
    ['plans', '#/plans'], ['plan-pick', '#/plans', async p => { await T('Thêm món cho bữa tối')(p); await T('Công thức')(p); await p.waitForTimeout(600); }], ['short', '#/plans/shortage?planId=' + PL], ['recipes', '#/recipes'], ['recipe', R], ['cook', '#/recipes/detail?recipeId=60000000-0000-4000-8000-000000000001', T('Đã nấu')], ['collection', '#/recipes/collection'], ['reports', '#/reports']],
  canhan: [['home-invite', '#/home'], ['group-none', '#/groups'], ['report-empty', '#/reports'], ['fridge-p', '#/inventory']],
  admin: [['adm-mod', '#/admin/moderation', T('Mắm ruốc')], ['adm-cat', '#/admin/catalog'], ['adm-unit', '#/admin/catalog', T('Đơn vị')], ['adm-conv', '#/admin/catalog', T('Quy đổi')], ['adm-rule', '#/admin/catalog', T('Quy tắc ăn uống')], ['adm-food', '#/admin/catalog', T('Bắp cải')], ['adm-lib', '#/admin/catalog', T('Thư viện công thức')], ['adm-acc', '#/admin/accounts', T('Lê Lan Phương')], ['adm-mon', '#/admin/monitoring']],
};
const probe = () => {
  const out = []; const vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.sr-only,[inert]');
  const name = e => (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : e.tagName.toLowerCase());
  const lines = e => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let m = 0; while (w.nextNode()) { const r = document.createRange(); r.selectNodeContents(w.currentNode); m = Math.max(m, new Set([...r.getClientRects()].filter(q => q.width > 1).map(q => Math.round(q.top))).size); } return m; };
  const txt = e => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 48);
  // 1. nhãn ngắn không được gãy dòng
  for (const e of document.querySelectorAll('.btn,.chip,.badge,.row__value b,.row__value span,.label,legend,thead th,.seg a,.seg button')) if (vis(e) && lines(e) > 1) out.push(`GÃY ${name(e)} "${txt(e)}"`);
  // 2. tràn ngang
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`TRÀN trang ${document.documentElement.scrollWidth}>${innerWidth}`);
  for (const e of document.querySelectorAll('main *,.sheet *')) if (vis(e) && e.children.length === 0 && e.textContent.trim()) { const r = e.getBoundingClientRect(), pr = e.parentElement.getBoundingClientRect(); if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflow !== 'visible' && getComputedStyle(e).textOverflow !== 'ellipsis' && !/INPUT|SELECT|TEXTAREA|OPTION/.test(e.tagName)) out.push(`CẮT ${name(e)} "${txt(e)}"`); if (r.right > pr.right + 3 && getComputedStyle(e.parentElement).overflowX === 'visible' && !e.closest('.chips') && !parseFloat(getComputedStyle(e).marginRight) ) out.push(`LÒI ${name(e)} "${txt(e)}" ${Math.round(r.right - pr.right)}px`); }
  // 3. trong một danh sách, tên món phải thẳng lề trái, giá trị phải thẳng lề phải
  for (const u of document.querySelectorAll('.list')) { if (!vis(u)) continue; for (const [sel, side] of [['.row__title', 'left'], ['.row__value', 'right']]) { const xs = new Set([...u.querySelectorAll(sel)].filter(vis).map(e => Math.round(e.getBoundingClientRect()[side]))); if (xs.size > 1) out.push(`LỆCH ${side} ${sel} {${[...xs]}} trong "${txt(u)}"`); } }
  // 4. chữ dính sát nhau theo chiều ngang (khoảng cách < 6px giữa hai khối chữ cùng hàng)
  for (const e of document.querySelectorAll('.row > *,.card__head > *')) { const n = e.nextElementSibling; if (n && vis(e) && vis(n)) { const a = e.getBoundingClientRect(), b = n.getBoundingClientRect(); if (b.left - a.right < 6 && b.left > a.left && Math.abs(a.top - b.top) < 40) out.push(`DÍNH ${name(e)}|${name(n)} ${Math.round(b.left - a.right)}px "${txt(n)}"`); } }
  // 5. từ mồ côi: đoạn nhiều dòng mà dòng cuối quá ngắn
  for (const e of document.querySelectorAll('p,.row__meta,h1,h2:not(.group-h),.row__title')) { if (!vis(e) || e.children.length > 2) continue; const r = document.createRange(); r.selectNodeContents(e); const rows = {}; for (const q of r.getClientRects()) if (q.width > 1) { const k = Math.round(q.top / 8); rows[k] = Math.max(rows[k] || 0, q.right) - 0; } const ks = Object.keys(rows).map(Number).sort((a, b) => a - b); if (ks.length > 1) { const box = e.getBoundingClientRect(); const w = rows[ks.at(-1)] - box.left; if (w < 36) out.push(`MỒ CÔI ${name(e)} "${txt(e)}…${e.textContent.trim().slice(-14)}" ${Math.round(w)}px`); } }
  return [...new Set(out)];
};
(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true }); const all = {}; let total = 0;
  for (const [w, h] of [[360, 760], [412, 860], [1366, 768]]) for (const [u, list] of Object.entries(S)) {
    const c = await b.newContext({ viewport: { width: w, height: h }, locale: 'vi-VN' }); const p = await c.newPage(); p.setDefaultTimeout(5000);
    if (u !== 'guest') { await p.goto(B + '#/login'); await p.fill('#login-identifier', u); await p.fill('#login-password', u + '123'); await p.keyboard.press('Enter'); await p.waitForFunction(() => !location.hash.includes('login')); await p.waitForTimeout(500); }
    for (const [n, hash, act] of list) { if (only && !new RegExp(only).test(n)) continue;
      await p.goto('about:blank'); await p.goto(B + hash); await p.waitForTimeout(900);
      try { if (act) await act(p); } catch (e) { console.log(`!! ${n}@${w}: ${e.message.split('\n')[0]}`); }
      await p.screenshot({ path: `${OUT}/${w}_${n}.png` });
      for (const x of await p.evaluate(probe)) { total++; (all[x] ||= []).push(`${n}@${w}`); }
      await p.evaluate(() => { try { for (const k of Object.keys(localStorage)) if (/tick/i.test(k)) localStorage.removeItem(k); } catch {} });
    } await c.close(); }
  await b.close(); for (const [k, v] of Object.entries(all).sort()) console.log(k + '   ← ' + v.join(', ')); console.log(total ? `Còn ${total} lỗi trình bày` : 'Không thấy lỗi trình bày');
  process.exit(total ? 1 : 0);
})();
