import { getPresetCity } from '@/domain/context/cities';
import type { LocationResolver, ResolvedLocation } from '@/domain/context/types';

/**
 * Web 端定位解析器（.web.ts 平台隔离）：
 * 直接使用用户设置的常驻城市坐标，避免浏览器频繁弹出定位授权提示干扰 3 秒速记。
 */
export function createPlatformLocationResolver(
  getDefaultCityKey: () => Promise<string | null>
): LocationResolver {
  return {
    async resolve(): Promise<ResolvedLocation> {
      const city = getPresetCity(await getDefaultCityKey());
      return {
        latitude: city.latitude,
        longitude: city.longitude,
        label: city.label,
        source: 'city_preset',
      };
    },
  };
}
