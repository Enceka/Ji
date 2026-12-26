import type { EntryWithContext, EventTopic } from '@/db/types';
import { formatLocalDateKey } from '@/domain/recording/recordingService';

export interface CrossTopicLink {
  sourceTopicId: string;
  sourceTopicName: string;
  targetTopicId: string;
  targetTopicName: string;
  lagDays: 0 | 1;
  lagLabel: '同日' | '次日';
  exposedDays: number;
  coOccurrenceDays: number;
  exposedRate: number; // 0..1
  controlRate: number; // 0..1
  relativeRisk: number | null;
  highlight: boolean;
}

function addDaysToDateKey(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta, 12, 0, 0, 0);
  return formatLocalDateKey(dt.getTime());
}

function buildCalendarSpan(minKey: string | null, maxKey: string | null): string[] {
  if (!minKey || !maxKey) return [];
  const [sy, sm, sd] = minKey.split('-').map(Number);
  const [ey, em, ed] = maxKey.split('-').map(Number);
  const start = new Date(sy, sm - 1, sd, 12, 0, 0, 0);
  const end = new Date(ey, em - 1, ed, 12, 0, 0, 0);

  const span: string[] = [];
  const cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    span.push(formatLocalDateKey(cursor.getTime()));
    cursor.setDate(cursor.getDate() + 1);
  }
  return span;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * 跨事件滞后关联分析（Lag-0 同日 / Lag-1 次日）：
 * 例如分析「午后咖啡」后同日或次日出现「偏头痛」的概率是否显著高于未喝咖啡的日子。
 */
export function analyzeCrossTopicLinks(params: {
  targetTopicId: string;
  topics: EventTopic[];
  allEntries: EntryWithContext[];
  minExposedDays?: number;
  minCoOccurrences?: number;
}): CrossTopicLink[] {
  const {
    targetTopicId,
    topics,
    allEntries,
    minExposedDays = 3,
    minCoOccurrences = 2,
  } = params;

  const targetTopic = topics.find((t) => t.id === targetTopicId);
  if (!targetTopic) return [];

  const datesByTopic = new Map<string, Set<string>>();
  let minDateKey: string | null = null;
  let maxDateKey: string | null = null;

  for (const item of allEntries) {
    const key = formatLocalDateKey(item.entry.occurredAt);
    if (minDateKey === null || key < minDateKey) minDateKey = key;
    if (maxDateKey === null || key > maxDateKey) maxDateKey = key;
    let set = datesByTopic.get(item.entry.topicId);
    if (!set) {
      set = new Set<string>();
      datesByTopic.set(item.entry.topicId, set);
    }
    set.add(key);
  }

  const targetDates = datesByTopic.get(targetTopicId);
  if (!targetDates || targetDates.size < minCoOccurrences) return [];

  const span = buildCalendarSpan(minDateKey, maxDateKey);
  if (span.length < 7) return [];

  const links: CrossTopicLink[] = [];

  for (const sourceTopic of topics) {
    if (sourceTopic.id === targetTopicId || sourceTopic.isArchived) continue;
    const sourceDates = datesByTopic.get(sourceTopic.id);
    if (!sourceDates || sourceDates.size < minExposedDays) continue;

    for (const lagDays of [0, 1] as const) {
      const exposedSet = new Set<string>();
      for (const d of sourceDates) {
        exposedSet.add(lagDays === 0 ? d : addDaysToDateKey(d, 1));
      }

      let exposedDays = 0;
      let coOccurrenceDays = 0;
      let controlDays = 0;
      let controlHits = 0;

      for (const dayKey of span) {
        const targetHit = targetDates.has(dayKey);
        if (exposedSet.has(dayKey)) {
          exposedDays += 1;
          if (targetHit) coOccurrenceDays += 1;
        } else {
          controlDays += 1;
          if (targetHit) controlHits += 1;
        }
      }

      if (exposedDays < minExposedDays || coOccurrenceDays < minCoOccurrences || controlDays < 3) {
        continue;
      }

      const exposedRate = coOccurrenceDays / exposedDays;
      const controlRate = controlHits / controlDays;
      const relativeRisk = controlRate > 0 ? round2(exposedRate / controlRate) : null;

      links.push({
        sourceTopicId: sourceTopic.id,
        sourceTopicName: sourceTopic.name,
        targetTopicId: targetTopic.id,
        targetTopicName: targetTopic.name,
        lagDays,
        lagLabel: lagDays === 0 ? '同日' : '次日',
        exposedDays,
        coOccurrenceDays,
        exposedRate: round2(exposedRate),
        controlRate: round2(controlRate),
        relativeRisk,
        highlight: relativeRisk != null && relativeRisk >= 1.5,
      });
    }
  }

  // 对同一 sourceTopic 仅保留相对风险更高的一条滞后窗口，减少界面噪声
  const bestBySource = new Map<string, CrossTopicLink>();
  for (const link of links) {
    const existing = bestBySource.get(link.sourceTopicId);
    if (
      !existing ||
      (link.relativeRisk ?? link.exposedRate) > (existing.relativeRisk ?? existing.exposedRate)
    ) {
      bestBySource.set(link.sourceTopicId, link);
    }
  }

  return [...bestBySource.values()].sort(
    (a, b) => (b.relativeRisk ?? b.exposedRate) - (a.relativeRisk ?? a.exposedRate)
  );
}
