export interface PresetCity {
  key: string;
  label: string;
  latitude: number;
  longitude: number;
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
];

export const DEFAULT_CITY_KEY = 'beijing';

export function getPresetCity(key?: string | null): PresetCity {
  if (!key) return PRESET_CITIES[0];
  return PRESET_CITIES.find((c) => c.key === key) ?? PRESET_CITIES[0];
}
