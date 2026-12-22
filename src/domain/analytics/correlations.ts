import type { EntryWithContext } from '@/db/types';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';

export const MIN_SAMPLE_FOR_INSIGHTS = 15;

export interface EnvironmentFactorStat {
  key: string;
  label: string;
  matchedCount: number;
  eligibleCount: number;
  share: number; // 0..1
  avgSeverity: number | null;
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
  isSufficientSample: boolean;
  factors: EnvironmentFactorStat[];
  topTags: TagFrequencyStat[];
}

function avgSeverity(items: EntryWithContext[]): number | null {
  if (items.length === 0) return null;
  return Math.round((items.reduce((s, x) => s + x.entry.severity, 0) / items.length) * 10) / 10;
}

/**
 * 本地确定性环境关联分析（纯离线、零费用、可复现）
 */
export function analyzeLocalCorrelations(entries: EntryWithContext[]): LocalCorrelationReport {
  const enriched = entries.map((item) => ({
    item,
    ctx: mergeContextSnapshots(item.contexts),
  }));

  const withHumidity = enriched.filter((x) => x.ctx?.humidityPct != null);
  const withDelta = enriched.filter((x) => x.ctx?.tempDelta24hC != null);
  const withPm25 = enriched.filter((x) => x.ctx?.pm25 != null);
  const withTemp = enriched.filter((x) => x.ctx?.temperatureC != null);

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
    const share = pool.length > 0 ? Math.round((matched.length / pool.length) * 100) / 100 : 0;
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
  ];

  // 标签共现统计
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
      share: total > 0 ? Math.round((count / total) * 100) / 100 : 0,
    }));

  return {
    sampleCount: entries.length,
    weatherCoveredCount,
    isSufficientSample: entries.length >= MIN_SAMPLE_FOR_INSIGHTS,
    factors,
    topTags,
  };
}
