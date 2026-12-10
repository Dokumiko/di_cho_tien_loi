import { describe, expect, it } from 'vitest';
import {
  buildExpiryDigestCopy,
  isPushQuietHour
} from '../../../src/domain/reminders/expiry-policy.js';

// Giờ Việt Nam = UTC+7.
describe('isPushQuietHour (22:00–06:00 giờ VN)', () => {
  it.each([
    ['2026-11-18T14:59:00Z', '21:59', false],
    ['2026-11-18T15:00:00Z', '22:00', true],
    ['2026-11-18T16:30:00Z', '23:30', true],
    ['2026-11-18T22:59:00Z', '05:59', true],
    ['2026-11-18T23:00:00Z', '06:00', false],
    ['2026-11-18T10:00:00Z', '17:00', false]
  ])('%s (%s VN) -> %s', (iso, _vn, quiet) => {
    expect(isPushQuietHour(new Date(iso))).toBe(quiet);
  });
});

describe('buildExpiryDigestCopy', () => {
  const item = (enteredName: string, daysLeft: number) => ({ enteredName, expiryDate: '2026-11-20', daysLeft });

  it('một món: giữ nội dung nhắc từng lô', () => {
    expect(buildExpiryDigestCopy([item('Cà chua', 2)]).title).toBe('Sắp hết hạn (còn 2 ngày): Cà chua');
  });

  it('nhiều món: 1 tin, gần hạn trước, tối đa 3 tên rồi "và N món khác"', () => {
    const copy = buildExpiryDigestCopy([
      item('Sữa', 3), item('Thịt bò', 0), item('Cà chua', 2), item('Trứng', 1), item('Rau muống', 3)
    ]);
    expect(copy.title).toBe('5 món sắp hết hạn');
    expect(copy.body).toBe('Thịt bò (hôm nay), Trứng (còn 1 ngày), Cà chua (còn 2 ngày) và 2 món khác. Mở hộp thư để xem chi tiết.');
  });

  it('biên: mảng rỗng ném lỗi', () => {
    expect(() => buildExpiryDigestCopy([])).toThrow();
  });

  it('biên: đúng 3 món không có hậu tố "và 0 món khác"', () => {
    const copy = buildExpiryDigestCopy([item('Sữa', 2), item('Thịt bò', 0), item('Trứng', 1)]);
    expect(copy.title).toBe('3 món sắp hết hạn');
    expect(copy.body).toBe('Thịt bò (hôm nay), Trứng (còn 1 ngày), Sữa (còn 2 ngày). Mở hộp thư để xem chi tiết.');
    expect(copy.body).not.toContain('và 0 món khác');
  });

  it('biên: tên rỗng hoặc toàn khoảng trắng dùng nhãn mặc định "Thực phẩm"', () => {
    const copy = buildExpiryDigestCopy([item('   ', 0), item('', 1)]);
    expect(copy.title).toBe('2 món sắp hết hạn');
    expect(copy.body).toContain('Thực phẩm (hôm nay)');
    expect(copy.body).toContain('Thực phẩm (còn 1 ngày)');
  });
});
