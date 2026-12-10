import { describe, expect, it } from 'vitest';
import type { ExpiryReminderService } from '../../../src/application/reminders/expiry-reminder-service.js';
import { ReminderScheduler } from '../../../src/adapters/schedule/reminder-scheduler.js';
import type { ReminderRepository } from '../../../src/contracts/reminders.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

/** Startup catch-up: crashed RUNNING rows must not block the scan; nothing runs before the default 17:00 VN. */
function setup(runStatuses: readonly string[]) {
  const statuses = [...runStatuses];
  const calls: string[] = [];
  const service = {
    run: async (trigger: string) => {
      calls.push(trigger);
      return { runId: 'r', triggerType: trigger, businessDate: '2026-11-18', status: 'SUCCEEDED' };
    }
  } as unknown as ExpiryReminderService;
  const repo = {
    abandonStaleRunningRuns: async () => {
      let count = 0;
      for (let i = 0; i < statuses.length; i += 1) {
        if (statuses[i] === 'RUNNING') {
          statuses[i] = 'FAILED';
          count += 1;
        }
      }
      return count;
    },
    hasScheduledRunForDate: async (_d: string, o?: { includeRunning?: boolean }) =>
      statuses.some(
        (s) => s === 'SUCCEEDED' || s === 'PARTIAL' || (s === 'RUNNING' && o?.includeRunning !== false)
      )
  } as unknown as ReminderRepository;
  return { calls, statuses, scheduler: (iso: string) => new ReminderScheduler(service, repo, new FixedClock(iso)) };
}

describe('ReminderScheduler.runStartupCatchUp', () => {
  it('scans after 17:00 VN even if a crashed run left a RUNNING row for today', async () => {
    const { calls, scheduler } = setup(['RUNNING']);
    const res = await scheduler('2026-11-18T11:00:00.000Z').runStartupCatchUp(); // 18:00 VN
    expect(res.scheduledRun).not.toBeNull();
    expect(calls).toContain('SCHEDULED');
  });

  it('does not scan before 17:00 VN (restart at 01:30 must not send night-time reminders)', async () => {
    const { calls, scheduler } = setup([]);
    const res = await scheduler('2026-11-17T18:30:00.000Z').runStartupCatchUp(); // 01:30 VN
    expect(res.scheduledRun).toBeNull();
    expect(calls).not.toContain('SCHEDULED');
    expect(calls).toContain('RETRY');
  });

  it('skips when a finished run already exists for today', async () => {
    const { calls, scheduler } = setup(['SUCCEEDED']);
    const res = await scheduler('2026-11-18T11:00:00.000Z').runStartupCatchUp();
    expect(res.scheduledRun).toBeNull();
    expect(calls).not.toContain('SCHEDULED');
  });

  it('default schedule is 17:00 VN: 16:59 does not scan, 17:00 does', async () => {
    const before = setup([]);
    expect((await before.scheduler('2026-11-18T09:59:00.000Z').runStartupCatchUp()).scheduledRun).toBeNull();
    const at = setup([]);
    expect((await at.scheduler('2026-11-18T10:00:00.000Z').runStartupCatchUp()).scheduledRun).not.toBeNull();
  });

  it('reclaims orphaned RUNNING row on restart at 16:50 VN so 17:00 checkScheduledWindow still scans', async () => {
    const { calls, statuses, scheduler } = setup(['RUNNING']);
    const sched = scheduler('2026-11-18T09:50:00.000Z'); // 16:50 VN
    const catchUp = await sched.runStartupCatchUp(new Date('2026-11-18T09:50:00.000Z'));
    expect(catchUp.scheduledRun).toBeNull();
    expect(statuses).toEqual(['FAILED']);

    // At 17:00 VN, checkScheduledWindow sees no RUNNING/SUCCEEDED/PARTIAL run and executes SCHEDULED
    const at17 = await sched.checkScheduledWindow(new Date('2026-11-18T10:00:00.000Z'));
    expect(at17).not.toBeNull();
    expect(calls).toContain('SCHEDULED');
  });
});
