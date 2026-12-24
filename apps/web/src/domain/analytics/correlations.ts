import type { DailyWeatherBaseline, EntryWithContext } from '@/db/types';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';
import { formatLocalDateKey } from '@/domain/recording/recordingService';

export const MIN_SAMPLE_FOR_INSIGHTS = 15;
export const MIN_BASELINE_DAYS_FOR_LIFT = 14;

export interface EnvironmentFactorStat {
  key: string;
  label: string;
  matchedCount: number;
  eligibleCount: number;
  share: number; // 0..1
  avgSeverity: number | null;
  highlight: boolean;
}

export interface RiskLiftStat {
  key: string;
  label: string;
  exposedDays: number;
  exposedEventDays: number;
  exposedRate: number; // 0..1
  controlDays: number;
  controlEventDays: number;
  controlRate: number; // 0..1
  relativeRisk: number | null; // exposedRate / controlRate
  highlight: boolean;
}

export interface TagFrequencyStat {
  tag: string;
  count: number;
  share: number; // 0..1
}

export interface LocalCorrelationReport {
  sampleCount: number;
  weatherCoveredCount: number;
  baselineDaysCount: number;
  isSufficientSample: boolean;
  factors: EnvironmentFactorStat[];
  riskLifts: RiskLiftStat[];
  topTags: TagFrequencyStat[];
}

function avgSeverity(items: EntryWithContext[]): number | null {
  if (items.length === 0) return null;
  return Math.round((items.reduce((s, x) => s + x.entry.severity, 0) / items.length) * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function computeRiskLifts(
  entries: EntryWithContext[],
  baselines: DailyWeatherBaseline[]
): RiskLiftStat[] {
  if (baselines.length < MIN_BASELINE_DAYS_FOR_LIFT || entries.length === 0) {
    return [];
  }

  const eventDates = new Set(entries.map((x) => formatLocalDateKey(x.entry.occurredAt)));

  const definitions: Array<{
    key: string;
    label: string;
    hasMetric: (b: DailyWeatherBaseline) => boolean;
    isExposed: (b: DailyWeatherBaseline) => boolean;
  }> = [
    {
      key: 'humidity_lt_35',
      label: '湿度 < 35%',
      hasMetric: (b) => b.humidityMeanPct != null,
      isExposed: (b) => (b.humidityMeanPct ?? 100) < 35,
    },
    {
      key: 'temp_delta_gt_10',
      label: '日温差 > 10°C',
      hasMetric: (b) => b.tempDeltaC != null,
      isExposed: (b) => (b.tempDeltaC ?? 0) > 10,
    },
    {
      key: 'pm25_gt_75',
      label: 'PM2.5 > 75',
      hasMetric: (b) => b.pm25Mean != null,
      isExposed: (b) => (b.pm25Mean ?? 0) > 75,
    },
    {
      key: 'temp_min_lt_5',
      label: '最低温 < 5°C',
      hasMetric: (b) => b.tempMinC != null,
      isExposed: (b) => (b.tempMinC ?? 99) < 5,
    },
  ];

  const lifts: RiskLiftStat[] = [];

  for (const def of definitions) {
    const eligible = baselines.filter(def.hasMetric);
    if (eligible.length < MIN_BASELINE_DAYS_FOR_LIFT) continue;

    let exposedDays = 0;
    let exposedEventDays = 0;
    let controlDays = 0;
    let controlEventDays = 0;

    for (const day of eligible) {
      const happened = eventDates.has(day.dateKey);
      if (def.isExposed(day)) {
        exposedDays += 1;
        if (happened) exposedEventDays += 1;
      } else {
        controlDays += 1;
        if (happened) controlEventDays += 1;
      }
    }

    if (exposedDays < 3 || controlDays < 3) continue;

    const exposedRate = exposedEventDays / exposedDays;
    const controlRate = controlEventDays / controlDays;
    const relativeRisk = controlRate > 0 ? round2(exposedRate / controlRate) : null;

    lifts.push({
      key: def.key,
      label: def.label,
      exposedDays,
      exposedEventDays,
      exposedRate: round2(exposedRate),
      controlDays,
      controlEventDays,
      controlRate: round2(controlRate),
      relativeRisk,
      highlight: relativeRisk != null && relativeRisk >= 1.5 && exposedEventDays >= 3,
    });
  }

  return lifts.sort((a, b) => (b.relativeRisk ?? 0) - (a.relativeRisk ?? 0));
}

/**
 * 本地确定性环境关联分析（纯离线、零费用、可复现）：
 * - 无基线时输出发作日环境占比；
 * - 提供每日环境基线对照组（baselines）时，额外输出精确的相对风险倍数（Lift）。
 */
export function analyzeLocalCorrelations(
  entries: EntryWithContext[],
  baselines: DailyWeatherBaseline[] = []
): LocalCorrelationReport {
  const enriched = entries.map((item) => ({
    item,
    ctx: mergeContextSnapshots(item.contexts),
  }));

  const withHumidity = enriched.filter((x) => x.ctx?.humidityPct != null);
  const withDelta = enriched.filter((x) => x.ctx?.tempDelta24hC != null);
  const withPm25 = enriched.filter((x) => x.ctx?.pm25 != null);
  const withTemp = enriched.filter((x) => x.ctx?.temperatureC != null);
  const withPressureDelta = enriched.filter((x) => x.ctx?.pressureDelta24hHpa != null);
  const withPm10 = enriched.filter((x) => x.ctx?.pm10 != null);
  const withAllergy = enriched.filter((x) => x.ctx?.allergyLevel != null);
  const withSleep = enriched.filter((x) => x.ctx?.sleepHours != null);

  const weatherCoveredCount = enriched.filter(
    (x) =>
      x.ctx != null &&
      (x.ctx.humidityPct != null ||
        x.ctx.temperatureC != null ||
        x.ctx.tempDelta24hC != null ||
        x.ctx.pm25 != null)
  ).length;

  const makeFactor = (
    key: string,
    label: string,
    pool: typeof enriched,
    predicate: (row: (typeof enriched)[number]) => boolean
  ): EnvironmentFactorStat => {
    const matched = pool.filter(predicate);
    const share = pool.length > 0 ? round2(matched.length / pool.length) : 0;
    return {
      key,
      label,
      matchedCount: matched.length,
      eligibleCount: pool.length,
      share,
      avgSeverity: avgSeverity(matched.map((m) => m.item)),
      highlight: share >= 0.45 && matched.length >= 3,
    };
  };

  const factors: EnvironmentFactorStat[] = [
    makeFactor('humidity_lt_35', '湿度 < 35%', withHumidity, (x) => (x.ctx!.humidityPct ?? 100) < 35),
    makeFactor('temp_delta_gt_10', '温差 > 10°C', withDelta, (x) => (x.ctx!.tempDelta24hC ?? 0) > 10),
    makeFactor('pm25_gt_75', 'PM2.5 > 75', withPm25, (x) => (x.ctx!.pm25 ?? 0) > 75),
    makeFactor('temp_lt_5', '气温 < 5°C', withTemp, (x) => (x.ctx!.temperatureC ?? 99) < 5),
    makeFactor('humidity_gt_60', '湿度 > 60%', withHumidity, (x) => (x.ctx!.humidityPct ?? 0) > 60),
    ...(withPressureDelta.length > 0
      ? [
          makeFactor(
            'pressure_drop_5',
            '气压骤降 > 5hPa',
            withPressureDelta,
            (x) => (x.ctx!.pressureDelta24hHpa ?? 0) <= -5
          ),
        ]
      : []),
    ...(withPm10.length > 0
      ? [makeFactor('pm10_gt_100', 'PM10 > 100', withPm10, (x) => (x.ctx!.pm10 ?? 0) > 100)]
      : []),
    ...(withAllergy.length > 0
      ? [
          makeFactor(
            'allergy_high',
            '过敏易发 ≥ 3 级',
            withAllergy,
            (x) => (x.ctx!.allergyLevel ?? 0) >= 3
          ),
        ]
      : []),
    ...(withSleep.length > 0
      ? [
          makeFactor(
            'sleep_lt_6',
            '睡眠不足 < 6h',
            withSleep,
            (x) => (x.ctx!.sleepHours ?? 24) < 6
          ),
        ]
      : []),
  ];

  const tagCounts = new Map<string, number>();
  for (const item of entries) {
    for (const tag of item.entry.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  const total = entries.length;
  const topTags: TagFrequencyStat[] = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([tag, count]) => ({
      tag,
      count,
      share: total > 0 ? round2(count / total) : 0,
    }));

  return {
    sampleCount: entries.length,
    weatherCoveredCount,
    baselineDaysCount: baselines.length,
    isSufficientSample: entries.length >= MIN_SAMPLE_FOR_INSIGHTS,
    factors,
    riskLifts: computeRiskLifts(entries, baselines),
    topTags,
  };
}
