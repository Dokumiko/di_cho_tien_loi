import { describe, expect, it } from 'vitest';
import { formatQtyWithUnit } from '../../../src/presentation/web/client/components.js';

describe('formatQtyWithUnit', () => {
  it.each([
    ['500.000000', 'Gam (g)', '500 Gam (g)'],
    ['0.700000', 'Kg', '0.7 Kg'],
    ['1.250000', '', '1.25'],
    ['100', 'Gói', '100 Gói'],
    ['0.000000', '', '0']
  ])('%s %s -> %s', (qty, unit, expected) => {
    expect(formatQtyWithUnit(qty, unit)).toBe(expected);
  });
});
