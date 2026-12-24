import type { DailyWeatherBaseline, EntryWithContext, ReportPeriodType } from '@/db/types';
import { buildYearSummary } from '@/domain/analytics/aggregators';
import { analyzeLocalCorrelations, MIN_SAMPLE_FOR_INSIGHTS } from '@/domain/analytics/correlations';
import type { CrossTopicLink } from '@/domain/analytics/crossTopic';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';
import { formatLocalDateKey } from '@/domain/recording/recordingService';

export interface AnalysisDigest {
  topic: string;
  periodType: ReportPeriodType;
  periodKey: string;
  quantified: boolean;
  recommendedMinSamples: number;
  isSufficientSample: boolean;
  includeNotes: boolean;
  cities: string[];
  totalEntries: number;
  notedEntriesCount: number;
  avgSeverity: number | null;
  backfillCount: number;
  longestClearDays: number | null;
  peakMonths: Array<{ month: number; count: number }>;
  timeOfDayShare: {
    morning: number;
    midday: number;
    evening: number;
    night: number;
  };
  environmentFactors: Array<{
    factor: string;
    share: number;
    matched: number;
    eligible: number;
    avgSeverity: number | null;
  }>;
  riskLifts?: Array<{
    factor: string;
    relativeRisk: number | null;
    exposedRate: number;
    controlRate: number;
  }>;
  crossTopicLinks?: Array<{
    source: string;
    lag: string;
    relativeRisk: number | null;
    exposedRate: number;
    controlRate: number;
  }>;
  topTags: Array<{ tag: string; count: number; share: number }>;
  notableSamples: Array<{
    date: string;
    severity: number | null;
    tags: string[];
    note: string;
    weather: string | null;
  }>;
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}

/**
 * 构造脱敏、Token 友好的紧凑统计摘要：
 * - 强制剥离精确经纬度（latitude / longitude），仅保留城市名称与气象标量；
 * - 当 includeNotes = true（默认）时，优先收录近期带备注的记录，便于 AI 从自由文本备注（如睡姿、饮食、诱因细节）中发现隐性关联；
 * - 即使输入 1,000+ 条记录，序列化后的 JSON 长度也稳定控制在紧凑范围内。
 */
export function buildAnalysisDigest(params: {
  topicName: string;
  periodType: ReportPeriodType;
  periodKey: string;
  entries: EntryWithContext[];
  baselines?: DailyWeatherBaseline[];
  crossTopicLinks?: CrossTopicLink[];
  includeNotes?: boolean;
  quantified?: boolean;
  nowMs?: number;
}): AnalysisDigest {
  const {
    topicName,
    periodType,
    periodKey,
    entries,
    baselines = [],
    crossTopicLinks = [],
    includeNotes = true,
  } = params;
  const inferredQuantified =
    params.quantified ??
    (entries[0]?.topic ? entries[0].topic.severityScale > 1 : true);
  const correlations = analyzeLocalCorrelations(entries, baselines);

  const citySet = new Set<string>();
  let backfillCount = 0;
  let sevSum = 0;
  let morning = 0;
  let midday = 0;
  let evening = 0;
  let night = 0;
  let notedEntriesCount = 0;

  for (const item of entries) {
    if (item.entry.isBackfill) backfillCount += 1;
    if (item.entry.note.trim().length > 0) notedEntriesCount += 1;
    sevSum += item.entry.severity;

    const h = new Date(item.entry.occurredAt).getHours();
    if (h >= 6 && h < 10) morning += 1;
    else if (h >= 10 && h < 16) midday += 1;
    else if (h >= 16 && h < 22) evening += 1;
    else night += 1;

    const ctx = mergeContextSnapshots(item.contexts);
    if (ctx?.locationLabel) citySet.add(ctx.locationLabel);
  }

  const total = entries.length;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) / 100 : 0);

  let longestClearDays: number | null = null;
  let peakMonths: Array<{ month: number; count: number }> = [];

  if (periodType === 'year') {
    const yearNum = Number(periodKey.slice(0, 4)) || new Date(params.nowMs ?? Date.now()).getFullYear();
    const ySummary = buildYearSummary(entries, yearNum, params.nowMs);
    longestClearDays = ySummary.longestClearStreakDays;
    peakMonths = [...ySummary.monthlyCounts]
      .filter((m) => m.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map((m) => ({ month: m.month, count: m.count }));
  }

  // 优先收录有备注的记录（最多 12 条，每条最多 48 字）：
  // 当有备注记录超过 12 条时，按时间正序做均匀分层抽样（覆盖最早到最新各季节/阶段），避免只看到最近几天；
  // 若不足 6 条，再补充高严重度样本至 6 条。
  let notedPool: EntryWithContext[] = [];
  if (includeNotes) {
    const notedAsc = [...entries]
      .filter((x) => x.entry.note.trim().length > 0)
      .sort((a, b) => a.entry.occurredAt - b.entry.occurredAt);
    if (notedAsc.length <= 12) {
      notedPool = notedAsc;
    } else {
      const limit = 12;
      for (let i = 0; i < limit; i += 1) {
        const idx = Math.round((i * (notedAsc.length - 1)) / (limit - 1));
        notedPool.push(notedAsc[idx]);
      }
    }
  }

  const chosenIds = new Set(notedPool.map((x) => x.entry.id));
  const fallbackPool =
    notedPool.length >= 6
      ? []
      : [...entries]
          .filter((x) => !chosenIds.has(x.entry.id))
          .sort((a, b) => b.entry.severity - a.entry.severity || b.entry.occurredAt - a.entry.occurredAt)
          .slice(0, 6 - notedPool.length);

  const notableSamples = [...notedPool, ...fallbackPool].map((item) => {
    const ctx = mergeContextSnapshots(item.contexts);
    const weatherParts: string[] = [];
    if (ctx?.temperatureC != null) weatherParts.push(`${Math.round(ctx.temperatureC)}°C`);
    if (ctx?.humidityPct != null) weatherParts.push(`湿${Math.round(ctx.humidityPct)}%`);
    if (ctx?.tempDelta24hC != null) weatherParts.push(`差${Math.round(ctx.tempDelta24hC)}°C`);
    if (ctx?.pm25 != null) weatherParts.push(`PM${Math.round(ctx.pm25)}`);
    if (ctx?.pressureDelta24hHpa != null && Math.abs(ctx.pressureDelta24hHpa) >= 4) {
      weatherParts.push(
        `压${ctx.pressureDelta24hHpa > 0 ? '+' : ''}${Math.round(ctx.pressureDelta24hHpa)}`
      );
    }
    if (ctx?.allergyCategory) weatherParts.push(`过敏:${ctx.allergyCategory}`);
    if (ctx?.dust != null && ctx.dust >= 50) weatherParts.push(`沙${Math.round(ctx.dust)}`);
    if (ctx?.sleepHours != null) weatherParts.push(`睡${ctx.sleepHours.toFixed(1)}h`);
    if (ctx?.restingHr != null) weatherParts.push(`心率${Math.round(ctx.restingHr)}`);
    if (ctx?.steps != null) weatherParts.push(`步${Math.round(ctx.steps)}`);

    return {
      date: formatLocalDateKey(item.entry.occurredAt),
      severity: inferredQuantified ? item.entry.severity : null,
      tags: item.entry.tags.slice(0, 3),
      note: includeNotes ? truncateText(item.entry.note.trim(), 48) : '',
      weather: weatherParts.length > 0 ? weatherParts.join(' ') : null,
    };
  });

  const digest: AnalysisDigest = {
    topic: topicName,
    periodType,
    periodKey,
    quantified: inferredQuantified,
    recommendedMinSamples: MIN_SAMPLE_FOR_INSIGHTS,
    isSufficientSample: total >= MIN_SAMPLE_FOR_INSIGHTS,
    includeNotes,
    cities: [...citySet].slice(0, 3),
    totalEntries: total,
    notedEntriesCount,
    avgSeverity:
      inferredQuantified && total > 0 ? Math.round((sevSum / total) * 100) / 100 : null,
    backfillCount,
    longestClearDays,
    peakMonths,
    timeOfDayShare: {
      morning: pct(morning),
      midday: pct(midday),
      evening: pct(evening),
      night: pct(night),
    },
    environmentFactors: correlations.factors
      .filter((f) => f.eligibleCount > 0)
      .map((f) => ({
        factor: f.label,
        share: f.share,
        matched: f.matchedCount,
        eligible: f.eligibleCount,
        avgSeverity: inferredQuantified ? f.avgSeverity : null,
      })),
    topTags: correlations.topTags.slice(0, 5),
    notableSamples,
  };

  if (correlations.riskLifts.length > 0) {
    digest.riskLifts = correlations.riskLifts.slice(0, 4).map((r) => ({
      factor: r.label,
      relativeRisk: r.relativeRisk,
      exposedRate: r.exposedRate,
      controlRate: r.controlRate,
    }));
  }

  if (crossTopicLinks.length > 0) {
    digest.crossTopicLinks = crossTopicLinks.slice(0, 3).map((l) => ({
      source: l.sourceTopicName,
      lag: l.lagLabel,
      relativeRisk: l.relativeRisk,
      exposedRate: l.exposedRate,
      controlRate: l.controlRate,
    }));
  }

  return digest;
}

export type ComparisonMode = 'none' | 'mom' | 'yoy';

export interface PeriodWindow {
  periodKey: string;
  startMs: number;
  endMs: number;
}

export function resolvePeriodWindows(
  periodType: ReportPeriodType,
  mode: ComparisonMode,
  now: Date = new Date()
): { current: PeriodWindow; previous: PeriodWindow | null; compareLabel: string | null } {
  const y = now.getFullYear();
  const m = now.getMonth(); // 0..11
  const q = Math.floor(m / 3) + 1;

  let current: PeriodWindow;
  if (periodType === 'month') {
    current = {
      periodKey: `${y}-${String(m + 1).padStart(2, '0')}`,
      startMs: new Date(y, m, 1).getTime(),
      endMs: new Date(y, m + 1, 0, 23, 59, 59, 999).getTime(),
    };
  } else if (periodType === 'quarter') {
    current = {
      periodKey: `${y}-Q${q}`,
      startMs: new Date(y, (q - 1) * 3, 1).getTime(),
      endMs: new Date(y, q * 3, 0, 23, 59, 59, 999).getTime(),
    };
  } else {
    current = {
      periodKey: String(y),
      startMs: new Date(y, 0, 1).getTime(),
      endMs: new Date(y, 11, 31, 23, 59, 59, 999).getTime(),
    };
  }

  if (mode === 'none') {
    return { current, previous: null, compareLabel: null };
  }

  if (periodType === 'month') {
    if (mode === 'mom') {
      const prevDate = new Date(y, m - 1, 1);
      const py = prevDate.getFullYear();
      const pm = prevDate.getMonth();
      const prevKey = `${py}-${String(pm + 1).padStart(2, '0')}`;
      return {
        current,
        previous: {
          periodKey: prevKey,
          startMs: new Date(py, pm, 1).getTime(),
          endMs: new Date(py, pm + 1, 0, 23, 59, 59, 999).getTime(),
        },
        compareLabel: `环比（${current.periodKey} vs ${prevKey}）`,
      };
    }
    const prevKey = `${y - 1}-${String(m + 1).padStart(2, '0')}`;
    return {
      current,
      previous: {
        periodKey: prevKey,
        startMs: new Date(y - 1, m, 1).getTime(),
        endMs: new Date(y - 1, m + 1, 0, 23, 59, 59, 999).getTime(),
      },
      compareLabel: `同比（${current.periodKey} vs ${prevKey}）`,
    };
  }

  if (periodType === 'quarter') {
    if (mode === 'mom') {
      const py = q === 1 ? y - 1 : y;
      const pq = q === 1 ? 4 : q - 1;
      const prevKey = `${py}-Q${pq}`;
      return {
        current,
        previous: {
          periodKey: prevKey,
          startMs: new Date(py, (pq - 1) * 3, 1).getTime(),
          endMs: new Date(py, pq * 3, 0, 23, 59, 59, 999).getTime(),
        },
        compareLabel: `环比（${current.periodKey} vs ${prevKey}）`,
      };
    }
    const prevKey = `${y - 1}-Q${q}`;
    return {
      current,
      previous: {
        periodKey: prevKey,
        startMs: new Date(y - 1, (q - 1) * 3, 1).getTime(),
        endMs: new Date(y - 1, q * 3, 0, 23, 59, 59, 999).getTime(),
      },
      compareLabel: `同比（${current.periodKey} vs ${prevKey}）`,
    };
  }

  const prevKey = String(y - 1);
  return {
    current,
    previous: {
      periodKey: prevKey,
      startMs: new Date(y - 1, 0, 1).getTime(),
      endMs: new Date(y - 1, 11, 31, 23, 59, 59, 999).getTime(),
    },
    compareLabel: `同比（${current.periodKey} vs ${prevKey}）`,
  };
}

export interface PeriodComparisonDigest {
  mode: 'period_comparison';
  topic: string;
  periodType: ReportPeriodType;
  comparisonLabel: string;
  current: AnalysisDigest;
  previous: AnalysisDigest;
  delta: {
    entriesDiff: number;
    entriesPct: number | null;
    avgSeverityDiff: number | null;
  };
  factorChanges: Array<{
    factor: string;
    currentShare: number;
    previousShare: number;
    diffPctPoints: number;
  }>;
}

export function buildComparisonDigest(params: {
  topicName: string;
  periodType: ReportPeriodType;
  comparisonLabel: string;
  currentPeriodKey: string;
  currentEntries: EntryWithContext[];
  previousPeriodKey: string;
  previousEntries: EntryWithContext[];
  baselines?: DailyWeatherBaseline[];
  crossTopicLinks?: CrossTopicLink[];
  includeNotes?: boolean;
  quantified?: boolean;
  nowMs?: number;
}): PeriodComparisonDigest {
  const current = buildAnalysisDigest({
    topicName: params.topicName,
    periodType: params.periodType,
    periodKey: params.currentPeriodKey,
    entries: params.currentEntries,
    baselines: params.baselines,
    crossTopicLinks: params.crossTopicLinks,
    includeNotes: params.includeNotes,
    quantified: params.quantified,
    nowMs: params.nowMs,
  });
  const previous = buildAnalysisDigest({
    topicName: params.topicName,
    periodType: params.periodType,
    periodKey: params.previousPeriodKey,
    entries: params.previousEntries,
    baselines: params.baselines,
    includeNotes: params.includeNotes,
    quantified: params.quantified,
    nowMs: params.nowMs,
  });

  const entriesDiff = current.totalEntries - previous.totalEntries;
  const entriesPct =
    previous.totalEntries > 0
      ? Math.round((entriesDiff / previous.totalEntries) * 100)
      : null;
  const avgSeverityDiff =
    current.avgSeverity != null && previous.avgSeverity != null
      ? Math.round((current.avgSeverity - previous.avgSeverity) * 100) / 100
      : null;

  const prevFactorMap = new Map(previous.environmentFactors.map((f) => [f.factor, f.share]));
  const factorChanges = current.environmentFactors
    .filter((f) => prevFactorMap.has(f.factor))
    .map((f) => {
      const prevShare = prevFactorMap.get(f.factor) ?? 0;
      return {
        factor: f.factor,
        currentShare: f.share,
        previousShare: prevShare,
        diffPctPoints: Math.round((f.share - prevShare) * 100),
      };
    })
    .sort((a, b) => Math.abs(b.diffPctPoints) - Math.abs(a.diffPctPoints))
    .slice(0, 5);

  return {
    mode: 'period_comparison',
    topic: params.topicName,
    periodType: params.periodType,
    comparisonLabel: params.comparisonLabel,
    current,
    previous,
    delta: {
      entriesDiff,
      entriesPct,
      avgSeverityDiff,
    },
    factorChanges,
  };
}
