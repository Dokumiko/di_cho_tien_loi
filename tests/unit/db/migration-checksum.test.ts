import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { migrationChecksum, migrationChecksumMatches } from '../../../src/adapters/sql/migrator.js';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

describe('migration checksum không phụ thuộc CRLF/LF', () => {
  const lf = 'CREATE TABLE a (id int);\nCREATE TABLE b (id int);\n';
  const crlf = lf.replace(/\n/g, '\r\n');

  it('cùng nội dung LF và CRLF cho cùng checksum mới', () => {
    expect(migrationChecksum(crlf)).toBe(migrationChecksum(lf));
  });

  it('DB cũ đã ghi checksum nguyên văn (LF hoặc CRLF) vẫn khớp dù file checkout kiểu khác', () => {
    expect(migrationChecksumMatches(sha(lf), crlf)).toBe(true);
    expect(migrationChecksumMatches(sha(crlf), lf)).toBe(true);
  });

  it('nội dung thật sự đổi thì vẫn báo lệch', () => {
    expect(migrationChecksumMatches(sha(lf), lf + 'DROP TABLE a;\n')).toBe(false);
  });
});
