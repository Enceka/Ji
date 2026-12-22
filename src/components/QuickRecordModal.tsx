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
import type { EventTopic } from '@/db/types';
import { getPresetCity, PRESET_CITIES } from '@/domain/context/cities';
import { formatLocalDateKey } from '@/domain/recording/recordingService';
import { useTheme } from '@/theme/ThemeContext';
import { RADII, SEVERITY_LABELS } from '@/theme/tokens';

export type QuickTimePreset = 'now' | 'morning' | 'yesterday' | 'custom';

const DAY_SLOT_HOURS = [
  { key: 'morning', label: '晨起', hour: 8 },
  { key: 'midday', label: '午间', hour: 13 },
  { key: 'evening', label: '傍晚', hour: 19 },
  { key: 'night', label: '深夜', hour: 23 },
] as const;

interface QuickRecordModalProps {
  visible: boolean;
  topic: EventTopic | null;
  initialTimePreset?: QuickTimePreset;
  customOccurredAtMs?: number;
  defaultCityKey?: string;
  onClose: () => void;
  onSubmit: (payload: {
    topicId: string;
    occurredAt: number;
    isBackfill: boolean;
    severity: number;
    tags: string[];
    note: string;
    overrideCityKey?: string | null;
  }) => Promise<void>;
}

function parseDateKeyWithHour(dateKey: string, hour: number): number | null {
  const m = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const dt = new Date(y, mo, d, hour, 0, 0, 0);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.getTime();
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const ts = parseDateKeyWithHour(dateKey, 12) ?? Date.now();
  return formatLocalDateKey(ts + deltaDays * 24 * 60 * 60 * 1000);
}

function resolveOccurredAt(
  preset: QuickTimePreset,
  customDateKey: string,
  customHour: number
): number {
  const now = new Date();
  if (preset === 'now') return now.getTime();
  if (preset === 'morning') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 30, 0, 0).getTime();
  }
  if (preset === 'yesterday') {
    const y = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    return new Date(y.getFullYear(), y.getMonth(), y.getDate(), 9, 0, 0, 0).getTime();
  }
  return parseDateKeyWithHour(customDateKey, customHour) ?? now.getTime();
}

export function QuickRecordModal({
  visible,
  topic,
  initialTimePreset = 'now',
  customOccurredAtMs,
  defaultCityKey,
  onClose,
  onSubmit,
}: QuickRecordModalProps) {
  const { palette } = useTheme();
  const [timePreset, setTimePreset] = useState<QuickTimePreset>(initialTimePreset);
  const [customDateKey, setCustomDateKey] = useState<string>(
    formatLocalDateKey(Date.now() - 2 * 24 * 60 * 60 * 1000)
  );
  const [customHour, setCustomHour] = useState<number>(9);
  const [severity, setSeverity] = useState<number>(3);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [overrideCityKey, setOverrideCityKey] = useState<string | null>(null);
  const [cityPickerOpen, setCityPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || !topic) return;
    setTimePreset(initialTimePreset);
    const defaultCustomMs =
      customOccurredAtMs ?? Date.now() - 2 * 24 * 60 * 60 * 1000;
    setCustomDateKey(formatLocalDateKey(defaultCustomMs));
    setCustomHour(9);
    setSeverity(Math.min(3, Math.max(1, topic.severityScale)));
    setSelectedTags([]);
    setNote('');
    setOverrideCityKey(null);
    setCityPickerOpen(false);
  }, [visible, topic, initialTimePreset, customOccurredAtMs]);

  const levels = useMemo(() => {
    const scale = Math.max(1, topic?.severityScale ?? 5);
    return Array.from({ length: scale }, (_, i) => i + 1);
  }, [topic]);

  if (!topic) return null;

  const isBackfill = timePreset === 'yesterday' || timePreset === 'custom';
  const defaultCity = getPresetCity(defaultCityKey);
  const activeCity = overrideCityKey ? getPresetCity(overrideCityKey) : null;

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const occurredAt = resolveOccurredAt(timePreset, customDateKey, customHour);
      await onSubmit({
        topicId: topic.id,
        occurredAt,
        isBackfill,
        severity: topic.severityScale <= 1 ? 1 : severity,
        tags: selectedTags,
        note,
        overrideCityKey,
      });
      onClose();
    } finally {
      setSaving(false);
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
              {
                backgroundColor: palette.bgElevated,
                borderColor: palette.borderSubtle,
              },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.handle, { backgroundColor: palette.borderStrong }]} />

            <View style={styles.header}>
              <Text style={[styles.title, { color: palette.textPrimary }]}>
                {topic.icon} {topic.name}
              </Text>
              <Pressable
                onPress={onClose}
                style={[styles.closeBtn, { backgroundColor: palette.bgSubtle }]}
                accessibilityLabel="关闭"
              >
                <Text style={{ color: palette.textSecondary, fontSize: 13 }}>✕</Text>
              </Pressable>
            </View>

            <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
              <Text style={[styles.label, { color: palette.textSecondary }]}>时间</Text>
              <View style={styles.chipRow}>
                {(
                  [
                    { key: 'now', text: '刚刚' },
                    { key: 'morning', text: '今早' },
                    { key: 'yesterday', text: '昨天' },
                    { key: 'custom', text: '指定日期' },
                  ] as const
                ).map((item) => {
                  const active = timePreset === item.key;
                  return (
                    <Pressable
                      key={item.key}
                      onPress={() => setTimePreset(item.key)}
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
                        {item.text}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {timePreset === 'custom' && (
                <View style={styles.customDateBox}>
                  <View style={styles.dateStepper}>
                    <Pressable
                      onPress={() => setCustomDateKey((d) => shiftDateKey(d, -1))}
                      style={[
                        styles.stepBtn,
                        { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
                      ]}
                    >
                      <Text style={{ fontSize: 12, color: palette.textSecondary }}>前一天</Text>
                    </Pressable>
                    <TextInput
                      value={customDateKey}
                      onChangeText={setCustomDateKey}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={palette.textTertiary}
                      style={[
                        styles.dateInput,
                        {
                          backgroundColor: palette.bgApp,
                          borderColor: palette.borderSubtle,
                          color: palette.textPrimary,
                        },
                      ]}
                    />
                    <Pressable
                      onPress={() => setCustomDateKey((d) => shiftDateKey(d, 1))}
                      style={[
                        styles.stepBtn,
                        { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
                      ]}
                    >
                      <Text style={{ fontSize: 12, color: palette.textSecondary }}>后一天</Text>
                    </Pressable>
                  </View>
                  <View style={styles.chipRow}>
                    {DAY_SLOT_HOURS.map((slot) => {
                      const active = customHour === slot.hour;
                      return (
                        <Pressable
                          key={slot.key}
                          onPress={() => setCustomHour(slot.hour)}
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
                </View>
              )}

              {topic.severityScale > 1 && (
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

              {topic.quickTags.length > 0 && (
                <>
                  <Text style={[styles.label, { color: palette.textSecondary }]}>标签</Text>
                  <View style={styles.chipRow}>
                    {topic.quickTags.map((tag) => {
                      const active = selectedTags.includes(tag);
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
                placeholder="选填，一句话记录当时情况"
                placeholderTextColor={palette.textTertiary}
                style={[
                  styles.input,
                  {
                    backgroundColor: palette.bgApp,
                    borderColor: palette.borderSubtle,
                    color: palette.textPrimary,
                  },
                ]}
              />

              {/* 天气提示 + 临时城市覆盖（出差补记） */}
              <View style={[styles.hintBox, { backgroundColor: palette.bgSubtle }]}>
                <Text style={{ fontSize: 12, color: palette.textSecondary, flex: 1 }}>
                  {isBackfill
                    ? `☁️ 补记自动匹配 ${
                        timePreset === 'yesterday' ? '昨日' : customDateKey.slice(5)
                      } 历史天气`
                    : '☁️ 保存后自动补充当前天气与空气质量'}
                </Text>
                <Pressable
                  onPress={() => setCityPickerOpen((v) => !v)}
                  style={[styles.cityBtn, { backgroundColor: palette.bgSurface }]}
                >
                  <Text style={{ fontSize: 11, color: palette.accentText }}>
                    {activeCity ? activeCity.label : `${defaultCity.label} ▾`}
                  </Text>
                </Pressable>
              </View>

              {cityPickerOpen && (
                <View style={styles.cityPickerRow}>
                  <Pressable
                    onPress={() => {
                      setOverrideCityKey(null);
                      setCityPickerOpen(false);
                    }}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: !overrideCityKey ? palette.accentSoft : palette.bgSurface,
                        borderColor: !overrideCityKey ? palette.accent : palette.borderSubtle,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 11, color: palette.textSecondary }}>自动/默认</Text>
                  </Pressable>
                  {PRESET_CITIES.map((city) => {
                    const active = overrideCityKey === city.key;
                    return (
                      <Pressable
                        key={city.key}
                        onPress={() => {
                          setOverrideCityKey(city.key);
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
                          {city.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </ScrollView>

            <View style={styles.footer}>
              <Pressable
                onPress={onClose}
                style={[
                  styles.cancelBtn,
                  { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={{ fontSize: 13, color: palette.textSecondary }}>取消</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleSave()}
                disabled={saving}
                style={[
                  styles.saveBtn,
                  { backgroundColor: palette.accent, opacity: saving ? 0.6 : 1 },
                ]}
              >
                <Text style={{ fontSize: 14, fontWeight: '600', color: '#FFFFFF' }}>
                  {saving ? '保存中…' : '保存'}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  kbWrap: {
    flex: 1,
  },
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
  scroll: {
    flexGrow: 0,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 12,
    marginBottom: 7,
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
    paddingVertical: 6,
  },
  customDateBox: {
    marginTop: 9,
    gap: 8,
  },
  dateStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  dateInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
    textAlign: 'center',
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
  input: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  hintBox: {
    marginTop: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: RADII.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cityBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  cityPickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  cancelBtn: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 18,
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
