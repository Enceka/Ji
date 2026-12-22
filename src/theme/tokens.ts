export type ThemeMode = 'light' | 'dark';
export type ThemePreference = 'system' | ThemeMode;

export interface ThemePalette {
  bgApp: string;
  bgSurface: string;
  bgSubtle: string;
  bgElevated: string;
  borderSubtle: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  warmBg: string;
  warmBorder: string;
  warmText: string;
  danger: string;
  severity: readonly [string, string, string, string, string, string];
}

export const LIGHT_PALETTE: ThemePalette = {
  bgApp: '#F7F5F0',
  bgSurface: '#FFFFFF',
  bgSubtle: '#F1EEE7',
  bgElevated: '#FFFFFF',
  borderSubtle: '#E6E1D6',
  borderStrong: '#D3CCC0',
  textPrimary: '#1E1D1A',
  textSecondary: '#68645B',
  textTertiary: '#9A958A',
  accent: '#2D6A62',
  accentSoft: '#E5F0EE',
  accentText: '#1F4E48',
  warmBg: '#FBF4E8',
  warmBorder: '#EEDBB8',
  warmText: '#7A5420',
  danger: '#C4533F',
  severity: ['#ECE8DF', '#CFE3DC', '#93C4B5', '#E6B566', '#DC8452', '#C4533F'],
};

export const DARK_PALETTE: ThemePalette = {
  bgApp: '#141412',
  bgSurface: '#1D1D1A',
  bgSubtle: '#252420',
  bgElevated: '#262521',
  borderSubtle: '#2E2D28',
  borderStrong: '#3E3C35',
  textPrimary: '#EFECE4',
  textSecondary: '#A6A196',
  textTertiary: '#736F66',
  accent: '#52A89B',
  accentSoft: 'rgba(82, 168, 155, 0.16)',
  accentText: '#8AD1C6',
  warmBg: 'rgba(217, 155, 76, 0.13)',
  warmBorder: 'rgba(217, 155, 76, 0.3)',
  warmText: '#E9BE82',
  danger: '#D45844',
  severity: ['#262521', '#254640', '#357065', '#B5863C', '#C46B3E', '#D45844'],
};

export const SEVERITY_LABELS: Record<number, string> = {
  1: '轻微',
  2: '偏轻',
  3: '中度',
  4: '较重',
  5: '严重',
};

export const RADII = {
  sm: 10,
  md: 16,
  lg: 22,
  pill: 999,
} as const;

export const SPACING = {
  xs: 6,
  sm: 10,
  md: 16,
  lg: 24,
} as const;
