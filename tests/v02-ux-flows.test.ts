import { describe, expect, it } from 'vitest';
import { SqliteStore } from '@/db/sqliteStore';
import { getPresetCity } from '@/domain/context/cities';
import {
  ContextEnrichmentPipeline,
  mergeContextSnapshots,
} from '@/domain/context/enrichmentPipeline';
import {
  OPEN_METEO_ARCHIVE_BASE,
  OpenMeteoWeatherProvider,
} from '@/domain/context/openMeteoProviders';
import type { HttpFetcher, LocationResolver } from '@/domain/context/types';
import { RecordingService } from '@/domain/recording/recordingService';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

describe('v0.2 UX Flows (Topic Edit/Archive, Entry Edit, City Override, Theme Persistence)', () => {
  it('supports editing, archiving, and restoring event topics with syncVersion bumps', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const svc = new RecordingService(store);

    const topic = await svc.createTopic(
      { name: '午后咖啡', icon: '☕', severityScale: 3, quickTags: ['美式'] },
      1797900000000
    );

    const edited = await svc.updateTopic(
      topic.id,
      { name: '咖啡', severityScale: 1, quickTags: ['美式', '拿铁', '低因'] },
      1797900010000
    );
    expect(edited?.name).toBe('咖啡');
    expect(edited?.severityScale).toBe(1);
    expect(edited?.quickTags).toEqual(['美式', '拿铁', '低因']);
    expect(edited?.syncVersion).toBe(2);

    await svc.updateTopic(topic.id, { isArchived: true }, 1797900020000);
    expect(await svc.listTopics(false)).toHaveLength(0);
    expect(await svc.listTopics(true)).toHaveLength(1);

    await svc.updateTopic(topic.id, { isArchived: false }, 1797900030000);
    expect(await svc.listTopics(false)).toHaveLength(1);
  });

  it('recomputes isBackfill when entry occurredAt is edited and enriches with override city', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const svc = new RecordingService(store);
    const topic = await svc.createTopic({ name: '鼻炎鼻塞' }, 1797900000000);

    const nowMs = new Date(2026, 11, 23, 10, 0, 0).getTime();
    const entry = await svc.recordEvent({
      topicId: topic.id,
      occurredAt: nowMs - 10 * 60 * 1000,
      recordedAt: nowMs,
      severity: 2,
      note: '初始备注',
    });
    expect(entry.isBackfill).toBe(false);

    // Edit occurredAt to 2 days earlier -> automatically becomes backfill
    const twoDaysAgo = new Date(2026, 11, 21, 9, 0, 0).getTime();
    const updated = await svc.updateEntry(
      entry.id,
      { occurredAt: twoDaysAgo, severity: 4, note: '出差上海降温发作' },
      nowMs + 5000
    );
    expect(updated?.isBackfill).toBe(true);
    expect(updated?.severity).toBe(4);
    expect(updated?.syncVersion).toBe(2);

    // Override location to Shanghai (instead of default Beijing)
    const shanghai = getPresetCity('shanghai');
    let requestedUrl = '';
    const mockFetcher: HttpFetcher = async (url) => {
      requestedUrl = url;
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            hourly: {
              time: ['2026-12-21T09:00'],
              temperature_2m: [9.2],
              relative_humidity_2m: [66],
              surface_pressure: [1019],
              weather_code: [61],
            },
          };
        },
      };
    };

    const defaultBeijingResolver: LocationResolver = {
      async resolve() {
        const bj = getPresetCity('beijing');
        return { latitude: bj.latitude, longitude: bj.longitude, label: bj.label, source: 'city_preset' };
      },
    };

    const pipe = new ContextEnrichmentPipeline(store, defaultBeijingResolver, [
      new OpenMeteoWeatherProvider(mockFetcher),
    ]);

    const ok = await pipe.enrichEntry(entry.id, nowMs + 6000, {
      latitude: shanghai.latitude,
      longitude: shanghai.longitude,
      label: shanghai.label,
      source: 'city_preset',
    });
    expect(ok).toBe(true);
    expect(requestedUrl).toContain(OPEN_METEO_ARCHIVE_BASE);
    expect(requestedUrl).toContain(`latitude=${shanghai.latitude}`);

    const summary = mergeContextSnapshots(await store.listContextsByEntryIds([entry.id]));
    expect(summary?.locationLabel).toBe('上海');
    expect(summary?.weatherText).toBe('雨');
    expect(summary?.humidityPct).toBe(66);
  });

  it('persists theme preference in sync_metadata', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    expect(await store.getMeta('theme_preference')).toBeNull();
    await store.setMeta('theme_preference', 'dark');
    expect(await store.getMeta('theme_preference')).toBe('dark');
    await store.setMeta('theme_preference', 'system');
    expect(await store.getMeta('theme_preference')).toBe('system');
  });
});
