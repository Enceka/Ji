import { MemoryStore } from './memoryStore';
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

export interface AsyncKvBackend {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

const DB_NAME = 'ji_app_idb';
const STORE_NAME = 'kv';
const STATE_KEY = 'state_v1';
const LEGACY_LOCAL_STORAGE_KEY = 'ji_app_store_v1';

/**
 * 浏览器原生 IndexedDB 键值持久化适配器（零第三方依赖）
 */
export function createBrowserIndexedDbBackend(): AsyncKvBackend | null {
  if (typeof globalThis.indexedDB === 'undefined') return null;

  let dbPromise: Promise<IDBDatabase> | null = null;

  const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = globalThis.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    });
    return dbPromise;
  };

  return {
    async get(key: string): Promise<string | null> {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
      });
    },
    async set(key: string, value: string): Promise<void> {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB set failed'));
      });
    },
  };
}

/**
 * Web 端 IndexedDB 持久化存储：
 * - 复用 MemoryStore 的完整 Sync-Ready 逻辑（UUIDv7、软删除墓碑、LWW 合并）；
 * - 突破 localStorage 约 5MB 容量上限，支持多年连续记录；
 * - 首次启动时自动从旧 localStorage（ji_app_store_v1）无损迁移至 IndexedDB；
 * - 若隐私模式禁用 IndexedDB，优雅回退至内存/localStorage 不中断使用。
 */
export class IndexedDbStore implements JiStore {
  private readonly inner = new MemoryStore(null);
  private initialized = false;
  private persistChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly backend: AsyncKvBackend | null,
    private readonly legacyReader: () => string | null = () => {
      if (typeof globalThis.localStorage === 'undefined') return null;
      try {
        return globalThis.localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
      } catch {
        return null;
      }
    }
  ) {}

  private async persist(): Promise<void> {
    if (!this.backend) return;
    const payload = this.inner.exportSerializedState();
    this.persistChain = this.persistChain
      .then(() => this.backend!.set(STATE_KEY, payload))
      .catch(() => {
        // Ignore transient storage errors without crashing UI
      });
    await this.persistChain;
  }

  async init(): Promise<void> {
    if (this.initialized) return;

    let hydrated = false;
    if (this.backend) {
      try {
        const stored = await this.backend.get(STATE_KEY);
        if (stored) {
          this.inner.hydrateSerializedState(stored);
          hydrated = true;
        }
      } catch {
        // Fallback to legacy localStorage below
      }
    }

    if (!hydrated) {
      const legacy = this.legacyReader();
      if (legacy) {
        this.inner.hydrateSerializedState(legacy);
        hydrated = true;
      }
    }

    await this.inner.init();
    this.initialized = true;

    // 首次建库或从 localStorage 迁移后，立即落盘至 IndexedDB
    if (this.backend) {
      await this.persist();
    }
  }

  getDeviceId(): Promise<string> {
    return this.inner.getDeviceId();
  }

  getMeta(key: string): Promise<string | null> {
    return this.inner.getMeta(key);
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.inner.setMeta(key, value);
    await this.persist();
  }

  listTopics(includeArchived?: boolean): Promise<EventTopic[]> {
    return this.inner.listTopics(includeArchived);
  }

  getTopicById(id: string): Promise<EventTopic | null> {
    return this.inner.getTopicById(id);
  }

  async upsertTopic(topic: EventTopic): Promise<void> {
    await this.inner.upsertTopic(topic);
    await this.persist();
  }

  async softDeleteTopic(id: string, nowMs?: number): Promise<void> {
    await this.inner.softDeleteTopic(id, nowMs);
    await this.persist();
  }

  listEntries(options?: {
    topicId?: string;
    startMs?: number;
    endMs?: number;
    limit?: number;
  }): Promise<EventEntry[]> {
    return this.inner.listEntries(options);
  }

  getEntryById(id: string): Promise<EventEntry | null> {
    return this.inner.getEntryById(id);
  }

  async upsertEntry(entry: EventEntry): Promise<void> {
    await this.inner.upsertEntry(entry);
    await this.persist();
  }

  async softDeleteEntry(id: string, nowMs?: number): Promise<void> {
    await this.inner.softDeleteEntry(id, nowMs);
    await this.persist();
  }

  listPendingEnrichmentEntries(limit?: number): Promise<EventEntry[]> {
    return this.inner.listPendingEnrichmentEntries(limit);
  }

  listContextsByEntryIds(entryIds: string[]): Promise<ContextSnapshot[]> {
    return this.inner.listContextsByEntryIds(entryIds);
  }

  async upsertContextSnapshot(snapshot: ContextSnapshot): Promise<void> {
    await this.inner.upsertContextSnapshot(snapshot);
    await this.persist();
  }

  listReminderRules(): Promise<ReminderRule[]> {
    return this.inner.listReminderRules();
  }

  async upsertReminderRule(rule: ReminderRule): Promise<void> {
    await this.inner.upsertReminderRule(rule);
    await this.persist();
  }

  listReports(topicId?: string): Promise<AnalysisReport[]> {
    return this.inner.listReports(topicId);
  }

  async upsertReport(report: AnalysisReport): Promise<void> {
    await this.inner.upsertReport(report);
    await this.persist();
  }

  listWeatherBaselines(
    cityKey: string,
    startDateKey?: string,
    endDateKey?: string
  ): Promise<DailyWeatherBaseline[]> {
    return this.inner.listWeatherBaselines(cityKey, startDateKey, endDateKey);
  }

  async upsertWeatherBaselines(rows: DailyWeatherBaseline[]): Promise<void> {
    await this.inner.upsertWeatherBaselines(rows);
    await this.persist();
  }

  exportSyncEnvelope(nowMs?: number): Promise<SyncEnvelope> {
    return this.inner.exportSyncEnvelope(nowMs);
  }

  async mergeSyncEnvelope(envelope: SyncEnvelope): Promise<MergeResult> {
    const result = await this.inner.mergeSyncEnvelope(envelope);
    await this.persist();
    return result;
  }
}
