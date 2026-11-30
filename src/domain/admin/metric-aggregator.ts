import { Decimal } from 'decimal.js';
import type { MetricSamplesResult, MetricView } from '../../contracts/monitoring.js';
import { ExactDecimal, formatCanonicalDecimal } from '../shared/decimal.js';

/**
 * Pure domain metric aggregator for UC-16 / ST-42 (TKCT-BT-1.0, API_Backend §5.5, DB-T19).
 *
 * Rules:
 * - `API_P95`: nearest-rank 95th percentile (`index = ceil(0.95 * n) - 1`, 0-based) in `ms`.
 * - `API_ERROR_RATE`: `ERROR / total` ratio in `[0, 1]` rounded HALF_UP to 6 decimal places.
 * - `EMPTY` (0 samples in period) and `MISSING` (telemetry source unreachable) ALWAYS produce
 *   `value: null` — NEVER fake `"0"`!
 * - `AVAILABLE` with 0 errors out of `N >= 1` samples produces `API_ERROR_RATE.value = "0"`.
 */
export class MetricAggregator {
  static aggregate(result: MetricSamplesResult): readonly MetricView[] {
    if (result.status === 'MISSING') {
      return [
        {
          code: 'API_P95',
          value: null,
          unit: 'ms',
          status: 'MISSING',
          lastCollectedAt: result.lastCollectedAt,
          source: 'OPERATION_SAMPLE'
        },
        {
          code: 'API_ERROR_RATE',
          value: null,
          unit: 'ratio',
          status: 'MISSING',
          lastCollectedAt: result.lastCollectedAt,
          source: 'OPERATION_SAMPLE'
        }
      ];
    }

    const total = result.samples.length;
    if (total === 0) {
      return [
        {
          code: 'API_P95',
          value: null,
          unit: 'ms',
          status: 'EMPTY',
          lastCollectedAt: result.lastCollectedAt,
          source: 'OPERATION_SAMPLE'
        },
        {
          code: 'API_ERROR_RATE',
          value: null,
          unit: 'ratio',
          status: 'EMPTY',
          lastCollectedAt: result.lastCollectedAt,
          source: 'OPERATION_SAMPLE'
        }
      ];
    }

    const sortedMs = result.samples
      .map((s) => (Number.isFinite(s.responseMs) && s.responseMs >= 0 ? Math.round(s.responseMs) : 0))
      .sort((a, b) => a - b);

    // Nearest-rank p95: 1-based rank = ceil(0.95 * N), 0-based index = rank - 1
    const p95Index = Math.min(total - 1, Math.max(0, Math.ceil(0.95 * total) - 1));
    const p95Value = formatCanonicalDecimal(new ExactDecimal(sortedMs[p95Index]!));

    let errorCount = 0;
    for (const sample of result.samples) {
      if (sample.outcome === 'ERROR') {
        errorCount += 1;
      }
    }

    const errorRateDec = new ExactDecimal(errorCount)
      .div(total)
      .toDecimalPlaces(6, Decimal.ROUND_HALF_UP);
    const errorRateValue = formatCanonicalDecimal(errorRateDec);

    return [
      {
        code: 'API_P95',
        value: p95Value,
        unit: 'ms',
        status: 'AVAILABLE',
        lastCollectedAt: result.lastCollectedAt,
        source: 'OPERATION_SAMPLE'
      },
      {
        code: 'API_ERROR_RATE',
        value: errorRateValue,
        unit: 'ratio',
        status: 'AVAILABLE',
        lastCollectedAt: result.lastCollectedAt,
        source: 'OPERATION_SAMPLE'
      }
    ];
  }
}
