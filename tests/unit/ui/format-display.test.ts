import { describe, expect, it } from 'vitest';
import {
  formatDateTime,
  formatQtyWithUnit
} from '../../../src/presentation/web/client/components.js';

describe('formatQtyWithUnit', () => {
  it.each([
    ['500.000000', 'Gam (g)', '500 Gam (g)'],
    ['0.700000', 'Kg', '0.7 Kg'],
    ['1.250000', '', '1.25'],
    ['100', 'Gói', '100 Gói'],
    ['0.000000', '', '0'],
    ['-0.000000', '', '0'],
    ['-0', 'g', '0 g'],
    ['1.5e-10', 'kg', '1.5e-10 kg'],
    ['1.50e+10', '', '1.50e+10']
  ])('%s %s -> %s', (qty, unit, expected) => {
    expect(formatQtyWithUnit(qty, unit)).toBe(expected);
  });
});

describe('formatDateTime', () => {
  it('formats valid ISO timestamps into vi-VN 24-hour date/time string', () => {
    const formatted = formatDateTime('2026-11-25T10:30:00.000Z');
    expect(formatted).toContain('2026');
    expect(formatted).toMatch(/\d{2}:\d{2}/);
    expect(formatted).not.toContain('T10:30:00.000Z');
  });

  it('returns the original input unchanged for invalid dates', () => {
    expect(formatDateTime('not-a-date')).toBe('not-a-date');
    expect(formatDateTime('')).toBe('');
  });
});
