import { applyAppearance, resolveStyle, styles, type InterfaceStyle } from '@/appearance';
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import type { PeriodComparisonDigest } from '@/domain/ai/digestBuilder';
import {
  AnalysisService,
  DEFAULT_AI_TIMEOUT_SEC,
  normalizeTimeoutSec,
  OpenAICompatibleClient,
  type AiClientConfig,
  type AiStreamProgress,
} from '@/domain/ai/llmClient';
import type { CrossTopicLink } from '@/domain/analytics/crossTopic';
import { WeatherBaselineService } from '@/domain/context/baselineService';
import {
  DEFAULT_CITY_KEY,
  DEFAULT_GEOCODING_CONFIG,
  getPresetCity,
  parseStoredCity,
  searchCities,
  serializeCity,
  type GeocodingConfig,
  type GeocodingProvider,
  type PresetCity,
} from '@/domain/context/cities';
import { ContextEnrichmentPipeline } from '@/domain/context/enrichmentPipeline';
import {
  OpenMeteoAirQualityProvider,
  OpenMeteoWeatherProvider,
  QWeatherProvider,
  testQWeatherConnection,
} from '@/domain/context/openMeteoProviders';
import {
  DEFAULT_QWEATHER_CONFIG,
  type QWeatherConfig,
  type ResolvedLocation,
} from '@/domain/context/types';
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
import { PeerSyncClient } from '@/domain/sync/peerSyncClient';
import { SyncEngine, type SyncRunSummary } from '@/domain/sync/syncEngine';
import { WebDavSyncAdapter, type WebDavConfig } from '@/domain/sync/webdavAdapter';
import {
  createPlatformLocationResolver,
  createStoredCityReader,
  requestBrowserLocation,
} from '@/platform/location';
import { createPlatformNotificationScheduler } from '@/platform/notifications';
import {
  loadSecret,
  loadSecretApiKey,
  saveSecret,
  saveSecretApiKey,
} from '@/platform/secureConfig';

export type ThemePreference = 'system' | 'light' | 'dark';

interface YesterdayPrompt {
  topic: EventTopic;
  yesterdayKey: string;
  yesterdayNoonMs: number;
}

const DEFAULT_AI_CONFIG: AiClientConfig = {
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: '',
  timeoutSec: DEFAULT_AI_TIMEOUT_SEC,
  streamEnabled: true,
  customPreference: '',
  systemPrompt: '',
};

const DEFAULT_WEBDAV_CONFIG: WebDavConfig = {
  endpointUrl: '',
  username: '',
  password: '',
  passphrase: '',
};

const WEBDAV_PASSWORD_SECRET = 'ji_webdav_password';
const WEBDAV_PASSPHRASE_SECRET = 'ji_webdav_passphrase';
const QWEATHER_KEY_SECRET = 'ji_qweather_api_key';

function toOverrideLocation(city?: PresetCity | string | null): ResolvedLocation | undefined {
  if (!city) return undefined;
  const resolved = typeof city === 'string' ? getPresetCity(city) : city;
  return {
    latitude: resolved.latitude,
    longitude: resolved.longitude,
    label: resolved.label,
    source: resolved.key.startsWith('gps_') ? 'gps' : 'city_preset',
  };
}

interface WebAppContextValue {
  ready: boolean;
  needsOnboarding: boolean;
  completeOnboarding: () => Promise<void>;
  topics: EventTopic[];
  allTopics: EventTopic[];
  topicSeverityLabels: Record<string, string[]>;
  monthCounts: Record<string, number>;
  recentEntries: EntryWithContext[];
  allEntries: EntryWithContext[];
  weatherBaselines: DailyWeatherBaseline[];
  baselineSyncing: boolean;
  reports: AnalysisReport[];
  yesterdayPrompt: YesterdayPrompt | null;
  defaultCityKey: string;
  defaultCity: PresetCity;
  geocodingConfig: GeocodingConfig;
  qweatherConfig: QWeatherConfig;
  autoWeatherEnabled: boolean;
  interfaceStyle: InterfaceStyle;
  setInterfaceStyle: (style: InterfaceStyle) => Promise<void>;
  themePreference: ThemePreference;
  reminderRule: ReminderRule | null;
  aiConfig: AiClientConfig;
  webdavConfig: WebDavConfig;
  lastSyncAt: number | null;
  syncing: boolean;
  savedPeerUrl: string;
  peerSyncing: boolean;
  enrichingEntryIds: Record<string, boolean>;
  recordEvent: (input: RecordEventInput & { overrideCityKey?: string | null; overrideCity?: PresetCity | null }) => Promise<void>;
  updateEntry: (
    entryId: string,
    patch: UpdateEntryInput,
    refetchWeather?: boolean,
    overrideCityKey?: string | null
  ) => Promise<void>;
  retryEnrichment: (entryId: string, overrideCityKey?: string | null) => Promise<boolean>;
  createTopic: (input: CreateTopicInput, severityLabels?: string[]) => Promise<EventTopic>;
  updateTopic: (topicId: string, patch: UpdateTopicInput, severityLabels?: string[]) => Promise<void>;
  deleteTopic: (topicId: string) => Promise<void>;
  deleteEntry: (entryId: string) => Promise<void>;
  dismissYesterdayPrompt: () => Promise<void>;
  setDefaultCityKey: (cityKey: string) => Promise<void>;
  setDefaultCity: (city: PresetCity) => Promise<void>;
  saveGeocodingConfig: (next: GeocodingConfig) => Promise<void>;
  saveQWeatherConfig: (next: QWeatherConfig) => Promise<void>;
  testQWeather: (override?: QWeatherConfig) => Promise<void>;
  detectCurrentLocation: () => Promise<PresetCity>;
  findCities: (query: string, override?: GeocodingConfig) => Promise<PresetCity[]>;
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
  testPeerConnection: (url: string, pairCode: string) => Promise<void>;
  syncWithPeer: (url: string, pairCode: string, passphrase?: string) => Promise<MergeResult>;
  syncWeatherBaseline: (daysBack?: number) => Promise<{ fetchedDays: number; totalCachedDays: number }>;
  generateAiReport: (params: {
    topicId: string;
    topicName: string;
    periodType: ReportPeriodType;
    periodKey: string;
    entries: EntryWithContext[];
    baselines?: DailyWeatherBaseline[];
    crossTopicLinks?: CrossTopicLink[];
    includeNotes?: boolean;
    quantified?: boolean;
    comparisonDigest?: PeriodComparisonDigest | null;
    onProgress?: AiStreamProgress;
  }) => Promise<AnalysisReport>;
  exportBackupEnvelope: () => Promise<SyncEnvelope>;
  importBackupJson: (jsonText: string) => Promise<MergeResult>;
  exportCsvText: () => string;
}

const WebAppContext = createContext<WebAppContextValue | null>(null);

export function WebAppProvider({ children }: { children: React.ReactNode }) {
  const storeRef = useRef<JiStore | null>(null);
  const recordingRef = useRef<RecordingService | null>(null);
  const pipelineRef = useRef<ContextEnrichmentPipeline | null>(null);
  const reminderRef = useRef<ReminderService | null>(null);
  const analysisRef = useRef<AnalysisService | null>(null);
  const qweatherRef = useRef<QWeatherConfig>(DEFAULT_QWEATHER_CONFIG);

  const [ready, setReady] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [topics, setTopics] = useState<EventTopic[]>([]);
  const [allTopics, setAllTopics] = useState<EventTopic[]>([]);
  const [topicSeverityLabels, setTopicSeverityLabels] = useState<Record<string, string[]>>({});
  const [monthCounts, setMonthCounts] = useState<Record<string, number>>({});
  const [allEntries, setAllEntries] = useState<EntryWithContext[]>([]);
  const [weatherBaselines, setWeatherBaselines] = useState<DailyWeatherBaseline[]>([]);
  const [baselineSyncing, setBaselineSyncing] = useState(false);
  const [reports, setReports] = useState<AnalysisReport[]>([]);
  const [yesterdayPrompt, setYesterdayPrompt] = useState<YesterdayPrompt | null>(null);
  const [defaultCityKey, setDefaultCityKeyState] = useState<string>(DEFAULT_CITY_KEY);
  const [defaultCity, setDefaultCityState] = useState<PresetCity>(getPresetCity(DEFAULT_CITY_KEY));
  const [geocodingConfig, setGeocodingConfigState] = useState<GeocodingConfig>(DEFAULT_GEOCODING_CONFIG);
  const [qweatherConfig, setQweatherConfigState] = useState<QWeatherConfig>(DEFAULT_QWEATHER_CONFIG);
  const [autoWeatherEnabled, setAutoWeatherEnabledState] = useState<boolean>(true);
  const [interfaceStyle, setStyle] = useState(styles[0]);
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>('system');
  const [reminderRule, setReminderRule] = useState<ReminderRule | null>(null);
  const [aiConfig, setAiConfigState] = useState<AiClientConfig>(DEFAULT_AI_CONFIG);
  const [webdavConfig, setWebdavConfigState] = useState<WebDavConfig>(DEFAULT_WEBDAV_CONFIG);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [savedPeerUrl, setSavedPeerUrl] = useState('');
  const [peerSyncing, setPeerSyncing] = useState(false);
  const [enrichingEntryIds, setEnrichingEntryIds] = useState<Record<string, boolean>>({});

  const loadSnapshot = useCallback(async () => {
    const svc = recordingRef.current;
    const store = storeRef.current;
    const remSvc = reminderRef.current;
    const anaSvc = analysisRef.current;
    if (!svc || !store) return;

    const [everyTopic, entries, savedReports] = await Promise.all([
      svc.listTopics(true),
      svc.listRecentEntriesWithContext({}),
      anaSvc ? anaSvc.listReports() : Promise.resolve([]),
    ]);
    const activeTopics = everyTopic.filter((t) => !t.isArchived);

    const nowDate = new Date();
    const monthStartMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1, 0, 0, 0, 0).getTime();
    const monthEndMs = new Date(nowDate.getFullYear(), nowDate.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
    const counts: Record<string, number> = {};
    for (const t of activeTopics) counts[t.id] = 0;
    for (const item of entries) {
      if (
        item.entry.occurredAt >= monthStartMs &&
        item.entry.occurredAt <= monthEndMs &&
        counts[item.entry.topicId] !== undefined
      ) {
        counts[item.entry.topicId] += 1;
      }
    }

    const sevLabelMap: Record<string, string[]> = {};
    await Promise.all(
      everyTopic.map(async (t) => {
        const raw = await store.getMeta(`topic_sev_labels:${t.id}`);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) sevLabelMap[t.id] = parsed.map(String);
          } catch {
            // ignore
          }
        }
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
      savedOnboarding,
      savedCity,
      savedCityJson,
      savedGeoProvider,
      savedGeoCustomUrl,
      savedQweatherHost,
      savedQweatherKey,
      savedAutoWeather,
      savedTheme,
      savedStyle,
      savedBaseUrl,
      savedModel,
      savedTimeoutSec,
      savedStreamEnabled,
      savedCustomPref,
      savedSystemPrompt,
      savedApiKey,
      savedDavUrl,
      savedDavUser,
      savedDavPass,
      savedDavPhrase,
      savedLastSyncAt,
    ] = await Promise.all([
      store.getMeta('onboarding_completed'),
      store.getMeta('default_city_key'),
      store.getMeta('default_city_json'),
      store.getMeta('geocoding_provider'),
      store.getMeta('geocoding_custom_url'),
      store.getMeta('qweather_api_host'),
      loadSecret(QWEATHER_KEY_SECRET),
      store.getMeta('auto_weather_enabled'),
      store.getMeta('theme_preference'),
      store.getMeta('interface_style'),
      store.getMeta('ai_base_url'),
      store.getMeta('ai_model'),
      store.getMeta('ai_timeout_sec'),
      store.getMeta('ai_stream_enabled'),
      store.getMeta('ai_custom_preference'),
      store.getMeta('ai_system_prompt'),
      loadSecretApiKey(),
      store.getMeta('webdav_endpoint_url'),
      store.getMeta('webdav_username'),
      loadSecret(WEBDAV_PASSWORD_SECRET),
      loadSecret(WEBDAV_PASSPHRASE_SECRET),
      store.getMeta('last_sync_at'),
    ]);

    const resolvedCity = parseStoredCity(savedCityJson, savedCity);
    const activeCityKey = resolvedCity.key;
    const geoProvider: GeocodingProvider =
      savedGeoProvider === 'nominatim' ||
      savedGeoProvider === 'open_meteo' ||
      savedGeoProvider === 'custom'
        ? savedGeoProvider
        : 'nominatim';
    const pref: ThemePreference =
      savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system'
        ? savedTheme
        : 'system';
    setStyle(resolveStyle(savedStyle));

    setAllTopics(everyTopic);
    setTopics(activeTopics);
    setNeedsOnboarding(savedOnboarding !== '1' && everyTopic.length === 0);
    setTopicSeverityLabels(sevLabelMap);
    setMonthCounts(counts);
    setAllEntries(entries);
    setReports(savedReports);
    setYesterdayPrompt(prompt);
    setReminderRule(primaryRule);
    setDefaultCityKeyState(activeCityKey);
    setDefaultCityState(resolvedCity);
    setGeocodingConfigState({
      provider: geoProvider,
      customUrl: savedGeoCustomUrl ?? '',
    });
    const resolvedQweather: QWeatherConfig = {
      apiHost: savedQweatherHost ?? '',
      apiKey: savedQweatherKey ?? '',
    };
    qweatherRef.current = resolvedQweather;
    setQweatherConfigState(resolvedQweather);
    setWeatherBaselines(await store.listWeatherBaselines(activeCityKey));
    setAutoWeatherEnabledState(savedAutoWeather !== '0');
    setThemePreferenceState(pref);
    setAiConfigState({
      baseUrl: savedBaseUrl ?? DEFAULT_AI_CONFIG.baseUrl,
      model: savedModel ?? DEFAULT_AI_CONFIG.model,
      apiKey: savedApiKey,
      timeoutSec: normalizeTimeoutSec(savedTimeoutSec ? Number(savedTimeoutSec) : null),
      streamEnabled: savedStreamEnabled !== '0',
      customPreference: savedCustomPref ?? '',
      systemPrompt: savedSystemPrompt ?? '',
    });
    setWebdavConfigState({
      endpointUrl: savedDavUrl ?? '',
      username: savedDavUser ?? '',
      password: savedDavPass,
      passphrase: savedDavPhrase,
    });
    const parsedSyncAt = savedLastSyncAt ? Number(savedLastSyncAt) : null;
    setLastSyncAt(parsedSyncAt && Number.isFinite(parsedSyncAt) ? parsedSyncAt : null);
    setSavedPeerUrl((await store.getMeta('peer_sync_url')) ?? '');
  }, []);

  const triggerEnrichmentAsync = useCallback(
    (entryId: string, overrideCity?: PresetCity | string | null) => {
      const pipe = pipelineRef.current;
      if (!pipe) return;
      setEnrichingEntryIds((prev) => ({ ...prev, [entryId]: true }));
      void pipe
        .enrichEntry(entryId, Date.now(), toOverrideLocation(overrideCity))
        .then(async (ok) => {
          if (ok) await loadSnapshot();
        })
        .catch(() => {})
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

      const locResolver = createPlatformLocationResolver(
        createStoredCityReader((k) => s.getMeta(k))
      );
      const pipe = new ContextEnrichmentPipeline(s, locResolver, [
        new QWeatherProvider(() => qweatherRef.current),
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

      const flushPending = async () => {
        const autoFlag = await s.getMeta('auto_weather_enabled');
        if (autoFlag === '0') return;
        const doneCount = await pipe.processPendingQueue(10);
        if (active && doneCount > 0) await loadSnapshot();
      };
      void flushPending();
    })();

    const onOnline = () => {
      const s = storeRef.current;
      const pipe = pipelineRef.current;
      if (!s || !pipe) return;
      void s.getMeta('auto_weather_enabled').then((autoFlag) => {
        if (autoFlag === '0') return;
        void pipe.processPendingQueue(10).then(async (doneCount) => {
          if (active && doneCount > 0) await loadSnapshot();
        });
      });
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
    }

    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
      }
    };
  }, [loadSnapshot]);

  const completeOnboarding = useCallback(async () => {
    const store = storeRef.current;
    if (store) {
      await store.setMeta('onboarding_completed', '1');
    }
    setNeedsOnboarding(false);
  }, []);

  const recordEvent = useCallback(
    async (input: RecordEventInput & { overrideCityKey?: string | null; overrideCity?: PresetCity | null }) => {
      const svc = recordingRef.current;
      const store = storeRef.current;
      if (!svc || !store) return;
      const { overrideCityKey, overrideCity, ...recordInput } = input;
      const entry = await svc.recordEvent(recordInput);
      await loadSnapshot();
      if ((await store.getMeta('auto_weather_enabled')) !== '0') {
        triggerEnrichmentAsync(entry.id, overrideCity ?? overrideCityKey);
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
      if (refetchWeather && (await store.getMeta('auto_weather_enabled')) !== '0') {
        triggerEnrichmentAsync(entryId, overrideCityKey);
      }
    },
    [loadSnapshot, triggerEnrichmentAsync]
  );

  const retryEnrichment = useCallback(
    async (entryId: string, overrideCityKey?: string | null) => {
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
    async (input: CreateTopicInput, severityLabels?: string[]) => {
      const svc = recordingRef.current;
      const store = storeRef.current;
      if (!svc || !store) throw new Error('存储尚未就绪');
      const created = await svc.createTopic(input);
      if (severityLabels && severityLabels.length > 0) {
        await store.setMeta(`topic_sev_labels:${created.id}`, JSON.stringify(severityLabels));
      }
      await loadSnapshot();
      return created;
    },
    [loadSnapshot]
  );

  const updateTopic = useCallback(
    async (topicId: string, patch: UpdateTopicInput, severityLabels?: string[]) => {
      const svc = recordingRef.current;
      const store = storeRef.current;
      if (!svc || !store) return;
      await svc.updateTopic(topicId, patch);
      if (severityLabels !== undefined) {
        await store.setMeta(`topic_sev_labels:${topicId}`, JSON.stringify(severityLabels));
      }
      await loadSnapshot();
    },
    [loadSnapshot]
  );

  const deleteTopic = useCallback(
    async (topicId: string) => {
      const svc = recordingRef.current;
      if (!svc) return;
      await svc.softDeleteTopic(topicId);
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
    if (!svc || !yesterdayPrompt) return;
    await svc.dismissYesterdayBackfill(yesterdayPrompt.topic.id, yesterdayPrompt.yesterdayKey);
    await loadSnapshot();
  }, [yesterdayPrompt, loadSnapshot]);

  const setDefaultCity = useCallback(async (city: PresetCity) => {
    const store = storeRef.current;
    if (!store) return;
    await Promise.all([
      store.setMeta('default_city_key', city.key),
      store.setMeta('default_city_json', serializeCity(city)),
    ]);
    setDefaultCityKeyState(city.key);
    setDefaultCityState(city);
    setWeatherBaselines(await store.listWeatherBaselines(city.key));
  }, []);

  const setDefaultCityKey = useCallback(
    async (cityKey: string) => {
      await setDefaultCity(getPresetCity(cityKey));
    },
    [setDefaultCity]
  );

  const saveGeocodingConfig = useCallback(async (next: GeocodingConfig) => {
    const store = storeRef.current;
    if (!store) return;
    const cleaned: GeocodingConfig = {
      provider: next.provider,
      customUrl: next.customUrl.trim(),
    };
    await Promise.all([
      store.setMeta('geocoding_provider', cleaned.provider),
      store.setMeta('geocoding_custom_url', cleaned.customUrl),
    ]);
    setGeocodingConfigState(cleaned);
  }, []);

  const saveQWeatherConfig = useCallback(async (next: QWeatherConfig) => {
    const store = storeRef.current;
    if (!store) return;
    const cleaned: QWeatherConfig = {
      apiHost: next.apiHost.trim(),
      apiKey: next.apiKey.trim(),
    };
    await Promise.all([
      store.setMeta('qweather_api_host', cleaned.apiHost),
      saveSecret(QWEATHER_KEY_SECRET, cleaned.apiKey),
    ]);
    qweatherRef.current = cleaned;
    setQweatherConfigState(cleaned);
  }, []);

  const testQWeather = useCallback(
    async (override?: QWeatherConfig) => {
      await testQWeatherConnection(override ?? qweatherConfig);
    },
    [qweatherConfig]
  );

  const detectCurrentLocation = useCallback(async () => {
    const located = await requestBrowserLocation();
    await setDefaultCity(located);
    return located;
  }, [setDefaultCity]);

  const findCities = useCallback(
    (query: string, override?: GeocodingConfig) =>
      searchCities(query, undefined, override ?? geocodingConfig),
    [geocodingConfig]
  );

  const setAutoWeatherEnabled = useCallback(async (enabled: boolean) => {
    const store = storeRef.current;
    if (!store) return;
    await store.setMeta('auto_weather_enabled', enabled ? '1' : '0');
    setAutoWeatherEnabledState(enabled);
  }, []);

  useLayoutEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const update = () => {
      const system = media?.matches ? 'dark' : 'light';
      applyAppearance(interfaceStyle, themePreference === 'system' ? system : themePreference);
    };
    update();
    if (themePreference === 'system' && media?.addEventListener) {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
  }, [interfaceStyle, themePreference]);

  const setInterfaceStyle = useCallback(async (style: InterfaceStyle) => {
    const store = storeRef.current;
    if (!store) return;
    await store.setMeta('interface_style', style.id);
    setStyle(style);
  }, []);

  const setThemePreference = useCallback(async (pref: ThemePreference) => {
    setThemePreferenceState(pref);
    const store = storeRef.current;
    if (store) await store.setMeta('theme_preference', pref);
  }, []);

  const updateReminderRule = useCallback(
    async (patch: Partial<Pick<ReminderRule, 'enabled' | 'strategy' | 'triggerTimeHhmm'>>) => {
      const remSvc = reminderRef.current;
      const primary = topics[0];
      if (!remSvc || !primary) return;
      setReminderRule(await remSvc.updateRule(primary.id, patch));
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
      timeoutSec: normalizeTimeoutSec(next.timeoutSec),
      streamEnabled: next.streamEnabled !== false,
      customPreference: (next.customPreference ?? '').trim(),
      systemPrompt: (next.systemPrompt ?? '').trim(),
    };
    await Promise.all([
      store.setMeta('ai_base_url', cleaned.baseUrl),
      store.setMeta('ai_model', cleaned.model),
      store.setMeta('ai_timeout_sec', String(cleaned.timeoutSec)),
      store.setMeta('ai_stream_enabled', cleaned.streamEnabled ? '1' : '0'),
      store.setMeta('ai_custom_preference', cleaned.customPreference ?? ''),
      store.setMeta('ai_system_prompt', cleaned.systemPrompt ?? ''),
      saveSecretApiKey(cleaned.apiKey),
    ]);
    setAiConfigState(cleaned);
  }, []);

  const testAiConnection = useCallback(
    async (override?: AiClientConfig) => {
      await new OpenAICompatibleClient().testConnection(override ?? aiConfig);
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
      await new WebDavSyncAdapter(override ?? webdavConfig).testConnection();
    },
    [webdavConfig]
  );

  const syncNow = useCallback(
    async (override?: WebDavConfig) => {
      const store = storeRef.current;
      if (!store) throw new Error('存储尚未就绪');
      setSyncing(true);
      try {
        const res = await new SyncEngine(store).sync(new WebDavSyncAdapter(override ?? webdavConfig));
        await loadSnapshot();
        return res;
      } finally {
        setSyncing(false);
      }
    },
    [webdavConfig, loadSnapshot]
  );

  const testPeerConnection = useCallback(async (url: string, pairCode: string) => {
    const store = storeRef.current;
    const cleaned = url.trim();
    if (store) await store.setMeta('peer_sync_url', cleaned);
    setSavedPeerUrl(cleaned);
    await new PeerSyncClient().ping(cleaned, pairCode);
  }, []);

  const syncWithPeer = useCallback(
    async (url: string, pairCode: string, passphrase?: string) => {
      const store = storeRef.current;
      if (!store) throw new Error('存储尚未就绪');
      const cleaned = url.trim();
      await store.setMeta('peer_sync_url', cleaned);
      setSavedPeerUrl(cleaned);
      setPeerSyncing(true);
      try {
        const res = await new PeerSyncClient().syncWithPeer(store, {
          baseUrl: cleaned,
          pairCode,
          passphrase,
        });
        await loadSnapshot();
        return res;
      } finally {
        setPeerSyncing(false);
      }
    },
    [loadSnapshot]
  );

  const syncWeatherBaseline = useCallback(
    async (daysBack = 180) => {
      const store = storeRef.current;
      if (!store) throw new Error('存储尚未就绪');
      setBaselineSyncing(true);
      try {
        const now = Date.now();
        const endMs = now - 24 * 60 * 60 * 1000;
        const startMs = endMs - Math.max(14, daysBack) * 24 * 60 * 60 * 1000;
        const res = await new WeatherBaselineService(store).syncRange({
          cityKey: defaultCity.key,
          city: defaultCity,
          startDateKey: formatLocalDateKey(startMs),
          endDateKey: formatLocalDateKey(endMs),
          nowMs: now,
        });
        setWeatherBaselines(await store.listWeatherBaselines(defaultCity.key));
        return res;
      } finally {
        setBaselineSyncing(false);
      }
    },
    [defaultCity]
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
      includeNotes?: boolean;
      quantified?: boolean;
      comparisonDigest?: PeriodComparisonDigest | null;
      onProgress?: AiStreamProgress;
    }) => {
      const anaSvc = analysisRef.current;
      if (!anaSvc) throw new Error('分析服务尚未就绪');
      const report = await anaSvc.generateAndSaveReport({ ...params, config: aiConfig });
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
      const res = await importSyncEnvelopeJson(store, jsonText);
      await loadSnapshot();
      return res;
    },
    [loadSnapshot]
  );

  const exportCsvText = useCallback(() => exportEntriesToCsv(allEntries), [allEntries]);

  return (
    <WebAppContext.Provider
      value={{
        ready,
        needsOnboarding,
        completeOnboarding,
        topics,
        allTopics,
        topicSeverityLabels,
        monthCounts,
        recentEntries: allEntries.slice(0, 80),
        allEntries,
        weatherBaselines,
        baselineSyncing,
        reports,
        yesterdayPrompt,
        defaultCityKey,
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
        enrichingEntryIds,
        recordEvent,
        updateEntry,
        retryEnrichment,
        createTopic,
        updateTopic,
        deleteTopic,
        deleteEntry,
        dismissYesterdayPrompt,
        setDefaultCityKey,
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
        syncWeatherBaseline,
        generateAiReport,
        exportBackupEnvelope,
        importBackupJson,
        exportCsvText,
      }}
    >
      {children}
    </WebAppContext.Provider>
  );
}

export function useWebApp(): WebAppContextValue {
  const ctx = useContext(WebAppContext);
  if (!ctx) throw new Error('useWebApp must be used within WebAppProvider');
  return ctx;
}
