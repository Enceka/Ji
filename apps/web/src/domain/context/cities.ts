import type { HttpFetcher } from './types';

export type GeocodingProvider = 'nominatim' | 'open_meteo' | 'custom';

export interface GeocodingConfig {
  provider: GeocodingProvider;
  customUrl: string;
}

export const DEFAULT_GEOCODING_CONFIG: GeocodingConfig = {
  provider: 'nominatim',
  customUrl: '',
};

export interface PresetCity {
  key: string;
  label: string;
  latitude: number;
  longitude: number;
  region?: string;
}

export const PRESET_CITIES: readonly PresetCity[] = [
  { key: 'beijing', label: '北京', latitude: 39.9042, longitude: 116.4074 },
  { key: 'shanghai', label: '上海', latitude: 31.2304, longitude: 121.4737 },
  { key: 'guangzhou', label: '广州', latitude: 23.1291, longitude: 113.2644 },
  { key: 'shenzhen', label: '深圳', latitude: 22.5431, longitude: 114.0579 },
  { key: 'hangzhou', label: '杭州', latitude: 30.2741, longitude: 120.1551 },
  { key: 'chengdu', label: '成都', latitude: 30.5728, longitude: 104.0668 },
  { key: 'wuhan', label: '武汉', latitude: 30.5928, longitude: 114.3055 },
  { key: 'nanjing', label: '南京', latitude: 32.0603, longitude: 118.7969 },
  { key: 'xian', label: '西安', latitude: 34.3416, longitude: 108.9398 },
  { key: 'chongqing', label: '重庆', latitude: 29.563, longitude: 106.5516 },
  { key: 'suzhou', label: '苏州', latitude: 31.2989, longitude: 120.5853 },
  { key: 'tianjin', label: '天津', latitude: 39.3434, longitude: 117.3616 },
  { key: 'changsha', label: '长沙', latitude: 28.2282, longitude: 112.9388 },
  { key: 'xiamen', label: '厦门', latitude: 24.4798, longitude: 118.0894 },
  { key: 'qingdao', label: '青岛', latitude: 36.0671, longitude: 120.3826 },
  { key: 'hefei', label: '合肥', latitude: 31.8206, longitude: 117.2272 },
  { key: 'zhengzhou', label: '郑州', latitude: 34.7466, longitude: 113.6253 },
  { key: 'fuzhou', label: '福州', latitude: 26.0745, longitude: 119.2965 },
  { key: 'kunming', label: '昆明', latitude: 25.0389, longitude: 102.7183 },
  { key: 'shenyang', label: '沈阳', latitude: 41.8057, longitude: 123.4315 },
];

export const DEFAULT_CITY_KEY = 'beijing';

export const NOMINATIM_SEARCH_BASE = 'https://nominatim.openstreetmap.org/search';
export const OPEN_METEO_GEOCODING_BASE = 'https://geocoding-api.open-meteo.com/v1/search';

export function getPresetCity(key?: string | null): PresetCity {
  if (!key) return PRESET_CITIES[0];
  return PRESET_CITIES.find((c) => c.key === key) ?? PRESET_CITIES[0];
}

export function buildCustomCityKey(latitude: number, longitude: number): string {
  return `custom_${latitude.toFixed(2)}_${longitude.toFixed(2)}`;
}

export function serializeCity(city: PresetCity): string {
  return JSON.stringify({
    key: city.key,
    label: city.label,
    latitude: city.latitude,
    longitude: city.longitude,
    ...(city.region ? { region: city.region } : {}),
  });
}

export function parseStoredCity(rawJson?: string | null, fallbackKey?: string | null): PresetCity {
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Partial<PresetCity>;
      if (
        typeof parsed.key === 'string' &&
        typeof parsed.label === 'string' &&
        parsed.label.trim().length > 0 &&
        typeof parsed.latitude === 'number' &&
        Number.isFinite(parsed.latitude) &&
        typeof parsed.longitude === 'number' &&
        Number.isFinite(parsed.longitude)
      ) {
        return {
          key: parsed.key,
          label: parsed.label.trim(),
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          region: typeof parsed.region === 'string' ? parsed.region : undefined,
        };
      }
    } catch {
      // Fallback to preset lookup
    }
  }
  return getPresetCity(fallbackKey);
}

interface NominatimItem {
  name?: string;
  display_name?: string;
  lat?: string;
  lon?: string;
  class?: string;
  type?: string;
  address?: {
    city?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

interface OpenMeteoGeoPayload {
  results?: Array<{
    name?: string;
    admin1?: string;
    admin2?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
  }>;
}

const defaultFetcher: HttpFetcher = (url) => fetch(url);

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function parseNominatimResults(payload: unknown): PresetCity[] {
  if (!Array.isArray(payload)) return [];
  const items = payload as NominatimItem[];
  const adminOnly = items.filter((x) => x.class === 'boundary' || x.class === 'place');
  const pool = adminOnly.length > 0 ? adminOnly : items;
  const seen = new Set<string>();
  const out: PresetCity[] = [];

  for (const item of pool) {
    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const rawName = (item.name || item.display_name?.split(',')[0] || '').trim();
    if (!rawName) continue;
    const label = rawName.split('/')[0].trim();

    // Extract clean administrative region hierarchy from display_name (excluding postcode & duplicate name)
    const displayParts = (item.display_name ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== rawName && s !== label && !/^\d{4,6}$/.test(s));
    const region = displayParts.slice(0, 3).join(' · ') || undefined;
    const dedupeKey = `${label}|${region ?? ''}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    out.push({
      key: buildCustomCityKey(lat, lon),
      label,
      latitude: round4(lat),
      longitude: round4(lon),
      region,
    });
  }
  return out;
}

function parseOpenMeteoResults(payload: unknown): PresetCity[] {
  const data = payload as OpenMeteoGeoPayload;
  const out: PresetCity[] = [];
  for (const item of data?.results ?? []) {
    if (
      typeof item.name !== 'string' ||
      typeof item.latitude !== 'number' ||
      typeof item.longitude !== 'number'
    ) {
      continue;
    }
    const regionParts = [item.admin2, item.admin1, item.country].filter(
      (x): x is string => typeof x === 'string' && x.length > 0 && x !== item.name
    );
    out.push({
      key: buildCustomCityKey(item.latitude, item.longitude),
      label: item.name,
      latitude: round4(item.latitude),
      longitude: round4(item.longitude),
      region: Array.from(new Set(regionParts)).join(' · ') || undefined,
    });
  }
  return out;
}

/**
 * 可配置城市/区县地理编码搜索：
 * - nominatim（默认）：OpenStreetMap Nominatim 行政区划精准匹配，支持省市区县与同名层级区分；
 * - open_meteo：Open-Meteo Geocoding；
 * - custom：用户自定义地理编码接口（支持 {query} 占位符，兼容 Nominatim 数组或 Open-Meteo results 格式）。
 */
export async function searchCities(
  query: string,
  fetcher: HttpFetcher = defaultFetcher,
  config: GeocodingConfig = DEFAULT_GEOCODING_CONFIG
): Promise<PresetCity[]> {
  const q = query.trim();
  if (!q) return [...PRESET_CITIES];

  const localHits = PRESET_CITIES.filter(
    (c) => c.label.includes(q) || c.key.toLowerCase().includes(q.toLowerCase())
  );

  try {
    let url: string;
    if (config.provider === 'custom' && config.customUrl.trim()) {
      const tpl = config.customUrl.trim();
      url = tpl.includes('{query}')
        ? tpl.replace(/\{query\}/g, encodeURIComponent(q))
        : `${tpl}${tpl.includes('?') ? '&' : '?'}q=${encodeURIComponent(q)}`;
    } else if (config.provider === 'open_meteo') {
      url = `${OPEN_METEO_GEOCODING_BASE}?name=${encodeURIComponent(q)}&count=8&language=zh&format=json`;
    } else {
      url = `${NOMINATIM_SEARCH_BASE}?q=${encodeURIComponent(q)}&format=json&addressdetails=1&accept-language=zh-CN&dedupe=1&limit=8`;
    }

    const res = await fetcher(url);
    if (!res.ok) return localHits;
    const payload = await res.json();

    const parsed = Array.isArray(payload)
      ? parseNominatimResults(payload)
      : parseOpenMeteoResults(payload);

    return parsed.length > 0 ? parsed : localHits;
  } catch {
    return localHits;
  }
}
