import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EntryDetailModal } from '@/components/EntryDetailModal';
import { PageContainer } from '@/components/PageContainer';
import { QuickRecordModal } from '@/components/QuickRecordModal';
import type { EntryWithContext } from '@/db/types';
import {
  buildMonthSummary,
  buildQuarterSummary,
  buildYearSummary,
  type YearHeatmapCell,
} from '@/domain/analytics/aggregators';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';
import { formatLocalDateKey } from '@/domain/recording/recordingService';
import { useAppData } from '@/state/AppContext';
import { useTheme } from '@/theme/ThemeContext';
import { RADII, SEVERITY_LABELS } from '@/theme/tokens';

type PeriodTab = 'month' | 'quarter' | 'year';

export default function ReviewScreen() {
  const { palette } = useTheme();
  const {
    topics,
    allEntries,
    defaultCityKey,
    recordEvent,
    updateEntry,
    retryEnrichment,
    deleteEntry,
  } = useAppData();

  const now = useMemo(() => new Date(), []);
  const [period, setPeriod] = useState<PeriodTab>('month');
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);

  const [cursorYear, setCursorYear] = useState<number>(now.getFullYear());
  const [cursorMonth, setCursorMonth] = useState<number>(now.getMonth());
  const [cursorQuarter, setCursorQuarter] = useState<1 | 2 | 3 | 4>(
    (Math.floor(now.getMonth() / 3) + 1) as 1 | 2 | 3 | 4
  );

  const [selectedDay, setSelectedDay] = useState<number>(now.getDate());
  const [selectedYearCell, setSelectedYearCell] = useState<YearHeatmapCell | null>(null);
  const [backfillVisible, setBackfillVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<EntryWithContext | null>(null);

  const liveEditingItem = useMemo(() => {
    if (!editingItem) return null;
    return allEntries.find((x) => x.entry.id === editingItem.entry.id) ?? editingItem;
  }, [editingItem, allEntries]);

  const activeTopic = useMemo(() => {
    if (selectedTopicId) {
      return topics.find((t) => t.id === selectedTopicId) ?? topics[0] ?? null;
    }
    return topics[0] ?? null;
  }, [topics, selectedTopicId]);

  const topicEntries = useMemo(() => {
    if (!activeTopic) return [];
    return allEntries.filter((item) => item.entry.topicId === activeTopic.id);
  }, [allEntries, activeTopic]);

  const entriesByDate = useMemo(() => {
    const map = new Map<string, typeof topicEntries>();
    for (const item of topicEntries) {
      const key = formatLocalDateKey(item.entry.occurredAt);
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [topicEntries]);

  const monthSummary = useMemo(
    () => buildMonthSummary(topicEntries, cursorYear, cursorMonth),
    [topicEntries, cursorYear, cursorMonth]
  );

  const quarterSummary = useMemo(
    () => buildQuarterSummary(topicEntries, cursorYear, cursorQuarter),
    [topicEntries, cursorYear, cursorQuarter]
  );

  const yearSummary = useMemo(
    () => buildYearSummary(topicEntries, cursorYear),
    [topicEntries, cursorYear]
  );

  const daysInMonth = new Date(cursorYear, cursorMonth + 1, 0).getDate();
  const clampedDay = Math.min(selectedDay, daysInMonth);
  const firstDayOffset = (new Date(cursorYear, cursorMonth, 1).getDay() + 6) % 7;

  const selectedDateKey = `${cursorYear}-${String(cursorMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
  const selectedDayEntries = entriesByDate.get(selectedDateKey) ?? [];
  const selectedDayNoonMs = new Date(cursorYear, cursorMonth, clampedDay, 9, 0, 0, 0).getTime();

  const shiftMonth = (delta: number) => {
    const d = new Date(cursorYear, cursorMonth + delta, 1);
    setCursorYear(d.getFullYear());
    setCursorMonth(d.getMonth());
    setSelectedDay(1);
  };

  // 将年度热力图按周（7天一列）分组
  const heatmapWeeks = useMemo(() => {
    const weeks: YearHeatmapCell[][] = [];
    for (let i = 0; i < yearSummary.heatmapDays.length; i += 7) {
      weeks.push(yearSummary.heatmapDays.slice(i, i + 7));
    }
    return weeks;
  }, [yearSummary.heatmapDays]);

  const maxQuarterMonthCount = Math.max(1, ...quarterSummary.months.map((m) => m.count));
  const maxYearMonthCount = Math.max(1, ...yearSummary.monthlyCounts.map((m) => m.count));

  return (
    <PageContainer>
      <View style={styles.header}>
        <View>
          <Text style={[styles.subText, { color: palette.textTertiary }]}>
            {activeTopic?.name ?? '全部事件'}
          </Text>
          <Text style={[styles.title, { color: palette.textPrimary }]}>回顾</Text>
        </View>
        {activeTopic && (
          <Pressable
            onPress={() => setBackfillVisible(true)}
            style={[
              styles.ghostBtn,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={{ fontSize: 12, color: palette.textSecondary }}>按日补记</Text>
          </Pressable>
        )}
      </View>

      {/* 主题筛选 */}
      {topics.length > 1 && (
        <View style={styles.topicTabs}>
          {topics.map((t) => {
            const active = activeTopic?.id === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => setSelectedTopicId(t.id)}
                style={[
                  styles.topicPill,
                  {
                    backgroundColor: active ? palette.accentSoft : palette.bgSurface,
                    borderColor: active ? palette.accent : palette.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: active ? '600' : '400',
                    color: active ? palette.accentText : palette.textSecondary,
                  }}
                >
                  {t.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* 月 / 季 / 年切换 */}
      <View
        style={[
          styles.switcher,
          { backgroundColor: palette.bgSubtle, borderColor: palette.borderSubtle },
        ]}
      >
        {(
          [
            { key: 'month', label: '月度' },
            { key: 'quarter', label: '季度' },
            { key: 'year', label: '年度' },
          ] as const
        ).map((item) => {
          const active = period === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => setPeriod(item.key)}
              style={[styles.switchBtn, active && { backgroundColor: palette.bgSurface }]}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: active ? '600' : '500',
                  color: active ? palette.textPrimary : palette.textSecondary,
                }}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* ==================== 月度视图 ==================== */}
      {period === 'month' && (
        <>
          <View style={styles.kpiRow}>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>
                {cursorMonth + 1}月
              </Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {monthSummary.totalCount} 次
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.accentText }]}>
                较上月 {monthSummary.deltaFromPrev >= 0 ? `+${monthSummary.deltaFromPrev}` : monthSummary.deltaFromPrev}
              </Text>
            </View>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>均强</Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {monthSummary.avgSeverity != null ? monthSummary.avgSeverity.toFixed(1) : '—'}
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.textTertiary }]}>5 级制</Text>
            </View>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>最长无事</Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {monthSummary.longestClearStreakDays} 天
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.textTertiary }]}>本月连续</Text>
            </View>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <View style={styles.cardHeader}>
              <View style={styles.navControls}>
                <Pressable onPress={() => shiftMonth(-1)} hitSlop={8}>
                  <Text style={{ fontSize: 15, color: palette.textSecondary }}>‹</Text>
                </Pressable>
                <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>
                  {cursorYear} 年 {cursorMonth + 1} 月
                </Text>
                <Pressable onPress={() => shiftMonth(1)} hitSlop={8}>
                  <Text style={{ fontSize: 15, color: palette.textSecondary }}>›</Text>
                </Pressable>
              </View>
              <Text style={[styles.cardHint, { color: palette.textTertiary }]}>点选日期查看或补记</Text>
            </View>

            <View style={styles.weekRow}>
              {['一', '二', '三', '四', '五', '六', '日'].map((w) => (
                <Text key={w} style={[styles.weekCell, { color: palette.textTertiary }]}>
                  {w}
                </Text>
              ))}
            </View>

            <View style={styles.calGrid}>
              {Array.from({ length: firstDayOffset }).map((_, idx) => (
                <View key={`empty-${idx}`} style={styles.calCellWrap} />
              ))}
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                const maxSev = monthSummary.dailyMaxSeverity[day] ?? 0;
                const bg = palette.severity[Math.min(5, maxSev)];
                const selected = day === clampedDay;
                return (
                  <View key={day} style={styles.calCellWrap}>
                    <Pressable
                      onPress={() => setSelectedDay(day)}
                      style={[
                        styles.calCell,
                        {
                          backgroundColor: bg,
                          borderColor: selected ? palette.textPrimary : 'transparent',
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: '500',
                          color: maxSev >= 4 ? '#FFFFFF' : palette.textPrimary,
                        }}
                      >
                        {day}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            {selectedDayEntries.length === 0 ? (
              <View style={styles.emptyDayRow}>
                <View style={styles.flexOne}>
                  <Text style={[styles.dayTitle, { color: palette.textPrimary }]}>
                    {cursorMonth + 1}月{clampedDay}日 · 无记录
                  </Text>
                  <Text style={[styles.daySub, { color: palette.textTertiary }]}>
                    补记时自动补充当天天气
                  </Text>
                </View>
                {activeTopic && (
                  <Pressable
                    onPress={() => setBackfillVisible(true)}
                    style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
                  >
                    <Text style={styles.primaryBtnText}>补记</Text>
                  </Pressable>
                )}
              </View>
            ) : (
              selectedDayEntries.map((item) => {
                const { entry, contexts } = item;
                const ctx = mergeContextSnapshots(contexts);
                return (
                  <Pressable
                    key={entry.id}
                    onPress={() => setEditingItem(item)}
                    style={styles.dayEntry}
                  >
                    <Text style={[styles.dayTitle, { color: palette.textPrimary }]}>
                      {cursorMonth + 1}月{clampedDay}日 · {entry.severity}级（
                      {SEVERITY_LABELS[entry.severity]}）
                    </Text>
                    {entry.note.length > 0 && (
                      <Text style={[styles.dayNote, { color: palette.textSecondary }]}>
                        {entry.note}
                      </Text>
                    )}
                    {ctx && (
                      <View style={styles.ctxRow}>
                        {ctx.locationLabel && (
                          <Text style={[styles.ctxTag, { backgroundColor: palette.bgSubtle, color: palette.textSecondary }]}>
                            {ctx.locationLabel}
                          </Text>
                        )}
                        {ctx.temperatureC != null && (
                          <Text style={[styles.ctxTag, { backgroundColor: palette.bgSubtle, color: palette.textSecondary }]}>
                            {Math.round(ctx.temperatureC)}°C
                          </Text>
                        )}
                        {ctx.humidityPct != null && (
                          <Text style={[styles.ctxTag, { backgroundColor: palette.bgSubtle, color: palette.textSecondary }]}>
                            湿度 {Math.round(ctx.humidityPct)}%
                          </Text>
                        )}
                        {ctx.pm25 != null && (
                          <Text style={[styles.ctxTag, { backgroundColor: palette.bgSubtle, color: palette.textSecondary }]}>
                            PM2.5 {Math.round(ctx.pm25)}
                          </Text>
                        )}
                      </View>
                    )}
                  </Pressable>
                );
              })
            )}
          </View>
        </>
      )}

      {/* ==================== 季度视图 ==================== */}
      {period === 'quarter' && (
        <>
          <View style={styles.quarterBar}>
            {([1, 2, 3, 4] as const).map((q) => {
              const active = cursorQuarter === q;
              return (
                <Pressable
                  key={q}
                  onPress={() => setCursorQuarter(q)}
                  style={[
                    styles.topicPill,
                    {
                      backgroundColor: active ? palette.accentSoft : palette.bgSurface,
                      borderColor: active ? palette.accent : palette.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: active ? '600' : '400',
                      color: active ? palette.accentText : palette.textSecondary,
                    }}
                  >
                    {cursorYear} Q{q}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.kpiRow}>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>
                第{cursorQuarter}季度
              </Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {quarterSummary.totalCount} 次
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.accentText }]}>
                {quarterSummary.deltaPct != null
                  ? `环比 ${quarterSummary.deltaPct >= 0 ? `+${quarterSummary.deltaPct}%` : `${quarterSummary.deltaPct}%`}`
                  : '首季记录'}
              </Text>
            </View>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>平均湿度</Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {quarterSummary.avgHumidityPct != null ? `${Math.round(quarterSummary.avgHumidityPct)}%` : '—'}
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.textTertiary }]}>发作当日</Text>
            </View>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>高发时段</Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {quarterSummary.peakTimeLabel ?? '—'}
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.textTertiary }]}>频次最高</Text>
            </View>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: palette.textTertiary }]}>各月次数</Text>
              <Text style={[styles.cardHint, { color: palette.textTertiary }]}>
                {cursorYear} Q{cursorQuarter}
              </Text>
            </View>
            <View style={styles.barChart}>
              {quarterSummary.months.map((m) => {
                const heightPct = Math.max(8, Math.round((m.count / maxQuarterMonthCount) * 100));
                return (
                  <View key={m.month} style={styles.barCol}>
                    <Text style={[styles.barVal, { color: palette.textSecondary }]}>{m.count}</Text>
                    <View style={styles.barTrackVert}>
                      <View
                        style={[
                          styles.barFillVert,
                          {
                            height: `${heightPct}%`,
                            backgroundColor:
                              m.count === maxQuarterMonthCount && m.count > 0
                                ? palette.severity[4]
                                : palette.accent,
                          },
                        ]}
                      />
                    </View>
                    <Text style={[styles.barLabel, { color: palette.textTertiary }]}>{m.label}</Text>
                  </View>
                );
              })}
            </View>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: palette.textTertiary }]}>时段分布</Text>
              <Text style={[styles.cardHint, { color: palette.textTertiary }]}>
                {quarterSummary.totalCount} 条
              </Text>
            </View>
            {quarterSummary.timeOfDayBuckets.map((b) => (
              <View key={b.label} style={styles.distRow}>
                <Text style={[styles.distName, { color: palette.textSecondary }]}>{b.label}</Text>
                <View style={[styles.distTrack, { backgroundColor: palette.bgSubtle }]}>
                  <View
                    style={[
                      styles.distFill,
                      {
                        width: `${Math.round(b.share * 100)}%`,
                        backgroundColor: b.share >= 0.45 ? palette.severity[4] : palette.accent,
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.distPct, { color: palette.textPrimary }]}>
                  {Math.round(b.share * 100)}%
                </Text>
              </View>
            ))}
          </View>
        </>
      )}

      {/* ==================== 年度视图 ==================== */}
      {period === 'year' && (
        <>
          <View style={styles.navRowStandalone}>
            <Pressable onPress={() => setCursorYear((y) => y - 1)} hitSlop={8}>
              <Text style={{ fontSize: 16, color: palette.textSecondary }}>‹</Text>
            </Pressable>
            <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{cursorYear} 年</Text>
            <Pressable onPress={() => setCursorYear((y) => y + 1)} hitSlop={8}>
              <Text style={{ fontSize: 16, color: palette.textSecondary }}>›</Text>
            </Pressable>
          </View>

          <View style={styles.kpiRow}>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>全年</Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {yearSummary.totalCount} 次
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.accentText }]}>
                {yearSummary.activeDaysCount} 天有记
              </Text>
            </View>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>最长无事</Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {yearSummary.longestClearStreakDays} 天
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.textTertiary }]}>连续平稳</Text>
            </View>
            <View
              style={[
                styles.kpiCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <Text style={[styles.kpiLabel, { color: palette.textTertiary }]}>高发月份</Text>
              <Text style={[styles.kpiValue, { color: palette.textPrimary }]}>
                {yearSummary.peakMonth ? `${yearSummary.peakMonth.month} 月` : '—'}
              </Text>
              <Text style={[styles.kpiDelta, { color: palette.textTertiary }]}>
                {yearSummary.peakMonth ? `共 ${yearSummary.peakMonth.count} 次` : '暂无'}
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: palette.textTertiary }]}>全年记录热力图</Text>
              <Text style={[styles.cardHint, { color: palette.textTertiary }]}>点选查看</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.hmGrid}>
                {heatmapWeeks.map((week, wIdx) => (
                  <View key={`w-${wIdx}`} style={styles.hmCol}>
                    {week.map((cell) => (
                      <Pressable
                        key={cell.dateKey}
                        onPress={() => setSelectedYearCell(cell)}
                        style={[
                          styles.hmDay,
                          {
                            backgroundColor: palette.severity[Math.min(5, cell.maxSeverity)],
                            borderColor:
                              selectedYearCell?.dateKey === cell.dateKey
                                ? palette.textPrimary
                                : 'transparent',
                          },
                        ]}
                      />
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
            <Text style={[styles.hmTooltip, { color: palette.textSecondary }]}>
              {selectedYearCell
                ? selectedYearCell.count === 0
                  ? `${selectedYearCell.label} · 无记录`
                  : `${selectedYearCell.label} · ${selectedYearCell.count} 次 · 最高 ${selectedYearCell.maxSeverity} 级${
                      selectedYearCell.humidityPct != null
                        ? ` · 湿度 ${Math.round(selectedYearCell.humidityPct)}%`
                        : ''
                    }`
                : '点选任意方块查看当日记录'}
            </Text>
          </View>

          <View
            style={[
              styles.card,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: palette.textTertiary }]}>月度趋势</Text>
              <Text style={[styles.cardHint, { color: palette.textTertiary }]}>1–12 月</Text>
            </View>
            <View style={[styles.barChart, { height: 120, gap: 4 }]}>
              {yearSummary.monthlyCounts.map((m) => {
                const heightPct = Math.max(6, Math.round((m.count / maxYearMonthCount) * 100));
                return (
                  <View key={m.month} style={styles.barCol}>
                    <Text style={[styles.barValSmall, { color: palette.textSecondary }]}>
                      {m.count > 0 ? m.count : ''}
                    </Text>
                    <View style={styles.barTrackVert}>
                      <View
                        style={[
                          styles.barFillVert,
                          {
                            maxWidth: 18,
                            height: `${m.count > 0 ? heightPct : 4}%`,
                            backgroundColor:
                              yearSummary.peakMonth?.month === m.month && m.count > 0
                                ? palette.severity[4]
                                : palette.accent,
                          },
                        ]}
                      />
                    </View>
                    <Text style={[styles.barLabelSmall, { color: palette.textTertiary }]}>
                      {m.month}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        </>
      )}

      <QuickRecordModal
        visible={backfillVisible}
        topic={activeTopic}
        initialTimePreset="custom"
        customOccurredAtMs={selectedDayNoonMs}
        defaultCityKey={defaultCityKey}
        onClose={() => setBackfillVisible(false)}
        onSubmit={recordEvent}
      />

      <EntryDetailModal
        visible={liveEditingItem !== null}
        item={liveEditingItem}
        onClose={() => setEditingItem(null)}
        onSave={updateEntry}
        onRefetchWeather={retryEnrichment}
        onDelete={deleteEntry}
      />
    </PageContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  subText: {
    fontSize: 12,
    marginBottom: 2,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
  },
  ghostBtn: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  topicTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  quarterBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  topicPill: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  switcher: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 12,
    padding: 3,
    marginBottom: 14,
  },
  switchBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 9,
  },
  navControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  navRowStandalone: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginBottom: 12,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  kpiCard: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    padding: 11,
  },
  kpiLabel: {
    fontSize: 11,
    marginBottom: 3,
  },
  kpiValue: {
    fontSize: 18,
    fontWeight: '700',
  },
  kpiDelta: {
    fontSize: 11,
    marginTop: 2,
  },
  card: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: 15,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  cardHint: {
    fontSize: 11,
  },
  weekRow: {
    flexDirection: 'row',
    marginBottom: 6,
  },
  weekCell: {
    flex: 1,
    textAlign: 'center',
    fontSize: 11,
  },
  calGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  calCellWrap: {
    width: '14.285%',
    padding: 3,
  },
  calCell: {
    aspectRatio: 1,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyDayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  flexOne: {
    flex: 1,
  },
  dayTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  daySub: {
    fontSize: 12,
    marginTop: 2,
  },
  dayEntry: {
    paddingVertical: 5,
  },
  dayNote: {
    fontSize: 13,
    marginTop: 4,
  },
  ctxRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 7,
  },
  ctxTag: {
    fontSize: 11,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
    overflow: 'hidden',
  },
  primaryBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  barChart: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 136,
    gap: 12,
  },
  barCol: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 5,
  },
  barTrackVert: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  barFillVert: {
    width: '100%',
    maxWidth: 38,
    borderTopLeftRadius: 7,
    borderTopRightRadius: 7,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  barVal: {
    fontSize: 11,
  },
  barValSmall: {
    fontSize: 10,
    minHeight: 14,
  },
  barLabel: {
    fontSize: 11,
  },
  barLabelSmall: {
    fontSize: 10,
  },
  distRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
  },
  distName: {
    width: 82,
    fontSize: 12,
  },
  distTrack: {
    flex: 1,
    height: 8,
    borderRadius: RADII.pill,
    overflow: 'hidden',
  },
  distFill: {
    height: '100%',
    borderRadius: RADII.pill,
  },
  distPct: {
    width: 36,
    textAlign: 'right',
    fontSize: 12,
    fontWeight: '600',
  },
  hmGrid: {
    flexDirection: 'row',
    gap: 3,
    paddingBottom: 6,
  },
  hmCol: {
    gap: 3,
  },
  hmDay: {
    width: 11,
    height: 11,
    borderRadius: 2.5,
    borderWidth: 1,
  },
  hmTooltip: {
    marginTop: 8,
    fontSize: 12,
  },
});
