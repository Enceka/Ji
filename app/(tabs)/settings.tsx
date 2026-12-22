import React, { useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { PageContainer } from '@/components/PageContainer';
import { TopicManageModal } from '@/components/TopicManageModal';
import { AI_PROVIDER_PRESETS } from '@/domain/ai/presets';
import { getPresetCity, PRESET_CITIES } from '@/domain/context/cities';
import { useAppData } from '@/state/AppContext';
import { useTheme } from '@/theme/ThemeContext';
import { RADII } from '@/theme/tokens';

function triggerWebDownload(filename: string, content: string, mime: string) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function SettingsScreen() {
  const { preference, palette, setPreference } = useTheme();
  const {
    allTopics,
    defaultCityKey,
    autoWeatherEnabled,
    reminderRule,
    aiConfig,
    webdavConfig,
    lastSyncAt,
    syncing,
    createTopic,
    updateTopic,
    setDefaultCityKey,
    setAutoWeatherEnabled,
    updateReminderRule,
    saveAiConfig,
    testAiConnection,
    saveWebDavConfig,
    testWebDavConnection,
    syncNow,
    exportBackupEnvelope,
    importBackupJson,
    exportCsvText,
  } = useAppData();
  const { width } = useWindowDimensions();
  const isWide = width >= 768;

  const [cityPickerOpen, setCityPickerOpen] = useState(false);
  const [manageTopicsOpen, setManageTopicsOpen] = useState(false);
  const [importBoxOpen, setImportBoxOpen] = useState(false);
  const [syncBoxOpen, setSyncBoxOpen] = useState(false);
  const [importText, setImportText] = useState('');

  const [apiBaseUrl, setApiBaseUrl] = useState(aiConfig.baseUrl);
  const [modelName, setModelName] = useState(aiConfig.model);
  const [apiKey, setApiKey] = useState(aiConfig.apiKey);
  const [testingAi, setTestingAi] = useState(false);

  const [davUrl, setDavUrl] = useState(webdavConfig.endpointUrl);
  const [davUser, setDavUser] = useState(webdavConfig.username);
  const [davPass, setDavPass] = useState(webdavConfig.password);
  const [davPhrase, setDavPhrase] = useState(webdavConfig.passphrase ?? '');
  const [testingDav, setTestingDav] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    setApiBaseUrl(aiConfig.baseUrl);
    setModelName(aiConfig.model);
    setApiKey(aiConfig.apiKey);
  }, [aiConfig]);

  useEffect(() => {
    setDavUrl(webdavConfig.endpointUrl);
    setDavUser(webdavConfig.username);
    setDavPass(webdavConfig.password);
    setDavPhrase(webdavConfig.passphrase ?? '');
  }, [webdavConfig]);

  const flashStatus = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 2600);
  };

  const currentCity = getPresetCity(defaultCityKey);

  const cycleReminderMode = async () => {
    if (!reminderRule || !reminderRule.enabled) {
      await updateReminderRule({
        enabled: true,
        strategy: 'next_day_morning',
        triggerTimeHhmm: '09:00',
      });
      return;
    }
    if (reminderRule.strategy === 'next_day_morning') {
      await updateReminderRule({
        enabled: true,
        strategy: 'same_day_evening',
        triggerTimeHhmm: '21:00',
      });
      return;
    }
    await updateReminderRule({ enabled: false });
  };

  const reminderPillText =
    !reminderRule || !reminderRule.enabled
      ? '已关闭'
      : reminderRule.strategy === 'next_day_morning'
        ? `次日 ${reminderRule.triggerTimeHhmm}`
        : `当晚 ${reminderRule.triggerTimeHhmm}`;

  const reminderDescText =
    !reminderRule || !reminderRule.enabled
      ? '点击开启温和补记提醒'
      : reminderRule.strategy === 'next_day_morning'
        ? '昨日未记时，次日晨间提醒'
        : '当天未记时，晚间温和提醒';

  const handleSaveAi = async () => {
    await saveAiConfig({
      baseUrl: apiBaseUrl,
      model: modelName,
      apiKey,
    });
    flashStatus('AI 配置已保存');
  };

  const handleTestAi = async () => {
    if (testingAi) return;
    setTestingAi(true);
    try {
      await testAiConnection({
        baseUrl: apiBaseUrl,
        model: modelName,
        apiKey,
      });
      flashStatus('模型连接成功');
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : '连接失败');
    } finally {
      setTestingAi(false);
    }
  };

  const handleExportJson = async () => {
    const envelope = await exportBackupEnvelope();
    const json = JSON.stringify(envelope, null, 2);
    triggerWebDownload(
      `ji-backup-${new Date().toISOString().slice(0, 10)}.json`,
      json,
      'application/json'
    );
    flashStatus(`已导出备份（${envelope.records.entries.length} 条）`);
  };

  const handleExportCsv = () => {
    const csv = exportCsvText();
    triggerWebDownload(
      `ji-records-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
    flashStatus('已导出 CSV 表格');
  };

  const handleImportMerge = async () => {
    try {
      const res = await importBackupJson(importText);
      setImportText('');
      setImportBoxOpen(false);
      flashStatus(`已合并 ${res.entriesMerged} 条记录、${res.topicsMerged} 个事件`);
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : '导入失败');
    }
  };

  const formatLastSync = (ts: number | null): string => {
    if (!ts) return '支持 WebDAV（坚果云 / Nextcloud / NAS）';
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `上次同步 ${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
  };

  const handleSaveDav = async () => {
    await saveWebDavConfig({
      endpointUrl: davUrl,
      username: davUser,
      password: davPass,
      passphrase: davPhrase,
    });
    flashStatus('同步配置已保存');
  };

  const handleTestDav = async () => {
    if (testingDav) return;
    setTestingDav(true);
    try {
      await testWebDavConnection({
        endpointUrl: davUrl,
        username: davUser,
        password: davPass,
        passphrase: davPhrase,
      });
      flashStatus('连接成功');
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : '连接失败');
    } finally {
      setTestingDav(false);
    }
  };

  const handleSyncNow = async () => {
    if (syncing) return;
    const cfg = {
      endpointUrl: davUrl,
      username: davUser,
      password: davPass,
      passphrase: davPhrase,
    };
    try {
      await saveWebDavConfig(cfg);
      const summary = await syncNow(cfg);
      flashStatus(
        summary.merged.entriesMerged > 0
          ? `同步完成，合并 ${summary.merged.entriesMerged} 条记录`
          : '同步完成，已是最新'
      );
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : '同步失败');
    }
  };

  return (
    <PageContainer>
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.textPrimary }]}>设置</Text>
      </View>

      {statusMessage && (
        <View
          style={[
            styles.notice,
            { backgroundColor: palette.accentSoft, borderColor: palette.accent },
          ]}
        >
          <Text style={{ fontSize: 12, color: palette.accentText }}>{statusMessage}</Text>
        </View>
      )}

      {/* 外观 */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
        ]}
      >
        <Text style={[styles.sectionTitle, { color: palette.textTertiary }]}>外观</Text>
        <View style={styles.row}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>主题</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>切换浅色或深色界面</Text>
          </View>
          <View
            style={[
              styles.segWrap,
              { backgroundColor: palette.bgSubtle, borderColor: palette.borderSubtle },
            ]}
          >
            {(
              [
                { key: 'system', label: '跟随' },
                { key: 'light', label: '浅色' },
                { key: 'dark', label: '深色' },
              ] as const
            ).map((opt) => {
              const active = preference === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => setPreference(opt.key)}
                  style={[styles.segBtn, active && { backgroundColor: palette.accent }]}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '500',
                      color: active ? '#FFFFFF' : palette.textSecondary,
                    }}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>

      {/* 记录与提醒 */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
        ]}
      >
        <Text style={[styles.sectionTitle, { color: palette.textTertiary }]}>记录与提醒</Text>
        <View style={[styles.row, { borderBottomWidth: 1, borderBottomColor: palette.borderSubtle }]}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>常用事件</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>
              编辑标签、程度档位或归档事件
            </Text>
          </View>
          <Pressable
            onPress={() => setManageTopicsOpen(true)}
            style={[
              styles.ghostBtn,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={{ fontSize: 12, color: palette.textSecondary }}>管理</Text>
          </Pressable>
        </View>

        <View style={[styles.row, { borderBottomWidth: 1, borderBottomColor: palette.borderSubtle }]}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>补记提醒</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>{reminderDescText}</Text>
          </View>
          <Pressable
            onPress={() => void cycleReminderMode()}
            style={[
              styles.statusPill,
              {
                backgroundColor: reminderRule?.enabled ? palette.accentSoft : palette.bgSubtle,
              },
            ]}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: '600',
                color: reminderRule?.enabled ? palette.accentText : palette.textSecondary,
              }}
            >
              {reminderPillText}
            </Text>
          </Pressable>
        </View>

        <View style={[styles.row, { borderBottomWidth: 1, borderBottomColor: palette.borderSubtle }]}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>自动记录天气</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>
              实时获取，补记时匹配历史天气
            </Text>
          </View>
          <Pressable
            onPress={() => void setAutoWeatherEnabled(!autoWeatherEnabled)}
            style={[
              styles.statusPill,
              { backgroundColor: autoWeatherEnabled ? palette.accentSoft : palette.bgSubtle },
            ]}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: '600',
                color: autoWeatherEnabled ? palette.accentText : palette.textSecondary,
              }}
            >
              {autoWeatherEnabled ? '已开启' : '已关闭'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.row}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>常用城市</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>未授权定位时使用</Text>
          </View>
          <Pressable
            onPress={() => setCityPickerOpen((prev) => !prev)}
            style={[styles.statusPill, { backgroundColor: palette.bgSubtle }]}
          >
            <Text style={{ fontSize: 11, fontWeight: '500', color: palette.textPrimary }}>
              {currentCity.label} ▾
            </Text>
          </Pressable>
        </View>

        {cityPickerOpen && (
          <View style={styles.cityGrid}>
            {PRESET_CITIES.map((city) => {
              const active = city.key === currentCity.key;
              return (
                <Pressable
                  key={city.key}
                  onPress={async () => {
                    await setDefaultCityKey(city.key);
                    setCityPickerOpen(false);
                  }}
                  style={[
                    styles.cityChip,
                    {
                      backgroundColor: active ? palette.accentSoft : palette.bgApp,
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
                    {city.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      {/* AI 分析 */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
        ]}
      >
        <View style={styles.cardTitleRow}>
          <Text style={[styles.sectionTitle, { color: palette.textTertiary, marginBottom: 0 }]}>
            AI 分析
          </Text>
          <View style={styles.syncActions}>
            <Pressable
              disabled={testingAi}
              onPress={() => void handleTestAi()}
              style={[
                styles.ghostBtn,
                {
                  backgroundColor: palette.bgSurface,
                  borderColor: palette.borderSubtle,
                  opacity: testingAi ? 0.5 : 1,
                },
              ]}
            >
              <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                {testingAi ? '测试中…' : '测试连接'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void handleSaveAi()}
              style={[styles.statusPill, { backgroundColor: palette.accentSoft }]}
            >
              <Text style={{ fontSize: 11, fontWeight: '600', color: palette.accentText }}>保存</Text>
            </Pressable>
          </View>
        </View>

        <View style={[styles.cityGrid, { paddingTop: 0, marginBottom: 12 }]}>
          {AI_PROVIDER_PRESETS.map((preset) => {
            const active = apiBaseUrl.trim() === preset.baseUrl;
            return (
              <Pressable
                key={preset.key}
                onPress={() => {
                  setApiBaseUrl(preset.baseUrl);
                  setModelName(preset.model);
                }}
                style={[
                  styles.cityChip,
                  {
                    backgroundColor: active ? palette.accentSoft : palette.bgApp,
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
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>接口地址</Text>
          <TextInput
            value={apiBaseUrl}
            onChangeText={setApiBaseUrl}
            style={[
              styles.input,
              {
                backgroundColor: palette.bgApp,
                borderColor: palette.borderSubtle,
                color: palette.textPrimary,
              },
            ]}
          />
        </View>

        <View style={[styles.twoCol, isWide && styles.twoColWide]}>
          <View style={[styles.fieldGroup, isWide && styles.flexOne]}>
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>模型</Text>
            <TextInput
              value={modelName}
              onChangeText={setModelName}
              style={[
                styles.input,
                {
                  backgroundColor: palette.bgApp,
                  borderColor: palette.borderSubtle,
                  color: palette.textPrimary,
                },
              ]}
            />
          </View>

          <View style={[styles.fieldGroup, isWide && styles.flexOne]}>
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>API 密钥</Text>
            <TextInput
              value={apiKey}
              onChangeText={setApiKey}
              secureTextEntry
              placeholder="sk-..."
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
          </View>
        </View>
      </View>

      {/* 数据与同步 */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
        ]}
      >
        <Text style={[styles.sectionTitle, { color: palette.textTertiary }]}>数据与同步</Text>
        <View style={[styles.row, { borderBottomWidth: 1, borderBottomColor: palette.borderSubtle }]}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>备份数据</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>
              导出完整记录，可用于跨设备合并
            </Text>
          </View>
          <Pressable
            onPress={() => void handleExportJson()}
            style={[
              styles.ghostBtn,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={{ fontSize: 12, color: palette.textSecondary }}>导出 JSON</Text>
          </Pressable>
        </View>

        <View style={[styles.row, { borderBottomWidth: 1, borderBottomColor: palette.borderSubtle }]}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>导入合并</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>
              粘贴备份 JSON，与本机记录合并
            </Text>
          </View>
          <Pressable
            onPress={() => setImportBoxOpen((v) => !v)}
            style={[
              styles.ghostBtn,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={{ fontSize: 12, color: palette.textSecondary }}>
              {importBoxOpen ? '收起' : '导入'}
            </Text>
          </Pressable>
        </View>

        {importBoxOpen && (
          <View style={styles.importBox}>
            <TextInput
              value={importText}
              onChangeText={setImportText}
              multiline
              placeholder="粘贴导出的备份 JSON 内容"
              placeholderTextColor={palette.textTertiary}
              style={[
                styles.input,
                styles.importInput,
                {
                  backgroundColor: palette.bgApp,
                  borderColor: palette.borderSubtle,
                  color: palette.textPrimary,
                },
              ]}
            />
            <Pressable
              onPress={() => void handleImportMerge()}
              disabled={!importText.trim()}
              style={[
                styles.importConfirmBtn,
                { backgroundColor: palette.accent, opacity: importText.trim() ? 1 : 0.5 },
              ]}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600' }}>确认合并</Text>
            </Pressable>
          </View>
        )}

        <View style={[styles.row, { borderBottomWidth: 1, borderBottomColor: palette.borderSubtle }]}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>导出表格</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>
              含日期、程度、标签与天气数据
            </Text>
          </View>
          <Pressable
            onPress={handleExportCsv}
            style={[
              styles.ghostBtn,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={{ fontSize: 12, color: palette.textSecondary }}>导出 CSV</Text>
          </Pressable>
        </View>

        <View style={styles.row}>
          <View style={styles.rowInfo}>
            <Text style={[styles.rowTitle, { color: palette.textPrimary }]}>多端同步</Text>
            <Text style={[styles.rowDesc, { color: palette.textTertiary }]}>
              {formatLastSync(lastSyncAt)}
            </Text>
          </View>
          <View style={styles.syncActions}>
            {davUrl.trim().length > 0 && (
              <Pressable
                disabled={syncing}
                onPress={() => void handleSyncNow()}
                style={[
                  styles.statusPill,
                  { backgroundColor: palette.accentSoft, opacity: syncing ? 0.5 : 1 },
                ]}
              >
                <Text style={{ fontSize: 11, fontWeight: '600', color: palette.accentText }}>
                  {syncing ? '同步中…' : '立即同步'}
                </Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => setSyncBoxOpen((v) => !v)}
              style={[
                styles.ghostBtn,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={{ fontSize: 12, color: palette.textSecondary }}>
                {syncBoxOpen ? '收起' : '配置'}
              </Text>
            </Pressable>
          </View>
        </View>

        {syncBoxOpen && (
          <View style={styles.syncForm}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>WebDAV 地址</Text>
              <TextInput
                value={davUrl}
                onChangeText={setDavUrl}
                placeholder="https://dav.jianguoyun.com/dav/Ji"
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
            </View>

            <View style={[styles.twoCol, isWide && styles.twoColWide]}>
              <View style={[styles.fieldGroup, isWide && styles.flexOne]}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>账号</Text>
                <TextInput
                  value={davUser}
                  onChangeText={setDavUser}
                  placeholder="用户名或邮箱"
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
              </View>
              <View style={[styles.fieldGroup, isWide && styles.flexOne]}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>应用密码</Text>
                <TextInput
                  value={davPass}
                  onChangeText={setDavPass}
                  secureTextEntry
                  placeholder="WebDAV 应用密码"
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
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
                加密口令（选填）
              </Text>
              <TextInput
                value={davPhrase}
                onChangeText={setDavPhrase}
                secureTextEntry
                placeholder="留空则明文同步；填写后云端仅存密文"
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
            </View>

            <View style={styles.syncFormBtns}>
              <Pressable
                disabled={testingDav}
                onPress={() => void handleTestDav()}
                style={[
                  styles.ghostBtn,
                  { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={{ fontSize: 12, color: palette.textSecondary }}>
                  {testingDav ? '测试中…' : '测试连接'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void handleSaveDav()}
                style={[styles.statusPill, { backgroundColor: palette.accentSoft }]}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: palette.accentText }}>
                  保存
                </Text>
              </Pressable>
              <Pressable
                disabled={syncing}
                onPress={() => void handleSyncNow()}
                style={[
                  styles.syncPrimaryBtn,
                  { backgroundColor: palette.accent, opacity: syncing ? 0.5 : 1 },
                ]}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#FFFFFF' }}>
                  {syncing ? '同步中…' : '立即同步'}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>
      <TopicManageModal
        visible={manageTopicsOpen}
        topics={allTopics}
        onClose={() => setManageTopicsOpen(false)}
        onUpdateTopic={updateTopic}
        onCreateTopic={async (input) => {
          await createTopic(input);
        }}
      />
    </PageContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    marginBottom: 16,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
  },
  notice: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  card: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: 15,
    marginBottom: 12,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 11,
  },
  rowInfo: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '500',
  },
  rowDesc: {
    fontSize: 12,
    marginTop: 2,
  },
  statusPill: {
    borderRadius: RADII.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexShrink: 0,
  },
  ghostBtn: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 13,
    paddingVertical: 7,
    flexShrink: 0,
  },
  segWrap: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: RADII.pill,
    padding: 3,
    gap: 2,
    flexShrink: 0,
  },
  segBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  cityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 10,
  },
  cityChip: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  fieldGroup: {
    gap: 6,
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
  },
  twoCol: {
    flexDirection: 'column',
  },
  twoColWide: {
    flexDirection: 'row',
    gap: 12,
  },
  flexOne: {
    flex: 1,
  },
  importBox: {
    paddingVertical: 10,
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'transparent',
  },
  importInput: {
    minHeight: 84,
    textAlignVertical: 'top',
  },
  importConfirmBtn: {
    borderRadius: RADII.pill,
    paddingVertical: 9,
    alignItems: 'center',
  },
  syncActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  syncForm: {
    paddingTop: 10,
  },
  syncFormBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  syncPrimaryBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 14,
    paddingVertical: 7,
    marginLeft: 'auto',
  },
});
