import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { EventTopic } from '@/db/types';
import { useTheme } from '@/theme/ThemeContext';
import { RADII, SEVERITY_LABELS } from '@/theme/tokens';

export type QuickTimePreset = 'now' | 'morning' | 'yesterday' | 'custom';

interface QuickRecordModalProps {
  visible: boolean;
  topic: EventTopic | null;
  initialTimePreset?: QuickTimePreset;
  customOccurredAtMs?: number;
  onClose: () => void;
  onSubmit: (payload: {
    topicId: string;
    occurredAt: number;
    isBackfill: boolean;
    severity: number;
    tags: string[];
    note: string;
  }) => Promise<void>;
}

function formatMonthDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function resolveOccurredAt(preset: QuickTimePreset, customMs?: number): number {
  const now = new Date();
  if (preset === 'now') return now.getTime();
  if (preset === 'morning') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 30, 0, 0).getTime();
  }
  if (preset === 'yesterday') {
    const y = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    return new Date(y.getFullYear(), y.getMonth(), y.getDate(), 9, 0, 0, 0).getTime();
  }
  return customMs ?? now.getTime();
}

export function QuickRecordModal({
  visible,
  topic,
  initialTimePreset = 'now',
  customOccurredAtMs,
  onClose,
  onSubmit,
}: QuickRecordModalProps) {
  const { palette } = useTheme();
  const [timePreset, setTimePreset] = useState<QuickTimePreset>(initialTimePreset);
  const [severity, setSeverity] = useState<number>(3);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || !topic) return;
    setTimePreset(initialTimePreset);
    setSeverity(Math.min(3, Math.max(1, topic.severityScale)));
    setSelectedTags([]);
    setNote('');
  }, [visible, topic, initialTimePreset]);

  const levels = useMemo(() => {
    const scale = Math.max(1, topic?.severityScale ?? 5);
    return Array.from({ length: scale }, (_, i) => i + 1);
  }, [topic]);

  if (!topic) return null;

  const isBackfill = timePreset === 'yesterday' || timePreset === 'custom';
  const customLabel = customOccurredAtMs ? formatMonthDay(customOccurredAtMs) : '前天';
  const resolvedCustomMs =
    customOccurredAtMs ??
    new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).setHours(9, 0, 0, 0);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const occurredAt = resolveOccurredAt(timePreset, resolvedCustomMs);
      await onSubmit({
        topicId: topic.id,
        occurredAt,
        isBackfill,
        severity,
        tags: selectedTags,
        note,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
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
                  { key: 'custom', text: customLabel },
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

            <View style={[styles.hintBox, { backgroundColor: palette.bgSubtle }]}>
              <Text style={{ fontSize: 12, color: palette.textSecondary }}>
                {isBackfill
                  ? `☁️ 补记将匹配 ${formatMonthDay(resolveOccurredAt(timePreset, resolvedCustomMs))} 历史天气`
                  : '☁️ 保存后自动补充当前天气与空气质量'}
              </Text>
            </View>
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
              onPress={handleSave}
              disabled={saving}
              style={[styles.saveBtn, { backgroundColor: palette.accent, opacity: saving ? 0.6 : 1 }]}
            >
              <Text style={{ fontSize: 14, fontWeight: '600', color: '#FFFFFF' }}>
                {saving ? '保存中…' : '保存'}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(18, 17, 15, 0.42)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '86%',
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
    paddingHorizontal: 12,
    paddingVertical: 6,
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
    paddingVertical: 9,
    borderRadius: RADII.sm,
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
