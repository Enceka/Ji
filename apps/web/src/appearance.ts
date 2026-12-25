import tokens from '../../../spec/design-tokens.json';

export const { styles, tileColors } = tokens;
export const paperInk = tokens.themes.light.accent;
export type InterfaceStyle = (typeof styles)[number];

export function resolveStyle(id: string | null | undefined) {
  return styles.find((style) => style.id === id) ?? styles[0];
}

export function applyAppearance(style: InterfaceStyle, mode: 'light' | 'dark') {
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.dataset.style = style.id;
  root.dataset.layout = style.topicLayout;
  root.style.colorScheme = mode;
  const colors = { ...tokens.themes[mode], ...style[mode] };
  const { severity, ...palette } = colors;
  for (const [key, value] of Object.entries(palette)) {
    const name = key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
    root.style.setProperty('--' + name, value);
  }
  const extra = palette as { fab?: string; onFab?: string };
  root.style.setProperty('--fab', extra.fab ?? colors.accent);
  root.style.setProperty('--on-fab', extra.onFab ?? colors.onAccent);
  severity.forEach((color, i) => root.style.setProperty('--sev-' + i, color));
  if (style.id !== 'paper') {
    root.style.setProperty('--text-tertiary', colors.textSecondary);
    root.style.setProperty('--bg-elevated', colors.bgSurface);
    root.style.setProperty('--border-strong', colors.textSecondary);
  }
  root.style.setProperty('--radius-sm', Math.min(style.controlRadius, 10) + 'px');
  root.style.setProperty('--radius-md', style.cardRadius + 'px');
  root.style.setProperty('--radius-lg', style.cardRadius + 'px');
  root.style.setProperty('--radius-pill', style.controlRadius + 'px');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors.bgApp);
}
