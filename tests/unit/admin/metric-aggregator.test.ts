import { describe, expect, it } from 'vitest';
import type { MetricSample } from '../../../src/contracts/monitoring.js';
import { MetricAggregator } from '../../../src/domain/admin/metric-aggregator.js';

describe('T-28 Unit: MetricAggregator (slide 08 — equivalence & boundary values, DB-T19)', () => {
  const LAST_AT = '2026-11-20T03:04:00.000Z';

  it('returns MISSING with null values when source is unreachable (never fakes 0)', () => {
    const metrics = MetricAggregator.aggregate({
      status: 'MISSING',
      samples: [],
      lastCollectedAt: LAST_AT
    });

    expect(metrics).toEqual([
      {
        code: 'API_P95',
        value: null,
        unit: 'ms',
        status: 'MISSING',
        lastCollectedAt: LAST_AT,
        source: 'OPERATION_SAMPLE'
      },
      {
        code: 'API_ERROR_RATE',
        value: null,
        unit: 'ratio',
        status: 'MISSING',
        lastCollectedAt: LAST_AT,
        source: 'OPERATION_SAMPLE'
      }
    ]);
  });

  it('returns EMPTY with null values when period has 0 samples (never fakes 0%)', () => {
    const metrics = MetricAggregator.aggregate({
      status: 'OK',
      samples: [],
      lastCollectedAt: null
    });

    expect(metrics).toEqual([
      {
        code: 'API_P95',
        value: null,
        unit: 'ms',
        status: 'EMPTY',
        lastCollectedAt: null,
        source: 'OPERATION_SAMPLE'
      },
      {
        code: 'API_ERROR_RATE',
        value: null,
        unit: 'ratio',
        status: 'EMPTY',
        lastCollectedAt: null,
        source: 'OPERATION_SAMPLE'
      }
    ]);
  });

  it('handles 1 SUCCESS sample: AVAILABLE p95 and exact 0 error rate', () => {
    const metrics = MetricAggregator.aggregate({
      status: 'OK',
      samples: [{ responseMs: 42, outcome: 'SUCCESS', observedAt: LAST_AT }],
      lastCollectedAt: LAST_AT
    });

    expect(metrics[0]).toMatchObject({
      code: 'API_P95',
      value: '42',
      status: 'AVAILABLE'
    });
    expect(metrics[1]).toMatchObject({
      code: 'API_ERROR_RATE',
      value: '0',
      status: 'AVAILABLE'
    });
  });

  it('handles 1 ERROR sample: AVAILABLE p95 and error rate 1', () => {
    const metrics = MetricAggregator.aggregate({
      status: 'OK',
      samples: [{ responseMs: 150, outcome: 'ERROR', observedAt: LAST_AT }],
      lastCollectedAt: LAST_AT
    });

    expect(metrics[0]).toMatchObject({ code: 'API_P95', value: '150', status: 'AVAILABLE' });
    expect(metrics[1]).toMatchObject({ code: 'API_ERROR_RATE', value: '1', status: 'AVAILABLE' });
  });

  it('computes nearest-rank p95 on 20 unsorted samples (19th smallest) and exact ratio', () => {
    // 20 values: 10, 20, ..., 200 (reversed to verify sorting)
    const samples: MetricSample[] = Array.from({ length: 20 }, (_, i) => ({
      responseMs: (20 - i) * 10,
      outcome: i === 0 ? 'ERROR' : 'SUCCESS',
      observedAt: LAST_AT
    }));

    const metrics = MetricAggregator.aggregate({
      status: 'OK',
      samples,
      lastCollectedAt: LAST_AT
    });

    // ceil(0.95 * 20) = 19 -> 19th smallest is 190
    expect(metrics[0]?.value).toBe('190');
    // 1 / 20 = 0.05
    expect(metrics[1]?.value).toBe('0.05');
  });

  it('rounds repeating error ratio HALF_UP to 6 decimal places without floating-point artifacts', () => {
    const samples: MetricSample[] = [
      { responseMs: 100, outcome: 'ERROR', observedAt: LAST_AT },
      { responseMs: 200, outcome: 'SUCCESS', observedAt: LAST_AT },
      { responseMs: 300, outcome: 'SUCCESS', observedAt: LAST_AT }
    ];

    const metrics = MetricAggregator.aggregate({
      status: 'OK',
      samples,
      lastCollectedAt: LAST_AT
    });

    // ceil(0.95 * 3) = 3 -> 300
    expect(metrics[0]?.value).toBe('300');
    // 1 / 3 -> 0.333333
    expect(metrics[1]?.value).toBe('0.333333');
  });
});
