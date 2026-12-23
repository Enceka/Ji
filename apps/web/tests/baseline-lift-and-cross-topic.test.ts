import { describe, expect, it } from 'vitest';
import { SqliteStore } from '@/db/sqliteStore';
import type { DailyWeatherBaseline, EntryWithContext, EventEntry, EventTopic } from '@/db/types';
import { uuidv7 } from '@/db/uuidv7';
import { buildAnalysisDigest } from '@/domain/ai/digestBuilder';
import { analyzeLocalCorrelations } from '@/domain/analytics/correlations';
import { analyzeCrossTopicLinks } from '@/domain/analytics/crossTopic';
import { WeatherBaselineService } from '@/domain/context/baselineService';
import { OPEN_METEO_AQI_BASE, OPEN_METEO_ARCHIVE_BASE } from '@/domain/context/openMeteoProviders';
import type { HttpFetcher } from '@/domain/context/types';
import { formatLocalDateKey } from '@/domain/recording/recordingService';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

function makeTopic(name: string, seedOffset: number): EventTopic {
  const ts = 1767225600000 + seedOffset;
  return {
    id: uuidv7(ts),
    name,
    icon: '✦',
    colorToken: 'accent',
    severityScale: 5,
    quickTags: [],
    enabledProviders: ['open_meteo_weather'],
    isArchived: false,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
    deviceId: 'dev-sim',
    syncVersion: 1,
  };
}

function makeEntry(topic: EventTopic, dayIndex: number, severity = 3): EntryWithContext {
  const dt = new Date(2026, 0, 1 + dayIndex, 9, 0, 0, 0).getTime();
  const entry: EventEntry = {
    id: uuidv7(dt),
    topicId: topic.id,
    occurredAt: dt,
    recordedAt: dt + 1000,
    isBackfill: false,
    severity,
    tags: [],
    note: '',
    enrichmentStatus: 'done',
    updatedAt: dt,
    deletedAt: null,
    deviceId: 'dev-sim',
    syncVersion: 1,
  };
  return { entry, topic, contexts: [] };
}

describe('v0.4 Daily Weather Baseline, Relative Risk Lift & Cross-Topic Lag Links', () => {
  it('fetches and caches daily weather & PM2.5 baselines in SQLite idempotently', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();

    const mockFetcher: HttpFetcher = async (url) => {
      if (url.startsWith(OPEN_METEO_ARCHIVE_BASE)) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              daily: {
                time: ['2026-12-01', '2026-12-02'],
                temperature_2m_max: [10, 4],
                temperature_2m_min: [-2, -8],
              },
              hourly: {
                time: [
                  '2026-12-01T00:00',
                  '2026-12-01T12:00',
                  '2026-12-02T00:00',
                  '2026-12-02T12:00',
                ],
                relative_humidity_2m: [30, 26, 65, 55],
              },
            };
          },
        };
      }
      if (url.startsWith(OPEN_METEO_AQI_BASE)) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              hourly: {
                time: ['2026-12-01T08:00', '2026-12-01T18:00', '2026-12-02T08:00'],
                pm2_5: [80, 100, 24],
              },
            };
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const svc = new WeatherBaselineService(store, mockFetcher);
    const res = await svc.syncRange({
      cityKey: 'beijing',
      startDateKey: '2026-12-01',
      endDateKey: '2026-12-02',
    });

    expect(res.fetchedDays).toBe(2);
    expect(res.totalCachedDays).toBe(2);

    const rows = await store.listWeatherBaselines('beijing', '2026-12-01', '2026-12-02');
    expect(rows).toHaveLength(2);
    expect(rows[0].tempDeltaC).toBe(12);
    expect(rows[0].humidityMeanPct).toBe(28);
    expect(rows[0].pm25Mean).toBe(90);
    expect(rows[1].humidityMeanPct).toBe(60);
    expect(rows[1].pm25Mean).toBe(24);

    // SyncEnvelope stays lean (does NOT serialize regenerable baseline cache)
    const env = await store.exportSyncEnvelope();
    expect(JSON.stringify(env)).not.toContain('daily_weather_baseline');
  });

  it('computes accurate relative risk lift on a 365-day control-group dataset', () => {
    const rhinitis = makeTopic('鼻炎鼻塞', 1);
    const baselines: DailyWeatherBaseline[] = [];
    const entries: EntryWithContext[] = [];

    // 365 days: first 100 days are dry (humidity 25%), next 265 days are humid (humidity 55%)
    // Rhinitis happens on 40/100 dry days (40%) and 26/265 humid days (~9.81%) -> expected RR ≈ 4.08
    for (let i = 0; i < 365; i += 1) {
      const dt = new Date(2026, 0, 1 + i, 12, 0, 0, 0);
      const dateKey = formatLocalDateKey(dt.getTime());
      const isDry = i < 100;

      baselines.push({
        id: uuidv7(dt.getTime()),
        cityKey: 'beijing',
        dateKey,
        tempMinC: isDry ? 1 : 18,
        tempMaxC: isDry ? 13 : 24,
        tempDeltaC: isDry ? 12 : 6,
        humidityMeanPct: isDry ? 25 : 55,
        pm25Mean: isDry ? 85 : 30,
        updatedAt: dt.getTime(),
        deletedAt: null,
        deviceId: 'dev-sim',
        syncVersion: 1,
      });

      if ((isDry && i < 40) || (!isDry && (i - 100) < 26)) {
        entries.push(makeEntry(rhinitis, i, isDry ? 4 : 2));
      }
    }

    const report = analyzeLocalCorrelations(entries, baselines);
    expect(report.baselineDaysCount).toBe(365);

    const dryLift = report.riskLifts.find((r) => r.key === 'humidity_lt_35');
    expect(dryLift).toBeDefined();
    expect(dryLift!.exposedDays).toBe(100);
    expect(dryLift!.exposedEventDays).toBe(40);
    expect(dryLift!.controlDays).toBe(265);
    expect(dryLift!.controlEventDays).toBe(26);
    expect(dryLift!.exposedRate).toBe(0.4);
    expect(dryLift!.controlRate).toBe(0.1);
    expect(dryLift!.relativeRisk).toBeGreaterThan(4.0);
    expect(dryLift!.relativeRisk).toBeLessThan(4.15);
    expect(dryLift!.highlight).toBe(true);

    // Digest incorporates riskLifts cleanly within < 3000 chars
    const digest = buildAnalysisDigest({
      topicName: '鼻炎鼻塞',
      periodType: 'year',
      periodKey: '2026',
      entries,
      baselines,
    });
    expect(digest.riskLifts?.length).toBeGreaterThan(0);
    expect(JSON.stringify(digest).length).toBeLessThan(3000);
  });

  it('detects Lag-1 cross-topic correlation (afternoon coffee -> next-day migraine)', () => {
    const coffee = makeTopic('午后咖啡', 10);
    const migraine = makeTopic('偏头痛', 20);
    const allEntries: EntryWithContext[] = [];

    // 60-day span: coffee on days 0, 5, 10, 15, 20, 25, 30, 35, 40, 45 (10 days)
    // Migraine follows the NEXT day (Lag-1) on 7 of those 10 occasions, plus only 3 non-coffee days
    const coffeeDays = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45];
    const migraineDays = [1, 6, 11, 16, 21, 26, 31, 18, 38, 55];

    for (const d of coffeeDays) allEntries.push(makeEntry(coffee, d, 1));
    for (const d of migraineDays) allEntries.push(makeEntry(migraine, d, 3));

    const links = analyzeCrossTopicLinks({
      targetTopicId: migraine.id,
      topics: [coffee, migraine],
      allEntries,
    });

    expect(links).toHaveLength(1);
    expect(links[0].sourceTopicName).toBe('午后咖啡');
    expect(links[0].lagDays).toBe(1);
    expect(links[0].lagLabel).toBe('次日');
    expect(links[0].coOccurrenceDays).toBe(7);
    expect(links[0].exposedRate).toBe(0.7);
    expect(links[0].relativeRisk).toBeGreaterThan(8);
    expect(links[0].highlight).toBe(true);
  });
});
