import React, { useState } from 'react';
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
import type { UpdateTopicInput } from '@/domain/recording/recordingService';
import { useTheme } from '@/theme/ThemeContext';
import { RADII } from '@/theme/tokens';

const ICON_CHOICES = ['🌬️', '☁️', '☕', '🌙', '🏃', '💊', '🌿', '✦'];
const SCALE_OPTIONS = [
  { value: 1, label: '仅计次' },
  { value: 3, label: '3 级' },
  { value: 5, label: '5 级' },
] as const;

interface TopicManageModalProps {
  visible: boolean;
  topics: EventTopic[];
  onClose: () => void;
  onUpdateTopic: (topicId: string, patch: UpdateTopicInput) => Promise<void>;
  onCreateTopic: (input: {
    name: string;
    icon: string;
    severityScale: number;
    quickTags: string[];
  }) => Promise<void>;
}

export function TopicManageModal({
  visible,
  topics,
  onClose,
  onUpdateTopic,
  onCreateTopic,
}: TopicManageModalProps) {
  const { palette } = useTheme();
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🌿');
  const [severityScale, setSeverityScale] = useState(5);
  const [tagsRaw, setTagsRaw] = useState('');
  const [saving, setSaving] = useState(false);

  const startEdit = (topic: EventTopic) => {
    setEditingId(topic.id);
    setName(topic.name);
    setIcon(topic.icon);
    setSeverityScale(topic.severityScale);
    setTagsRaw(topic.quickTags.join('、'));
  };

  const startNew = () => {
    setEditingId('new');
    setName('');
    setIcon('🌿');
    setSeverityScale(5);
    setTagsRaw('');
  };

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const quickTags = tagsRaw
        .split(/[,，、\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);

      if (editingId === 'new') {
        await onCreateTopic({ name: trimmed, icon, severityScale, quickTags });
      } else if (editingId) {
        await onUpdateTopic(editingId, { name: trimmed, icon, severityScale, quickTags });
      }
      setEditingId(null);
    } finally {
      setSaving(false);
    }
  };

  const activeList = topics.filter((t) => !t.isArchived);
  const archivedList = topics.filter((t) => t.isArchived);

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
            <View style={styles.header}>
              <Text style={[styles.title, { color: palette.textPrimary }]}>
                {editingId === 'new' ? '新增事件' : editingId ? '编辑事件' : '管理事件'}
              </Text>
              <Pressable
                onPress={() => {
                  if (editingId) setEditingId(null);
                  else onClose();
                }}
                style={[styles.closeBtn, { backgroundColor: palette.bgSubtle }]}
              >
                <Text style={{ color: palette.textSecondary, fontSize: 13 }}>
                  {editingId ? '‹' : '✕'}
                </Text>
              </Pressable>
            </View>

            <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
              {editingId ? (
                <View>
                  <Text style={[styles.label, { color: palette.textSecondary }]}>名称</Text>
                  <TextInput
                    value={name}
                    onChangeText={setName}
                    placeholder="例如：鼻炎鼻塞、失眠"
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

                  <Text style={[styles.label, { color: palette.textSecondary }]}>图标</Text>
                  <View style={styles.iconRow}>
                    {ICON_CHOICES.map((ch) => {
                      const active = icon === ch;
                      return (
                        <Pressable
                          key={ch}
                          onPress={() => setIcon(ch)}
                          style={[
                            styles.iconBtn,
                            {
                              backgroundColor: active ? palette.accentSoft : palette.bgSubtle,
                              borderColor: active ? palette.accent : 'transparent',
                            },
                          ]}
                        >
                          <Text style={{ fontSize: 16 }}>{ch}</Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.label, { color: palette.textSecondary }]}>程度档位</Text>
                  <View style={styles.chipRow}>
                    {SCALE_OPTIONS.map((opt) => {
                      const active = severityScale === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          onPress={() => setSeverityScale(opt.value)}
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
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.label, { color: palette.textSecondary }]}>
                    常用标签（逗号或顿号分隔）
                  </Text>
                  <TextInput
                    value={tagsRaw}
                    onChangeText={setTagsRaw}
                    placeholder="例如：晨起喷嚏、室内干燥、已用药"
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

                  <View style={styles.footer}>
                    <Pressable
                      onPress={() => setEditingId(null)}
                      style={[
                        styles.cancelBtn,
                        { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
                      ]}
                    >
                      <Text style={{ fontSize: 13, color: palette.textSecondary }}>返回</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void handleSave()}
                      disabled={!name.trim() || saving}
                      style={[
                        styles.saveBtn,
                        {
                          backgroundColor: palette.accent,
                          opacity: !name.trim() || saving ? 0.5 : 1,
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 14, fontWeight: '600', color: '#FFFFFF' }}>保存</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View>
                  {activeList.map((t) => (
                    <View
                      key={t.id}
                      style={[styles.topicRow, { borderBottomColor: palette.borderSubtle }]}
                    >
                      <View style={styles.topicInfo}>
                        <Text style={[styles.topicTitle, { color: palette.textPrimary }]}>
                          {t.icon} {t.name}
                        </Text>
                        <Text style={[styles.topicSub, { color: palette.textTertiary }]}>
                          {t.severityScale <= 1 ? '仅计次' : `${t.severityScale} 级`}
                          {t.quickTags.length > 0 ? ` · ${t.quickTags.slice(0, 3).join(' / ')}` : ''}
                        </Text>
                      </View>
                      <View style={styles.rowBtns}>
                        <Pressable
                          onPress={() => startEdit(t)}
                          style={[styles.smallBtn, { backgroundColor: palette.accentSoft }]}
                        >
                          <Text style={{ fontSize: 11, color: palette.accentText }}>编辑</Text>
                        </Pressable>
                        {activeList.length > 1 && (
                          <Pressable
                            onPress={() => void onUpdateTopic(t.id, { isArchived: true })}
                            style={[styles.smallBtn, { backgroundColor: palette.bgSubtle }]}
                          >
                            <Text style={{ fontSize: 11, color: palette.textSecondary }}>归档</Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  ))}

                  {archivedList.length > 0 && (
                    <>
                      <Text style={[styles.label, { color: palette.textTertiary }]}>已归档</Text>
                      {archivedList.map((t) => (
                        <View
                          key={t.id}
                          style={[styles.topicRow, { borderBottomColor: palette.borderSubtle }]}
                        >
                          <Text style={[styles.topicTitle, { color: palette.textTertiary }]}>
                            {t.icon} {t.name}
                          </Text>
                          <Pressable
                            onPress={() => void onUpdateTopic(t.id, { isArchived: false })}
                            style={[styles.smallBtn, { backgroundColor: palette.bgSubtle }]}
                          >
                            <Text style={{ fontSize: 11, color: palette.textSecondary }}>恢复</Text>
                          </Pressable>
                        </View>
                      ))}
                    </>
                  )}

                  <Pressable
                    onPress={startNew}
                    style={[styles.addBtn, { backgroundColor: palette.accent }]}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '600' }}>
                      ＋ 新增事件
                    </Text>
                  </Pressable>
                </View>
              )}
            </ScrollView>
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
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  sheet: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '85%',
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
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
  iconRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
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
  topicRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderBottomWidth: 1,
    gap: 10,
  },
  topicInfo: { flex: 1 },
  topicTitle: {
    fontSize: 14,
    fontWeight: '500',
  },
  topicSub: {
    fontSize: 11,
    marginTop: 2,
  },
  rowBtns: {
    flexDirection: 'row',
    gap: 6,
  },
  smallBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  addBtn: {
    marginTop: 14,
    borderRadius: RADII.pill,
    paddingVertical: 10,
    alignItems: 'center',
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  cancelBtn: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  saveBtn: {
    flex: 1,
    borderRadius: RADII.pill,
    paddingVertical: 10,
    alignItems: 'center',
  },
});
