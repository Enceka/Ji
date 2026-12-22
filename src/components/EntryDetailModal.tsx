import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { EntryWithContext } from '@/db/types';
import { PRESET_CITIES } from '@/domain/context/cities';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';
import { formatLocalDateKey } from '@/domain/recording/recordingService';
import { useTheme } from '@/theme/ThemeContext';
import { RADII, SEVERITY_LABELS } from '@/theme/tokens';

const DAY_SLOTS = [
  { label: '晨起', hour: 8 },
  { label: '午间', hour: 13 },
  { label: '傍晚', hour: 19 },
  { label: '深夜', hour: 23 },
] as const;

interface EntryDetailModalProps {
  visible: boolean;
  item: EntryWithContext | null;
  onClose: () => void;
  onSave: (
    entryId: string,
    patch: { occurredAt: number; severity: number; tags: string[]; note: string },
    refetchWeather: boolean,
    overrideCityKey?: string | null
  ) => Promise<void>;
  onRefetchWeather: (entryId: string, overrideCityKey?: string | null) => Promise<boolean>;
  onDelete: (entryId: string) => Promise<void>;
}

function parseDateWithHour(dateKey: string, hour: number, fallbackMs: number): number {
  const m = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return fallbackMs;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour, 0, 0, 0);
  return Number.isNaN(dt.getTime()) ? fallbackMs : dt.getTime();
}

export function EntryDetailModal({
  visible,
  item,
  onClose,
  onSave,
  onRefetchWeather,
  onDelete,
}: EntryDetailModalProps) {
  const { palette } = useTheme();
  const [dateKey, setDateKey] = useState('');
  const [hour, setHour] = useState(9);
  const [severity, setSeverity] = useState(3);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [overrideCityKey, setOverrideCityKey] = useState<string | null>(null);
  const [cityPickerOpen, setCityPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible || !item) return;
    const d = new Date(item.entry.occurredAt);
    setDateKey(formatLocalDateKey(item.entry.occurredAt));
    setHour(d.getHours());
    setSeverity(item.entry.severity);
    setTags(item.entry.tags);
    setNote(item.entry.note);
    setOverrideCityKey(null);
    setCityPickerOpen(false);
    setConfirmDelete(false);
  }, [visible, item]);

  const weather = useMemo(
    () => (item ? mergeContextSnapshots(item.contexts) : null),
    [item]
  );

  if (!item) return null;

  const scale = Math.max(1, item.topic?.severityScale ?? 5);
  const levels = Array.from({ length: scale }, (_, i) => i + 1);
  const availableTags = Array.from(
    new Set([...(item.topic?.quickTags ?? []), ...item.entry.tags])
  );

  const toggleTag = (tag: string) => {
    setTags((prev) =>
      prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]
    );
  };

  const handleSave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const nextOccurredAt = parseDateWithHour(dateKey, hour, item.entry.occurredAt);
      const dateChanged =
        formatLocalDateKey(nextOccurredAt) !== formatLocalDateKey(item.entry.occurredAt);
      await onSave(
        item.entry.id,
        {
          occurredAt: nextOccurredAt,
          severity,
          tags,
          note,
        },
        dateChanged || overrideCityKey !== null,
        overrideCityKey
      );
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleRefetch = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onRefetchWeather(item.entry.id, overrideCityKey);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    try {
      await onDelete(item.entry.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.kbWrap}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.backdrop} onPress={onClose}>
          <Pressable
            style={[
              styles.sheet,
              { backgroundColor: palette.bgElevated, borderColor: palette.borderSubtle },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.handle, { backgroundColor: palette.borderStrong }]} />

            <View style={styles.header}>
              <Text style={[styles.title, { color: palette.textPrimary }]}>
                {item.topic?.icon ?? '✦'} 编辑记录
              </Text>
              <Pressable
                onPress={onClose}
                style={[styles.closeBtn, { backgroundColor: palette.bgSubtle }]}
              >
                <Text style={{ color: palette.textSecondary, fontSize: 13 }}>✕</Text>
              </Pressable>
            </View>

            <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
              <Text style={[styles.label, { color: palette.textSecondary }]}>日期与时段</Text>
              <TextInput
                value={dateKey}
                onChangeText={setDateKey}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={palette.textTertiary}
                style={[
                  styles.input,
                  {
                    backgroundColor: palette.bgApp,
                    borderColor: palette.borderSubtle,
                    color: palette.textPrimary,
                    marginBottom: 8,
                  },
                ]}
              />
              <View style={styles.chipRow}>
                {DAY_SLOTS.map((slot) => {
                  const active = Math.abs(hour - slot.hour) <= 2;
                  return (
                    <Pressable
                      key={slot.label}
                      onPress={() => setHour(slot.hour)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? palette.accentSoft : palette.bgSurface,
                          borderColor: active ? palette.accent : palette.borderSubtle,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          color: active ? palette.accentText : palette.textSecondary,
                        }}
                      >
                        {slot.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {scale > 1 && (
                <>
                  <Text style={[styles.label, { color: palette.textSecondary }]}>程度</Text>
                  <View style={styles.sevRow}>
                    {levels.map((lv) => {
                      const active = severity === lv;
                      return (
                        <Pressable
                          key={lv}
                          onPress={() => setSeverity(lv)}
                          style={[
                            styles.sevBtn,
                            {
                              backgroundColor: active ? palette.accentSoft : palette.bgSurface,
                              borderColor: active ? palette.accent : palette.borderSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.sevNum,
                              { color: active ? palette.accentText : palette.textPrimary },
                            ]}
                          >
                            {lv}
                          </Text>
                          <Text
                            style={{
                              fontSize: 11,
                              color: active ? palette.accentText : palette.textTertiary,
                            }}
                          >
                            {SEVERITY_LABELS[lv] ?? `${lv}级`}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}

              {availableTags.length > 0 && (
                <>
                  <Text style={[styles.label, { color: palette.textSecondary }]}>标签</Text>
                  <View style={styles.chipRow}>
                    {availableTags.map((tag) => {
                      const active = tags.includes(tag);
                      return (
                        <Pressable
                          key={tag}
                          onPress={() => toggleTag(tag)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? palette.accentSoft : palette.bgSurface,
                              borderColor: active ? palette.accent : palette.borderSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: active ? '600' : '400',
                              color: active ? palette.accentText : palette.textSecondary,
                            }}
                          >
                            {tag}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}

              <Text style={[styles.label, { color: palette.textSecondary }]}>备注</Text>
              <TextInput
                value={note}
                onChangeText={setNote}
                multiline
                placeholder="选填"
                placeholderTextColor={palette.textTertiary}
                style={[
                  styles.input,
                  {
                    backgroundColor: palette.bgApp,
                    borderColor: palette.borderSubtle,
                    color: palette.textPrimary,
                    minHeight: 64,
                  },
                ]}
              />

              {/* 天气详情与重新获取 */}
              <View style={[styles.weatherBox, { backgroundColor: palette.bgSubtle }]}>
                <View style={styles.weatherHeader}>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: palette.textSecondary }}>
                    当时天气
                  </Text>
                  <View style={styles.weatherBtns}>
                    <Pressable
                      onPress={() => setCityPickerOpen((v) => !v)}
                      style={[styles.smallBtn, { backgroundColor: palette.bgSurface }]}
                    >
                      <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                        {overrideCityKey
                          ? PRESET_CITIES.find((c) => c.key === overrideCityKey)?.label
                          : '换城市'}
                      </Text>
                    </Pressable>
                    <Pressable
                      disabled={busy}
                      onPress={() => void handleRefetch()}
                      style={[styles.smallBtn, { backgroundColor: palette.accentSoft }]}
                    >
                      <Text style={{ fontSize: 11, color: palette.accentText }}>重拉天气</Text>
                    </Pressable>
                  </View>
                </View>

                {weather ? (
                  <View style={styles.weatherGrid}>
                    {weather.locationLabel && (
                      <Text style={[styles.weatherItem, { color: palette.textSecondary }]}>
                        城市：{weather.locationLabel}
                      </Text>
                    )}
                    {weather.weatherText && (
                      <Text style={[styles.weatherItem, { color: palette.textSecondary }]}>
                        天气：{weather.weatherText}
                      </Text>
                    )}
                    {weather.temperatureC != null && (
                      <Text style={[styles.weatherItem, { color: palette.textSecondary }]}>
                        气温：{weather.temperatureC}°C
                      </Text>
                    )}
                    {weather.humidityPct != null && (
                      <Text style={[styles.weatherItem, { color: palette.textSecondary }]}>
                        湿度：{Math.round(weather.humidityPct)}%
                      </Text>
                    )}
                    {weather.tempDelta24hC != null && (
                      <Text style={[styles.weatherItem, { color: palette.textSecondary }]}>
                        温差：{weather.tempDelta24hC}°C
                      </Text>
                    )}
                    {weather.pressureHpa != null && (
                      <Text style={[styles.weatherItem, { color: palette.textSecondary }]}>
                        气压：{Math.round(weather.pressureHpa)} hPa
                      </Text>
                    )}
                    {weather.pm25 != null && (
                      <Text style={[styles.weatherItem, { color: palette.textSecondary }]}>
                        PM2.5：{Math.round(weather.pm25)}
                      </Text>
                    )}
                    {weather.aqi != null && (
                      <Text style={[styles.weatherItem, { color: palette.textSecondary }]}>
                        AQI：{weather.aqi}
                      </Text>
                    )}
                  </View>
                ) : (
                  <Text style={{ fontSize: 12, color: palette.textTertiary }}>
                    暂无天气记录，可点右上角「重拉天气」补充
                  </Text>
                )}

                {cityPickerOpen && (
                  <View style={[styles.chipRow, { marginTop: 8 }]}>
                    {PRESET_CITIES.map((c) => {
                      const active = overrideCityKey === c.key;
                      return (
                        <Pressable
                          key={c.key}
                          onPress={() => {
                            setOverrideCityKey(c.key);
                            setCityPickerOpen(false);
                          }}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? palette.accentSoft : palette.bgSurface,
                              borderColor: active ? palette.accent : palette.borderSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={{
                              fontSize: 11,
                              color: active ? palette.accentText : palette.textSecondary,
                            }}
                          >
                            {c.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            </ScrollView>

            <View style={styles.footer}>
              <Pressable
                onPress={() => void handleDelete()}
                disabled={busy}
                style={[
                  styles.deleteBtn,
                  {
                    backgroundColor: confirmDelete ? palette.danger : palette.bgSurface,
                    borderColor: confirmDelete ? palette.danger : palette.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color: confirmDelete ? '#FFFFFF' : palette.danger,
                  }}
                >
                  {confirmDelete ? '确认删除' : '删除'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void handleSave()}
                disabled={busy}
                style={[
                  styles.saveBtn,
                  { backgroundColor: palette.accent, opacity: busy ? 0.6 : 1 },
                ]}
              >
                <Text style={{ fontSize: 14, fontWeight: '600', color: '#FFFFFF' }}>保存</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  kbWrap: { flex: 1 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 17, 15, 0.42)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '88%',
    borderTopLeftRadius: RADII.lg,
    borderTopRightRadius: RADII.lg,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 24,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: RADII.pill,
    alignSelf: 'center',
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flexGrow: 0 },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 12,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  sevRow: {
    flexDirection: 'row',
    gap: 6,
  },
  sevBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 11,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 2,
  },
  sevNum: {
    fontSize: 15,
    fontWeight: '700',
  },
  weatherBox: {
    marginTop: 14,
    borderRadius: RADII.sm,
    padding: 12,
  },
  weatherHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  weatherBtns: {
    flexDirection: 'row',
    gap: 6,
  },
  smallBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  weatherGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  weatherItem: {
    fontSize: 12,
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  deleteBtn: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtn: {
    flex: 1,
    borderRadius: RADII.pill,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
