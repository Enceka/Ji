import React from 'react';
import { Slot, usePathname, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppData } from '@/state/AppContext';
import { useTheme } from '@/theme/ThemeContext';
import { RADII } from '@/theme/tokens';

const NAV_ITEMS = [
  { key: 'record', path: '/', icon: '✦', label: '记录' },
  { key: 'review', path: '/review', icon: '◫', label: '回顾' },
  { key: 'insights', path: '/insights', icon: '◈', label: '洞察' },
  { key: 'settings', path: '/settings', icon: '⚙', label: '设置' },
] as const;

export default function TabsLayout() {
  const { palette } = useTheme();
  const { recentEntries } = useAppData();
  const pathname = usePathname();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWide = width >= 768;

  const isActive = (targetPath: string) => {
    if (targetPath === '/') return pathname === '/' || pathname === '/index';
    return pathname === targetPath;
  };

  if (isWide) {
    return (
      <View style={[styles.webRoot, { backgroundColor: palette.bgApp }]}>
        <View
          style={[
            styles.sidebar,
            { backgroundColor: palette.bgSurface, borderRightColor: palette.borderSubtle },
          ]}
        >
          <View>
            <View style={styles.logoRow}>
              <View style={[styles.brandMark, { backgroundColor: palette.accent }]}>
                <Text style={styles.brandMarkText}>记</Text>
              </View>
              <Text style={[styles.brandName, { color: palette.textPrimary }]}>记</Text>
            </View>
            <View style={styles.sideNav}>
              {NAV_ITEMS.map((item) => {
                const active = isActive(item.path);
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => router.replace(item.path)}
                    style={[
                      styles.sideNavBtn,
                      active && { backgroundColor: palette.accentSoft },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 15,
                        color: active ? palette.accentText : palette.textSecondary,
                      }}
                    >
                      {item.icon}
                    </Text>
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: active ? '600' : '500',
                        color: active ? palette.accentText : palette.textSecondary,
                      }}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={[styles.footerStat, { backgroundColor: palette.bgSubtle }]}>
            <Text style={{ fontSize: 12, color: palette.textSecondary }}>
              已记 {recentEntries.length} 条
            </Text>
          </View>
        </View>

        <View style={styles.mainArea}>
          <Slot />
        </View>
      </View>
    );
  }

  return (
    <SafeAreaView
      style={[styles.mobileRoot, { backgroundColor: palette.bgApp }]}
      edges={['top']}
    >
      <View style={styles.mainArea}>
        <Slot />
      </View>
      <SafeAreaView
        edges={['bottom']}
        style={[
          styles.bottomBar,
          { backgroundColor: palette.bgSurface, borderTopColor: palette.borderSubtle },
        ]}
      >
        {NAV_ITEMS.map((item) => {
          const active = isActive(item.path);
          return (
            <Pressable
              key={item.key}
              onPress={() => router.replace(item.path)}
              style={styles.tabBtn}
            >
              <Text
                style={{
                  fontSize: 18,
                  color: active ? palette.accent : palette.textTertiary,
                }}
              >
                {item.icon}
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: active ? '600' : '500',
                  color: active ? palette.accent : palette.textTertiary,
                }}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </SafeAreaView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  webRoot: {
    flex: 1,
    flexDirection: 'row',
  },
  sidebar: {
    width: 220,
    borderRightWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 26,
    justifyContent: 'space-between',
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingBottom: 22,
  },
  brandMark: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandMarkText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  brandName: {
    fontSize: 18,
    fontWeight: '700',
  },
  sideNav: {
    gap: 6,
  },
  sideNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
  },
  footerStat: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  mobileRoot: {
    flex: 1,
  },
  mainArea: {
    flex: 1,
  },
  bottomBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: 8,
    paddingBottom: 6,
    paddingHorizontal: 8,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
    borderRadius: RADII.sm,
  },
});
