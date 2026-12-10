import { describe, expect, it } from 'vitest';
import { pickCategoryIcon } from '../../../src/presentation/web/client/components.js';

// Danh sách mua và Kho dùng chung một hàm, nên cùng danh mục phải ra cùng icon.
describe('pickCategoryIcon', () => {
  it.each([
    ['Rau củ', 'leaf'],
    ['Quả bơ', 'leaf'],
    ['Bơ sữa', 'milk'],
    ['Thịt cá', 'drumstick'],
    ['Trứng', 'egg'],
    ['Bún, mì', 'wheat'],
    ['Gia vị', 'utensils']
  ])('%s -> %s', (label, icon) => {
    expect(pickCategoryIcon(label).icon).toBe(icon);
  });
});
