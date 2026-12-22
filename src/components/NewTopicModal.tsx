import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/theme/ThemeContext';
import { RADII } from '@/theme/tokens';

interface NewTopicModalProps {
  visible: boolean;
  onClose: () => void;
  onCreate: (input: { name: string; icon: string; quickTags: string[] }) => Promise<void>;
}

const ICON_CHOICES = ['🌬️', '☁️', '☕', '🌙', '🏃', '💊', '🌿', '✦'];

export function NewTopicModal({ visible, onClose, onCreate }: NewTopicModalProps) {
  const { palette } = useTheme();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🌿');
  const [tagsRaw, setTagsRaw] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const quickTags = tagsRaw
        .split(/[,，、\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      await onCreate({ name: trimmed, icon, quickTags });
      setName('');
      setTagsRaw('');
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
            { backgroundColor: palette.bgElevated, borderColor: palette.borderSubtle },
          ]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: palette.textPrimary }]}>新增事件</Text>
            <Pressable
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: palette.bgSubtle }]}
            >
              <Text style={{ color: palette.textSecondary, fontSize: 13 }}>✕</Text>
            </Pressable>
          </View>

          <Text style={[styles.label, { color: palette.textSecondary }]}>名称</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="例如：过敏打喷嚏、失眠"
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

          <Text style={[styles.label, { color: palette.textSecondary }]}>常用标签（选填，逗号分隔）</Text>
          <TextInput
            value={tagsRaw}
            onChangeText={setTagsRaw}
            placeholder="例如：晨起、外出、已用药"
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
              disabled={!name.trim() || saving}
              style={[
                styles.saveBtn,
                { backgroundColor: palette.accent, opacity: !name.trim() || saving ? 0.5 : 1 },
              ]}
            >
              <Text style={{ fontSize: 14, fontWeight: '600', color: '#FFFFFF' }}>添加</Text>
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
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  sheet: {
    width: '100%',
    maxWidth: 420,
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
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
  footer: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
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
