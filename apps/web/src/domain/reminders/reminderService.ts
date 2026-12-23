import type { JiStore, ReminderRule, ReminderStrategy } from '@/db/types';
import { uuidv7 } from '@/db/uuidv7';
import { formatLocalDateKey } from '@/domain/recording/recordingService';

export interface ScheduledReminderTrigger {
  fireAtMs: number;
  targetDateKey: string;
  title: string;
  body: string;
}

export interface NotificationScheduler {
  replaceSchedule(triggers: ScheduledReminderTrigger[]): Promise<void>;
}

export interface ReminderDecisionInput {
  enabled: boolean;
  strategy: ReminderStrategy;
  triggerTimeHhmm: string;
  targetDayHasEntries: boolean;
  targetDayDismissed: boolean;
  nowMs: number;
}

export interface ReminderDecision {
  action: 'notify' | 'skip';
  reason: 'disabled' | 'already_recorded' | 'dismissed' | 'before_trigger_time' | 'due';
}

export function parseHhmm(hhmm: string): { hour: number; minute: number } {
  const match = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return { hour: 9, minute: 0 };
  const hour = Math.min(23, Math.max(0, Number(match[1])));
  const minute = Math.min(59, Math.max(0, Number(match[2])));
  return { hour, minute };
}

/**
 * 纯函数判定此刻是否应当触发补记提醒：
 * - 规则关闭 / 目标日已有记录 / 目标日已点「无事」 / 未到设定时刻 -> skip
 * - 目标日空白且已过设定时刻 -> notify
 */
export function evaluateReminderDecision(input: ReminderDecisionInput): ReminderDecision {
  if (!input.enabled) {
    return { action: 'skip', reason: 'disabled' };
  }
  if (input.targetDayHasEntries) {
    return { action: 'skip', reason: 'already_recorded' };
  }
  if (input.targetDayDismissed) {
    return { action: 'skip', reason: 'dismissed' };
  }

  const { hour, minute } = parseHhmm(input.triggerTimeHhmm);
  const now = new Date(input.nowMs);
  const triggerTodayMs = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    hour,
    minute,
    0,
    0
  ).getTime();

  if (input.nowMs < triggerTodayMs) {
    return { action: 'skip', reason: 'before_trigger_time' };
  }
  return { action: 'notify', reason: 'due' };
}

/**
 * 生成未来 N 天（默认 7 天）的温和本地通知触发队列，
 * 自动跳过目标日已记录或已点「无事」的日期。
 */
export function computeUpcomingTriggers(params: {
  rule: ReminderRule;
  topicName: string;
  recordedDateKeys: Set<string>;
  dismissedDateKeys: Set<string>;
  nowMs?: number;
  daysAhead?: number;
}): ScheduledReminderTrigger[] {
  const { rule, topicName, recordedDateKeys, dismissedDateKeys } = params;
  if (!rule.enabled) return [];

  const nowMs = params.nowMs ?? Date.now();
  const daysAhead = params.daysAhead ?? 7;
  const { hour, minute } = parseHhmm(rule.triggerTimeHhmm);
  const now = new Date(nowMs);
  const triggers: ScheduledReminderTrigger[] = [];

  for (let offset = 0; offset < daysAhead; offset += 1) {
    const fireDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + offset,
      hour,
      minute,
      0,
      0
    );
    const fireAtMs = fireDate.getTime();
    if (fireAtMs <= nowMs) continue;

    // next_day_morning 检查前一天，same_day_evening 检查当天
    const targetDate =
      rule.strategy === 'next_day_morning'
        ? new Date(fireDate.getFullYear(), fireDate.getMonth(), fireDate.getDate() - 1)
        : fireDate;
    const targetDateKey = formatLocalDateKey(targetDate.getTime());

    if (recordedDateKeys.has(targetDateKey) || dismissedDateKeys.has(targetDateKey)) {
      continue;
    }

    triggers.push({
      fireAtMs,
      targetDateKey,
      title: rule.strategy === 'next_day_morning' ? `昨日未记「${topicName}」` : `今日回顾「${topicName}」`,
      body:
        rule.strategy === 'next_day_morning'
          ? '如有发生可顺手补记，会自动附带昨日天气'
          : '今天有需要记一笔的情况吗？',
    });
  }

  return triggers;
}

export class ReminderService {
  constructor(
    private readonly store: JiStore,
    private readonly scheduler: NotificationScheduler
  ) {}

  async getOrCreateRule(topicId: string, nowMs: number = Date.now()): Promise<ReminderRule> {
    const rules = await this.store.listReminderRules();
    const existing = rules.find((r) => r.topicId === topicId);
    if (existing) return existing;

    const deviceId = await this.store.getDeviceId();
    const created: ReminderRule = {
      id: uuidv7(nowMs),
      topicId,
      enabled: true,
      strategy: 'next_day_morning',
      triggerTimeHhmm: '09:00',
      lookbackHours: 24,
      updatedAt: nowMs,
      deletedAt: null,
      deviceId,
      syncVersion: 1,
    };
    await this.store.upsertReminderRule(created);
    return created;
  }

  async updateRule(
    topicId: string,
    patch: Partial<Pick<ReminderRule, 'enabled' | 'strategy' | 'triggerTimeHhmm'>>,
    nowMs: number = Date.now()
  ): Promise<ReminderRule> {
    const existing = await this.getOrCreateRule(topicId, nowMs);
    const deviceId = await this.store.getDeviceId();
    const updated: ReminderRule = {
      ...existing,
      enabled: patch.enabled ?? existing.enabled,
      strategy: patch.strategy ?? existing.strategy,
      triggerTimeHhmm: patch.triggerTimeHhmm ?? existing.triggerTimeHhmm,
      updatedAt: nowMs,
      deviceId,
      syncVersion: existing.syncVersion + 1,
    };
    await this.store.upsertReminderRule(updated);
    await this.syncSchedule(topicId, nowMs);
    return updated;
  }

  async syncSchedule(topicId: string, nowMs: number = Date.now()): Promise<ScheduledReminderTrigger[]> {
    const topic = await this.store.getTopicById(topicId);
    if (!topic) {
      await this.scheduler.replaceSchedule([]);
      return [];
    }

    const rule = await this.getOrCreateRule(topicId, nowMs);
    if (!rule.enabled) {
      await this.scheduler.replaceSchedule([]);
      return [];
    }

    // 拉取最近 10 天内的记录与已忽略日期
    const startMs = nowMs - 10 * 24 * 60 * 60 * 1000;
    const entries = await this.store.listEntries({ topicId, startMs });
    const recordedDateKeys = new Set(entries.map((e) => formatLocalDateKey(e.occurredAt)));

    const dismissedDateKeys = new Set<string>();
    for (let offset = -2; offset <= 7; offset += 1) {
      const key = formatLocalDateKey(nowMs + offset * 24 * 60 * 60 * 1000);
      const val = await this.store.getMeta(`backfill_dismissed:${topicId}:${key}`);
      if (val === '1') dismissedDateKeys.add(key);
    }

    const triggers = computeUpcomingTriggers({
      rule,
      topicName: topic.name,
      recordedDateKeys,
      dismissedDateKeys,
      nowMs,
      daysAhead: 7,
    });

    await this.scheduler.replaceSchedule(triggers);
    return triggers;
  }
}
