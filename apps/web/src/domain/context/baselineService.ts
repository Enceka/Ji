import type { DailyWeatherBaseline, JiStore } from '@/db/types';
import { uuidv7 } from '@/db/uuidv7';
import { getPresetCity, type PresetCity } from './cities';
import { OPEN_METEO_AQI_BASE, OPEN_METEO_ARCHIVE_BASE } from './openMeteoProviders';
import type { HttpFetcher } from './types';

interface ArchiveBaselineWeatherPayload {
  daily?: {
    time?: string[];
    temperature_2m_max?: (number | null)[];
    temperature_2m_min?: (number | null)[];
  };
  hourly?: {
    time?: string[];
    relative_humidity_2m?: (number | null)[];
  };
}

interface ArchiveBaselineAqiPayload {
  hourly?: {
    time?: string[];
    pm2_5?: (number | null)[];
  };
}

function groupHourlyMeanByDate(
  times: string[] | undefined,
  values: (number | null)[] | undefined
): Map<string, number> {
  const sums = new Map<string, { total: number; count: number }>();
  if (!times || !values) return new Map();

  for (let i = 0; i < times.length; i += 1) {
    const val = values[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    const dateKey = times[i].slice(0, 10);
    const cur = sums.get(dateKey) ?? { total: 0, count: 0 };
    cur.total += val;
    cur.count += 1;
    sums.set(dateKey, cur);
  }

  const out = new Map<string, number>();
  for (const [dateKey, { total, count }] of sums.entries()) {
    out.set(dateKey, Math.round((total / count) * 10) / 10);
  }
  return out;
}

const defaultFetcher: HttpFetcher = (url) => fetch(url);

/**
 * 每日城市环境基线同步服务：
 * 批量拉取 Open-Meteo Archive 每日温差、日均湿度与日均 PM2.5，
 * 为本地统计提供「无发作日对照组」，用于计算真实相对风险倍数（Lift）。
 */
export class WeatherBaselineService {
  constructor(
    private readonly store: JiStore,
    private readonly fetcher: HttpFetcher = defaultFetcher
  ) {}

  async syncRange(params: {
    cityKey: string;
    city?: PresetCity;
    startDateKey: string;
    endDateKey: string;
    nowMs?: number;
  }): Promise<{ fetchedDays: number; totalCachedDays: number }> {
    const { cityKey, startDateKey, endDateKey } = params;
    const nowMs = params.nowMs ?? Date.now();
    const city = params.city ?? getPresetCity(cityKey);

    const weatherUrl =
      `${OPEN_METEO_ARCHIVE_BASE}?latitude=${city.latitude}&longitude=${city.longitude}` +
      `&start_date=${startDateKey}&end_date=${endDateKey}` +
      `&daily=temperature_2m_max,temperature_2m_min&hourly=relative_humidity_2m&timezone=auto`;

    const aqiUrl =
      `${OPEN_METEO_AQI_BASE}?latitude=${city.latitude}&longitude=${city.longitude}` +
      `&start_date=${startDateKey}&end_date=${endDateKey}` +
      `&hourly=pm2_5&timezone=auto`;

    const [weatherRes, aqiRes] = await Promise.allSettled([
      this.fetcher(weatherUrl),
      this.fetcher(aqiUrl),
    ]);

    if (weatherRes.status !== 'fulfilled' || !weatherRes.value.ok) {
      throw new Error('获取历史基线天气失败，请检查网络连接');
    }

    const weatherPayload = (await weatherRes.value.json()) as ArchiveBaselineWeatherPayload;
    const dailyDates = weatherPayload.daily?.time ?? [];
    const maxTemps = weatherPayload.daily?.temperature_2m_max ?? [];
    const minTemps = weatherPayload.daily?.temperature_2m_min ?? [];
    const humidityByDate = groupHourlyMeanByDate(
      weatherPayload.hourly?.time,
      weatherPayload.hourly?.relative_humidity_2m
    );

    let pm25ByDate = new Map<string, number>();
    if (aqiRes.status === 'fulfilled' && aqiRes.value.ok) {
      try {
        const aqiPayload = (await aqiRes.value.json()) as ArchiveBaselineAqiPayload;
        pm25ByDate = groupHourlyMeanByDate(aqiPayload.hourly?.time, aqiPayload.hourly?.pm2_5);
      } catch {
        // PM2.5 is optional for baseline
      }
    }

    const deviceId = await this.store.getDeviceId();
    const rows: DailyWeatherBaseline[] = dailyDates.map((dateKey, idx) => {
      const tMax = typeof maxTemps[idx] === 'number' ? maxTemps[idx]! : null;
      const tMin = typeof minTemps[idx] === 'number' ? minTemps[idx]! : null;
      const delta =
        tMax != null && tMin != null ? Math.round((tMax - tMin) * 10) / 10 : null;
      return {
        id: uuidv7(nowMs + idx),
        cityKey: city.key,
        dateKey,
        tempMinC: tMin,
        tempMaxC: tMax,
        tempDeltaC: delta,
        humidityMeanPct: humidityByDate.get(dateKey) ?? null,
        pm25Mean: pm25ByDate.get(dateKey) ?? null,
        updatedAt: nowMs,
        deletedAt: null,
        deviceId,
        syncVersion: 1,
      };
    });

    if (rows.length > 0) {
      await this.store.upsertWeatherBaselines(rows);
    }

    const allCached = await this.store.listWeatherBaselines(city.key, startDateKey, endDateKey);
    return { fetchedDays: rows.length, totalCachedDays: allCached.length };
  }
}
