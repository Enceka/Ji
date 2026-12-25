import { describe, expect, it } from 'vitest';
import { resolveStyle, styles, tileColors } from '../src/appearance';
import tokens from '../../../spec/design-tokens.json';

describe('共享界面风格', () => {
  it('旧数据和未知标识回退到纸墨，已保存的风格可按标识恢复', () => {
    expect(resolveStyle(null).id).toBe('paper');
    expect(resolveStyle('unknown').id).toBe('paper');
    for (const style of styles) {
      expect(resolveStyle(style.id)).toBe(style);
    }
  });

  it('原生端直接解析的颜色均使用六位 RGB', () => {
    const rgb = /^#[0-9a-f]{6}$/i;
    expect(tileColors.length).toBeGreaterThan(0);
    for (const tile of tileColors) expect(tile).toMatch(rgb);
    for (const mode of ['light', 'dark'] as const) {
      for (const style of styles) {
        const palette = { ...tokens.themes[mode], ...style[mode] };
        const extra = palette as { fab?: string; onFab?: string };
        const colors = [
          palette.bgApp, palette.bgSurface, palette.bgSubtle, palette.borderSubtle,
          palette.textPrimary, palette.textSecondary, palette.textTertiary,
          palette.accent, palette.accentSoft, palette.accentText, palette.onAccent,
          ...(extra.fab ? [extra.fab] : []),
          ...(extra.onFab ? [extra.onFab] : []),
          ...palette.severity,
        ];
        for (const color of colors) expect(color).toMatch(rgb);
      }
    }
  });
});
