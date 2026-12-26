import type { EntryWithContext, EventEntry, EventTopic, JiStore } from '@/db/types';
import { uuidv7 } from '@/db/uuidv7';

const BACKFILL_THRESHOLD_MS = 3 * 60 * 60 * 1000; // 超过 3 小时视为补记

export interface CreateTopicInput {
  name: string;
  icon?: string;
  colorToken?: string;
  severityScale?: number;
  quickTags?: string[];
  enabledProviders?: string[];
}

export interface RecordEventInput {
  topicId: string;
  occurredAt?: number;
  recordedAt?: number;
  isBackfill?: boolean;
  severity?: number;
  tags?: string[];
  note?: string;
}

export interface UpdateTopicInput {
  name?: string;
  icon?: string;
  severityScale?: number;
  quickTags?: string[];
  isArchived?: boolean;
}

export interface UpdateEntryInput {
  occurredAt?: number;
  severity?: number;
  tags?: string[];
  note?: string;
}

export const DEFAULT_TOPIC_SEEDS: CreateTopicInput[] = [
  {
    name: '鼻炎鼻塞',
    icon: '🌬️',
    colorToken: 'accent',
    severityScale: 5,
    quickTags: ['单侧鼻塞', '双侧鼻塞', '晨起喷嚏', '室内干燥', '换季温差', '已用药'],
  },
  {
    name: '偏头痛',
    icon: '☁️',
    colorToken: 'warm',
    severityScale: 5,
    quickTags: ['熬夜晚睡', '用眼过度', '降温受风', '已用药'],
  },
  {
    name: '午后咖啡',
    icon: '☕',
    colorToken: 'neutral',
    severityScale: 3,
    quickTags: ['美式', '拿铁', '低因', '影响睡眠'],
  },
];

export function formatLocalDateKey(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getLocalDayBounds(tsMs: number): { startMs: number; endMs: number } {
  const d = new Date(tsMs);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
  return { startMs: start, endMs: end };
}

/**
 * 核心记录领域服务（纯 TypeScript，零 UI/平台依赖）
 */
export class RecordingService {
  constructor(private readonly store: JiStore) {}

  async ensureDefaultTopics(nowMs: number = Date.now()): Promise<EventTopic[]> {
    const existing = await this.store.listTopics(true);
    if (existing.length > 0) {
      return existing.filter((t) => !t.isArchived);
    }

    const seededFlag = await this.store.getMeta('default_topics_seeded');
    if (seededFlag === '1') {
      return [];
    }

    const created: EventTopic[] = [];
    for (let i = 0; i < DEFAULT_TOPIC_SEEDS.length; i += 1) {
      const topic = await this.createTopic(DEFAULT_TOPIC_SEEDS[i], nowMs + i);
      created.push(topic);
    }
    await this.store.setMeta('default_topics_seeded', '1');
    return created;
  }

  async listTopics(includeArchived = false): Promise<EventTopic[]> {
    return this.store.listTopics(includeArchived);
  }

  async createTopic(input: CreateTopicInput, nowMs: number = Date.now()): Promise<EventTopic> {
    const trimmed = input.name.trim();
    if (!trimmed) {
      throw new Error('事件名称不能为空');
    }
    const deviceId = await this.store.getDeviceId();
    const topic: EventTopic = {
      id: uuidv7(nowMs),
      name: trimmed,
      icon: input.icon ?? '✦',
      colorToken: input.colorToken ?? 'accent',
      severityScale: input.severityScale ?? 5,
      quickTags: input.quickTags ?? [],
      enabledProviders: input.enabledProviders ?? ['open_meteo_weather', 'open_meteo_aqi'],
      isArchived: false,
      createdAt: nowMs,
      updatedAt: nowMs,
      deletedAt: null,
      deviceId,
      syncVersion: 1,
    };
    await this.store.upsertTopic(topic);
    return topic;
  }

  async updateTopic(
    topicId: string,
    patch: UpdateTopicInput,
    nowMs: number = Date.now()
  ): Promise<EventTopic | null> {
    const existing = await this.store.getTopicById(topicId);
    if (!existing) return null;

    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    if (!nextName) {
      throw new Error('事件名称不能为空');
    }

    const deviceId = await this.store.getDeviceId();
    const updated: EventTopic = {
      ...existing,
      name: nextName,
      icon: patch.icon !== undefined ? patch.icon : existing.icon,
      severityScale:
        patch.severityScale !== undefined
          ? Math.min(5, Math.max(1, Math.round(patch.severityScale)))
          : existing.severityScale,
      quickTags:
        patch.quickTags !== undefined
          ? patch.quickTags.map((t) => t.trim()).filter(Boolean)
          : existing.quickTags,
      isArchived: patch.isArchived !== undefined ? patch.isArchived : existing.isArchived,
      updatedAt: nowMs,
      deviceId,
      syncVersion: existing.syncVersion + 1,
    };
    await this.store.upsertTopic(updated);
    return updated;
  }

  async archiveTopic(topicId: string, nowMs: number = Date.now()): Promise<void> {
    await this.updateTopic(topicId, { isArchived: true }, nowMs);
  }

  async softDeleteTopic(topicId: string, nowMs: number = Date.now()): Promise<void> {
    await this.store.softDeleteTopic(topicId, nowMs);
  }

  async recordEvent(input: RecordEventInput): Promise<EventEntry> {
    const topic = await this.store.getTopicById(input.topicId);
    if (!topic) {
      throw new Error('找不到对应的事件主题');
    }

    const recordedAt = input.recordedAt ?? Date.now();
    const occurredAt = input.occurredAt ?? recordedAt;
    const autoBackfill = recordedAt - occurredAt > BACKFILL_THRESHOLD_MS;
    const isBackfill = input.isBackfill ?? autoBackfill;

    const maxScale = Math.max(1, topic.severityScale);
    const rawSeverity = input.severity ?? Math.min(3, maxScale);
    const severity = Math.min(maxScale, Math.max(1, Math.round(rawSeverity)));

    const deviceId = await this.store.getDeviceId();
    const entry: EventEntry = {
      id: uuidv7(recordedAt),
      topicId: input.topicId,
      occurredAt,
      recordedAt,
      isBackfill,
      severity,
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      note: (input.note ?? '').trim(),
      enrichmentStatus: 'pending',
      updatedAt: recordedAt,
      deletedAt: null,
      deviceId,
      syncVersion: 1,
    };

    await this.store.upsertEntry(entry);
    return entry;
  }

  async updateEntry(
    entryId: string,
    patch: UpdateEntryInput,
    nowMs: number = Date.now()
  ): Promise<EventEntry | null> {
    const existing = await this.store.getEntryById(entryId);
    if (!existing) return null;

    const deviceId = await this.store.getDeviceId();
    const nextOccurredAt = patch.occurredAt ?? existing.occurredAt;
    const nextIsBackfill =
      patch.occurredAt !== undefined
        ? existing.recordedAt - nextOccurredAt > BACKFILL_THRESHOLD_MS
        : existing.isBackfill;

    const updated: EventEntry = {
      ...existing,
      occurredAt: nextOccurredAt,
      isBackfill: nextIsBackfill,
      severity: patch.severity ?? existing.severity,
      tags: patch.tags ? patch.tags.map((t) => t.trim()).filter(Boolean) : existing.tags,
      note: patch.note !== undefined ? patch.note.trim() : existing.note,
      updatedAt: nowMs,
      deviceId,
      syncVersion: existing.syncVersion + 1,
    };

    await this.store.upsertEntry(updated);
    return updated;
  }

  async softDeleteEntry(entryId: string, nowMs: number = Date.now()): Promise<void> {
    await this.store.softDeleteEntry(entryId, nowMs);
  }

  async listRecentEntriesWithContext(options?: {
    topicId?: string;
    limit?: number;
  }): Promise<EntryWithContext[]> {
    const effectiveLimit = options === undefined ? 50 : options.limit;
    const [entries, topics] = await Promise.all([
      this.store.listEntries({ topicId: options?.topicId, limit: effectiveLimit }),
      this.store.listTopics(true),
    ]);
    const topicMap = new Map(topics.map((t) => [t.id, t]));
    const contexts = await this.store.listContextsByEntryIds(entries.map((e) => e.id));
    const ctxMap = new Map<string, typeof contexts>();
    for (const c of contexts) {
      const list = ctxMap.get(c.entryId) ?? [];
      list.push(c);
      ctxMap.set(c.entryId, list);
    }

    return entries.map((entry) => ({
      entry,
      topic: topicMap.get(entry.topicId) ?? null,
      contexts: ctxMap.get(entry.id) ?? [],
    }));
  }

  async countTopicEntriesInMonth(topicId: string, refMs: number = Date.now()): Promise<number> {
    const d = new Date(refMs);
    const startMs = new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime();
    const endMs = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
    const list = await this.store.listEntries({ topicId, startMs, endMs });
    return list.length;
  }

  async needsYesterdayBackfill(topicId: string, nowMs: number = Date.now()): Promise<{
    needed: boolean;
    yesterdayKey: string;
    yesterdayNoonMs: number;
  }> {
    const yesterdayMs = nowMs - 24 * 60 * 60 * 1000;
    const yesterdayKey = formatLocalDateKey(yesterdayMs);
    const { startMs, endMs } = getLocalDayBounds(yesterdayMs);
    const yesterdayNoonMs = startMs + 9 * 60 * 60 * 1000; // 默认补记落在昨日 09:00

    const dismissKey = `backfill_dismissed:${topicId}:${yesterdayKey}`;
    const dismissed = await this.store.getMeta(dismissKey);
    if (dismissed === '1') {
      return { needed: false, yesterdayKey, yesterdayNoonMs };
    }

    const entries = await this.store.listEntries({ topicId, startMs, endMs, limit: 1 });
    return {
      needed: entries.length === 0,
      yesterdayKey,
      yesterdayNoonMs,
    };
  }

  async dismissYesterdayBackfill(topicId: string, yesterdayKey: string): Promise<void> {
    await this.store.setMeta(`backfill_dismissed:${topicId}:${yesterdayKey}`, '1');
  }
}
