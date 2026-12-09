import { describe, expect, it } from 'vitest';
import type { ExpiryReminderService } from '../../../src/application/reminders/expiry-reminder-service.js';
import { ReminderScheduler } from '../../../src/adapters/schedule/reminder-scheduler.js';
import type { ReminderRepository } from '../../../src/contracts/reminders.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

/** Startup catch-up: crashed RUNNING rows must not block the scan; nothing runs before 08:00 VN. */
function setup(runStatuses: readonly string[]) {
  const calls: string[] = [];
  const service = {
    run: async (trigger: string) => {
      calls.push(trigger);
      return { runId: 'r', triggerType: trigger, status: 'SUCCEEDED' };
    }
  } as unknown as ExpiryReminderService;
  const repo = {
    hasScheduledRunForDate: async (_d: string, o?: { includeRunning?: boolean }) =>
      runStatuses.some((s) => s !== 'RUNNING' || o?.includeRunning !== false)
  } as unknown as ReminderRepository;
  return { calls, scheduler: (iso: string) => new ReminderScheduler(service, repo, new FixedClock(iso)) };
}

describe('ReminderScheduler.runStartupCatchUp', () => {
  it('scans after 08:00 VN even if a crashed run left a RUNNING row for today', async () => {
    const { calls, scheduler } = setup(['RUNNING']);
    const res = await scheduler('2026-11-18T02:00:00.000Z').runStartupCatchUp(); // 09:00 VN
    expect(res.scheduledRun).not.toBeNull();
    expect(calls).toContain('SCHEDULED');
  });

  it('does not scan before 08:00 VN (restart at 01:30 must not send night-time reminders)', async () => {
    const { calls, scheduler } = setup([]);
    const res = await scheduler('2026-11-17T18:30:00.000Z').runStartupCatchUp(); // 01:30 VN
    expect(res.scheduledRun).toBeNull();
    expect(calls).not.toContain('SCHEDULED');
    expect(calls).toContain('RETRY');
  });

  it('skips when a finished run already exists for today', async () => {
    const { calls, scheduler } = setup(['SUCCEEDED']);
    const res = await scheduler('2026-11-18T02:00:00.000Z').runStartupCatchUp();
    expect(res.scheduledRun).toBeNull();
    expect(calls).not.toContain('SCHEDULED');
  });
});
