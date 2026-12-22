import React from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from '@/theme/ThemeContext';

export function PageContainer({ children }: { children: React.ReactNode }) {
  const { palette } = useTheme();
  const { width } = useWindowDimensions();
  const isWide = width >= 768;

  return (
    <ScrollView
      style={[styles.scroll, { backgroundColor: palette.bgApp }]}
      contentContainerStyle={[
        styles.content,
        {
          paddingHorizontal: isWide ? 36 : 16,
          paddingTop: isWide ? 28 : 14,
          paddingBottom: isWide ? 40 : 104,
        },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.inner}>{children}</View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
  },
  inner: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
});
