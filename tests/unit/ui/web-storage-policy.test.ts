/**
 * Chính sách Web Storage ở client (.team/decisions.md, mục "Web Storage ở client", Hiệp duyệt 2026-12-12):
 * client chỉ lưu dữ liệu giao diện không nhạy cảm vào localStorage, mọi khoá có tiền tố `dctl`;
 * phiên, CSRF, token, mật khẩu không bao giờ nằm trong Web Storage (Hop_Dong_Noi_Bo.md, đoạn phiên).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUGGEST_CACHE_PREFIX, suggestionCacheKey } from '../../../src/presentation/web/client/home-today.js';
import { INSTALL_STRIP_KEY } from '../../../src/presentation/web/client/install-app.js';
import { pendingStowKey, tickStorageKey } from '../../../src/presentation/web/client/ui-06-list-detail.js';
import { pendingAddStorageKey } from '../../../src/presentation/web/client/ui-08-inventory.js';

const CLIENT_DIR = path.resolve(process.cwd(), 'src/presentation/web/client');

/** Module đã được rà: mọi khoá lưu của chúng đi qua các hàm/hằng kiểm ở dưới. */
const KNOWN_STORAGE_MODULES = ['home-today.ts', 'install-app.ts', 'ui-06-list-detail.ts', 'ui-08-inventory.ts'];

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('Web Storage ở client', () => {
  it('mọi khoá client ghi vào Web Storage bắt đầu bằng dctl', () => {
    const keys = [
      SUGGEST_CACHE_PREFIX,
      suggestionCacheKey('acc-1', 'scope-1'),
      INSTALL_STRIP_KEY,
      tickStorageKey('acc-1', 'list-1'),
      tickStorageKey(null, 'list-1'),
      pendingStowKey('acc-1', 'list-1'),
      pendingAddStorageKey('acc-1', 'scope-1'),
      pendingAddStorageKey(undefined, 'scope-1')
    ];
    for (const key of keys) expect(key.startsWith('dctl')).toBe(true);
  });

  it('chỉ các module đã rà mới ghi Web Storage; module mới phải thêm khoá vào test này', () => {
    const writers = fs
      .readdirSync(CLIENT_DIR)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => {
        const code = stripComments(fs.readFileSync(path.join(CLIENT_DIR, f), 'utf8'));
        return /\b(localStorage|sessionStorage)\b|\.setItem\s*\(/.test(code);
      })
      .sort();
    expect(writers).toEqual([...KNOWN_STORAGE_MODULES].sort());
  });

  it('module ghi Web Storage không đụng tới dữ liệu xác thực, khoá literal đều có tiền tố dctl', () => {
    for (const file of KNOWN_STORAGE_MODULES) {
      const code = stripComments(fs.readFileSync(path.join(CLIENT_DIR, file), 'utf8'));
      expect(code, file).not.toMatch(/csrf|token|session|password|\bsid\b/i);
      // setItem chỉ nhận biến khoá (dựng từ hằng/hàm đã kiểm), hoặc literal có tiền tố dctl.
      for (const m of code.matchAll(/\.setItem\s*\(\s*(['"`])([^'"`]*)\1/g)) {
        expect(m[2]!.startsWith('dctl'), `${file}: ${m[2]}`).toBe(true);
      }
      for (const m of code.matchAll(/\b[A-Z_]*(KEY|PREFIX)\s*=\s*(['"`])([^'"`]*)\2/g)) {
        expect(m[3]!.startsWith('dctl'), `${file}: ${m[3]}`).toBe(true);
      }
    }
  });
});
