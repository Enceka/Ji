import React from 'react';
import { Slot } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useAppData } from '@/state/AppContext';
import { ThemeProvider, useTheme } from '@/theme/ThemeContext';

function AppShell() {
  const { mode } = useTheme();
  return (
    <>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <Slot />
    </>
  );
}

function ThemedRoot() {
  const { themePreference, setThemePreference } = useAppData();
  return (
    <ThemeProvider
      initialPreference={themePreference}
      onPreferenceChange={(pref) => {
        void setThemePreference(pref);
      }}
    >
      <AppShell />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <ThemedRoot />
      </AppProvider>
    </SafeAreaProvider>
  );
}
