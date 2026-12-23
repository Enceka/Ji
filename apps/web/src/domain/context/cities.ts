import type { HttpFetcher } from './types';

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

interface GeocodingApiPayload {
  results?: Array<{
    name?: string;
    admin1?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
  }>;
}

const defaultFetcher: HttpFetcher = (url) => fetch(url);

/**
 * 免费全球城市搜索（Open-Meteo Geocoding API，无需 API Key，支持中文地名与拼音）；
 * 离线或接口不可达时自动回退到本地内置城市模糊匹配。
 */
export async function searchCities(
  query: string,
  fetcher: HttpFetcher = defaultFetcher
): Promise<PresetCity[]> {
  const q = query.trim();
  if (!q) return [...PRESET_CITIES];

  const localHits = PRESET_CITIES.filter(
    (c) => c.label.includes(q) || c.key.toLowerCase().includes(q.toLowerCase())
  );

  try {
    const url = `${OPEN_METEO_GEOCODING_BASE}?name=${encodeURIComponent(q)}&count=8&language=zh&format=json`;
    const res = await fetcher(url);
    if (!res.ok) return localHits;
    const payload = (await res.json()) as GeocodingApiPayload;
    const remoteHits: PresetCity[] = [];
    for (const item of payload.results ?? []) {
      if (
        typeof item.name !== 'string' ||
        typeof item.latitude !== 'number' ||
        typeof item.longitude !== 'number'
      ) {
        continue;
      }
      const regionParts = [item.admin1, item.country].filter(
        (x): x is string => typeof x === 'string' && x.length > 0 && x !== item.name
      );
      remoteHits.push({
        key: buildCustomCityKey(item.latitude, item.longitude),
        label: item.name,
        latitude: Math.round(item.latitude * 10000) / 10000,
        longitude: Math.round(item.longitude * 10000) / 10000,
        region: regionParts.join(' · ') || undefined,
      });
    }
    if (remoteHits.length > 0) return remoteHits;
    return localHits;
  } catch {
    return localHits;
  }
}
