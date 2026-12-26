import { shouldIncomingWin } from './syncMerge';
import type {
  AnalysisReport,
  ContextSnapshot,
  DailyWeatherBaseline,
  EventEntry,
  EventTopic,
  JiStore,
  MergeResult,
  ReminderRule,
  SyncEnvelope,
} from './types';
import { uuidv7 } from './uuidv7';

export interface MemoryPersistedState {
  meta: Record<string, string>;
  topics: Record<string, EventTopic>;
  entries: Record<string, EventEntry>;
  contexts: Record<string, ContextSnapshot>; // keyed by `${entryId}::${providerKey}`
  reminders: Record<string, ReminderRule>;
  reports: Record<string, AnalysisReport>;
  baselines: Record<string, DailyWeatherBaseline>; // keyed by `${cityKey}::${dateKey}`
}

const DEFAULT_STORAGE_KEY = 'ji_app_store_v1';

/**
 * 纯内存 / localStorage Sync-Ready 存储实现：
 * - 实现与 SqliteStore 100% 一致的 UUIDv7、软删除墓碑、LWW 合并与 SyncEnvelope 语义；
 * - 可作为 IndexedDbStore 的内存执行引擎，亦可用于纯内存单测。
 */
export class MemoryStore implements JiStore {
  private state: MemoryPersistedState = {
    meta: {},
    topics: {},
    entries: {},
    contexts: {},
    reminders: {},
    reports: {},
    baselines: {},
  };
  private initialized = false;

  constructor(private readonly storageKey: string | null = DEFAULT_STORAGE_KEY) {}

  exportSerializedState(): string {
    return JSON.stringify(this.state);
  }

  hydrateSerializedState(raw: string): void {
    try {
      const parsed = JSON.parse(raw) as Partial<MemoryPersistedState>;
      this.state = {
        meta: parsed.meta ?? {},
        topics: parsed.topics ?? {},
        entries: parsed.entries ?? {},
        contexts: parsed.contexts ?? {},
        reminders: parsed.reminders ?? {},
        reports: parsed.reports ?? {},
        baselines: parsed.baselines ?? {},
      };
    } catch {
      // Ignore malformed state
    }
  }

  private loadFromBrowser(): void {
    if (!this.storageKey || typeof globalThis.localStorage === 'undefined') return;
    try {
      const raw = globalThis.localStorage.getItem(this.storageKey);
      if (!raw) return;
      this.hydrateSerializedState(raw);
    } catch {
      // Ignore corrupted localStorage and start fresh
    }
  }

  private persistToBrowser(): void {
    if (!this.storageKey || typeof globalThis.localStorage === 'undefined') return;
    try {
      globalThis.localStorage.setItem(this.storageKey, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.loadFromBrowser();
    this.initialized = true;
    await this.getDeviceId();
  }

  async getDeviceId(): Promise<string> {
    if (this.state.meta.device_id) return this.state.meta.device_id;
    const id = `dev-${uuidv7()}`;
    this.state.meta.device_id = id;
    this.persistToBrowser();
    return id;
  }

  async getMeta(key: string): Promise<string | null> {
    return this.state.meta[key] ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    this.state.meta[key] = value;
    this.persistToBrowser();
  }

  async listTopics(includeArchived = false): Promise<EventTopic[]> {
    return Object.values(this.state.topics)
      .filter((t) => t.deletedAt === null && (includeArchived || !t.isArchived))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  async getTopicById(id: string): Promise<EventTopic | null> {
    const t = this.state.topics[id];
    return t && t.deletedAt === null ? t : null;
  }

  async upsertTopic(topic: EventTopic): Promise<void> {
    this.state.topics[topic.id] = { ...topic, quickTags: [...topic.quickTags], enabledProviders: [...topic.enabledProviders] };
    this.persistToBrowser();
  }

  async softDeleteTopic(id: string, nowMs: number = Date.now()): Promise<void> {
    const existing = this.state.topics[id];
    if (!existing) return;
    const deviceId = await this.getDeviceId();
    this.state.topics[id] = {
      ...existing,
      deletedAt: nowMs,
      updatedAt: nowMs,
      deviceId,
      syncVersion: existing.syncVersion + 1,
    };
    for (const [eid, entry] of Object.entries(this.state.entries)) {
      if (entry.topicId === id && entry.deletedAt === null) {
        this.state.entries[eid] = {
          ...entry,
          deletedAt: nowMs,
          updatedAt: nowMs,
          deviceId,
          syncVersion: entry.syncVersion + 1,
        };
      }
    }
    for (const [rid, rule] of Object.entries(this.state.reminders)) {
      if (rule.topicId === id && rule.deletedAt === null) {
        this.state.reminders[rid] = {
          ...rule,
          deletedAt: nowMs,
          updatedAt: nowMs,
          deviceId,
          syncVersion: rule.syncVersion + 1,
        };
      }
    }
    this.persistToBrowser();
  }

  async listEntries(options?: {
    topicId?: string;
    startMs?: number;
    endMs?: number;
    limit?: number;
  }): Promise<EventEntry[]> {
    let items = Object.values(this.state.entries).filter((e) => e.deletedAt === null);
    if (options?.topicId) items = items.filter((e) => e.topicId === options.topicId);
    if (options?.startMs != null) items = items.filter((e) => e.occurredAt >= options.startMs!);
    if (options?.endMs != null) items = items.filter((e) => e.occurredAt <= options.endMs!);
    items.sort((a, b) => b.occurredAt - a.occurredAt || b.recordedAt - a.recordedAt);
    if (options?.limit != null) items = items.slice(0, options.limit);
    return items;
  }

  async getEntryById(id: string): Promise<EventEntry | null> {
    const e = this.state.entries[id];
    return e && e.deletedAt === null ? e : null;
  }

  async upsertEntry(entry: EventEntry): Promise<void> {
    this.state.entries[entry.id] = { ...entry, tags: [...entry.tags] };
    this.persistToBrowser();
  }

  async softDeleteEntry(id: string, nowMs: number = Date.now()): Promise<void> {
    const existing = this.state.entries[id];
    if (!existing) return;
    const deviceId = await this.getDeviceId();
    this.state.entries[id] = {
      ...existing,
      deletedAt: nowMs,
      updatedAt: nowMs,
      deviceId,
      syncVersion: existing.syncVersion + 1,
    };
    this.persistToBrowser();
  }

  async listPendingEnrichmentEntries(limit = 20): Promise<EventEntry[]> {
    return Object.values(this.state.entries)
      .filter((e) => e.deletedAt === null && e.enrichmentStatus === 'pending')
      .sort((a, b) => a.recordedAt - b.recordedAt)
      .slice(0, limit);
  }

  async listContextsByEntryIds(entryIds: string[]): Promise<ContextSnapshot[]> {
    const idSet = new Set(entryIds);
    return Object.values(this.state.contexts)
      .filter((c) => c.deletedAt === null && idSet.has(c.entryId))
      .sort((a, b) => b.capturedAt - a.capturedAt);
  }

  async upsertContextSnapshot(snapshot: ContextSnapshot): Promise<void> {
    const key = `${snapshot.entryId}::${snapshot.providerKey}`;
    this.state.contexts[key] = { ...snapshot };
    this.persistToBrowser();
  }

  async listReminderRules(): Promise<ReminderRule[]> {
    return Object.values(this.state.reminders)
      .filter((r) => r.deletedAt === null)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async upsertReminderRule(rule: ReminderRule): Promise<void> {
    this.state.reminders[rule.id] = { ...rule };
    this.persistToBrowser();
  }

  async listReports(topicId?: string): Promise<AnalysisReport[]> {
    return Object.values(this.state.reports)
      .filter((r) => r.deletedAt === null && (!topicId || r.topicId === topicId))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async upsertReport(report: AnalysisReport): Promise<void> {
    this.state.reports[report.id] = { ...report };
    this.persistToBrowser();
  }

  async listWeatherBaselines(
    cityKey: string,
    startDateKey?: string,
    endDateKey?: string
  ): Promise<DailyWeatherBaseline[]> {
    return Object.values(this.state.baselines)
      .filter(
        (b) =>
          b.deletedAt === null &&
          b.cityKey === cityKey &&
          (!startDateKey || b.dateKey >= startDateKey) &&
          (!endDateKey || b.dateKey <= endDateKey)
      )
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }

  async upsertWeatherBaselines(rows: DailyWeatherBaseline[]): Promise<void> {
    for (const row of rows) {
      this.state.baselines[`${row.cityKey}::${row.dateKey}`] = { ...row };
    }
    this.persistToBrowser();
  }

  async exportSyncEnvelope(nowMs: number = Date.now()): Promise<SyncEnvelope> {
    const deviceId = await this.getDeviceId();
    return {
      schemaVersion: 1,
      exportedAt: nowMs,
      deviceId,
      records: {
        topics: Object.values(this.state.topics),
        entries: Object.values(this.state.entries),
        contexts: Object.values(this.state.contexts),
        reminders: Object.values(this.state.reminders),
        reports: Object.values(this.state.reports),
      },
    };
  }

  async mergeSyncEnvelope(envelope: SyncEnvelope): Promise<MergeResult> {
    const result: MergeResult = {
      topicsMerged: 0,
      entriesMerged: 0,
      contextsMerged: 0,
      remindersMerged: 0,
      reportsMerged: 0,
    };

    for (const incoming of envelope.records.topics) {
      const local = this.state.topics[incoming.id] ?? null;
      if (shouldIncomingWin(local, incoming)) {
        this.state.topics[incoming.id] = { ...incoming };
        result.topicsMerged += 1;
      }
    }

    for (const incoming of envelope.records.entries) {
      const local = this.state.entries[incoming.id] ?? null;
      if (shouldIncomingWin(local, incoming)) {
        this.state.entries[incoming.id] = { ...incoming };
        result.entriesMerged += 1;
      }
    }

    for (const incoming of envelope.records.contexts) {
      const key = `${incoming.entryId}::${incoming.providerKey}`;
      const local = this.state.contexts[key] ?? null;
      if (shouldIncomingWin(local, incoming)) {
        this.state.contexts[key] = { ...incoming };
        result.contextsMerged += 1;
      }
    }

    for (const incoming of envelope.records.reminders) {
      const local = this.state.reminders[incoming.id] ?? null;
      if (shouldIncomingWin(local, incoming)) {
        this.state.reminders[incoming.id] = { ...incoming };
        result.remindersMerged += 1;
      }
    }

    for (const incoming of envelope.records.reports) {
      const local = this.state.reports[incoming.id] ?? null;
      if (shouldIncomingWin(local, incoming)) {
        this.state.reports[incoming.id] = { ...incoming };
        result.reportsMerged += 1;
      }
    }

    this.persistToBrowser();
    return result;
  }
}
