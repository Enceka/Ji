import type { EntryWithContext } from '@/db/types';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';
import { formatLocalDateKey } from '@/domain/recording/recordingService';

export interface MonthSummary {
  year: number;
  monthIndex: number; // 0..11
  totalCount: number;
  prevMonthCount: number;
  deltaFromPrev: number;
  avgSeverity: number | null;
  longestClearStreakDays: number;
  dailyMaxSeverity: Record<number, number>;
  dailyCounts: Record<number, number>;
}

export interface PeriodBucket {
  label: string;
  count: number;
  share: number; // 0..1
}

export interface QuarterSummary {
  year: number;
  quarter: 1 | 2 | 3 | 4;
  totalCount: number;
  prevQuarterCount: number;
  deltaPct: number | null;
  avgSeverity: number | null;
  avgHumidityPct: number | null;
  months: Array<{
    month: number; // 1..12
    label: string;
    count: number;
    avgSeverity: number | null;
  }>;
  timeOfDayBuckets: PeriodBucket[];
  peakTimeLabel: string | null;
}

export interface YearHeatmapCell {
  dateKey: string;
  label: string;
  maxSeverity: number;
  count: number;
  humidityPct: number | null;
  temperatureC: number | null;
}

export interface YearSummary {
  year: number;
  totalCount: number;
  activeDaysCount: number;
  avgSeverity: number | null;
  longestClearStreakDays: number;
  peakMonth: { month: number; count: number } | null;
  monthlyCounts: Array<{
    month: number; // 1..12
    count: number;
    avgSeverity: number | null;
  }>;
  heatmapDays: YearHeatmapCell[];
}

export function computeLongestClearStreak(
  recordedDateKeys: Set<string>,
  startDate: Date,
  endDate: Date
): number {
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const end = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  let maxStreak = 0;
  let current = 0;

  while (cursor.getTime() <= end.getTime()) {
    const key = formatLocalDateKey(cursor.getTime());
    if (recordedDateKeys.has(key)) {
      current = 0;
    } else {
      current += 1;
      if (current > maxStreak) maxStreak = current;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return maxStreak;
}

function average(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

export function buildMonthSummary(
  entries: EntryWithContext[],
  year: number,
  monthIndex: number,
  nowMs: number = Date.now()
): MonthSummary {
  const monthStart = new Date(year, monthIndex, 1, 0, 0, 0, 0);
  const monthEnd = new Date(year, monthIndex + 1, 0, 23, 59, 59, 999);
  const prevStart = new Date(year, monthIndex - 1, 1, 0, 0, 0, 0).getTime();
  const prevEnd = new Date(year, monthIndex, 0, 23, 59, 59, 999).getTime();

  const currentList = entries.filter(
    (x) => x.entry.occurredAt >= monthStart.getTime() && x.entry.occurredAt <= monthEnd.getTime()
  );
  const prevList = entries.filter(
    (x) => x.entry.occurredAt >= prevStart && x.entry.occurredAt <= prevEnd
  );

  const dailyMaxSeverity: Record<number, number> = {};
  const dailyCounts: Record<number, number> = {};
  const recordedKeys = new Set<string>();

  for (const item of currentList) {
    const d = new Date(item.entry.occurredAt);
    const day = d.getDate();
    dailyCounts[day] = (dailyCounts[day] ?? 0) + 1;
    dailyMaxSeverity[day] = Math.max(dailyMaxSeverity[day] ?? 0, item.entry.severity);
    recordedKeys.add(formatLocalDateKey(item.entry.occurredAt));
  }

  const now = new Date(nowMs);
  const streakEnd =
    now.getFullYear() === year && now.getMonth() === monthIndex
      ? now
      : monthEnd;

  return {
    year,
    monthIndex,
    totalCount: currentList.length,
    prevMonthCount: prevList.length,
    deltaFromPrev: currentList.length - prevList.length,
    avgSeverity: average(currentList.map((x) => x.entry.severity)),
    longestClearStreakDays: computeLongestClearStreak(recordedKeys, monthStart, streakEnd),
    dailyMaxSeverity,
    dailyCounts,
  };
}

export function buildQuarterSummary(
  entries: EntryWithContext[],
  year: number,
  quarter: 1 | 2 | 3 | 4
): QuarterSummary {
  const startMonth = (quarter - 1) * 3; // 0, 3, 6, 9
  const qStart = new Date(year, startMonth, 1, 0, 0, 0, 0).getTime();
  const qEnd = new Date(year, startMonth + 3, 0, 23, 59, 59, 999).getTime();

  const prevQStart = new Date(year, startMonth - 3, 1, 0, 0, 0, 0).getTime();
  const prevQEnd = new Date(year, startMonth, 0, 23, 59, 59, 999).getTime();

  const qEntries = entries.filter(
    (x) => x.entry.occurredAt >= qStart && x.entry.occurredAt <= qEnd
  );
  const prevEntries = entries.filter(
    (x) => x.entry.occurredAt >= prevQStart && x.entry.occurredAt <= prevQEnd
  );

  const months = [0, 1, 2].map((offset) => {
    const mIdx = startMonth + offset;
    const mStart = new Date(year, mIdx, 1, 0, 0, 0, 0).getTime();
    const mEnd = new Date(year, mIdx + 1, 0, 23, 59, 59, 999).getTime();
    const list = qEntries.filter(
      (x) => x.entry.occurredAt >= mStart && x.entry.occurredAt <= mEnd
    );
    return {
      month: mIdx + 1,
      label: `${mIdx + 1} 月`,
      count: list.length,
      avgSeverity: average(list.map((x) => x.entry.severity)),
    };
  });

  const bucketDefs = [
    { label: '晨起 06-10', match: (h: number) => h >= 6 && h < 10 },
    { label: '午间 10-16', match: (h: number) => h >= 10 && h < 16 },
    { label: '傍晚 16-22', match: (h: number) => h >= 16 && h < 22 },
    { label: '深夜 22-06', match: (h: number) => h >= 22 || h < 6 },
  ];

  const total = qEntries.length;
  const timeOfDayBuckets: PeriodBucket[] = bucketDefs.map((def) => {
    const count = qEntries.filter((x) => def.match(new Date(x.entry.occurredAt).getHours())).length;
    return {
      label: def.label,
      count,
      share: total > 0 ? Math.round((count / total) * 100) / 100 : 0,
    };
  });

  const sortedPeak = [...timeOfDayBuckets].sort((a, b) => b.count - a.count)[0];
  const humidities: number[] = [];
  for (const item of qEntries) {
    const merged = mergeContextSnapshots(item.contexts);
    if (merged?.humidityPct != null) humidities.push(merged.humidityPct);
  }

  const deltaPct =
    prevEntries.length > 0
      ? Math.round(((total - prevEntries.length) / prevEntries.length) * 100)
      : null;

  return {
    year,
    quarter,
    totalCount: total,
    prevQuarterCount: prevEntries.length,
    deltaPct,
    avgSeverity: average(qEntries.map((x) => x.entry.severity)),
    avgHumidityPct: average(humidities),
    months,
    timeOfDayBuckets,
    peakTimeLabel: sortedPeak && sortedPeak.count > 0 ? sortedPeak.label.split(' ')[0] : null,
  };
}

export function buildYearSummary(
  entries: EntryWithContext[],
  year: number,
  nowMs: number = Date.now()
): YearSummary {
  const yearStart = new Date(year, 0, 1, 0, 0, 0, 0);
  const yearEnd = new Date(year, 11, 31, 23, 59, 59, 999);

  const yearEntries = entries.filter(
    (x) => x.entry.occurredAt >= yearStart.getTime() && x.entry.occurredAt <= yearEnd.getTime()
  );

  const byDate = new Map<string, EntryWithContext[]>();
  const byMonth: EntryWithContext[][] = Array.from({ length: 12 }, () => []);

  for (const item of yearEntries) {
    const key = formatLocalDateKey(item.entry.occurredAt);
    const list = byDate.get(key) ?? [];
    list.push(item);
    byDate.set(key, list);

    const m = new Date(item.entry.occurredAt).getMonth();
    byMonth[m].push(item);
  }

  const monthlyCounts = byMonth.map((list, idx) => ({
    month: idx + 1,
    count: list.length,
    avgSeverity: average(list.map((x) => x.entry.severity)),
  }));

  const sortedMonths = [...monthlyCounts].sort((a, b) => b.count - a.count);
  const peakMonth =
    sortedMonths[0] && sortedMonths[0].count > 0
      ? { month: sortedMonths[0].month, count: sortedMonths[0].count }
      : null;

  const heatmapDays: YearHeatmapCell[] = [];
  const cursor = new Date(year, 0, 1);
  while (cursor.getFullYear() === year) {
    const key = formatLocalDateKey(cursor.getTime());
    const list = byDate.get(key) ?? [];
    const maxSeverity = list.reduce((m, x) => Math.max(m, x.entry.severity), 0);
    const firstCtx = list.length > 0 ? mergeContextSnapshots(list[0].contexts) : null;
    heatmapDays.push({
      dateKey: key,
      label: `${cursor.getMonth() + 1}月${cursor.getDate()}日`,
      maxSeverity,
      count: list.length,
      humidityPct: firstCtx?.humidityPct ?? null,
      temperatureC: firstCtx?.temperatureC ?? null,
    });
    cursor.setDate(cursor.getDate() + 1);
  }

  const now = new Date(nowMs);
  const streakEnd = now.getFullYear() === year ? now : yearEnd;

  return {
    year,
    totalCount: yearEntries.length,
    activeDaysCount: byDate.size,
    avgSeverity: average(yearEntries.map((x) => x.entry.severity)),
    longestClearStreakDays: computeLongestClearStreak(new Set(byDate.keys()), yearStart, streakEnd),
    peakMonth,
    monthlyCounts,
    heatmapDays,
  };
}
