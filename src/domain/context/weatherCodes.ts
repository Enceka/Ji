/**
 * 将 Open-Meteo WMO 天气代码映射为极简中文天气现象
 */
export function wmoCodeToChinese(code: number | string | null | undefined): string | null {
  if (code == null || code === '') return null;
  const n = Number(code);
  if (Number.isNaN(n)) return null;
  if (n === 0) return '晴';
  if (n === 1 || n === 2) return '多云';
  if (n === 3) return '阴';
  if (n === 45 || n === 48) return '雾';
  if (n >= 51 && n <= 57) return '小雨';
  if (n >= 61 && n <= 67) return '雨';
  if (n >= 71 && n <= 77) return '雪';
  if (n >= 80 && n <= 82) return '阵雨';
  if (n === 85 || n === 86) return '阵雪';
  if (n >= 95 && n <= 99) return '雷雨';
  return '多云';
}
