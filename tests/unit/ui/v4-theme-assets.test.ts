import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const css = fs.readFileSync(path.join(PUBLIC_DIR, 'styles.css'), 'utf8');
const sw = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8')) as Record<string, unknown>;

const FONT_FILES = ['400', '600', '700'].flatMap((w) =>
  ['latin', 'vietnamese'].map((s) => `be-vietnam-pro-${w}-${s}.woff2`)
);

/** Lấy nội dung các khối @media khớp điều kiện (đếm ngoặc). */
function mediaBlocks(source: string, condition: RegExp): string[] {
  const out: string[] = [];
  const re = /@media\s*([^{]+)\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    if (!condition.test(m[1] ?? '')) continue;
    let depth = 1;
    let i = re.lastIndex;
    while (i < source.length && depth > 0) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') depth -= 1;
      i += 1;
    }
    out.push(source.slice(re.lastIndex, i - 1));
  }
  return out;
}

function ruleBody(source: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|[\\s,}])${esc}\\s*\\{([^}]*)\\}`).exec(source);
  return m?.[1] ?? '';
}

describe('Theme xanh lá tươi và phông Be Vietnam Pro (AC-13)', () => {
  it('AC-13: token màu bảng xanh lá tươi có trong :root và màu thương hiệu cũ đã đổi', () => {
    const root = ruleBody(css, ':root');
    expect(root).toMatch(/--leaf:\s*#1e6b46/);
    expect(root).toMatch(/--paper:\s*#f5f6f1/);
    expect(root).toMatch(/--accent:\s*#1e6b46/);
    expect(root).toMatch(/--late:\s*#b3261e/);
    expect(root).toMatch(/--brand-primary:\s*#1e6b46/);
    expect(root).toMatch(/--r-frame:\s*14px/);
    expect(root).toMatch(/--r-control:\s*10px/);
    expect(root).toMatch(/--r-chip:\s*8px/);
  });

  it('nhãn ngắn không gãy dòng, dòng "Thêm…" không có biểu tượng đẩy lệch lề', () => {
    for (const selector of ['.btn', '.row__value']) {
      const bodies = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) =>
        m[1]!.split(',').some((s) => s.replace(/\/\*[\s\S]*?\*\//g, '').trim() === selector)
      );
      expect(bodies.some((m) => /white-space:\s*nowrap/.test(m[2]!)), selector).toBe(true);
    }
    const clientDir = path.resolve(process.cwd(), 'src/presentation/web/client');
    for (const file of fs.readdirSync(clientDir)) {
      const source = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(source, file).not.toMatch(/tone: 'add',\s*lead:|lead: createIcon\('plus'/);
    }
  });

  it('AC-13: bo góc 8–12px, không còn bo kiểu viên thuốc lớn', () => {
    const root = ruleBody(css, ':root');
    for (const token of ['--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--radius-pill']) {
      const m = new RegExp(`${token}:\\s*(\\d+)px`).exec(root);
      expect(m, token).not.toBeNull();
      const px = Number(m![1]);
      expect(px, token).toBeGreaterThanOrEqual(8);
      expect(px, token).toBeLessThanOrEqual(12);
    }
  });

  it('AC-13: phông tự host đủ 6 file, có @font-face và service worker cache', () => {
    for (const file of FONT_FILES) {
      expect(fs.existsSync(path.join(PUBLIC_DIR, 'fonts', file)), file).toBe(true);
      expect(css).toContain(`url("/fonts/${file}")`);
      expect(sw).toContain(`/fonts/${file}`);
    }
    expect(css.match(/@font-face/g)?.length).toBe(6);
    expect(css).toMatch(/font-family:\s*"Be Vietnam Pro"/);
    // SW chỉ cache file phông, không cache dữ liệu (dữ liệu nhà luôn phải mới).
    expect(sw).toMatch(/addEventListener\('fetch'/);
    expect(sw).toMatch(/startsWith\('\/fonts\/'\)/);
  });

  it('AC-13: theme-color của trang và manifest là màu xanh lá tươi', () => {
    expect(indexHtml).toContain('<meta name="theme-color" content="#1e6b46">');
    expect(manifest.theme_color).toBe('#1e6b46');
    expect(manifest.start_url).toBe('/#/notifications');
  });
});

describe('Chuyển động và thẻ lồng thẻ (AC-13: ui-audit C9, quy tắc 9)', () => {
  it('AC-13: không còn animation lặp vô hạn (khung xương loading-placeholder đứng yên)', () => {
    expect(css).not.toMatch(/infinite/);
    expect(ruleBody(css, '.skeleton-bar')).not.toMatch(/animation/);
  });

  it('AC-13: reduced-motion tắt mọi animation và transition bằng !important', () => {
    const blocks = mediaBlocks(css, /prefers-reduced-motion:\s*reduce/);
    expect(blocks.some((b) => /animation:\s*none\s*!important/.test(b) && /transition:\s*none\s*!important/.test(b))).toBe(true);
  });

  it('AC-13: bảng thu gọn ở ≤ 600px không vẽ từng dòng thành thẻ lồng trong thẻ', () => {
    const small = mediaBlocks(css, /max-width:\s*600px/).join('\n');
    const rowRule = /tbody tr,\s*\.data-table tbody tr\s*\{([^}]*)\}/.exec(small)?.[1] ?? '';
    expect(rowRule).not.toBe('');
    expect(rowRule).not.toMatch(/border-radius:\s*var\(--radius/);
    expect(rowRule).not.toMatch(/border:\s*1px solid/);
    expect(rowRule).not.toMatch(/background:\s*var\(--bg-app\)/);
  });
});

describe('Bố cục máy tính ≥ 1024px (AC-16)', () => {
  it('AC-16: từ 1024px khung app thành lưới có thanh bên 232px, thanh tab thành cột dọc và hiện mục Tài khoản', () => {
    const wide = mediaBlocks(css, /min-width:\s*1024px/).join('\n');
    expect(wide).toMatch(/\.app\s*\{[^}]*grid-template-columns:\s*232px minmax\(0,\s*1fr\)/);
    expect(wide).toMatch(/\.tabbar\s*\{[^}]*flex-direction:\s*column/);
    expect(wide).toMatch(/\.tabbar \.tab--account\s*\{[^}]*display:\s*flex/);
    expect(wide).toMatch(/max-width:\s*720px|100% - 720px/);
  });

  it('AC-16: dưới 1024px màn con ẩn thanh tab (no-tabs), khung phải chỉ ở ≥ 1024px', () => {
    const narrow = mediaBlocks(css, /max-width:\s*1023px/).join('\n');
    expect(narrow).toMatch(/\.no-tabs\s*>?\s*\.tabbar\s*\{[^}]*display:\s*none/);
    const wide = mediaBlocks(css, /min-width:\s*1024px/).join('\n');
    expect(wide).toMatch(/\.app\.has-pane\s*\{[^}]*grid-template-columns:\s*232px minmax\(0,\s*1fr\) var\(--pane\)/);
    expect(wide).toMatch(/\.sheet--pane\s*\{[^}]*position:\s*static[^}]*grid-column:\s*3/);
    expect(css).not.toMatch(/top:\s*57px/);
  });
});
