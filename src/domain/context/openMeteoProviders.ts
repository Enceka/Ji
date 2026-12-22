import { formatLocalDateKey } from '@/domain/recording/recordingService';
import type { ContextData, ContextProvider, ContextQuery, HttpFetcher } from './types';

export const LIVE_WEATHER_WINDOW_MS = 3 * 60 * 60 * 1000;

export const OPEN_METEO_FORECAST_BASE = 'https://api.open-meteo.com/v1/forecast';
export const OPEN_METEO_ARCHIVE_BASE = 'https://archive-api.open-meteo.com/v1/archive';
export const OPEN_METEO_AQI_BASE = 'https://air-quality-api.open-meteo.com/v1/air-quality';

export function isHistoricalBackfill(occurredAt: number, nowMs: number = Date.now()): boolean {
  return Math.abs(nowMs - occurredAt) > LIVE_WEATHER_WINDOW_MS;
}

function formatHourKey(tsMs: number): string {
  const d = new Date(tsMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:00`;
}

function findClosestHourIndex(times: string[], targetTsMs: number): number {
  if (times.length === 0) return -1;
  const exactKey = formatHourKey(targetTsMs);
  const exactIdx = times.indexOf(exactKey);
  if (exactIdx !== -1) return exactIdx;

  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < times.length; i += 1) {
    const parsed = Date.parse(times[i]);
    if (Number.isNaN(parsed)) continue;
    const diff = Math.abs(parsed - targetTsMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function toNumberOrNull(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return null;
}

function compute24hTempDelta(temps: unknown[], idx: number): number | null {
  const start = Math.max(0, idx - 23);
  const slice = temps.slice(start, idx + 1).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (slice.length < 2) return null;
  const minT = Math.min(...slice);
  const maxT = Math.max(...slice);
  return Math.round((maxT - minT) * 10) / 10;
}

interface OpenMeteoHourlyWeatherResponse {
  hourly?: {
    time?: string[];
    temperature_2m?: (number | null)[];
    relative_humidity_2m?: (number | null)[];
    surface_pressure?: (number | null)[];
    weather_code?: (number | null)[];
  };
}

interface OpenMeteoHourlyAqiResponse {
  hourly?: {
    time?: string[];
    pm2_5?: (number | null)[];
    us_aqi?: (number | null)[];
  };
}

const defaultFetcher: HttpFetcher = (url) => fetch(url);

/**
 * Open-Meteo 天气采集器（免 API Key）：
 * - 发生时间在 3 小时内：调用 Forecast API（实时 + 过去 24h）
 * - 发生时间早于 3 小时（补记）：自动路由至 Historical Archive API 回填对应小时天气与 24h 温差
 */
export class OpenMeteoWeatherProvider implements ContextProvider {
  readonly key = 'open_meteo_weather';

  constructor(private readonly fetcher: HttpFetcher = defaultFetcher) {}

  async fetch(query: ContextQuery): Promise<ContextData | null> {
    const historical = isHistoricalBackfill(query.occurredAt, query.nowMs);
    const { latitude, longitude, label } = query.location;

    let url: string;
    if (historical) {
      const startDate = formatLocalDateKey(query.occurredAt - 24 * 60 * 60 * 1000);
      const endDate = formatLocalDateKey(query.occurredAt);
      url =
        `${OPEN_METEO_ARCHIVE_BASE}?latitude=${latitude}&longitude=${longitude}` +
        `&start_date=${startDate}&end_date=${endDate}` +
        `&hourly=temperature_2m,relative_humidity_2m,surface_pressure,weather_code&timezone=auto`;
    } else {
      url =
        `${OPEN_METEO_FORECAST_BASE}?latitude=${latitude}&longitude=${longitude}` +
        `&past_days=1&forecast_days=1` +
        `&hourly=temperature_2m,relative_humidity_2m,surface_pressure,weather_code&timezone=auto`;
    }

    const res = await this.fetcher(url);
    if (!res.ok) {
      throw new Error(`Open-Meteo weather request failed (${res.status})`);
    }
    const payload = (await res.json()) as OpenMeteoHourlyWeatherResponse;
    const times = payload.hourly?.time ?? [];
    if (times.length === 0) return null;

    const idx = findClosestHourIndex(times, query.occurredAt);
    if (idx < 0) return null;

    const temps = payload.hourly?.temperature_2m ?? [];
    const hums = payload.hourly?.relative_humidity_2m ?? [];
    const pressures = payload.hourly?.surface_pressure ?? [];
    const codes = payload.hourly?.weather_code ?? [];

    const codeVal = toNumberOrNull(codes[idx]);

    return {
      providerKey: this.key,
      sourceMode: historical ? 'historical' : 'live',
      capturedAt: query.nowMs,
      latitude,
      longitude,
      locationLabel: label,
      temperatureC: toNumberOrNull(temps[idx]),
      humidityPct: toNumberOrNull(hums[idx]),
      pressureHpa: toNumberOrNull(pressures[idx]),
      tempDelta24hC: compute24hTempDelta(temps, idx),
      weatherCode: codeVal != null ? String(codeVal) : null,
      rawPayloadJson: JSON.stringify({
        endpoint: historical ? 'archive' : 'forecast',
        matchedTime: times[idx],
        temperature_2m: temps[idx] ?? null,
        relative_humidity_2m: hums[idx] ?? null,
        surface_pressure: pressures[idx] ?? null,
        weather_code: codes[idx] ?? null,
      }),
    };
  }
}

/**
 * Open-Meteo 空气质量采集器（免 API Key）：采集 PM2.5 与 AQI，单字段缺失优雅返回 null。
 */
export class OpenMeteoAirQualityProvider implements ContextProvider {
  readonly key = 'open_meteo_aqi';

  constructor(private readonly fetcher: HttpFetcher = defaultFetcher) {}

  async fetch(query: ContextQuery): Promise<ContextData | null> {
    const historical = isHistoricalBackfill(query.occurredAt, query.nowMs);
    const { latitude, longitude, label } = query.location;

    const dateKey = formatLocalDateKey(query.occurredAt);
    const url = historical
      ? `${OPEN_METEO_AQI_BASE}?latitude=${latitude}&longitude=${longitude}&start_date=${dateKey}&end_date=${dateKey}&hourly=pm2_5,us_aqi&timezone=auto`
      : `${OPEN_METEO_AQI_BASE}?latitude=${latitude}&longitude=${longitude}&past_days=1&forecast_days=1&hourly=pm2_5,us_aqi&timezone=auto`;

    const res = await this.fetcher(url);
    if (!res.ok) {
      throw new Error(`Open-Meteo AQI request failed (${res.status})`);
    }
    const payload = (await res.json()) as OpenMeteoHourlyAqiResponse;
    const times = payload.hourly?.time ?? [];
    if (times.length === 0) return null;

    const idx = findClosestHourIndex(times, query.occurredAt);
    if (idx < 0) return null;

    const pm25 = toNumberOrNull(payload.hourly?.pm2_5?.[idx]);
    const aqi = toNumberOrNull(payload.hourly?.us_aqi?.[idx]);
    if (pm25 == null && aqi == null) return null;

    return {
      providerKey: this.key,
      sourceMode: historical ? 'historical' : 'live',
      capturedAt: query.nowMs,
      latitude,
      longitude,
      locationLabel: label,
      pm25,
      aqi: aqi != null ? Math.round(aqi) : null,
      rawPayloadJson: JSON.stringify({
        endpoint: 'air-quality',
        matchedTime: times[idx],
        pm2_5: pm25,
        us_aqi: aqi,
      }),
    };
  }
}
