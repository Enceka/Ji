import { formatLocalDateKey } from '@/domain/recording/recordingService';
import type {
  ContextData,
  ContextProvider,
  ContextQuery,
  HttpFetcher,
  QWeatherConfig,
} from './types';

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
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function compute24hTempDelta(temps: unknown[], idx: number): number | null {
  const start = Math.max(0, idx - 23);
  const slice = temps
    .slice(start, idx + 1)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (slice.length < 2) return null;
  const minT = Math.min(...slice);
  const maxT = Math.max(...slice);
  return round1(maxT - minT);
}

function compute24hPressureDelta(pressures: unknown[], idx: number): number | null {
  const curr = toNumberOrNull(pressures[idx]);
  if (curr == null) return null;
  const prevIdx = Math.max(0, idx - 24);
  if (prevIdx === idx) return null;
  const prev = toNumberOrNull(pressures[prevIdx]);
  if (prev == null) return null;
  return round1(curr - prev);
}

interface OpenMeteoHourlyWeatherResponse {
  hourly?: {
    time?: string[];
    temperature_2m?: (number | null)[];
    relative_humidity_2m?: (number | null)[];
    apparent_temperature?: (number | null)[];
    dew_point_2m?: (number | null)[];
    surface_pressure?: (number | null)[];
    precipitation?: (number | null)[];
    wind_speed_10m?: (number | null)[];
    weather_code?: (number | null)[];
  };
}

interface OpenMeteoHourlyAqiResponse {
  hourly?: {
    time?: string[];
    pm2_5?: (number | null)[];
    pm10?: (number | null)[];
    dust?: (number | null)[];
    ozone?: (number | null)[];
    nitrogen_dioxide?: (number | null)[];
    uv_index?: (number | null)[];
    us_aqi?: (number | null)[];
  };
}

const defaultFetcher: HttpFetcher = (url, init) => fetch(url, init);

/**
 * Open-Meteo 天气采集器（免 API Key）：
 * - 发生时间在 3 小时内：调用 Forecast API（实时 + 过去 24h）
 * - 发生时间早于 3 小时（补记）：自动路由至 Historical Archive API 回填对应小时天气、24h 温差与 24h 气压变化
 */
export class OpenMeteoWeatherProvider implements ContextProvider {
  readonly key = 'open_meteo_weather';

  constructor(private readonly fetcher: HttpFetcher = defaultFetcher) {}

  async fetch(query: ContextQuery): Promise<ContextData | null> {
    const historical = isHistoricalBackfill(query.occurredAt, query.nowMs);
    const { latitude, longitude, label } = query.location;

    const hourlyVars =
      'temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,surface_pressure,precipitation,wind_speed_10m,weather_code';

    let url: string;
    if (historical) {
      const startDate = formatLocalDateKey(query.occurredAt - 24 * 60 * 60 * 1000);
      const endDate = formatLocalDateKey(query.occurredAt);
      url =
        `${OPEN_METEO_ARCHIVE_BASE}?latitude=${latitude}&longitude=${longitude}` +
        `&start_date=${startDate}&end_date=${endDate}` +
        `&hourly=${hourlyVars}&timezone=auto`;
    } else {
      url =
        `${OPEN_METEO_FORECAST_BASE}?latitude=${latitude}&longitude=${longitude}` +
        `&past_days=1&forecast_days=1` +
        `&hourly=${hourlyVars}&timezone=auto`;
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
    const apparents = payload.hourly?.apparent_temperature ?? [];
    const dews = payload.hourly?.dew_point_2m ?? [];
    const pressures = payload.hourly?.surface_pressure ?? [];
    const precips = payload.hourly?.precipitation ?? [];
    const winds = payload.hourly?.wind_speed_10m ?? [];
    const codes = payload.hourly?.weather_code ?? [];

    const codeVal = toNumberOrNull(codes[idx]);
    const pressureDelta24hHpa = compute24hPressureDelta(pressures, idx);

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
        apparentTempC: toNumberOrNull(apparents[idx]),
        dewPointC: toNumberOrNull(dews[idx]),
        pressureDelta24hHpa,
        precipitationMm: toNumberOrNull(precips[idx]),
        windSpeedKmh: toNumberOrNull(winds[idx]),
      }),
    };
  }
}

/**
 * Open-Meteo 空气质量采集器（免 API Key）：采集 PM2.5、PM10、扬沙、臭氧、NO2、UV 与 AQI。
 */
export class OpenMeteoAirQualityProvider implements ContextProvider {
  readonly key = 'open_meteo_aqi';

  constructor(private readonly fetcher: HttpFetcher = defaultFetcher) {}

  async fetch(query: ContextQuery): Promise<ContextData | null> {
    const historical = isHistoricalBackfill(query.occurredAt, query.nowMs);
    const { latitude, longitude, label } = query.location;

    const hourlyVars = 'pm2_5,pm10,dust,ozone,nitrogen_dioxide,uv_index,us_aqi';
    const dateKey = formatLocalDateKey(query.occurredAt);
    const url = historical
      ? `${OPEN_METEO_AQI_BASE}?latitude=${latitude}&longitude=${longitude}&start_date=${dateKey}&end_date=${dateKey}&hourly=${hourlyVars}&timezone=auto`
      : `${OPEN_METEO_AQI_BASE}?latitude=${latitude}&longitude=${longitude}&past_days=1&forecast_days=1&hourly=${hourlyVars}&timezone=auto`;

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
    const pm10 = toNumberOrNull(payload.hourly?.pm10?.[idx]);
    const dust = toNumberOrNull(payload.hourly?.dust?.[idx]);
    const ozone = toNumberOrNull(payload.hourly?.ozone?.[idx]);
    const no2 = toNumberOrNull(payload.hourly?.nitrogen_dioxide?.[idx]);
    const uvIndex = toNumberOrNull(payload.hourly?.uv_index?.[idx]);
    const aqi = toNumberOrNull(payload.hourly?.us_aqi?.[idx]);

    if (
      pm25 == null &&
      aqi == null &&
      pm10 == null &&
      dust == null &&
      ozone == null &&
      no2 == null &&
      uvIndex == null
    ) {
      return null;
    }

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
        pm10,
        dust,
        ozone,
        no2,
        uvIndex,
      }),
    };
  }
}

export function normalizeQWeatherHost(rawHost: string): string {
  const trimmed = rawHost.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export async function testQWeatherConnection(
  config: QWeatherConfig,
  fetcher: HttpFetcher = defaultFetcher
): Promise<void> {
  const host = normalizeQWeatherHost(config.apiHost);
  const key = config.apiKey.trim();
  if (!host) throw new Error('请先填写和风天气接口域名（API Host）');
  if (!key) throw new Error('请先填写和风天气 API 密钥');

  const url = `${host}/weather/v1/current/39.90/116.41?lang=zh`;
  const res = await fetcher(url, { headers: { 'X-QW-Api-Key': key } });
  if (res.status === 401 || res.status === 403) {
    throw new Error('和风天气密钥无效或 API Host 未授权，请核对控制台配置');
  }
  if (!res.ok) {
    throw new Error(`和风天气连接失败（状态码 ${res.status}）`);
  }
  const data = (await res.json()) as { temperature?: { value?: number }; error?: { detail?: string } };
  if (data.error?.detail) {
    throw new Error(`和风天气返回错误：${data.error.detail}`);
  }
  if (data.temperature?.value == null) {
    throw new Error('和风天气响应格式异常，请核对接口域名');
  }
}

/**
 * 可选和风天气采集器（用户自填个人免费 Key + 专属 API Host）：
 * - 仅在实时记录（<= 3h）时启用，调用最新 V1 实况天气（/weather/v1/current）、V1 空气质量（/airquality/v1/current）与 V7 过敏/感冒指数（/v7/indices/1d?type=7,9）；
 * - 历史补记自动返回 null，由 Open-Meteo Archive 兜底。
 */
export class QWeatherProvider implements ContextProvider {
  readonly key = 'qweather_live';

  constructor(
    private readonly getConfig: () => QWeatherConfig,
    private readonly fetcher: HttpFetcher = defaultFetcher
  ) {}

  async fetch(query: ContextQuery): Promise<ContextData | null> {
    if (isHistoricalBackfill(query.occurredAt, query.nowMs)) return null;

    const cfg = this.getConfig();
    const host = normalizeQWeatherHost(cfg.apiHost);
    const apiKey = cfg.apiKey.trim();
    if (!host || !apiKey) return null;

    const { latitude, longitude, label } = query.location;
    const latStr = latitude.toFixed(2);
    const lonStr = longitude.toFixed(2);
    const headers = { 'X-QW-Api-Key': apiKey };

    const [weatherRes, airRes, indicesRes] = await Promise.allSettled([
      this.fetcher(`${host}/weather/v1/current/${latStr}/${lonStr}?lang=zh`, { headers }),
      this.fetcher(`${host}/airquality/v1/current/${latStr}/${lonStr}?lang=zh`, { headers }),
      this.fetcher(`${host}/v7/indices/1d?type=7,9&location=${lonStr},${latStr}&lang=zh`, { headers }),
    ]);

    let temperatureC: number | null = null;
    let humidityPct: number | null = null;
    let pressureHpa: number | null = null;
    let apparentTempC: number | null = null;
    let dewPointC: number | null = null;
    let windSpeedKmh: number | null = null;
    let precipitationMm: number | null = null;
    let uvIndex: number | null = null;
    let weatherText: string | null = null;

    if (weatherRes.status === 'fulfilled' && weatherRes.value.ok) {
      const w = (await weatherRes.value.json()) as {
        condition?: { text?: string };
        temperature?: { value?: number };
        feelsLike?: { value?: number };
        humidity?: number;
        pressure?: { value?: number };
        dewPoint?: { value?: number };
        wind?: { speed?: { value?: number; unit?: string } };
        precipitation?: { amount?: { value?: number } };
        uvIndex?: number;
      };
      const tVal = toNumberOrNull(w.temperature?.value);
      if (tVal != null) temperatureC = round1(tVal);
      const flVal = toNumberOrNull(w.feelsLike?.value);
      if (flVal != null) apparentTempC = round1(flVal);
      const humVal = toNumberOrNull(w.humidity);
      if (humVal != null) {
        humidityPct = humVal <= 1 ? Math.round(humVal * 100) : Math.round(humVal);
      }
      const pVal = toNumberOrNull(w.pressure?.value);
      if (pVal != null) pressureHpa = round1(pVal);
      const dewVal = toNumberOrNull(w.dewPoint?.value);
      if (dewVal != null) dewPointC = round1(dewVal);
      const windVal = toNumberOrNull(w.wind?.speed?.value);
      if (windVal != null) {
        windSpeedKmh = w.wind?.speed?.unit === 'm/s' ? round1(windVal * 3.6) : round1(windVal);
      }
      precipitationMm = toNumberOrNull(w.precipitation?.amount?.value);
      uvIndex = toNumberOrNull(w.uvIndex);
      weatherText = w.condition?.text?.trim() || null;
    }

    let aqi: number | null = null;
    let pm25: number | null = null;
    let pm10: number | null = null;
    let ozone: number | null = null;
    let no2: number | null = null;

    if (airRes.status === 'fulfilled' && airRes.value.ok) {
      const a = (await airRes.value.json()) as {
        indexes?: Array<{ code?: string; aqi?: number }>;
        pollutants?: Array<{ code?: string; concentration?: { value?: number } }>;
      };
      if (Array.isArray(a.indexes) && a.indexes.length > 0) {
        const cnIdx = a.indexes.find((x) => x.code === 'cn-mee') ?? a.indexes[0];
        const parsedAqi = toNumberOrNull(cnIdx?.aqi);
        if (parsedAqi != null) aqi = Math.round(parsedAqi);
      }
      if (Array.isArray(a.pollutants)) {
        for (const pol of a.pollutants) {
          const val = toNumberOrNull(pol.concentration?.value);
          if (val == null) continue;
          if (pol.code === 'pm2p5') pm25 = round1(val);
          else if (pol.code === 'pm10') pm10 = round1(val);
          else if (pol.code === 'o3') ozone = round1(val);
          else if (pol.code === 'no2') no2 = round1(val);
        }
      }
    }

    let allergyLevel: number | null = null;
    let allergyCategory: string | null = null;
    let fluLevel: number | null = null;
    let fluCategory: string | null = null;

    if (indicesRes.status === 'fulfilled' && indicesRes.value.ok) {
      const idxJson = (await indicesRes.value.json()) as {
        code?: string;
        daily?: Array<{ type?: string; level?: string; category?: string }>;
      };
      if (idxJson.code === '200' && Array.isArray(idxJson.daily)) {
        for (const item of idxJson.daily) {
          if (item.type === '7') {
            const lvl = toNumberOrNull(item.level);
            allergyLevel = lvl != null ? Math.round(lvl) : null;
            allergyCategory = item.category?.trim() || null;
          } else if (item.type === '9') {
            const lvl = toNumberOrNull(item.level);
            fluLevel = lvl != null ? Math.round(lvl) : null;
            fluCategory = item.category?.trim() || null;
          }
        }
      }
    }

    if (
      temperatureC == null &&
      humidityPct == null &&
      aqi == null &&
      pm25 == null &&
      allergyLevel == null
    ) {
      return null;
    }

    return {
      providerKey: this.key,
      sourceMode: 'live',
      capturedAt: query.nowMs,
      latitude,
      longitude,
      locationLabel: label,
      temperatureC,
      humidityPct,
      pressureHpa,
      aqi,
      pm25,
      rawPayloadJson: JSON.stringify({
        endpoint: 'qweather',
        weatherText,
        apparentTempC,
        dewPointC,
        windSpeedKmh,
        precipitationMm,
        uvIndex,
        pm10,
        ozone,
        no2,
        allergyLevel,
        allergyCategory,
        fluLevel,
        fluCategory,
      }),
    };
  }
}
