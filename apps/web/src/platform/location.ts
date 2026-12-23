import {
  buildCustomCityKey,
  parseStoredCity,
  type PresetCity,
} from '@/domain/context/cities';
import type { LocationResolver, ResolvedLocation } from '@/domain/context/types';

/**
 * Web 端定位解析器：
 * 优先使用用户已保存的城市或定位坐标（default_city_json / default_city_key），
 * 同时提供显式触发的浏览器定位能力（requestBrowserLocation）。
 */
export function createPlatformLocationResolver(
  getDefaultCity: () => Promise<PresetCity>
): LocationResolver {
  return {
    async resolve(): Promise<ResolvedLocation> {
      const city = await getDefaultCity();
      return {
        latitude: city.latitude,
        longitude: city.longitude,
        label: city.label,
        source: city.key.startsWith('gps_') ? 'gps' : 'city_preset',
      };
    },
  };
}

export function createStoredCityReader(
  getMeta: (key: string) => Promise<string | null>
): () => Promise<PresetCity> {
  return async () => {
    const [rawJson, fallbackKey] = await Promise.all([
      getMeta('default_city_json'),
      getMeta('default_city_key'),
    ]);
    return parseStoredCity(rawJson, fallbackKey);
  };
}

export async function requestBrowserLocation(): Promise<PresetCity> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('当前浏览器不支持自动定位，请搜索选择城市');
  }

  const coords = await new Promise<GeolocationCoordinates>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(pos.coords),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('未获得定位权限，请在浏览器允许定位或直接搜索城市'));
        } else {
          reject(new Error('定位获取失败，请检查网络或直接搜索城市'));
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  });

  const lat = Math.round(coords.latitude * 10000) / 10000;
  const lon = Math.round(coords.longitude * 10000) / 10000;
  let label = '当前位置';

  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=zh`
    );
    if (res.ok) {
      const data = (await res.json()) as { city?: string; locality?: string; principalSubdivision?: string };
      const picked = data.city || data.locality || data.principalSubdivision;
      if (picked && picked.trim().length > 0) {
        label = picked.trim();
      }
    }
  } catch {
    // Keep fallback label
  }

  return {
    key: `gps_${buildCustomCityKey(lat, lon).replace('custom_', '')}`,
    label,
    latitude: lat,
    longitude: lon,
  };
}
