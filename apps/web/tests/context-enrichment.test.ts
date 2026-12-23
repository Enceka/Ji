import { describe, expect, it } from 'vitest';
import { SqliteStore } from '@/db/sqliteStore';
import { parseStoredCity, searchCities, serializeCity } from '@/domain/context/cities';
import {
  ContextEnrichmentPipeline,
  mergeContextSnapshots,
} from '@/domain/context/enrichmentPipeline';
import {
  OPEN_METEO_AQI_BASE,
  OPEN_METEO_ARCHIVE_BASE,
  OPEN_METEO_FORECAST_BASE,
  OpenMeteoAirQualityProvider,
  OpenMeteoWeatherProvider,
} from '@/domain/context/openMeteoProviders';
import type { HttpFetcher, LocationResolver } from '@/domain/context/types';
import { RecordingService } from '@/domain/recording/recordingService';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

const beijingResolver: LocationResolver = {
  async resolve() {
    return {
      latitude: 39.9042,
      longitude: 116.4074,
      label: '北京',
      source: 'city_preset',
    };
  },
};

describe('ContextEnrichmentPipeline & Open-Meteo Providers', () => {
  it('routes live recordings to Forecast API and backfill recordings to Historical Archive API', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const recSvc = new RecordingService(store);
    const topic = await recSvc.createTopic({ name: '鼻炎鼻塞' });

    const requestedUrls: string[] = [];
    const mockFetcher: HttpFetcher = async (url) => {
      requestedUrls.push(url);
      if (url.startsWith(OPEN_METEO_FORECAST_BASE)) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              hourly: {
                time: ['2026-12-21T09:00', '2026-12-22T06:00', '2026-12-22T09:00'],
                temperature_2m: [8.0, -3.0, 1.0],
                relative_humidity_2m: [40, 26, 24],
                surface_pressure: [1018, 1022, 1023],
                weather_code: [1, 0, 0],
              },
            };
          },
        };
      }
      if (url.startsWith(OPEN_METEO_ARCHIVE_BASE)) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              hourly: {
                time: ['2026-12-18T14:00', '2026-12-19T06:00', '2026-12-19T09:00'],
                temperature_2m: [6.0, -6.0, -4.0],
                relative_humidity_2m: [35, 22, 21],
                surface_pressure: [1015, 1025, 1026],
                weather_code: [3, 2, 2],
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
                time: ['2026-12-19T09:00', '2026-12-22T09:00'],
                pm2_5: [82.4, 38.1],
                us_aqi: [112, 46],
              },
            };
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const pipeline = new ContextEnrichmentPipeline(store, beijingResolver, [
      new OpenMeteoWeatherProvider(mockFetcher),
      new OpenMeteoAirQualityProvider(mockFetcher),
    ]);

    const nowMs = new Date(2026, 11, 22, 9, 15, 0).getTime();

    // 1. Live recording (15 mins ago)
    const liveEntry = await recSvc.recordEvent({
      topicId: topic.id,
      occurredAt: new Date(2026, 11, 22, 9, 0, 0).getTime(),
      recordedAt: nowMs,
    });
    expect(await pipeline.enrichEntry(liveEntry.id, nowMs)).toBe(true);

    // 2. Backfill recording (3 days ago: Dec 19, 09:00)
    const backfillEntry = await recSvc.recordEvent({
      topicId: topic.id,
      occurredAt: new Date(2026, 11, 19, 9, 0, 0).getTime(),
      recordedAt: nowMs,
    });
    expect(await pipeline.enrichEntry(backfillEntry.id, nowMs)).toBe(true);

    expect(requestedUrls.some((u) => u.startsWith(OPEN_METEO_FORECAST_BASE))).toBe(true);
    expect(
      requestedUrls.some(
        (u) => u.startsWith(OPEN_METEO_ARCHIVE_BASE) && u.includes('end_date=2026-12-19')
      )
    ).toBe(true);

    const liveSnaps = await store.listContextsByEntryIds([liveEntry.id]);
    const liveSummary = mergeContextSnapshots(liveSnaps);
    expect(liveSummary?.sourceMode).toBe('live');
    expect(liveSummary?.weatherText).toBe('晴');
    expect(liveSummary?.temperatureC).toBe(1.0);
    expect(liveSummary?.humidityPct).toBe(24);
    expect(liveSummary?.tempDelta24hC).toBe(11);
    expect(liveSummary?.pm25).toBe(38.1);

    const backfillSnaps = await store.listContextsByEntryIds([backfillEntry.id]);
    const backfillSummary = mergeContextSnapshots(backfillSnaps);
    expect(backfillSummary?.sourceMode).toBe('historical');
    expect(backfillSummary?.weatherText).toBe('多云');
    expect(backfillSummary?.temperatureC).toBe(-4.0);
    expect(backfillSummary?.tempDelta24hC).toBe(12);
    expect(backfillSummary?.pm25).toBe(82.4);
  });

  it('keeps entry pending while offline and backfills automatically once network recovers', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const recSvc = new RecordingService(store);
    const topic = await recSvc.createTopic({ name: '鼻炎鼻塞' });

    let online = false;
    const flakyFetcher: HttpFetcher = async (url) => {
      if (!online) throw new Error('Network unreachable');
      if (url.startsWith(OPEN_METEO_AQI_BASE)) {
        // Simulate AQI endpoint returning 503 while weather succeeds
        return { ok: false, status: 503, async json() { return {}; } };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            hourly: {
              time: ['2026-12-22T09:00'],
              temperature_2m: [0.5],
              relative_humidity_2m: [25],
              surface_pressure: [1020],
              weather_code: [0],
            },
          };
        },
      };
    };

    const pipeline = new ContextEnrichmentPipeline(store, beijingResolver, [
      new OpenMeteoWeatherProvider(flakyFetcher),
      new OpenMeteoAirQualityProvider(flakyFetcher),
    ]);

    const nowMs = new Date(2026, 11, 22, 9, 10, 0).getTime();
    const entry = await recSvc.recordEvent({
      topicId: topic.id,
      occurredAt: new Date(2026, 11, 22, 9, 0, 0).getTime(),
      recordedAt: nowMs,
    });

    // Offline attempt fails gracefully without throwing, entry stays pending
    expect(await pipeline.enrichEntry(entry.id, nowMs)).toBe(false);
    const stillPending = await store.getEntryById(entry.id);
    expect(stillPending?.enrichmentStatus).toBe('pending');

    // Network recovers -> queue processes pending entry even if AQI fails
    online = true;
    const processed = await pipeline.processPendingQueue(10, nowMs);
    expect(processed).toBe(1);

    const updated = await store.getEntryById(entry.id);
    expect(updated?.enrichmentStatus).toBe('done');
    const summary = mergeContextSnapshots(await store.listContextsByEntryIds([entry.id]));
    expect(summary?.temperatureC).toBe(0.5);
    expect(summary?.pm25).toBeNull();
  });

  it('supports Nominatim district disambiguation, Open-Meteo fallback, and custom geocoding URLs', async () => {
    // 1. Default Nominatim disambiguates same-name districts by administrative hierarchy
    const mockNominatim: HttpFetcher = async (url) => {
      expect(url).toContain('nominatim.openstreetmap.org');
      return {
        ok: true,
        status: 200,
        async json() {
          return [
            {
              name: '朝阳区',
              display_name: '朝阳区, 北京市, 中国',
              lat: '39.9219',
              lon: '116.4435',
              class: 'boundary',
              type: 'administrative',
            },
            {
              name: '朝阳区',
              display_name: '朝阳区, 长春市, 吉林省, 130012, 中国',
              lat: '43.8334',
              lon: '125.2880',
              class: 'boundary',
              type: 'administrative',
            },
            {
              name: '朝阳站',
              display_name: '朝阳站, 北京市, 中国',
              lat: '39.94',
              lon: '116.50',
              class: 'railway',
              type: 'station',
            },
          ];
        },
      };
    };

    const nomHits = await searchCities('朝阳区', mockNominatim);
    expect(nomHits).toHaveLength(2);
    expect(nomHits[0].label).toBe('朝阳区');
    expect(nomHits[0].region).toBe('北京市 · 中国');
    expect(nomHits[1].region).toBe('长春市 · 吉林省 · 中国');

    // 2. Open-Meteo selectable provider
    const mockOpenMeteo: HttpFetcher = async (url) => {
      expect(url).toContain('geocoding-api.open-meteo.com');
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            results: [
              {
                name: '大理',
                admin1: '云南省',
                country: '中国',
                latitude: 25.6065,
                longitude: 100.2676,
              },
            ],
          };
        },
      };
    };

    const omHits = await searchCities('大理', mockOpenMeteo, {
      provider: 'open_meteo',
      customUrl: '',
    });
    expect(omHits).toHaveLength(1);
    expect(omHits[0].label).toBe('大理');

    // 3. Custom URL template with {query}
    let capturedCustomUrl = '';
    const mockCustom: HttpFetcher = async (url) => {
      capturedCustomUrl = url;
      return {
        ok: true,
        status: 200,
        async json() {
          return [
            {
              name: '浦东新区',
              display_name: '浦东新区, 上海市, 中国',
              lat: '31.2215',
              lon: '121.5444',
              class: 'boundary',
            },
          ];
        },
      };
    };

    const customHits = await searchCities('浦东新区', mockCustom, {
      provider: 'custom',
      customUrl: 'https://geo.example.com/find?kw={query}',
    });
    expect(capturedCustomUrl).toBe(
      `https://geo.example.com/find?kw=${encodeURIComponent('浦东新区')}`
    );
    expect(customHits[0].label).toBe('浦东新区');
    expect(customHits[0].region).toBe('上海市 · 中国');

    const stored = serializeCity(customHits[0]);
    const restored = parseStoredCity(stored, null);
    expect(restored.label).toBe('浦东新区');
    expect(restored.region).toBe('上海市 · 中国');
    expect(restored.latitude).toBeCloseTo(31.2215, 3);
  });
});
