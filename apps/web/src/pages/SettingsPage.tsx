import { styles, paperInk } from '@/appearance';
import React, { useEffect, useRef, useState } from 'react';
import { TopicManageModal } from '@/components/Modals';
import { AI_PROVIDER_PRESETS } from '@/domain/ai/presets';
import { ANALYSIS_SYSTEM_PROMPT } from '@/domain/ai/promptTemplates';
import {
  PRESET_CITIES,
  type GeocodingProvider,
  type PresetCity,
} from '@/domain/context/cities';
import { useWebApp, type ThemePreference } from '@/state/WebAppContext';

type SettingsSubPage = 'root' | 'record' | 'location' | 'ai' | 'sync';

function downloadBlob(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const REMINDER_MODES = [
  { key: 'off' as const, label: '已关闭' },
  { key: 'next_day_morning' as const, label: '次日补记' },
  { key: 'same_day_evening' as const, label: '当晚提醒' },
];

const GEOCODING_OPTIONS: Array<{ key: GeocodingProvider; label: string; desc: string }> = [
  { key: 'nominatim', label: 'OpenStreetMap', desc: '精准匹配国内省市区县与同名区分' },
  { key: 'open_meteo', label: 'Open-Meteo', desc: '备用全球地名源' },
  { key: 'custom', label: '自定义', desc: '填写自建或第三方搜索地址' },
];

export function SettingsPage() {
  const {
    topics,
    allTopics,
    topicSeverityLabels,
    defaultCity,
    geocodingConfig,
    qweatherConfig,
    autoWeatherEnabled,
    interfaceStyle,
    setInterfaceStyle,
    themePreference,
    reminderRule,
    aiConfig,
    webdavConfig,
    lastSyncAt,
    syncing,
    savedPeerUrl,
    peerSyncing,
    createTopic,
    updateTopic,
    deleteTopic,
    setDefaultCity,
    saveGeocodingConfig,
    saveQWeatherConfig,
    testQWeather,
    detectCurrentLocation,
    findCities,
    setAutoWeatherEnabled,
    setThemePreference,
    updateReminderRule,
    saveAiConfig,
    testAiConnection,
    saveWebDavConfig,
    testWebDavConnection,
    syncNow,
    testPeerConnection,
    syncWithPeer,
    exportBackupEnvelope,
    importBackupJson,
    exportCsvText,
  } = useWebApp();

  const fileRef = useRef<HTMLInputElement | null>(null);
  const [subPage, setSubPage] = useState<SettingsSubPage>('root');
  const [manageOpen, setManageOpen] = useState(false);

  const [cityQuery, setCityQuery] = useState('');
  const [cityResults, setCityResults] = useState<PresetCity[]>([]);
  const [searchingCity, setSearchingCity] = useState(false);
  const [locating, setLocating] = useState(false);

  const [geoProvider, setGeoProvider] = useState<GeocodingProvider>(geocodingConfig.provider);
  const [geoCustomUrl, setGeoCustomUrl] = useState(geocodingConfig.customUrl);
  const [qwHost, setQwHost] = useState(qweatherConfig.apiHost);
  const [qwKey, setQwKey] = useState(qweatherConfig.apiKey);

  const [baseUrl, setBaseUrl] = useState(aiConfig.baseUrl);
  const [model, setModel] = useState(aiConfig.model);
  const [apiKey, setApiKey] = useState(aiConfig.apiKey);
  const [timeoutSecRaw, setTimeoutSecRaw] = useState(String(aiConfig.timeoutSec ?? 120));
  const [streamEnabled, setStreamEnabled] = useState(aiConfig.streamEnabled !== false);
  const [customPref, setCustomPref] = useState(aiConfig.customPreference ?? '');
  const [systemPrompt, setSystemPrompt] = useState(aiConfig.systemPrompt || ANALYSIS_SYSTEM_PROMPT);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestFeedback, setAiTestFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [davUrl, setDavUrl] = useState(webdavConfig.endpointUrl);
  const [davUser, setDavUser] = useState(webdavConfig.username);
  const [davPass, setDavPass] = useState(webdavConfig.password);
  const [davPhrase, setDavPhrase] = useState(webdavConfig.passphrase ?? '');
  const [peerUrl, setPeerUrl] = useState(savedPeerUrl);
  const [peerCode, setPeerCode] = useState('');
  const [peerPhrase, setPeerPhrase] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setGeoProvider(geocodingConfig.provider);
    setGeoCustomUrl(geocodingConfig.customUrl);
  }, [geocodingConfig]);

  useEffect(() => {
    setQwHost(qweatherConfig.apiHost);
    setQwKey(qweatherConfig.apiKey);
  }, [qweatherConfig]);

  useEffect(() => {
    setBaseUrl(aiConfig.baseUrl);
    setModel(aiConfig.model);
    setApiKey(aiConfig.apiKey);
    setTimeoutSecRaw(String(aiConfig.timeoutSec ?? 120));
    setStreamEnabled(aiConfig.streamEnabled !== false);
    setCustomPref(aiConfig.customPreference ?? '');
    setSystemPrompt(aiConfig.systemPrompt || ANALYSIS_SYSTEM_PROMPT);
  }, [aiConfig]);

  useEffect(() => {
    setDavUrl(webdavConfig.endpointUrl);
    setDavUser(webdavConfig.username);
    setDavPass(webdavConfig.password);
    setDavPhrase(webdavConfig.passphrase ?? '');
  }, [webdavConfig]);

  useEffect(() => {
    if (savedPeerUrl) setPeerUrl(savedPeerUrl);
  }, [savedPeerUrl]);

  const reminderMode: 'off' | 'next_day_morning' | 'same_day_evening' = !reminderRule?.enabled
    ? 'off'
    : reminderRule.strategy === 'same_day_evening'
      ? 'same_day_evening'
      : 'next_day_morning';

  const reminderTime = reminderRule?.triggerTimeHhmm || '09:30';

  const reminderSummary = !reminderRule?.enabled
    ? '已关闭'
    : reminderRule.strategy === 'same_day_evening'
      ? `每晚 ${reminderTime}`
      : `次日 ${reminderTime}`;

  const selectReminderMode = async (mode: 'off' | 'next_day_morning' | 'same_day_evening') => {
    if (mode === 'off') {
      await updateReminderRule({ enabled: false });
      setNotice('已关闭补记提醒');
      return;
    }
    const nextTime =
      mode === 'same_day_evening'
        ? reminderTime === '09:30'
          ? '21:00'
          : reminderTime
        : reminderTime === '21:00'
          ? '09:30'
          : reminderTime;
    await updateReminderRule({
      enabled: true,
      strategy: mode,
      triggerTimeHhmm: nextTime,
    });
    setNotice(mode === 'same_day_evening' ? `已设为每晚 ${nextTime} 提醒` : `已设为次日 ${nextTime} 提醒`);
  };

  const changeReminderTime = async (hhmm: string) => {
    if (!/^\d{2}:\d{2}$/.test(hhmm)) return;
    await updateReminderRule({
      enabled: true,
      strategy: reminderMode === 'same_day_evening' ? 'same_day_evening' : 'next_day_morning',
      triggerTimeHhmm: hhmm,
    });
    setNotice(
      reminderMode === 'same_day_evening' ? `已设为每晚 ${hhmm} 提醒` : `已设为次日 ${hhmm} 提醒`
    );
  };

  const handleExportJson = async () => {
    const env = await exportBackupEnvelope();
    downloadBlob(
      `ji-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(env, null, 2),
      'application/json;charset=utf-8'
    );
    setNotice('已导出数据备份');
  };

  const handleExportCsv = () => {
    downloadBlob(
      `ji-entries-${new Date().toISOString().slice(0, 10)}.csv`,
      exportCsvText(),
      'text/csv;charset=utf-8'
    );
    setNotice('已导出表格文件');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importBackupJson(text);
      setNotice(`已合并 ${res.entriesMerged} 条记录与 ${res.topicsMerged} 个事件`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '导入失败，请检查文件格式');
    }
  };

  const runCitySearch = async () => {
    if (!cityQuery.trim()) return;
    setSearchingCity(true);
    setNotice(null);
    try {
      const res = await findCities(cityQuery, { provider: geoProvider, customUrl: geoCustomUrl });
      setCityResults(res);
      if (res.length === 0) setNotice('未找到匹配地名，可尝试包含省市名称或切换搜索源');
    } finally {
      setSearchingCity(false);
    }
  };

  const parsedTimeout = Number(timeoutSecRaw);
  const normalizedSystemPrompt =
    systemPrompt.trim() === ANALYSIS_SYSTEM_PROMPT.trim() ? '' : systemPrompt.trim();
  const currentAi = {
    baseUrl,
    model,
    apiKey,
    timeoutSec: Number.isFinite(parsedTimeout) ? parsedTimeout : 120,
    streamEnabled,
    customPreference: customPref,
    systemPrompt: normalizedSystemPrompt,
  };
  const currentDav = {
    endpointUrl: davUrl,
    username: davUser,
    password: davPass,
    passphrase: davPhrase,
  };

  const openSubPage = (next: SettingsSubPage) => {
    setNotice(null);
    setSubPage(next);
  };

  const subPageTitles: Record<Exclude<SettingsSubPage, 'root'>, string> = {
    record: '记录与提醒',
    location: '天气与定位',
    ai: 'AI 分析',
    sync: '数据与同步',
  };

  const syncSummary = webdavConfig.endpointUrl
    ? lastSyncAt
      ? '已同步'
      : '已配置'
    : '未配置';

  return (
    <div className="page-inner">
      {subPage === 'root' ? (
        <>
          <div className="page-header">
            <div>
              <h1 className="page-title">设置</h1>
            </div>
          </div>

          <div className="card">
            <div className="setting-row">
              <div className="setting-info">
                <div className="setting-title">外观</div>
              </div>
              <div className="seg">
                {(
                  [
                    ['system', '跟随'],
                    ['light', '浅色'],
                    ['dark', '深色'],
                  ] as Array<[ThemePreference, string]>
                ).map(([k, label]) => (
                  <button
                    key={k}
                    aria-pressed={themePreference === k}
                    className={themePreference === k ? 'active' : ''}
                    onClick={() => void setThemePreference(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="style-options" role="group" aria-label="界面风格">
              {styles.map((style) => (
                <button
                  key={style.id}
                  aria-pressed={interfaceStyle === style}
                  onClick={() => void setInterfaceStyle(style)}
                >
                  <span
                    className="style-sample"
                    data-sample={style.id}
                    style={{ backgroundColor: style.light.accent ?? paperInk, borderRadius: style.cardRadius / 2 }}
                    aria-hidden="true"
                  />
                  {style.label}
                </button>
              ))}
            </div>
          </div>

          <div className="card" style={{ padding: '4px 16px' }}>
            <button className="nav-row" onClick={() => openSubPage('record')}>
              <div className="setting-info">
                <div className="setting-title">记录与提醒</div>
                <div className="setting-desc">常用事件与补记提醒</div>
              </div>
              <span className="nav-meta">
                {topics.length} 项 · {reminderSummary}
              </span>
              <span className="nav-chevron">›</span>
            </button>

            <button className="nav-row" onClick={() => openSubPage('location')}>
              <div className="setting-info">
                <div className="setting-title">天气与定位</div>
                <div className="setting-desc">常用城市、自动定位与搜索源</div>
              </div>
              <span className="nav-meta">
                {autoWeatherEnabled ? defaultCity.label : '已关闭'}
              </span>
              <span className="nav-chevron">›</span>
            </button>

            <button className="nav-row" onClick={() => openSubPage('ai')}>
              <div className="setting-info">
                <div className="setting-title">AI 分析</div>
                <div className="setting-desc">模型接口与密钥</div>
              </div>
              <span className="nav-meta">{aiConfig.model || '未配置'}</span>
              <span className="nav-chevron">›</span>
            </button>

            <button className="nav-row" onClick={() => openSubPage('sync')}>
              <div className="setting-info">
                <div className="setting-title">数据与同步</div>
                <div className="setting-desc">备份导出与云同步</div>
              </div>
              <span className="nav-meta">{syncSummary}</span>
              <span className="nav-chevron">›</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="subpage-header">
            <button className="btn-ghost" onClick={() => openSubPage('root')}>
              ‹ 设置
            </button>
            <h1 className="subpage-title">{subPageTitles[subPage]}</h1>
          </div>

          {notice && <div className="notice">{notice}</div>}

          {subPage === 'record' && (
            <div className="card">
              <div className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">常用事件</div>
                  <div className="setting-desc">编辑名称、程度档位与常用标签</div>
                </div>
                <button className="btn-ghost" onClick={() => setManageOpen(true)}>
                  管理
                </button>
              </div>

              <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div className="setting-info">
                  <div className="setting-title">补记提醒</div>
                  <div className="setting-desc">漏记时温和提醒，可自定义提醒时间</div>
                </div>
                <div className="chip-row">
                  {REMINDER_MODES.map((m) => (
                    <button
                      key={m.key}
                      className={`chip ${reminderMode === m.key ? 'active' : ''}`}
                      onClick={() => void selectReminderMode(m.key)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {reminderMode !== 'off' && (
                <div className="setting-row">
                  <div className="setting-info">
                    <div className="setting-title">提醒时间</div>
                    <div className="setting-desc">
                      {reminderMode === 'same_day_evening' ? '每天固定时间提醒记录当日' : '次日固定时间提醒补记昨日'}
                    </div>
                  </div>
                  <input
                    type="time"
                    className="input"
                    style={{ width: 120, textAlign: 'center' }}
                    value={reminderTime}
                    onChange={(e) => void changeReminderTime(e.target.value)}
                  />
                </div>
              )}
            </div>
          )}

          {subPage === 'location' && (
            <>
              <div className="card">
                <div className="setting-row">
                  <div className="setting-info">
                    <div className="setting-title">自动记录天气</div>
                    <div className="setting-desc">记录后后台补充温湿度与空气质量</div>
                  </div>
                  <button
                    className={autoWeatherEnabled ? 'btn-primary' : 'btn-ghost'}
                    onClick={() => void setAutoWeatherEnabled(!autoWeatherEnabled)}
                  >
                    {autoWeatherEnabled ? '已开启' : '已关闭'}
                  </button>
                </div>

                <div className="setting-row">
                  <div className="setting-info">
                    <div className="setting-title">当前城市：{defaultCity.label}</div>
                    <div className="setting-desc">
                      {defaultCity.region
                        ? defaultCity.region
                        : `${defaultCity.latitude.toFixed(2)}, ${defaultCity.longitude.toFixed(2)}`}
                    </div>
                  </div>
                  <button
                    className="btn-ghost"
                    disabled={locating}
                    onClick={async () => {
                      setLocating(true);
                      setNotice(null);
                      try {
                        const loc = await detectCurrentLocation();
                        setNotice(`已定位到：${loc.label}`);
                      } catch (e) {
                        setNotice(e instanceof Error ? e.message : '定位失败');
                      } finally {
                        setLocating(false);
                      }
                    }}
                  >
                    {locating ? '定位中…' : '自动定位'}
                  </button>
                </div>
              </div>

              <div className="card">
                <div className="field">
                  <label>搜索城市或区县</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      value={cityQuery}
                      onChange={(e) => setCityQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void runCitySearch();
                      }}
                      placeholder="输入城市或区县名称"
                    />
                    <button
                      className="btn-primary"
                      disabled={searchingCity || !cityQuery.trim()}
                      onClick={() => void runCitySearch()}
                    >
                      {searchingCity ? '搜索中…' : '搜索'}
                    </button>
                  </div>
                </div>

                {cityResults.length > 0 && (
                  <div style={{ marginBottom: 12 }}>
                    <div className="setting-desc" style={{ marginBottom: 6 }}>
                      搜索结果
                    </div>
                    <div className="chip-row">
                      {cityResults.map((c) => (
                        <button
                          key={`${c.key}-${c.label}-${c.region ?? ''}`}
                          className={`chip ${defaultCity.key === c.key ? 'active' : ''}`}
                          onClick={() => {
                            void setDefaultCity(c);
                            setNotice(`已切换为：${c.label}${c.region ? `（${c.region}）` : ''}`);
                          }}
                        >
                          {c.label}
                          {c.region ? ` · ${c.region}` : ''}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="setting-desc" style={{ marginBottom: 6 }}>
                  常用快选
                </div>
                <div className="chip-row">
                  {PRESET_CITIES.map((c) => (
                    <button
                      key={c.key}
                      className={`chip ${defaultCity.key === c.key ? 'active' : ''}`}
                      onClick={() => {
                        void setDefaultCity(c);
                        setNotice(`已切换为：${c.label}`);
                      }}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="card">
                <strong style={{ display: 'block', marginBottom: 8, fontSize: 14 }}>城市搜索源</strong>
                <div className="chip-row" style={{ marginBottom: 10 }}>
                  {GEOCODING_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      className={`chip ${geoProvider === opt.key ? 'active' : ''}`}
                      onClick={() => {
                        setGeoProvider(opt.key);
                        if (opt.key !== 'custom') {
                          void saveGeocodingConfig({ provider: opt.key, customUrl: geoCustomUrl });
                          setNotice(`搜索源已切换为：${opt.label}`);
                        }
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <div className="setting-desc" style={{ marginBottom: geoProvider === 'custom' ? 10 : 0 }}>
                  {GEOCODING_OPTIONS.find((x) => x.key === geoProvider)?.desc}
                </div>

                {geoProvider === 'custom' && (
                  <>
                    <div className="field">
                      <label>自定义搜索地址（用 {'{query}'} 代表关键词）</label>
                      <input
                        className="input"
                        value={geoCustomUrl}
                        onChange={(e) => setGeoCustomUrl(e.target.value)}
                        placeholder="https://example.com/geocode?q={query}"
                      />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        className="btn-primary"
                        onClick={async () => {
                          await saveGeocodingConfig({
                            provider: 'custom',
                            customUrl: geoCustomUrl,
                          });
                          setNotice('已保存自定义搜索源');
                        }}
                      >
                        保存
                      </button>
                    </div>
                  </>
                )}
              </div>

              <div className="card">
                <strong style={{ display: 'block', marginBottom: 4, fontSize: 14 }}>
                  和风天气（选填）
                </strong>
                <div className="setting-desc" style={{ marginBottom: 10 }}>
                  填个人免费 Key 后实时记录优先用国内实测并补充过敏指数，补记自动回退历史气象
                </div>
                <div className="field">
                  <label>接口域名（API Host）</label>
                  <input
                    className="input"
                    value={qwHost}
                    onChange={(e) => setQwHost(e.target.value)}
                    placeholder="如 https://xxxx.re.qweatherapi.com"
                  />
                </div>
                <div className="field">
                  <label>API 密钥</label>
                  <input
                    className="input"
                    type="password"
                    value={qwKey}
                    onChange={(e) => setQwKey(e.target.value)}
                    placeholder="留空则默认使用 Open-Meteo"
                  />
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button
                    className="btn-ghost"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setNotice(null);
                      try {
                        await testQWeather({ apiHost: qwHost, apiKey: qwKey });
                        setNotice('和风天气连接正常');
                      } catch (e) {
                        setNotice(e instanceof Error ? e.message : '连接失败');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    测试连接
                  </button>
                  <button
                    className="btn-primary"
                    onClick={async () => {
                      await saveQWeatherConfig({ apiHost: qwHost, apiKey: qwKey });
                      setNotice(qwHost.trim() && qwKey.trim() ? '已保存和风天气配置' : '已清除和风天气配置');
                    }}
                  >
                    保存
                  </button>
                </div>
              </div>
            </>
          )}

          {subPage === 'ai' && (
            <div className="card">
              <div className="entry-top" style={{ marginBottom: 10 }}>
                <strong>服务商预设</strong>
                <div className="chip-row">
                  {AI_PROVIDER_PRESETS.map((p) => (
                    <button
                      key={p.key}
                      className={`chip ${baseUrl === p.baseUrl ? 'active' : ''}`}
                      onClick={() => {
                        setBaseUrl(p.baseUrl);
                        setModel(p.model);
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>接口地址</label>
                <input
                  className="input"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
              </div>

              <div className="two-col">
                <div className="field">
                  <label>模型名称</label>
                  <input
                    className="input"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>API 密钥</label>
                  <input
                    type="password"
                    className="input"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="本地模型可留空"
                  />
                </div>
              </div>

              <div className="field">
                <label>超时时长（秒，10–600）</label>
                <input
                  type="number"
                  min={10}
                  max={600}
                  className="input"
                  value={timeoutSecRaw}
                  onChange={(e) => setTimeoutSecRaw(e.target.value)}
                />
              </div>

              <div className="setting-row" style={{ paddingTop: 6, paddingBottom: 12 }}>
                <div className="setting-info">
                  <div className="setting-title">流式输出</div>
                  <div className="setting-desc">开启后实时显示生成内容，关闭则等待完整返回</div>
                </div>
                <button
                  type="button"
                  className={streamEnabled ? 'btn-primary' : 'btn-ghost'}
                  onClick={() => setStreamEnabled((v) => !v)}
                >
                  {streamEnabled ? '已开启' : '已关闭'}
                </button>
              </div>

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginBottom: 10 }}>
                <button
                  className="btn-ghost"
                  disabled={aiTesting || busy}
                  onClick={async () => {
                    setAiTesting(true);
                    setAiTestFeedback(null);
                    const t0 = Date.now();
                    try {
                      await testAiConnection(currentAi);
                      const ms = Date.now() - t0;
                      const msg = `模型连接正常（${ms} ms）`;
                      setAiTestFeedback({ ok: true, text: msg });
                      setNotice(msg);
                    } catch (e) {
                      const msg = e instanceof Error ? e.message : '连接失败';
                      setAiTestFeedback({ ok: false, text: msg });
                      setNotice(msg);
                    } finally {
                      setAiTesting(false);
                    }
                  }}
                >
                  {aiTesting ? '测试中…' : '测试连接'}
                </button>
                <button
                  className="btn-primary"
                  disabled={aiTesting || busy}
                  onClick={async () => {
                    await saveAiConfig(currentAi);
                    setNotice('已保存模型配置');
                  }}
                >
                  保存配置
                </button>
              </div>

              {aiTestFeedback && (
                <div
                  className="setting-desc"
                  style={{
                    marginBottom: 12,
                    color: aiTestFeedback.ok ? 'var(--accent-text)' : 'var(--danger, #b83232)',
                  }}
                >
                  {aiTestFeedback.ok ? '✓ ' : '✕ '}
                  {aiTestFeedback.text}
                </div>
              )}

              <div className="field">
                <label>分析偏好（选填，追加到提示词末尾）</label>
                <input
                  className="input"
                  value={customPref}
                  onChange={(e) => setCustomPref(e.target.value)}
                  placeholder="如：更简短直接、重点关注作息与饮食影响…"
                />
              </div>

              <div className="field">
                <div className="entry-top" style={{ marginBottom: 4 }}>
                  <label style={{ margin: 0 }}>系统提示词</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="btn-pill muted"
                      onClick={() => setPromptExpanded((v) => !v)}
                    >
                      {promptExpanded ? '收起' : '编辑全文'}
                    </button>
                    <button
                      className="btn-pill muted"
                      onClick={() => {
                        setSystemPrompt(ANALYSIS_SYSTEM_PROMPT);
                        setNotice('已恢复默认提示词，点击保存生效');
                      }}
                    >
                      恢复默认
                    </button>
                  </div>
                </div>
                {promptExpanded && (
                  <textarea
                    className="input"
                    rows={10}
                    value={systemPrompt}
                    onChange={(e) => setSystemPrompt(e.target.value)}
                  />
                )}
              </div>

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button
                  className="btn-primary"
                  disabled={aiTesting || busy}
                  onClick={async () => {
                    await saveAiConfig(currentAi);
                    setNotice('已保存提示词与模型配置');
                  }}
                >
                  保存
                </button>
              </div>
            </div>
          )}

          {subPage === 'sync' && (
            <>
              <div className="card">
                <div className="setting-row">
                  <div className="setting-info">
                    <div className="setting-title">数据备份</div>
                    <div className="setting-desc">支持完整备份或合并恢复</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button className="btn-ghost" onClick={() => void handleExportJson()}>
                      导出 JSON
                    </button>
                    <button className="btn-ghost" onClick={() => fileRef.current?.click()}>
                      导入合并
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="application/json,.json"
                      style={{ display: 'none' }}
                      onChange={(e) => void handleImportFile(e)}
                    />
                  </div>
                </div>

                <div className="setting-row">
                  <div className="setting-info">
                    <div className="setting-title">表格导出</div>
                    <div className="setting-desc">导出日期、程度、标签与天气明细</div>
                  </div>
                  <button className="btn-ghost" onClick={handleExportCsv}>
                    导出 CSV
                  </button>
                </div>
              </div>

              <div className="card">
                <strong style={{ display: 'block', marginBottom: 4, fontSize: 14 }}>局域网点对点同步</strong>
                <div className="setting-desc" style={{ marginBottom: 10 }}>
                  连接同一局域网内已开启服务的电脑或手机端，一次请求完成双向合并（浏览器仅支持作为客户端连接）。
                </div>
                <div className="field">
                  <label>对方设备地址</label>
                  <input
                    className="input"
                    value={peerUrl}
                    onChange={(e) => setPeerUrl(e.target.value)}
                    placeholder="http://192.168.1.8:17820"
                  />
                </div>
                <div className="two-col">
                  <div className="field">
                    <label>对方 6 位配对码</label>
                    <input
                      className="input"
                      value={peerCode}
                      onChange={(e) => setPeerCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="6 位数字"
                    />
                  </div>
                  <div className="field">
                    <label>加密口令（选填）</label>
                    <input
                      type="password"
                      className="input"
                      value={peerPhrase}
                      onChange={(e) => setPeerPhrase(e.target.value)}
                      placeholder="与对方保持一致"
                    />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <button
                    className="btn-ghost"
                    disabled={busy || peerSyncing}
                    onClick={async () => {
                      setBusy(true);
                      setNotice(null);
                      try {
                        await testPeerConnection(peerUrl, peerCode);
                        setNotice('局域网设备连接正常，配对码有效');
                      } catch (e) {
                        setNotice(e instanceof Error ? e.message : '连接失败');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    测试连接
                  </button>
                  <button
                    className="btn-primary"
                    disabled={busy || peerSyncing}
                    onClick={async () => {
                      setNotice(null);
                      try {
                        const res = await syncWithPeer(peerUrl, peerCode, peerPhrase);
                        setNotice(`双向同步完成：合入 ${res.entriesMerged} 条记录、${res.topicsMerged} 个事件`);
                      } catch (e) {
                        setNotice(e instanceof Error ? e.message : '同步失败');
                      }
                    }}
                  >
                    {peerSyncing ? '同步中…' : '立即双向同步'}
                  </button>
                </div>
              </div>

              <div className="card">
                <div className="entry-top" style={{ marginBottom: 10 }}>
                  <strong>WebDAV 云同步</strong>
                  {lastSyncAt && (
                    <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                      上次同步{' '}
                      {new Date(lastSyncAt).toLocaleString('zh-CN', {
                        month: 'numeric',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  )}
                </div>

                <div className="field">
                  <label>同步地址</label>
                  <input
                    className="input"
                    value={davUrl}
                    onChange={(e) => setDavUrl(e.target.value)}
                    placeholder="https://dav.example.com/ji/sync.json"
                  />
                </div>

                <div className="two-col">
                  <div className="field">
                    <label>账号</label>
                    <input
                      className="input"
                      value={davUser}
                      onChange={(e) => setDavUser(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>应用密码</label>
                    <input
                      type="password"
                      className="input"
                      value={davPass}
                      onChange={(e) => setDavPass(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field">
                  <label>加密口令（选填，填写后自动端到端加密）</label>
                  <input
                    type="password"
                    className="input"
                    value={davPhrase}
                    onChange={(e) => setDavPhrase(e.target.value)}
                    placeholder="多端保持一致即可"
                  />
                </div>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <button
                    className="btn-ghost"
                    disabled={busy || syncing}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await testWebDavConnection(currentDav);
                        setNotice('同步地址连接正常');
                      } catch (e) {
                        setNotice(e instanceof Error ? e.message : '连接失败');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    测试连接
                  </button>
                  <button
                    className="btn-ghost"
                    disabled={busy || syncing}
                    onClick={async () => {
                      await saveWebDavConfig(currentDav);
                      setNotice('已保存同步配置');
                    }}
                  >
                    保存
                  </button>
                  <button
                    className="btn-primary"
                    disabled={busy || syncing}
                    onClick={async () => {
                      setNotice(null);
                      try {
                        await saveWebDavConfig(currentDav);
                        const res = await syncNow(currentDav);
                        setNotice(`同步完成：合入 ${res.merged.entriesMerged} 条记录`);
                      } catch (e) {
                        setNotice(e instanceof Error ? e.message : '同步失败');
                      }
                    }}
                  >
                    {syncing ? '同步中…' : '立即同步'}
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}

      <TopicManageModal
        visible={manageOpen}
        topics={allTopics}
        topicSeverityLabels={topicSeverityLabels}
        onClose={() => setManageOpen(false)}
        onUpdate={updateTopic}
        onCreate={async (input, labels) => {
          await createTopic(input, labels);
        }}
        onDelete={deleteTopic}
      />
    </div>
  );
}
