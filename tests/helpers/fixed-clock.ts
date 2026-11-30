import type { BusinessDate, Clock, Instant } from '../../src/contracts/common.js';
import { APP_TIMEZONE, toBusinessDate, toInstantString } from '../../src/domain/shared/clock.js';

/**
 * Deterministic test-only Clock implementation moved out of production `src/`
 * (TKCT-BT-1.0, B2-05).
 */
export class FixedClock implements Clock {
  private current: Date;

  constructor(initial: Date | string, private readonly timeZone: string = APP_TIMEZONE) {
    const parsed = typeof initial === 'string' ? new Date(initial) : new Date(initial.getTime());
    if (Number.isNaN(parsed.getTime())) {
      throw new Error('Invalid FixedClock date');
    }
    this.current = parsed;
  }

  setNow(next: Date | string): void {
    const parsed = typeof next === 'string' ? new Date(next) : new Date(next.getTime());
    if (Number.isNaN(parsed.getTime())) {
      throw new Error('Invalid FixedClock date');
    }
    this.current = parsed;
  }

  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  nowInstant(): Instant {
    return toInstantString(this.current);
  }

  todayBusinessDate(): BusinessDate {
    return toBusinessDate(this.current, this.timeZone);
  }
}
