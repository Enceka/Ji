import { describe, expect, it } from 'vitest';
import { SqliteStore } from '@/db/sqliteStore';
import { RecordingService } from '@/domain/recording/recordingService';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

describe('RecordingService', () => {
  it('seeds default Chinese topics only once and supports live vs backfill entries', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const svc = new RecordingService(store);

    const topics = await svc.ensureDefaultTopics(1797900000000);
    expect(topics.map((t) => t.name)).toEqual(['鼻炎鼻塞', '偏头痛', '午后咖啡']);

    const rhinitis = topics[0];
    const now = new Date(2026, 11, 22, 10, 0, 0).getTime();

    // Live record
    const liveEntry = await svc.recordEvent({
      topicId: rhinitis.id,
      occurredAt: now - 10 * 60 * 1000,
      recordedAt: now,
      severity: 3,
      tags: ['单侧鼻塞', '晨起喷嚏'],
      note: '起床后鼻塞',
    });
    expect(liveEntry.isBackfill).toBe(false);
    expect(liveEntry.enrichmentStatus).toBe('pending');

    // Backfill record (24h earlier)
    const yesterday = now - 24 * 60 * 60 * 1000;
    const backfillEntry = await svc.recordEvent({
      topicId: rhinitis.id,
      occurredAt: yesterday,
      recordedAt: now,
      severity: 4,
      note: '补记昨天降温鼻塞',
    });
    expect(backfillEntry.isBackfill).toBe(true);
    expect(backfillEntry.occurredAt).toBe(yesterday);
    expect(backfillEntry.recordedAt).toBe(now);

    const recent = await svc.listRecentEntriesWithContext();
    expect(recent).toHaveLength(2);
    expect(recent[0].entry.id).toBe(liveEntry.id);
    expect(recent[1].entry.id).toBe(backfillEntry.id);
    expect(recent[0].topic?.name).toBe('鼻炎鼻塞');
  });

  it('tracks yesterday backfill reminder state and respects dismissal', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const svc = new RecordingService(store);

    const topic = await svc.createTopic({ name: '鼻炎鼻塞' });
    const now = new Date(2026, 11, 22, 9, 30, 0).getTime();

    // Initially yesterday has no record -> prompt needed
    const check1 = await svc.needsYesterdayBackfill(topic.id, now);
    expect(check1.needed).toBe(true);
    expect(check1.yesterdayKey).toBe('2026-12-21');

    // Dismissing marks yesterday as clear
    await svc.dismissYesterdayBackfill(topic.id, check1.yesterdayKey);
    const check2 = await svc.needsYesterdayBackfill(topic.id, now);
    expect(check2.needed).toBe(false);

    // Another topic with an actual yesterday entry also does not need backfill
    const topic2 = await svc.createTopic({ name: '偏头痛' });
    await svc.recordEvent({
      topicId: topic2.id,
      occurredAt: new Date(2026, 11, 21, 15, 0, 0).getTime(),
      recordedAt: now,
    });
    const check3 = await svc.needsYesterdayBackfill(topic2.id, now);
    expect(check3.needed).toBe(false);
  });
});
