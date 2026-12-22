import { getPresetCity } from '@/domain/context/cities';
import type { LocationResolver, ResolvedLocation } from '@/domain/context/types';

/**
 * 移动端定位解析器（iOS / Android）：
 * 优先尝试已授权的当前定位（不强制弹窗阻塞），未授权或获取失败时平滑回退到用户设置的常驻城市。
 */
export function createPlatformLocationResolver(
  getDefaultCityKey: () => Promise<string | null>
): LocationResolver {
  return {
    async resolve(): Promise<ResolvedLocation> {
      const fallbackCity = getPresetCity(await getDefaultCityKey());

      try {
        const Location = await import('expo-location');
        const perm = await Location.getForegroundPermissionsAsync();
        const granted =
          perm.status === 'granted'
            ? true
            : (await Location.requestForegroundPermissionsAsync()).status === 'granted';

        if (!granted) {
          return {
            latitude: fallbackCity.latitude,
            longitude: fallbackCity.longitude,
            label: fallbackCity.label,
            source: 'city_preset',
          };
        }

        const pos =
          (await Location.getLastKnownPositionAsync()) ??
          (await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          }));

        let label = fallbackCity.label;
        try {
          const places = await Location.reverseGeocodeAsync({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          });
          const first = places[0];
          label = first?.city || first?.subregion || first?.region || fallbackCity.label;
        } catch {
          // Reverse geocoding optional
        }

        return {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          label,
          source: 'gps',
        };
      } catch {
        return {
          latitude: fallbackCity.latitude,
          longitude: fallbackCity.longitude,
          label: fallbackCity.label,
          source: 'city_preset',
        };
      }
    },
  };
}
