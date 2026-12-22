import { describe, expect, it } from 'vitest';
import { SqliteStore } from '@/db/sqliteStore';
import { RecordingService } from '@/domain/recording/recordingService';
import {
  evaluateReminderDecision,
  ReminderService,
  type NotificationScheduler,
  type ScheduledReminderTrigger,
} from '@/domain/reminders/reminderService';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

describe('ReminderService & Decision Policy', () => {
  it('evaluates non-intrusive reminder decisions accurately', () => {
    const nineThirty = new Date(2026, 11, 22, 9, 30, 0).getTime();
    const eightThirty = new Date(2026, 11, 22, 8, 30, 0).getTime();

    expect(
      evaluateReminderDecision({
        enabled: false,
        strategy: 'next_day_morning',
        triggerTimeHhmm: '09:00',
        targetDayHasEntries: false,
        targetDayDismissed: false,
        nowMs: nineThirty,
      })
    ).toEqual({ action: 'skip', reason: 'disabled' });

    expect(
      evaluateReminderDecision({
        enabled: true,
        strategy: 'next_day_morning',
        triggerTimeHhmm: '09:00',
        targetDayHasEntries: true,
        targetDayDismissed: false,
        nowMs: nineThirty,
      })
    ).toEqual({ action: 'skip', reason: 'already_recorded' });

    expect(
      evaluateReminderDecision({
        enabled: true,
        strategy: 'next_day_morning',
        triggerTimeHhmm: '09:00',
        targetDayHasEntries: false,
        targetDayDismissed: true,
        nowMs: nineThirty,
      })
    ).toEqual({ action: 'skip', reason: 'dismissed' });

    expect(
      evaluateReminderDecision({
        enabled: true,
        strategy: 'next_day_morning',
        triggerTimeHhmm: '09:00',
        targetDayHasEntries: false,
        targetDayDismissed: false,
        nowMs: eightThirty,
      })
    ).toEqual({ action: 'skip', reason: 'before_trigger_time' });

    expect(
      evaluateReminderDecision({
        enabled: true,
        strategy: 'next_day_morning',
        triggerTimeHhmm: '09:00',
        targetDayHasEntries: false,
        targetDayDismissed: false,
        nowMs: nineThirty,
      })
    ).toEqual({ action: 'notify', reason: 'due' });
  });

  it('skips recorded and dismissed dates when scheduling rolling 7-day reminders', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const recSvc = new RecordingService(store);
    const topic = await recSvc.createTopic({ name: '鼻炎鼻塞' });

    let latestTriggers: ScheduledReminderTrigger[] = [];
    const mockScheduler: NotificationScheduler = {
      async replaceSchedule(triggers) {
        latestTriggers = triggers;
      },
    };

    const remSvc = new ReminderService(store, mockScheduler);
    const nowMs = new Date(2026, 11, 22, 8, 0, 0).getTime();

    // Initially schedules 7 triggers starting today 09:00 (for yesterday Dec 21) through Dec 28 09:00
    await remSvc.syncSchedule(topic.id, nowMs);
    expect(latestTriggers).toHaveLength(7);
    expect(latestTriggers[0].targetDateKey).toBe('2026-12-21');

    // User records today (Dec 22) and dismisses yesterday (Dec 21)
    await recSvc.recordEvent({
      topicId: topic.id,
      occurredAt: new Date(2026, 11, 22, 8, 5, 0).getTime(),
      recordedAt: nowMs,
    });
    await recSvc.dismissYesterdayBackfill(topic.id, '2026-12-21');

    await remSvc.syncSchedule(topic.id, nowMs);
    const targetKeys = latestTriggers.map((t) => t.targetDateKey);
    expect(targetKeys).not.toContain('2026-12-21');
    expect(targetKeys).not.toContain('2026-12-22');
    expect(latestTriggers).toHaveLength(5);

    // Disabling rule clears all scheduled reminders
    await remSvc.updateRule(topic.id, { enabled: false }, nowMs);
    expect(latestTriggers).toHaveLength(0);
  });
});
