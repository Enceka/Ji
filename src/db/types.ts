/**
 * Sync-Ready 核心数据模型契约（平台无关）
 */

export interface SyncColumns {
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string;
  syncVersion: number;
}

export type EnrichmentStatus = 'pending' | 'done' | 'failed';
export type ContextSourceMode = 'live' | 'historical' | 'manual';
export type ReminderStrategy = 'next_day_morning' | 'same_day_evening';
export type ReportPeriodType = 'month' | 'quarter' | 'year';

export interface EventTopic extends SyncColumns {
  id: string;
  name: string;
  icon: string;
  colorToken: string;
  severityScale: number;
  quickTags: string[];
  enabledProviders: string[];
  isArchived: boolean;
  createdAt: number;
}

export interface EventEntry extends SyncColumns {
  id: string;
  topicId: string;
  occurredAt: number;
  recordedAt: number;
  isBackfill: boolean;
  severity: number;
  tags: string[];
  note: string;
  enrichmentStatus: EnrichmentStatus;
}

export interface ContextSnapshot extends SyncColumns {
  id: string;
  entryId: string;
  providerKey: string;
  sourceMode: ContextSourceMode;
  capturedAt: number;
  latitude: number | null;
  longitude: number | null;
  locationLabel: string | null;
  temperatureC: number | null;
  humidityPct: number | null;
  pressureHpa: number | null;
  tempDelta24hC: number | null;
  aqi: number | null;
  pm25: number | null;
  weatherCode: string | null;
  rawPayloadJson: string | null;
}

export interface ReminderRule extends SyncColumns {
  id: string;
  topicId: string;
  enabled: boolean;
  strategy: ReminderStrategy;
  triggerTimeHhmm: string;
  lookbackHours: number;
}

export interface AnalysisReport extends SyncColumns {
  id: string;
  topicId: string;
  periodType: ReportPeriodType;
  periodKey: string;
  engineType: 'local' | 'ai';
  modelName: string | null;
  summaryJson: string;
  markdownContent: string;
  createdAt: number;
}

export interface DailyWeatherBaseline extends SyncColumns {
  id: string;
  cityKey: string;
  dateKey: string; // YYYY-MM-DD
  tempMinC: number | null;
  tempMaxC: number | null;
  tempDeltaC: number | null;
  humidityMeanPct: number | null;
  pm25Mean: number | null;
}

export interface EntryWithContext {
  entry: EventEntry;
  topic: EventTopic | null;
  contexts: ContextSnapshot[];
}

export interface SyncEnvelope {
  schemaVersion: 1;
  exportedAt: number;
  deviceId: string;
  records: {
    topics: EventTopic[];
    entries: EventEntry[];
    contexts: ContextSnapshot[];
    reminders: ReminderRule[];
    reports: AnalysisReport[];
  };
}

export interface MergeResult {
  topicsMerged: number;
  entriesMerged: number;
  contextsMerged: number;
  remindersMerged: number;
  reportsMerged: number;
}

export interface SyncAdapter {
  readonly key: string;
  pushChanges(envelope: SyncEnvelope): Promise<void>;
  pullChanges(sinceVersion: number): Promise<SyncEnvelope | null>;
}

export interface JiStore {
  init(): Promise<void>;
  getDeviceId(): Promise<string>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;

  // Topics
  listTopics(includeArchived?: boolean): Promise<EventTopic[]>;
  getTopicById(id: string): Promise<EventTopic | null>;
  upsertTopic(topic: EventTopic): Promise<void>;
  softDeleteTopic(id: string, nowMs?: number): Promise<void>;

  // Entries
  listEntries(options?: {
    topicId?: string;
    startMs?: number;
    endMs?: number;
    limit?: number;
  }): Promise<EventEntry[]>;
  getEntryById(id: string): Promise<EventEntry | null>;
  upsertEntry(entry: EventEntry): Promise<void>;
  softDeleteEntry(id: string, nowMs?: number): Promise<void>;
  listPendingEnrichmentEntries(limit?: number): Promise<EventEntry[]>;

  // Context Snapshots
  listContextsByEntryIds(entryIds: string[]): Promise<ContextSnapshot[]>;
  upsertContextSnapshot(snapshot: ContextSnapshot): Promise<void>;

  // Reminders
  listReminderRules(): Promise<ReminderRule[]>;
  upsertReminderRule(rule: ReminderRule): Promise<void>;

  // Reports
  listReports(topicId?: string): Promise<AnalysisReport[]>;
  upsertReport(report: AnalysisReport): Promise<void>;

  // Daily Weather Baseline (Local Control-Group Cache)
  listWeatherBaselines(
    cityKey: string,
    startDateKey?: string,
    endDateKey?: string
  ): Promise<DailyWeatherBaseline[]>;
  upsertWeatherBaselines(rows: DailyWeatherBaseline[]): Promise<void>;

  // Sync-Ready Envelope (Offline Sync & Portability)
  exportSyncEnvelope(nowMs?: number): Promise<SyncEnvelope>;
  mergeSyncEnvelope(envelope: SyncEnvelope): Promise<MergeResult>;
}
