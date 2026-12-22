import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { getSharedStore } from '@/db/createStore';
import type {
  AnalysisReport,
  DailyWeatherBaseline,
  EntryWithContext,
  EventTopic,
  JiStore,
  MergeResult,
  ReminderRule,
  ReportPeriodType,
  SyncEnvelope,
} from '@/db/types';
import {
  AnalysisService,
  OpenAICompatibleClient,
  type AiClientConfig,
} from '@/domain/ai/llmClient';
import type { CrossTopicLink } from '@/domain/analytics/crossTopic';
import { WeatherBaselineService } from '@/domain/context/baselineService';
import { DEFAULT_CITY_KEY, getPresetCity } from '@/domain/context/cities';
import { ContextEnrichmentPipeline } from '@/domain/context/enrichmentPipeline';
import {
  OpenMeteoAirQualityProvider,
  OpenMeteoWeatherProvider,
} from '@/domain/context/openMeteoProviders';
import type { ResolvedLocation } from '@/domain/context/types';
import {
  exportEntriesToCsv,
  importSyncEnvelopeJson,
} from '@/domain/portability/portabilityService';
import {
  formatLocalDateKey,
  RecordingService,
  type CreateTopicInput,
  type RecordEventInput,
  type UpdateEntryInput,
  type UpdateTopicInput,
} from '@/domain/recording/recordingService';
import { ReminderService } from '@/domain/reminders/reminderService';
import { SyncEngine, type SyncRunSummary } from '@/domain/sync/syncEngine';
import { WebDavSyncAdapter, type WebDavConfig } from '@/domain/sync/webdavAdapter';
import { createPlatformLocationResolver } from '@/platform/location';
import { createPlatformNotificationScheduler } from '@/platform/notifications';
import {
  loadSecret,
  loadSecretApiKey,
  saveSecret,
  saveSecretApiKey,
} from '@/platform/secureConfig';
import type { ThemePreference } from '@/theme/tokens';

interface YesterdayPrompt {
  topic: EventTopic;
  yesterdayKey: string;
  yesterdayNoonMs: number;
}

const DEFAULT_AI_CONFIG: AiClientConfig = {
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: '',
};

const DEFAULT_WEBDAV_CONFIG: WebDavConfig = {
  endpointUrl: '',
  username: '',
  password: '',
  passphrase: '',
};

const WEBDAV_PASSWORD_SECRET = 'ji_webdav_password';
const WEBDAV_PASSPHRASE_SECRET = 'ji_webdav_passphrase';

function toOverrideLocation(cityKey?: string | null): ResolvedLocation | undefined {
  if (!cityKey) return undefined;
  const city = getPresetCity(cityKey);
  return {
    latitude: city.latitude,
    longitude: city.longitude,
    label: city.label,
    source: 'city_preset',
  };
}

interface AppContextValue {
  ready: boolean;
  topics: EventTopic[];
  allTopics: EventTopic[];
  monthCounts: Record<string, number>;
  recentEntries: EntryWithContext[];
  allEntries: EntryWithContext[];
  weatherBaselines: DailyWeatherBaseline[];
  baselineSyncing: boolean;
  reports: AnalysisReport[];
  yesterdayPrompt: YesterdayPrompt | null;
  defaultCityKey: string;
  autoWeatherEnabled: boolean;
  themePreference: ThemePreference;
  reminderRule: ReminderRule | null;
  aiConfig: AiClientConfig;
  webdavConfig: WebDavConfig;
  lastSyncAt: number | null;
  syncing: boolean;
  enrichingEntryIds: Record<string, boolean>;
  refresh: () => Promise<void>;
  recordEvent: (input: RecordEventInput & { overrideCityKey?: string | null }) => Promise<void>;
  updateEntry: (
    entryId: string,
    patch: UpdateEntryInput,
    refetchWeather?: boolean,
    overrideCityKey?: string | null
  ) => Promise<void>;
  retryEnrichment: (entryId: string, overrideCityKey?: string | null) => Promise<boolean>;
  createTopic: (input: CreateTopicInput) => Promise<EventTopic>;
  updateTopic: (topicId: string, patch: UpdateTopicInput) => Promise<void>;
  deleteEntry: (entryId: string) => Promise<void>;
  dismissYesterdayPrompt: () => Promise<void>;
  setDefaultCityKey: (cityKey: string) => Promise<void>;
  setAutoWeatherEnabled: (enabled: boolean) => Promise<void>;
  setThemePreference: (pref: ThemePreference) => Promise<void>;
  updateReminderRule: (
    patch: Partial<Pick<ReminderRule, 'enabled' | 'strategy' | 'triggerTimeHhmm'>>
  ) => Promise<void>;
  saveAiConfig: (next: AiClientConfig) => Promise<void>;
  testAiConnection: (override?: AiClientConfig) => Promise<void>;
  saveWebDavConfig: (next: WebDavConfig) => Promise<void>;
  testWebDavConnection: (override?: WebDavConfig) => Promise<void>;
  syncNow: (override?: WebDavConfig) => Promise<SyncRunSummary>;
  syncWeatherBaseline: (daysBack?: number) => Promise<{ fetchedDays: number; totalCachedDays: number }>;
  generateAiReport: (params: {
    topicId: string;
    topicName: string;
    periodType: ReportPeriodType;
    periodKey: string;
    entries: EntryWithContext[];
    baselines?: DailyWeatherBaseline[];
    crossTopicLinks?: CrossTopicLink[];
  }) => Promise<AnalysisReport>;
  exportBackupEnvelope: () => Promise<SyncEnvelope>;
  importBackupJson: (jsonText: string) => Promise<MergeResult>;
  exportCsvText: () => string;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const storeRef = useRef<JiStore | null>(null);
  const recordingRef = useRef<RecordingService | null>(null);
  const pipelineRef = useRef<ContextEnrichmentPipeline | null>(null);
  const reminderRef = useRef<ReminderService | null>(null);
  const analysisRef = useRef<AnalysisService | null>(null);

  const [ready, setReady] = useState(false);
  const [topics, setTopics] = useState<EventTopic[]>([]);
  const [allTopics, setAllTopics] = useState<EventTopic[]>([]);
  const [monthCounts, setMonthCounts] = useState<Record<string, number>>({});
  const [allEntries, setAllEntries] = useState<EntryWithContext[]>([]);
  const [weatherBaselines, setWeatherBaselines] = useState<DailyWeatherBaseline[]>([]);
  const [baselineSyncing, setBaselineSyncing] = useState(false);
  const [reports, setReports] = useState<AnalysisReport[]>([]);
  const [yesterdayPrompt, setYesterdayPrompt] = useState<YesterdayPrompt | null>(null);
  const [defaultCityKey, setDefaultCityKeyState] = useState<string>(DEFAULT_CITY_KEY);
  const [autoWeatherEnabled, setAutoWeatherEnabledState] = useState<boolean>(true);
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>('system');
  const [reminderRule, setReminderRule] = useState<ReminderRule | null>(null);
  const [aiConfig, setAiConfigState] = useState<AiClientConfig>(DEFAULT_AI_CONFIG);
  const [webdavConfig, setWebdavConfigState] = useState<WebDavConfig>(DEFAULT_WEBDAV_CONFIG);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [enrichingEntryIds, setEnrichingEntryIds] = useState<Record<string, boolean>>({});

  const loadSnapshot = useCallback(async () => {
    const svc = recordingRef.current;
    const store = storeRef.current;
    const remSvc = reminderRef.current;
    const anaSvc = analysisRef.current;
    if (!svc || !store) return;

    const [everyTopic, entries, savedReports] = await Promise.all([
      svc.listTopics(true),
      svc.listRecentEntriesWithContext({ limit: 5000 }),
      anaSvc ? anaSvc.listReports() : Promise.resolve([]),
    ]);
    const activeTopics = everyTopic.filter((t) => !t.isArchived);

    const counts: Record<string, number> = {};
    await Promise.all(
      activeTopics.map(async (t) => {
        counts[t.id] = await svc.countTopicEntriesInMonth(t.id);
      })
    );

    let prompt: YesterdayPrompt | null = null;
    let primaryRule: ReminderRule | null = null;

    if (activeTopics.length > 0) {
      const primary = activeTopics[0];
      const check = await svc.needsYesterdayBackfill(primary.id);
      if (check.needed) {
        prompt = {
          topic: primary,
          yesterdayKey: check.yesterdayKey,
          yesterdayNoonMs: check.yesterdayNoonMs,
        };
      }
      if (remSvc) {
        primaryRule = await remSvc.getOrCreateRule(primary.id);
      }
    }

    const [
      savedCity,
      savedAutoWeather,
      savedTheme,
      savedBaseUrl,
      savedModel,
      savedApiKey,
      savedDavUrl,
      savedDavUser,
      savedDavPass,
      savedDavPhrase,
      savedLastSyncAt,
    ] = await Promise.all([
      store.getMeta('default_city_key'),
      store.getMeta('auto_weather_enabled'),
      store.getMeta('theme_preference'),
      store.getMeta('ai_base_url'),
      store.getMeta('ai_model'),
      loadSecretApiKey(),
      store.getMeta('webdav_endpoint_url'),
      store.getMeta('webdav_username'),
      loadSecret(WEBDAV_PASSWORD_SECRET),
      loadSecret(WEBDAV_PASSPHRASE_SECRET),
      store.getMeta('last_sync_at'),
    ]);

    setAllTopics(everyTopic);
    setTopics(activeTopics);
    setMonthCounts(counts);
    setAllEntries(entries);
    setReports(savedReports);
    setYesterdayPrompt(prompt);
    setReminderRule(primaryRule);
    const activeCityKey = savedCity ?? DEFAULT_CITY_KEY;
    setDefaultCityKeyState(activeCityKey);
    const cachedBaselines = await store.listWeatherBaselines(activeCityKey);
    setWeatherBaselines(cachedBaselines);
    setAutoWeatherEnabledState(savedAutoWeather !== '0');
    if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
      setThemePreferenceState(savedTheme);
    }
    setAiConfigState({
      baseUrl: savedBaseUrl ?? DEFAULT_AI_CONFIG.baseUrl,
      model: savedModel ?? DEFAULT_AI_CONFIG.model,
      apiKey: savedApiKey,
    });
    setWebdavConfigState({
      endpointUrl: savedDavUrl ?? '',
      username: savedDavUser ?? '',
      password: savedDavPass,
      passphrase: savedDavPhrase,
    });
    const parsedSyncAt = savedLastSyncAt ? Number(savedLastSyncAt) : null;
    setLastSyncAt(parsedSyncAt && Number.isFinite(parsedSyncAt) ? parsedSyncAt : null);
  }, []);

  const triggerEnrichmentAsync = useCallback(
    (entryId: string, overrideCityKey?: string | null) => {
      const pipe = pipelineRef.current;
      if (!pipe) return;
      setEnrichingEntryIds((prev) => ({ ...prev, [entryId]: true }));
      void pipe
        .enrichEntry(entryId, Date.now(), toOverrideLocation(overrideCityKey))
        .then(async (ok) => {
          if (ok) await loadSnapshot();
        })
        .catch(() => {
          // Keep pending for future retry
        })
        .finally(() => {
          setEnrichingEntryIds((prev) => {
            const next = { ...prev };
            delete next[entryId];
            return next;
          });
        });
    },
    [loadSnapshot]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const s = await getSharedStore();
      const recSvc = new RecordingService(s);
      await recSvc.ensureDefaultTopics();

      const locResolver = createPlatformLocationResolver(() => s.getMeta('default_city_key'));
      const pipe = new ContextEnrichmentPipeline(s, locResolver, [
        new OpenMeteoWeatherProvider(),
        new OpenMeteoAirQualityProvider(),
      ]);
      const remSvc = new ReminderService(s, createPlatformNotificationScheduler());
      const anaSvc = new AnalysisService(s);

      if (!active) return;
      storeRef.current = s;
      recordingRef.current = recSvc;
      pipelineRef.current = pipe;
      reminderRef.current = remSvc;
      analysisRef.current = anaSvc;

      await loadSnapshot();
      if (!active) return;
      setReady(true);

      const autoFlag = await s.getMeta('auto_weather_enabled');
      if (autoFlag !== '0') {
        void pipe.processPendingQueue(10).then(async (doneCount) => {
          if (active && doneCount > 0) await loadSnapshot();
        });
      }

      const activeTopics = await recSvc.listTopics();
      if (activeTopics[0]) {
        void remSvc.syncSchedule(activeTopics[0].id);
      }
    })();

    return () => {
      active = false;
    };
  }, [loadSnapshot]);

  const refresh = useCallback(async () => {
    await loadSnapshot();
  }, [loadSnapshot]);

  const recordEvent = useCallback(
    async (input: RecordEventInput & { overrideCityKey?: string | null }) => {
      const svc = recordingRef.current;
      const store = storeRef.current;
      const remSvc = reminderRef.current;
      if (!svc || !store) return;

      const { overrideCityKey, ...recordInput } = input;
      const entry = await svc.recordEvent(recordInput);
      await loadSnapshot();

      const autoFlag = await store.getMeta('auto_weather_enabled');
      if (autoFlag !== '0') {
        triggerEnrichmentAsync(entry.id, overrideCityKey);
      }
      if (remSvc) {
        void remSvc.syncSchedule(entry.topicId);
      }
    },
    [loadSnapshot, triggerEnrichmentAsync]
  );

  const updateEntry = useCallback(
    async (
      entryId: string,
      patch: UpdateEntryInput,
      refetchWeather = false,
      overrideCityKey?: string | null
    ) => {
      const svc = recordingRef.current;
      const store = storeRef.current;
      if (!svc || !store) return;
      await svc.updateEntry(entryId, patch);
      await loadSnapshot();
      if (refetchWeather) {
        const autoFlag = await store.getMeta('auto_weather_enabled');
        if (autoFlag !== '0') {
          triggerEnrichmentAsync(entryId, overrideCityKey);
        }
      }
    },
    [loadSnapshot, triggerEnrichmentAsync]
  );

  const retryEnrichment = useCallback(
    async (entryId: string, overrideCityKey?: string | null): Promise<boolean> => {
      const pipe = pipelineRef.current;
      if (!pipe) return false;
      setEnrichingEntryIds((prev) => ({ ...prev, [entryId]: true }));
      try {
        const ok = await pipe.enrichEntry(entryId, Date.now(), toOverrideLocation(overrideCityKey));
        if (ok) await loadSnapshot();
        return ok;
      } finally {
        setEnrichingEntryIds((prev) => {
          const next = { ...prev };
          delete next[entryId];
          return next;
        });
      }
    },
    [loadSnapshot]
  );

  const createTopic = useCallback(
    async (input: CreateTopicInput) => {
      const svc = recordingRef.current;
      if (!svc) throw new Error('存储尚未就绪');
      const created = await svc.createTopic(input);
      await loadSnapshot();
      return created;
    },
    [loadSnapshot]
  );

  const updateTopic = useCallback(
    async (topicId: string, patch: UpdateTopicInput) => {
      const svc = recordingRef.current;
      if (!svc) return;
      await svc.updateTopic(topicId, patch);
      await loadSnapshot();
    },
    [loadSnapshot]
  );

  const deleteEntry = useCallback(
    async (entryId: string) => {
      const svc = recordingRef.current;
      if (!svc) return;
      await svc.softDeleteEntry(entryId);
      await loadSnapshot();
    },
    [loadSnapshot]
  );

  const dismissYesterdayPrompt = useCallback(async () => {
    const svc = recordingRef.current;
    const remSvc = reminderRef.current;
    if (!svc || !yesterdayPrompt) return;
    await svc.dismissYesterdayBackfill(yesterdayPrompt.topic.id, yesterdayPrompt.yesterdayKey);
    await loadSnapshot();
    if (remSvc) {
      void remSvc.syncSchedule(yesterdayPrompt.topic.id);
    }
  }, [yesterdayPrompt, loadSnapshot]);

  const setDefaultCityKey = useCallback(async (cityKey: string) => {
    const store = storeRef.current;
    if (!store) return;
    await store.setMeta('default_city_key', cityKey);
    setDefaultCityKeyState(cityKey);
    setWeatherBaselines(await store.listWeatherBaselines(cityKey));
  }, []);

  const setAutoWeatherEnabled = useCallback(async (enabled: boolean) => {
    const store = storeRef.current;
    if (!store) return;
    await store.setMeta('auto_weather_enabled', enabled ? '1' : '0');
    setAutoWeatherEnabledState(enabled);
  }, []);

  const setThemePreference = useCallback(async (pref: ThemePreference) => {
    const store = storeRef.current;
    setThemePreferenceState(pref);
    if (!store) return;
    await store.setMeta('theme_preference', pref);
  }, []);

  const updateReminderRule = useCallback(
    async (patch: Partial<Pick<ReminderRule, 'enabled' | 'strategy' | 'triggerTimeHhmm'>>) => {
      const remSvc = reminderRef.current;
      const primary = topics[0];
      if (!remSvc || !primary) return;
      const updated = await remSvc.updateRule(primary.id, patch);
      setReminderRule(updated);
    },
    [topics]
  );

  const saveAiConfig = useCallback(async (next: AiClientConfig) => {
    const store = storeRef.current;
    if (!store) return;
    const cleaned: AiClientConfig = {
      baseUrl: next.baseUrl.trim() || DEFAULT_AI_CONFIG.baseUrl,
      model: next.model.trim() || DEFAULT_AI_CONFIG.model,
      apiKey: next.apiKey.trim(),
    };
    await Promise.all([
      store.setMeta('ai_base_url', cleaned.baseUrl),
      store.setMeta('ai_model', cleaned.model),
      saveSecretApiKey(cleaned.apiKey),
    ]);
    setAiConfigState(cleaned);
  }, []);

  const testAiConnection = useCallback(
    async (override?: AiClientConfig) => {
      const cfg = override ?? aiConfig;
      const client = new OpenAICompatibleClient();
      await client.testConnection(cfg);
    },
    [aiConfig]
  );

  const saveWebDavConfig = useCallback(async (next: WebDavConfig) => {
    const store = storeRef.current;
    if (!store) return;
    const cleaned: WebDavConfig = {
      endpointUrl: next.endpointUrl.trim(),
      username: next.username.trim(),
      password: next.password,
      passphrase: next.passphrase?.trim() ?? '',
    };
    await Promise.all([
      store.setMeta('webdav_endpoint_url', cleaned.endpointUrl),
      store.setMeta('webdav_username', cleaned.username),
      saveSecret(WEBDAV_PASSWORD_SECRET, cleaned.password),
      saveSecret(WEBDAV_PASSPHRASE_SECRET, cleaned.passphrase ?? ''),
    ]);
    setWebdavConfigState(cleaned);
  }, []);

  const testWebDavConnection = useCallback(
    async (override?: WebDavConfig) => {
      const cfg = override ?? webdavConfig;
      const adapter = new WebDavSyncAdapter(cfg);
      await adapter.testConnection();
    },
    [webdavConfig]
  );

  const syncNow = useCallback(
    async (override?: WebDavConfig): Promise<SyncRunSummary> => {
      const store = storeRef.current;
      if (!store) throw new Error('存储尚未就绪');
      const cfg = override ?? webdavConfig;
      setSyncing(true);
      try {
        const engine = new SyncEngine(store);
        const adapter = new WebDavSyncAdapter(cfg);
        const summary = await engine.sync(adapter);
        await loadSnapshot();
        return summary;
      } finally {
        setSyncing(false);
      }
    },
    [webdavConfig, loadSnapshot]
  );

  const syncWeatherBaseline = useCallback(
    async (daysBack = 180) => {
      const store = storeRef.current;
      if (!store) throw new Error('存储尚未就绪');
      setBaselineSyncing(true);
      try {
        const now = Date.now();
        // Open-Meteo Archive 截至前一天数据最完整
        const endMs = now - 24 * 60 * 60 * 1000;
        const startMs = endMs - Math.max(14, daysBack) * 24 * 60 * 60 * 1000;
        const service = new WeatherBaselineService(store);
        const res = await service.syncRange({
          cityKey: defaultCityKey,
          startDateKey: formatLocalDateKey(startMs),
          endDateKey: formatLocalDateKey(endMs),
          nowMs: now,
        });
        setWeatherBaselines(await store.listWeatherBaselines(defaultCityKey));
        return res;
      } finally {
        setBaselineSyncing(false);
      }
    },
    [defaultCityKey]
  );

  const generateAiReport = useCallback(
    async (params: {
      topicId: string;
      topicName: string;
      periodType: ReportPeriodType;
      periodKey: string;
      entries: EntryWithContext[];
      baselines?: DailyWeatherBaseline[];
      crossTopicLinks?: CrossTopicLink[];
    }) => {
      const anaSvc = analysisRef.current;
      if (!anaSvc) throw new Error('分析服务尚未就绪');
      const report = await anaSvc.generateAndSaveReport({
        ...params,
        config: aiConfig,
      });
      await loadSnapshot();
      return report;
    },
    [aiConfig, loadSnapshot]
  );

  const exportBackupEnvelope = useCallback(async () => {
    const store = storeRef.current;
    if (!store) throw new Error('存储尚未就绪');
    return store.exportSyncEnvelope();
  }, []);

  const importBackupJson = useCallback(
    async (jsonText: string) => {
      const store = storeRef.current;
      if (!store) throw new Error('存储尚未就绪');
      const result = await importSyncEnvelopeJson(store, jsonText);
      await loadSnapshot();
      return result;
    },
    [loadSnapshot]
  );

  const exportCsvText = useCallback(() => {
    return exportEntriesToCsv(allEntries);
  }, [allEntries]);

  return (
    <AppContext.Provider
      value={{
        ready,
        topics,
        allTopics,
        monthCounts,
        recentEntries: allEntries.slice(0, 80),
        allEntries,
        weatherBaselines,
        baselineSyncing,
        reports,
        yesterdayPrompt,
        defaultCityKey,
        autoWeatherEnabled,
        themePreference,
        reminderRule,
        aiConfig,
        webdavConfig,
        lastSyncAt,
        syncing,
        enrichingEntryIds,
        refresh,
        recordEvent,
        updateEntry,
        retryEnrichment,
        createTopic,
        updateTopic,
        deleteEntry,
        dismissYesterdayPrompt,
        setDefaultCityKey,
        setAutoWeatherEnabled,
        setThemePreference,
        updateReminderRule,
        saveAiConfig,
        testAiConnection,
        saveWebDavConfig,
        testWebDavConnection,
        syncNow,
        syncWeatherBaseline,
        generateAiReport,
        exportBackupEnvelope,
        importBackupJson,
        exportCsvText,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppData(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppData must be used within AppProvider');
  return ctx;
}
