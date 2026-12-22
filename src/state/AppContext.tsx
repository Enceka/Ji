import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { getSharedStore } from '@/db/createStore';
import type {
  AnalysisReport,
  EntryWithContext,
  EventTopic,
  JiStore,
  MergeResult,
  ReminderRule,
  ReportPeriodType,
  SyncEnvelope,
} from '@/db/types';
import { AnalysisService, type AiClientConfig } from '@/domain/ai/llmClient';
import { DEFAULT_CITY_KEY } from '@/domain/context/cities';
import { ContextEnrichmentPipeline } from '@/domain/context/enrichmentPipeline';
import {
  OpenMeteoAirQualityProvider,
  OpenMeteoWeatherProvider,
} from '@/domain/context/openMeteoProviders';
import {
  exportEntriesToCsv,
  importSyncEnvelopeJson,
} from '@/domain/portability/portabilityService';
import {
  RecordingService,
  type CreateTopicInput,
  type RecordEventInput,
} from '@/domain/recording/recordingService';
import { ReminderService } from '@/domain/reminders/reminderService';
import { createPlatformLocationResolver } from '@/platform/location';
import { createPlatformNotificationScheduler } from '@/platform/notifications';
import { loadSecretApiKey, saveSecretApiKey } from '@/platform/secureConfig';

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

interface AppContextValue {
  ready: boolean;
  topics: EventTopic[];
  monthCounts: Record<string, number>;
  recentEntries: EntryWithContext[];
  allEntries: EntryWithContext[];
  reports: AnalysisReport[];
  yesterdayPrompt: YesterdayPrompt | null;
  defaultCityKey: string;
  autoWeatherEnabled: boolean;
  reminderRule: ReminderRule | null;
  aiConfig: AiClientConfig;
  enrichingEntryIds: Record<string, boolean>;
  refresh: () => Promise<void>;
  recordEvent: (input: RecordEventInput) => Promise<void>;
  retryEnrichment: (entryId: string) => Promise<boolean>;
  createTopic: (input: CreateTopicInput) => Promise<EventTopic>;
  deleteEntry: (entryId: string) => Promise<void>;
  dismissYesterdayPrompt: () => Promise<void>;
  setDefaultCityKey: (cityKey: string) => Promise<void>;
  setAutoWeatherEnabled: (enabled: boolean) => Promise<void>;
  updateReminderRule: (
    patch: Partial<Pick<ReminderRule, 'enabled' | 'strategy' | 'triggerTimeHhmm'>>
  ) => Promise<void>;
  saveAiConfig: (next: AiClientConfig) => Promise<void>;
  generateAiReport: (params: {
    topicId: string;
    topicName: string;
    periodType: ReportPeriodType;
    periodKey: string;
    entries: EntryWithContext[];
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
  const [monthCounts, setMonthCounts] = useState<Record<string, number>>({});
  const [allEntries, setAllEntries] = useState<EntryWithContext[]>([]);
  const [reports, setReports] = useState<AnalysisReport[]>([]);
  const [yesterdayPrompt, setYesterdayPrompt] = useState<YesterdayPrompt | null>(null);
  const [defaultCityKey, setDefaultCityKeyState] = useState<string>(DEFAULT_CITY_KEY);
  const [autoWeatherEnabled, setAutoWeatherEnabledState] = useState<boolean>(true);
  const [reminderRule, setReminderRule] = useState<ReminderRule | null>(null);
  const [aiConfig, setAiConfigState] = useState<AiClientConfig>(DEFAULT_AI_CONFIG);
  const [enrichingEntryIds, setEnrichingEntryIds] = useState<Record<string, boolean>>({});

  const loadSnapshot = useCallback(async () => {
    const svc = recordingRef.current;
    const store = storeRef.current;
    const remSvc = reminderRef.current;
    const anaSvc = analysisRef.current;
    if (!svc || !store) return;

    const [activeTopics, entries, savedReports] = await Promise.all([
      svc.listTopics(),
      svc.listRecentEntriesWithContext({ limit: 5000 }),
      anaSvc ? anaSvc.listReports() : Promise.resolve([]),
    ]);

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

    const [savedCity, savedAutoWeather, savedBaseUrl, savedModel, savedApiKey] = await Promise.all([
      store.getMeta('default_city_key'),
      store.getMeta('auto_weather_enabled'),
      store.getMeta('ai_base_url'),
      store.getMeta('ai_model'),
      loadSecretApiKey(),
    ]);

    setTopics(activeTopics);
    setMonthCounts(counts);
    setAllEntries(entries);
    setReports(savedReports);
    setYesterdayPrompt(prompt);
    setReminderRule(primaryRule);
    setDefaultCityKeyState(savedCity ?? DEFAULT_CITY_KEY);
    setAutoWeatherEnabledState(savedAutoWeather !== '0');
    setAiConfigState({
      baseUrl: savedBaseUrl ?? DEFAULT_AI_CONFIG.baseUrl,
      model: savedModel ?? DEFAULT_AI_CONFIG.model,
      apiKey: savedApiKey,
    });
  }, []);

  const triggerEnrichmentAsync = useCallback(
    (entryId: string) => {
      const pipe = pipelineRef.current;
      if (!pipe) return;
      setEnrichingEntryIds((prev) => ({ ...prev, [entryId]: true }));
      void pipe
        .enrichEntry(entryId)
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
    async (input: RecordEventInput) => {
      const svc = recordingRef.current;
      const store = storeRef.current;
      const remSvc = reminderRef.current;
      if (!svc || !store) return;

      const entry = await svc.recordEvent(input);
      await loadSnapshot();

      const autoFlag = await store.getMeta('auto_weather_enabled');
      if (autoFlag !== '0') {
        triggerEnrichmentAsync(entry.id);
      }
      if (remSvc) {
        void remSvc.syncSchedule(entry.topicId);
      }
    },
    [loadSnapshot, triggerEnrichmentAsync]
  );

  const retryEnrichment = useCallback(
    async (entryId: string): Promise<boolean> => {
      const pipe = pipelineRef.current;
      if (!pipe) return false;
      setEnrichingEntryIds((prev) => ({ ...prev, [entryId]: true }));
      try {
        const ok = await pipe.enrichEntry(entryId);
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
  }, []);

  const setAutoWeatherEnabled = useCallback(async (enabled: boolean) => {
    const store = storeRef.current;
    if (!store) return;
    await store.setMeta('auto_weather_enabled', enabled ? '1' : '0');
    setAutoWeatherEnabledState(enabled);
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

  const generateAiReport = useCallback(
    async (params: {
      topicId: string;
      topicName: string;
      periodType: ReportPeriodType;
      periodKey: string;
      entries: EntryWithContext[];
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
        monthCounts,
        recentEntries: allEntries.slice(0, 80),
        allEntries,
        reports,
        yesterdayPrompt,
        defaultCityKey,
        autoWeatherEnabled,
        reminderRule,
        aiConfig,
        enrichingEntryIds,
        refresh,
        recordEvent,
        retryEnrichment,
        createTopic,
        deleteEntry,
        dismissYesterdayPrompt,
        setDefaultCityKey,
        setAutoWeatherEnabled,
        updateReminderRule,
        saveAiConfig,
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
