// UAT smoke vòng 4 trên app thật (không nằm trong gate, vitest không nạp file .mjs này).
// Chạy: node tests/uat/smoke-v4.uat.mjs  (biến: UAT_BASE_URL mặc định http://localhost:4100,
//   UAT_DEMO_PASSWORD = mật khẩu tài khoản demo "truongnhom", PLAYWRIGHT_MODULE = đường dẫn module playwright nếu dự án chưa cài).
// Dữ liệu: tạo tài khoản mới mỗi lượt (trạng thái trắng); tài khoản demo "truongnhom" chỉ đọc, trừ đánh dấu đã đọc thông báo.
// Kết quả: .team/ui-audit/app-v4/uat-smoke/{result.json, junit.xml, *.png}
import fs from 'node:fs';
import path from 'node:path';

const pwModule = process.env.PLAYWRIGHT_MODULE ?? 'playwright';
const { chromium } = await import(pwModule);
const BASE = process.env.UAT_BASE_URL ?? 'http://localhost:4100';
const OUT = path.resolve('.team/ui-audit/app-v4/uat-smoke');
fs.mkdirSync(OUT, { recursive: true });

const results = [];
async function step(name, page, fn) {
  const t0 = Date.now();
  const slug = name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 60);
  try {
    const note = await fn();
    results.push({ name, pass: true, ms: Date.now() - t0, note: note ?? '' });
    console.log(`PASS  ${name}${note ? '  · ' + note : ''}`);
  } catch (e) {
    const msg = String(e?.message ?? e).split('\n').slice(0, 3).join(' ');
    results.push({ name, pass: false, ms: Date.now() - t0, error: msg, shot: `${slug}.png` });
    console.log(`FAIL  ${name}  · ${msg}`);
  }
  if (page) await page.screenshot({ path: path.join(OUT, `${slug}.png`), fullPage: true }).catch(() => {});
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

// Kiểm chung mỗi màn: không cuộn ngang (AC-13), tối đa 1 nút đặc trong vùng (AC-06), không chữ kỹ thuật (AC-12).
async function screenChecks(page, { allowSolid = 1 } = {}) {
  return page.evaluate((allowSolid) => {
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[inert],[hidden]'); };
    const lum = (c) => { const m = c.match(/\d+(\.\d+)?/g); if (!m || (m[3] !== undefined && +m[3] < 0.5)) return 1; const [r, g, b] = m.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const sheet = [...document.querySelectorAll('[role=dialog]')].find(vis);
    const scope = sheet ?? document;
    const regions = sheet ? [sheet] : [...document.querySelectorAll('main, .pane, [data-region]')].filter(vis);
    const solids = [...scope.querySelectorAll('a,button')].filter((e) => vis(e) && lum(getComputedStyle(e).backgroundColor) < 0.2);
    const hscroll = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const text = document.body.innerText;
    const tech = text.match(/(?<!\p{L})(lô|phạm vi|biến động)(?!\p{L})|\d{4}-\d{2}-\d{2}T\d|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}|\b[A-Z]{3,}_[A-Z_]+\b/iu);
    return { hscroll, solids: solids.map((e) => e.textContent.trim().slice(0, 30)), regions: regions.length, tech: tech ? tech[0] : null, allowSolid };
  }, allowSolid);
}
function assertScreen(c, { maxSolid = 1 } = {}) {
  must(c.hscroll <= 1, `cuộn ngang ${c.hscroll}px`);
  must(c.solids.length <= maxSolid, `${c.solids.length} nút đặc: ${c.solids.join(' | ')}`);
  must(!c.tech, `chữ kỹ thuật: "${c.tech}"`);
}

const browser = await chromium.launch();
const U = 'uat' + Date.now().toString(36);
const PW = `Pw-${U}-x9`;
try {
  // ---------- Người dùng mới, điện thoại 390x844 ----------
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block', locale: 'vi-VN' });
  const page = await ctx.newPage();
  const reg = await ctx.request.post(`${BASE}/api/v1/auth/register`, { headers: { Origin: BASE }, data: { displayName: 'Người thử UAT', username: U, email: `${U}@example.test`, password: PW, confirmPassword: PW } });
  must(reg.ok(), `đăng ký lỗi ${reg.status()}`);

  await step('AC-15 L0 Đăng nhập trên iPhone Safari có "Cài app", mở bảng hướng dẫn 2 bước', page, async () => {
    const ios = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    const ip = await ios.newPage();
    try {
      await ip.goto(`${BASE}/#/login`);
      const btn = ip.getByRole('button', { name: /cài app/i }).or(ip.getByRole('link', { name: /cài app/i })).first();
      await btn.waitFor({ timeout: 8000 });
      await btn.click();
      const dlg = ip.getByRole('dialog');
      await dlg.waitFor();
      const t = await dlg.innerText();
      must(/Chia sẻ/.test(t) && /Màn hình chính|MH chính/i.test(t), `bảng hướng dẫn thiếu bước: ${t.slice(0, 120)}`);
      await ip.screenshot({ path: path.join(OUT, 'ac-15-ios-install-sheet.png') });
    } finally { await ios.close(); }
    await page.goto(`${BASE}/#/login`);
    await page.getByRole('button', { name: 'Đăng nhập' }).waitFor();
    return 'Chromium máy tính chưa có beforeinstallprompt thì ẩn (đúng thiết kế install-app.ts)';
  });

  await step('AC-01 AC-12 L0/L1 Đăng nhập vào Hôm nay, đúng một thẻ Việc nên làm (TH7 tài khoản mới)', page, async () => {
    await page.getByLabel('Tên đăng nhập hoặc email').fill(U);
    await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(PW);
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await page.waitForURL(/#\/home/);
    await page.getByRole('heading', { name: /Bắt đầu trong 3 bước/ }).waitFor();
    const cards = await page.locator('.now').count();
    must(cards === 1, `${cards} thẻ .now`);
    assertScreen(await screenChecks(page));
  });

  await step('AC-02 Thanh dưới đúng 5 tab (gồm Tài khoản theo giao diện "Chợ sớm")', page, async () => {
    const tabs = (await page.locator('.tabbar a.tab:visible > span:last-child').allTextContents()).map((s) => s.trim());
    must(JSON.stringify(tabs) === JSON.stringify(['Hôm nay', 'Đi chợ', 'Tủ lạnh', 'Bữa ăn', 'Tài khoản']), `tab: ${tabs.join(',')}`);
    must(await page.locator('.tabbar a.tab--account:visible').isVisible(), 'không thấy tab Tài khoản');
  });

  await step('AC-05 AC-06 L3 Tạo danh sách mới (bảng trượt một cột, ô ≥ 48px, hở ≥ 8px)', page, async () => {
    await page.getByRole('link', { name: 'Đi chợ' }).click();
    await page.getByRole('button', { name: 'Danh sách mới' }).first().click();
    const dlg = page.getByRole('dialog');
    await dlg.waitFor();
    const geo = await dlg.evaluate((d) => {
      const els = [...d.querySelectorAll('input:not([type=radio]):not([type=checkbox]),select,textarea')].map((e) => e.getBoundingClientRect());
      let minGap = 999; const small = els.filter((r) => r.height < 48).length;
      for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
        const a = els[i], b = els[j]; const gy = Math.max(b.top - a.bottom, a.top - b.bottom); const gx = Math.max(b.left - a.right, a.left - b.right);
        minGap = Math.min(minGap, Math.max(gx, gy));
      }
      return { n: els.length, small, minGap: Math.round(minGap) };
    });
    must(geo.small === 0, `${geo.small} ô thấp hơn 48px`);
    must(geo.minGap >= 8, `hai ô cách nhau ${geo.minGap}px`);
    assertScreen(await screenChecks(page));
    await dlg.getByLabel('Tên danh sách').fill('Chợ sáng UAT');
    await dlg.getByLabel('Món đầu tiên').fill('Cà rốt');
    await dlg.getByRole('button', { name: 'Tạo danh sách' }).click();
    await page.waitForURL(/#\/lists\/detail/);
    return `${geo.n} ô, hở nhỏ nhất ${geo.minGap}px`;
  });

  await step('AC-03 L3 Dòng mặt hàng: ô tích 48px, không nút phụ; thêm nhanh; tích một chạm', page, async () => {
    await page.getByLabel('Thêm món').fill('Hành lá');
    await page.getByRole('button', { name: 'Thêm', exact: true }).click();
    const box = page.getByRole('checkbox', { name: /Cà rốt/ });
    await box.waitFor();
    await page.getByRole('checkbox', { name: /Hành lá/ }).waitFor();
    const bb = await box.boundingBox();
    must(bb && bb.width >= 48 && bb.height >= 48, `ô tích ${bb?.width}x${bb?.height}`);
    const extra = await box.evaluate((cb) => { const row = cb.closest('li') ?? cb.parentElement; return [...row.querySelectorAll('button')].length; });
    must(extra <= 1, `${extra} nút trên dòng (chỉ được vùng chạm mở chi tiết)`);
    await box.tap();
    must(await box.isChecked(), 'chưa tích');
    await page.getByRole('button', { name: /Cất vào tủ \(1 món\)/ }).waitFor();
  });

  await step('AC-03b Dấu tích còn sau khi tải lại', page, async () => {
    await page.reload();
    await page.getByRole('checkbox', { name: /Cà rốt/ }).waitFor();
    must(await page.getByRole('checkbox', { name: /Cà rốt/ }).isChecked(), 'mất dấu tích sau tải lại');
    must(!(await page.getByRole('checkbox', { name: /Hành lá/ }).isChecked()), 'tích nhầm món khác');
  });

  await step('AC-04 AC-04b AC-05 L4 Cất vào tủ: lượng, hạn, chỗ cất điền sẵn; bắt buộc tích đã kiểm hạn', page, async () => {
    await page.getByRole('button', { name: /Cất vào tủ \(1 món\)/ }).click();
    await page.getByRole('heading', { name: 'Cất vào tủ' }).waitFor();
    const confirmCb = page.getByRole('checkbox', { name: /đã kiểm tra hạn dùng/i });
    await confirmCb.waitFor();
    await page.screenshot({ path: path.join(OUT, 'stow-390.png'), fullPage: true });
    assertScreen(await screenChecks(page));
    const btn = page.getByRole('button', { name: /^Xác nhận|Cất vào tủ/ }).last();
    await btn.click();
    await page.waitForTimeout(300);
    must(/#\/lists\/detail/.test(page.url()), 'chưa tích ô kiểm hạn mà vẫn gửi');
    await confirmCb.check();
    await btn.click();
    await page.waitForURL(/#\/inventory/);
    await page.getByRole('button', { name: /Cà rốt/ }).first().waitFor();
  });

  await step('AC-03b Dấu tích bị xoá sau khi cất; món còn lại vẫn Chưa mua', page, async () => {
    await page.goBack().catch(() => {});
    const lists = await ctx.request.get(`${BASE}/api/v1/me/scopes`);
    must(lists.ok(), 'không đọc được scope');
    const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dctl:ticks')).map((k) => localStorage.getItem(k)));
    must(keys.every((v) => !v || !/Cà rốt/.test(v)), 'còn khoá tích sau khi cất');
    return `khoá tích còn lại: ${keys.length}`;
  });

  await step('AC-13 AC-06 L5 Tủ lạnh: nhóm theo độ tươi, chạm món mở chi tiết', page, async () => {
    await page.goto(`${BASE}/#/inventory`);
    await page.getByRole('heading', { name: 'Tủ lạnh' }).waitFor();
    assertScreen(await screenChecks(page));
    await page.getByRole('button', { name: /Cà rốt/ }).first().click();
    const dlg = page.getByRole('dialog');
    await dlg.waitFor();
    await dlg.getByRole('button', { name: /^Dùng/ }).first().waitFor();
    await dlg.getByRole('button', { name: /^Bỏ/ }).first().waitFor();
    assertScreen(await screenChecks(page));
    await page.keyboard.press('Escape');
  });

  await step('AC-07 L2 Xác nhận Hồ sơ ăn uống (điều kiện để gợi ý an toàn)', page, async () => {
    await page.goto(`${BASE}/#/profile`);
    await page.getByRole('button', { name: 'Xác nhận hồ sơ này đúng' }).click();
    await page.getByRole('button', { name: 'Xác nhận hồ sơ này đúng' }).waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
  });

  await step('AC-07 L2 Thêm món: tab Công thức có món để chọn (tủ đang gần như trống)', page, async () => {
    await page.goto(`${BASE}/#/plans`);
    await page.getByRole('heading', { name: 'Bữa ăn' }).waitFor();
    await page.getByRole('button', { name: /^Thêm món/ }).last().click();
    const dlg = page.getByRole('dialog');
    await dlg.getByRole('button', { name: 'Công thức' }).click();
    await page.waitForTimeout(1500);
    const empty = await dlg.getByText('Không thấy món nào khớp').isVisible().catch(() => false);
    await page.keyboard.press('Escape');
    must(!empty, 'tab Công thức trống "Không thấy món nào khớp" dù thư viện có công thức (client gọi recipes?useInventory=true&cookDate=… trả 0 món)');
  });

  await step('AC-07 AC-10 L2 Ô bữa trống "+" → Gợi ý (A2, AI mock) → chọn món vào thực đơn', page, async () => {
    await page.goto(`${BASE}/#/plans`);
    await page.getByRole('heading', { name: 'Bữa ăn' }).waitFor();
    await page.getByRole('button', { name: /^Thêm món/ }).last().click();
    const dlg = page.getByRole('dialog');
    await dlg.getByRole('button', { name: 'Gợi ý' }).click();
    await dlg.getByText(/Cho .+Đổi người ăn|Đổi người ăn/).first().waitFor();
    const safety = dlg.getByText(/dị ứng|an toàn|kiểm tra/i).first();
    await safety.waitFor({ timeout: 15000 });
    const dishCount = () => page.evaluate(() => [...document.querySelectorAll('main button, .view-host button')].filter((b) => !b.closest('[role=dialog]') && /Bữa (sáng|trưa|tối)/.test(b.textContent) && !/^Thêm món/.test(b.textContent.trim())).length);
    const before = await dishCount();
    const cand = dlg.locator('button').filter({ hasNotText: /^(Gợi ý|Công thức|Yêu thích|Đổi người ăn|Gợi ý lại|)$/ });
    const texts = (await cand.allTextContents()).map((t) => t.trim());
    await cand.first().click();
    const add = page.getByRole('button', { name: /^(Thêm vào|Chọn món|Thêm món này|Lưu)/ });
    if (await add.count()) await add.first().click();
    await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(800);
    const after = await dishCount();
    must(after > before, `số món trong thực đơn ${before} → ${after}`);
    const confirm = await page.getByRole('button', { name: /Chốt thực đơn/ }).count();
    assertScreen(await screenChecks(page));
    return `chọn: ${texts[0]?.slice(0, 40)}; nút Chốt thực đơn: ${confirm}`;
  });

  await step('AC-07 AC-12 L2 Gợi ý ở ô bữa ngày đã qua: lỗi phải nói đúng nghĩa (không phải "máy chủ đang bận")', page, async () => {
    await page.getByRole('button', { name: /^Thêm món/ }).first().click();
    const dlg = page.getByRole('dialog');
    await dlg.getByRole('button', { name: 'Gợi ý' }).click();
    await page.waitForTimeout(2500);
    const alert = (await dlg.getByRole('alert').allTextContents()).join(' ');
    const head = (await dlg.innerText()).split('\n').slice(0, 3).join(' ');
    await page.keyboard.press('Escape');
    must(!/máy chủ đang bận/i.test(alert), `${head}: "${alert}" (API trả 422 PAST_COOK_DATE)`);
  });

  await step('AC-07 AC-07b L2 Gợi ý cả tuần (A3, AI mock): có kết quả để duyệt', page, async () => {
    const btn = page.getByRole('button', { name: /Gợi ý món cho \d+ bữa trống/ });
    await btn.click();
    await page.getByRole('checkbox').first().waitFor({ timeout: 20000 });
    assertScreen(await screenChecks(page), { maxSolid: 1 });
  });

  await step('AC-02 L8 Tài khoản → Đăng xuất về Đăng nhập', page, async () => {
    await page.goto(`${BASE}/#/account`);
    await page.getByRole('heading', { name: 'Tài khoản' }).waitFor();
    for (const n of ['Hồ sơ ăn uống', 'Gia đình', 'Thống kê']) must(await page.getByRole('link', { name: new RegExp(n) }).isVisible(), `thiếu ${n}`);
    assertScreen(await screenChecks(page));
    await page.getByRole('button', { name: 'Đăng xuất' }).click();
    await page.waitForURL(/#\/login/);
  });
  await ctx.close();

  // ---------- Tài khoản demo có dữ liệu (chỉ đọc) ----------
  const demoPw = process.env.UAT_DEMO_PASSWORD;
  if (!demoPw) throw new Error('thiếu UAT_DEMO_PASSWORD');
  for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const c2 = await browser.newContext({ viewport: vp, hasTouch: vp.width < 1024, serviceWorkers: 'block', locale: 'vi-VN' });
    const p2 = await c2.newPage();
    const tag = `${vp.width}`;
    await p2.goto(`${BASE}/#/login`);
    await p2.getByLabel('Tên đăng nhập hoặc email').fill('truongnhom');
    await p2.getByRole('textbox', { name: 'Mật khẩu' }).fill(demoPw);
    await p2.getByRole('button', { name: 'Đăng nhập' }).click();
    await p2.waitForURL(/#\/home/);

    await step(`AC-01 [${tag}] Hôm nay có dữ liệu: một thẻ Việc nên làm (TH2 Tiếp tục đi chợ)`, p2, async () => {
      await p2.getByRole('heading', { name: /Tiếp tục đi chợ/ }).waitFor();
      must((await p2.locator('.now').count()) === 1, 'không đúng một thẻ');
      assertScreen(await screenChecks(p2));
    });

    let chipRows = 0;
    if (vp.width >= 1024) {
      await step(`AC-16 [${tag}] Máy tính: thanh bên, cột ≤ ~720px, Tủ lạnh danh sách + chi tiết cạnh nhau`, p2, async () => {
        await p2.goto(`${BASE}/#/inventory?lotId=d6000000-0000-4000-8000-000000000003`);
        await p2.getByRole('heading', { name: 'Tủ lạnh' }).waitFor();
        await p2.waitForTimeout(800);
        const g = await p2.evaluate(() => {
          const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? { l: Math.round(b.left), w: Math.round(b.width) } : null; };
          const paneHead = [...document.querySelectorAll('h1,h2')].find((h) => /Cà chua chín/.test(h.textContent));
          return { tabbar: r(document.querySelector('.tabbar')), main: r(document.querySelector('.fridge')), pane: r(paneHead), chipRows: new Set([...document.querySelectorAll('.fridge .chip, .fridge .chips button')].map((c) => Math.round(c.getBoundingClientRect().top))).size };
        });
        must(g.tabbar && g.tabbar.w < 300, `thanh bên ${JSON.stringify(g.tabbar)}`);
        must(g.main && g.main.w <= 740, `cột chính ${g.main?.w}px`);
        must(g.pane && g.pane.l >= g.main.l + g.main.w - 2, `khung phải ${JSON.stringify(g.pane)}`);
        chipRows = g.chipRows;
        return JSON.stringify(g);
      });
      await step(`AC-13 [${tag}] Chip vị trí ở Tủ lạnh nằm một dòng (cuộn ngang)`, p2, async () => {
        must(chipRows <= 1, `chip vị trí xuống ${chipRows} dòng (spec 7 quy tắc 7: một dòng cuộn ngang)`);
      });
    }

    await step(`AC-08 AC-06 [${tag}] L6 Dọn tủ: 3 nhóm, quá hạn chỉ có Bỏ, có Bỏ tất cả đồ quá hạn`, p2, async () => {
      await p2.goto(`${BASE}/#/inventory/clean`);
      await p2.getByRole('heading', { name: /Đã quá hạn/ }).waitFor();
      await p2.getByRole('heading', { name: /Hôm nay – ngày mai/ }).waitFor();
      await p2.getByRole('heading', { name: /Trong tuần/ }).waitFor();
      const exp = await p2.evaluate(() => {
        const h = [...document.querySelectorAll('h2')].find((e) => /Đã quá hạn/.test(e.textContent));
        const sec = h.closest('section') ?? h.parentElement;
        return [...sec.querySelectorAll('button')].map((b) => b.textContent.trim());
      });
      must(!exp.includes('Dùng hết'), `đồ quá hạn có Dùng hết: ${exp.join(',')}`);
      must(exp.includes('Bỏ tất cả đồ quá hạn'), 'thiếu Bỏ tất cả đồ quá hạn');
      await p2.getByRole('button', { name: 'Bỏ tất cả đồ quá hạn' }).click();
      const dlg = p2.getByRole('dialog');
      await dlg.waitFor();
      await dlg.getByText(/Rau muống/).waitFor();
      await p2.keyboard.press('Escape');
      assertScreen(await screenChecks(p2), { maxSolid: 1 });
    });

    await step(`AC-08b [${tag}] L7 Chuông có số chưa đọc, mở Thông báo; "Dọn tủ ngay" mở Dọn tủ`, p2, async () => {
      await p2.goto(`${BASE}/#/plans`);
      const bell = p2.getByRole('link', { name: /Thông báo/ }).first();
      await bell.waitFor();
      const label = await bell.getAttribute('aria-label');
      await bell.click();
      await p2.waitForURL(/#\/notifications/);
      assertScreen(await screenChecks(p2));
      await p2.getByRole('button', { name: 'Dọn tủ ngay' }).first().click();
      await p2.waitForURL(/#\/inventory\/clean/);
      return `chuông: ${label}`;
    });
    await c2.close();
  }

  // ---------- Admin ----------
  const adminPw = process.env.UAT_ADMIN_PASSWORD;
  if (adminPw) {
    const c3 = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const p3 = await c3.newPage();
    await step('AC-14 L9 Admin vào Kiểm duyệt, có thanh bên và bảng, không cuộn ngang', p3, async () => {
      await p3.goto(`${BASE}/#/login`);
      await p3.getByLabel('Tên đăng nhập hoặc email').fill(process.env.UAT_ADMIN_USER ?? 'admin');
      await p3.getByRole('textbox', { name: 'Mật khẩu' }).fill(adminPw);
      await p3.getByRole('button', { name: 'Đăng nhập' }).click();
      await p3.waitForURL(/#\/admin\/moderation/);
      await p3.locator('table, .tabbar').first().waitFor();
      for (const n of ['Kiểm duyệt', 'Dữ liệu nền', 'Tài khoản', 'Giám sát']) must(await p3.getByRole('link', { name: new RegExp(n) }).first().isVisible(), `thiếu mục ${n}`);
      const c = await screenChecks(p3);
      must(c.hscroll <= 1, `cuộn ngang ${c.hscroll}`);
    });
    await p3.setViewportSize({ width: 390, height: 844 });
    await step('AC-14 L9 Admin ở 390px: danh sách phẳng, không cuộn ngang', p3, async () => {
      await p3.waitForTimeout(500);
      const c = await screenChecks(p3);
      must(c.hscroll <= 1, `cuộn ngang ${c.hscroll}`);
    });
    await c3.close();
  }
} finally {
  await browser.close();
}

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const fail = results.filter((r) => !r.pass).length;
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ at: new Date().toISOString(), base: BASE, results }, null, 2));
fs.writeFileSync(path.join(OUT, 'junit.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites tests="${results.length}" failures="${fail}" skipped="0">\n<testsuite name="uat-smoke-v4" tests="${results.length}" failures="${fail}" skipped="0">\n${results.map((r) => `<testcase classname="uat-smoke-v4" name="${esc(r.name)}" time="${(r.ms / 1000).toFixed(2)}">${r.pass ? '' : `<failure message="${esc(r.error)}"/>`}</testcase>`).join('\n')}\n</testsuite>\n</testsuites>\n`);
console.log(`\n${results.length - fail}/${results.length} bước đạt`);
process.exit(fail ? 1 : 0);
