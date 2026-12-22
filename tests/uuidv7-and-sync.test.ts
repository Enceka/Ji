import { describe, expect, it } from 'vitest';
import { MemoryStore } from '@/db/memoryStore';
import { SqliteStore } from '@/db/sqliteStore';
import { isUuidv7, uuidv7 } from '@/db/uuidv7';
import { RecordingService } from '@/domain/recording/recordingService';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

describe('UUIDv7 & Sync-Ready Store', () => {
  it('generates valid monotonic UUIDv7 identifiers within the same millisecond', () => {
    const fixedTs = 1797948000000;
    const ids = Array.from({ length: 50 }, () => uuidv7(fixedTs));

    for (const id of ids) {
      expect(isUuidv7(id)).toBe(true);
    }

    const sorted = [...ids].sort();
    expect(ids).toEqual(sorted);
    expect(new Set(ids).size).toBe(50);
  });

  it('merges offline writes across SQLite and Web MemoryStore without collisions or tombstone resurrection', async () => {
    // Device A (Mobile SQLite)
    const storeA = new SqliteStore(createNodeSqliteExecutor());
    await storeA.init();
    const svcA = new RecordingService(storeA);

    // Device B (Web MemoryStore)
    const storeB = new MemoryStore(null);
    await storeB.init();
    const svcB = new RecordingService(storeB);

    const t0 = 1797900000000;
    const topicA = await svcA.createTopic({ name: '鼻炎鼻塞', icon: '🌬️' }, t0);
    const entryA1 = await svcA.recordEvent({
      topicId: topicA.id,
      occurredAt: t0 + 1000,
      recordedAt: t0 + 1000,
      severity: 3,
      tags: ['晨起喷嚏'],
      note: '设备 A 记录',
    });

    // Sync A -> B
    const envA1 = await storeA.exportSyncEnvelope(t0 + 2000);
    await storeB.mergeSyncEnvelope(envA1);

    // Device B records a new entry offline AND edits entryA1 later
    const entryB1 = await svcB.recordEvent({
      topicId: topicA.id,
      occurredAt: t0 + 3000,
      recordedAt: t0 + 3000,
      severity: 4,
      note: '设备 B 离线记录',
    });
    await svcB.updateEntry(entryA1.id, { note: '设备 B 修改备注' }, t0 + 5000);

    // Device A soft-deletes entryA1 even later (t0 + 8000)
    await svcA.softDeleteEntry(entryA1.id, t0 + 8000);

    // Bidirectional merge
    const envB = await storeB.exportSyncEnvelope(t0 + 9000);
    await storeA.mergeSyncEnvelope(envB);

    const envA2 = await storeA.exportSyncEnvelope(t0 + 9500);
    await storeB.mergeSyncEnvelope(envA2);

    // Both devices converge: entryB1 exists on both; entryA1 stays deleted (no resurrection)
    const activeA = await storeA.listEntries();
    const activeB = await storeB.listEntries();

    expect(activeA.map((e) => e.id)).toEqual([entryB1.id]);
    expect(activeB.map((e) => e.id)).toEqual([entryB1.id]);
    expect(activeA[0].note).toBe('设备 B 离线记录');
  });

  it('deduplicates context snapshots by (entry_id, provider_key)', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const svc = new RecordingService(store);
    const deviceId = await store.getDeviceId();

    const topic = await svc.createTopic({ name: '鼻炎鼻塞' }, 1797900000000);
    const entry = await svc.recordEvent({
      topicId: topic.id,
      occurredAt: 1797900001000,
      recordedAt: 1797900001000,
    });

    await store.upsertContextSnapshot({
      id: uuidv7(1797900002000),
      entryId: entry.id,
      providerKey: 'open_meteo_weather',
      sourceMode: 'live',
      capturedAt: 1797900002000,
      latitude: 39.9,
      longitude: 116.4,
      locationLabel: '北京',
      temperatureC: 2.5,
      humidityPct: 24,
      pressureHpa: 1022,
      tempDelta24hC: 11,
      aqi: 45,
      pm25: 38,
      weatherCode: '0',
      rawPayloadJson: null,
      updatedAt: 1797900002000,
      deletedAt: null,
      deviceId,
      syncVersion: 1,
    });

    // Upsert again for same (entryId, providerKey) with updated temp
    await store.upsertContextSnapshot({
      id: uuidv7(1797900003000),
      entryId: entry.id,
      providerKey: 'open_meteo_weather',
      sourceMode: 'live',
      capturedAt: 1797900003000,
      latitude: 39.9,
      longitude: 116.4,
      locationLabel: '北京',
      temperatureC: 1.0,
      humidityPct: 22,
      pressureHpa: 1023,
      tempDelta24hC: 12,
      aqi: 48,
      pm25: 40,
      weatherCode: '1',
      rawPayloadJson: null,
      updatedAt: 1797900003000,
      deletedAt: null,
      deviceId,
      syncVersion: 2,
    });

    const snapshots = await store.listContextsByEntryIds([entry.id]);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].temperatureC).toBe(1.0);
    expect(snapshots[0].humidityPct).toBe(22);
  });
});
