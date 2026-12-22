import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';
import {
  DARK_PALETTE,
  LIGHT_PALETTE,
  type ThemeMode,
  type ThemePalette,
  type ThemePreference,
} from './tokens';

interface ThemeContextValue {
  preference: ThemePreference;
  mode: ThemeMode;
  palette: ThemePalette;
  setPreference: (pref: ThemePreference) => void;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({
  initialPreference = 'system',
  onPreferenceChange,
  children,
}: {
  initialPreference?: ThemePreference;
  onPreferenceChange?: (pref: ThemePreference) => void;
  children: React.ReactNode;
}) {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>(initialPreference);

  useEffect(() => {
    setPreferenceState(initialPreference);
  }, [initialPreference]);

  const mode: ThemeMode =
    preference === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : preference;

  const setPreference = (next: ThemePreference) => {
    setPreferenceState(next);
    onPreferenceChange?.(next);
  };

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      mode,
      palette: mode === 'dark' ? DARK_PALETTE : LIGHT_PALETTE,
      setPreference,
      setMode: (nextMode: ThemeMode) => setPreference(nextMode),
      toggleMode: () => setPreference(mode === 'dark' ? 'light' : 'dark'),
    }),
    [preference, mode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
