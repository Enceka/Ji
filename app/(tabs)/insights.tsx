import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { PageContainer } from '@/components/PageContainer';
import type { ReportPeriodType } from '@/db/types';
import { buildAnalysisDigest } from '@/domain/ai/digestBuilder';
import { formatReportAsMarkdown } from '@/domain/ai/llmClient';
import {
  analyzeLocalCorrelations,
  MIN_SAMPLE_FOR_INSIGHTS,
} from '@/domain/analytics/correlations';
import { analyzeCrossTopicLinks } from '@/domain/analytics/crossTopic';
import { formatLocalDateKey } from '@/domain/recording/recordingService';
import { useAppData } from '@/state/AppContext';
import { useTheme } from '@/theme/ThemeContext';
import { RADII } from '@/theme/tokens';

export default function InsightsScreen() {
  const { palette } = useTheme();
  const {
    topics,
    allEntries,
    weatherBaselines,
    baselineSyncing,
    reports,
    aiConfig,
    syncWeatherBaseline,
    generateAiReport,
  } = useAppData();

  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [periodType, setPeriodType] = useState<ReportPeriodType>('year');
  const [showDigest, setShowDigest] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [baselineNotice, setBaselineNotice] = useState<string | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const now = useMemo(() => new Date(), []);
  const activeTopic = useMemo(() => {
    if (selectedTopicId) {
      return topics.find((t) => t.id === selectedTopicId) ?? topics[0] ?? null;
    }
    return topics[0] ?? null;
  }, [topics, selectedTopicId]);

  const { periodKey, startMs, endMs, startDateKey, endDateKey } = useMemo(() => {
    const y = now.getFullYear();
    const m = now.getMonth();
    let sMs: number;
    let eMs: number;
    let pKey: string;

    if (periodType === 'year') {
      pKey = String(y);
      sMs = new Date(y, 0, 1, 0, 0, 0, 0).getTime();
      eMs = new Date(y, 11, 31, 23, 59, 59, 999).getTime();
    } else if (periodType === 'quarter') {
      const q = Math.floor(m / 3) + 1;
      const qStartMonth = (q - 1) * 3;
      pKey = `${y}-Q${q}`;
      sMs = new Date(y, qStartMonth, 1, 0, 0, 0, 0).getTime();
      eMs = new Date(y, qStartMonth + 3, 0, 23, 59, 59, 999).getTime();
    } else {
      pKey = `${y}-${String(m + 1).padStart(2, '0')}`;
      sMs = new Date(y, m, 1, 0, 0, 0, 0).getTime();
      eMs = new Date(y, m + 1, 0, 23, 59, 59, 999).getTime();
    }

    return {
      periodKey: pKey,
      startMs: sMs,
      endMs: eMs,
      startDateKey: formatLocalDateKey(sMs),
      endDateKey: formatLocalDateKey(eMs),
    };
  }, [now, periodType]);

  const scopedEntries = useMemo(() => {
    if (!activeTopic) return [];
    return allEntries.filter(
      (item) =>
        item.entry.topicId === activeTopic.id &&
        item.entry.occurredAt >= startMs &&
        item.entry.occurredAt <= endMs
    );
  }, [allEntries, activeTopic, startMs, endMs]);

  const scopedAllTopicEntries = useMemo(
    () =>
      allEntries.filter(
        (item) => item.entry.occurredAt >= startMs && item.entry.occurredAt <= endMs
      ),
    [allEntries, startMs, endMs]
  );

  const scopedBaselines = useMemo(
    () =>
      weatherBaselines.filter(
        (b) => b.dateKey >= startDateKey && b.dateKey <= endDateKey
      ),
    [weatherBaselines, startDateKey, endDateKey]
  );

  const correlation = useMemo(
    () => analyzeLocalCorrelations(scopedEntries, scopedBaselines),
    [scopedEntries, scopedBaselines]
  );

  const crossLinks = useMemo(() => {
    if (!activeTopic) return [];
    return analyzeCrossTopicLinks({
      targetTopicId: activeTopic.id,
      topics,
      allEntries: scopedAllTopicEntries,
    });
  }, [activeTopic, topics, scopedAllTopicEntries]);

  const digest = useMemo(() => {
    return buildAnalysisDigest({
      topicName: activeTopic?.name ?? '事件',
      periodType,
      periodKey,
      entries: scopedEntries,
      baselines: scopedBaselines,
      crossTopicLinks: crossLinks,
    });
  }, [activeTopic, periodType, periodKey, scopedEntries, scopedBaselines, crossLinks]);

  const topicReports = useMemo(() => {
    if (!activeTopic) return [];
    return reports.filter((r) => r.topicId === activeTopic.id);
  }, [reports, activeTopic]);

  const activeReport = useMemo(() => {
    if (selectedReportId) {
      const found = topicReports.find((r) => r.id === selectedReportId);
      if (found) return found;
    }
    return topicReports[0] ?? null;
  }, [topicReports, selectedReportId]);

  const handleExportReport = () => {
    if (!activeReport || !activeTopic) return;
    const md = formatReportAsMarkdown(activeReport, activeTopic.name);
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ji-${activeReport.periodKey}.md`;
      link.click();
      URL.revokeObjectURL(url);
    }
    setReportNotice('已导出 Markdown');
    setTimeout(() => setReportNotice(null), 2200);
  };

  const handleSyncBaseline = async () => {
    if (baselineSyncing) return;
    setBaselineNotice(null);
    try {
      const res = await syncWeatherBaseline(periodType === 'year' ? 365 : 180);
      setBaselineNotice(`已更新 ${res.totalCachedDays} 天环境基线`);
      setTimeout(() => setBaselineNotice(null), 2600);
    } catch (err) {
      setBaselineNotice(err instanceof Error ? err.message : '基线更新失败');
    }
  };

  const handleGenerate = async () => {
    if (!activeTopic || generating) return;
    setErrorText(null);
    setGenerating(true);
    try {
      const created = await generateAiReport({
        topicId: activeTopic.id,
        topicName: activeTopic.name,
        periodType,
        periodKey,
        entries: scopedEntries,
        baselines: scopedBaselines,
        crossTopicLinks: crossLinks,
      });
      setSelectedReportId(created.id);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : '生成失败，请稍后重试');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <PageContainer>
      <View style={styles.header}>
        <View>
          <Text style={[styles.subText, { color: palette.textTertiary }]}>
            {periodKey} · {scopedEntries.length} 条
          </Text>
          <Text style={[styles.title, { color: palette.textPrimary }]}>洞察</Text>
        </View>
        {activeTopic && (
          <View style={[styles.badge, { backgroundColor: palette.accentSoft }]}>
            <Text style={{ fontSize: 11, fontWeight: '600', color: palette.accentText }}>
              {activeTopic.name}
            </Text>
          </View>
        )}
      </View>

      {/* 主题选择 */}
      {topics.length > 1 && (
        <View style={styles.topicTabs}>
          {topics.map((t) => {
            const active = activeTopic?.id === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => setSelectedTopicId(t.id)}
                style={[
                  styles.pill,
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

      {/* 周期切换 */}
      <View
        style={[
          styles.switcher,
          { backgroundColor: palette.bgSubtle, borderColor: palette.borderSubtle },
        ]}
      >
        {(
          [
            { key: 'month', label: '本月' },
            { key: 'quarter', label: '本季' },
            { key: 'year', label: '全年' },
          ] as const
        ).map((item) => {
          const active = periodType === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => setPeriodType(item.key)}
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

      {/* 环境关联 & 对照风险倍数 */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
        ]}
      >
        <View style={styles.cardHeader}>
          <Text style={[styles.cardTitle, { color: palette.textTertiary }]}>环境关联</Text>
          <Pressable
            disabled={baselineSyncing}
            onPress={() => void handleSyncBaseline()}
            style={[styles.smallBtn, { backgroundColor: palette.accentSoft }]}
          >
            <Text style={{ fontSize: 11, fontWeight: '600', color: palette.accentText }}>
              {baselineSyncing
                ? '同步基线中…'
                : scopedBaselines.length > 0
                  ? `基线 ${scopedBaselines.length} 天 · 刷新`
                  : '同步环境基线'}
            </Text>
          </Pressable>
        </View>

        {baselineNotice && (
          <Text style={{ fontSize: 11, color: palette.accentText, marginBottom: 8 }}>
            {baselineNotice}
          </Text>
        )}

        {!correlation.isSufficientSample && (
          <View
            style={[
              styles.sampleHint,
              { backgroundColor: palette.warmBg, borderColor: palette.warmBorder },
            ]}
          >
            <Text style={{ fontSize: 12, color: palette.warmText }}>
              当前 {correlation.sampleCount} 条，累计满 {MIN_SAMPLE_FOR_INSIGHTS} 条后规律更稳定
            </Text>
          </View>
        )}

        {/* 对照组风险倍数 */}
        {correlation.riskLifts.length > 0 && (
          <View style={styles.liftSection}>
            <Text style={[styles.subHeading, { color: palette.textTertiary, marginTop: 2 }]}>
              相对风险（对比平常量）
            </Text>
            {correlation.riskLifts.map((r) => (
              <View
                key={r.key}
                style={[styles.liftRow, { borderBottomColor: palette.borderSubtle }]}
              >
                <Text style={[styles.liftLabel, { color: palette.textPrimary }]}>{r.label}</Text>
                <Text style={[styles.liftRates, { color: palette.textTertiary }]}>
                  {Math.round(r.exposedRate * 100)}% / {Math.round(r.controlRate * 100)}%
                </Text>
                <View
                  style={[
                    styles.liftBadge,
                    {
                      backgroundColor: r.highlight ? palette.warmBg : palette.bgSubtle,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      color: r.highlight ? palette.warmText : palette.textSecondary,
                    }}
                  >
                    {r.relativeRisk != null ? `${r.relativeRisk.toFixed(1)}×` : '—'}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}

        {correlation.weatherCoveredCount === 0 ? (
          <Text style={[styles.emptyHint, { color: palette.textTertiary }]}>
            记录并获取天气后，这里会自动统计湿度、温差与空气质量占比。
          </Text>
        ) : (
          <>
            <Text style={[styles.subHeading, { color: palette.textTertiary }]}>发作日占比</Text>
            {correlation.factors.map((factor) => {
              const pct = Math.round(factor.share * 100);
              return (
                <View key={factor.key} style={styles.distRow}>
                  <Text style={[styles.distName, { color: palette.textSecondary }]}>
                    {factor.label}
                  </Text>
                  <View style={[styles.distTrack, { backgroundColor: palette.bgSubtle }]}>
                    <View
                      style={[
                        styles.distFill,
                        {
                          width: `${pct}%`,
                          backgroundColor: factor.highlight ? palette.severity[4] : palette.accent,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.distPct, { color: palette.textPrimary }]}>{pct}%</Text>
                </View>
              );
            })}
          </>
        )}

        {correlation.topTags.length > 0 && (
          <>
            <Text style={[styles.subHeading, { color: palette.textTertiary }]}>常见标签</Text>
            <View style={styles.tagWrap}>
              {correlation.topTags.map((t) => (
                <View key={t.tag} style={[styles.tagPill, { backgroundColor: palette.bgSubtle }]}>
                  <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                    {t.tag} · {Math.round(t.share * 100)}%
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
      </View>

      {/* 跨事件关联 */}
      {crossLinks.length > 0 && (
        <View
          style={[
            styles.card,
            { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: palette.textTertiary }]}>关联事件</Text>
            <Text style={[styles.cardHint, { color: palette.textTertiary }]}>同日 / 次日</Text>
          </View>
          {crossLinks.map((link) => (
            <View
              key={`${link.sourceTopicId}-${link.lagDays}`}
              style={[styles.liftRow, { borderBottomColor: palette.borderSubtle }]}
            >
              <Text style={[styles.liftLabel, { color: palette.textPrimary }]}>
                {link.sourceTopicName} → {link.lagLabel}
              </Text>
              <Text style={[styles.liftRates, { color: palette.textTertiary }]}>
                {Math.round(link.exposedRate * 100)}% / {Math.round(link.controlRate * 100)}%
              </Text>
              <View
                style={[
                  styles.liftBadge,
                  {
                    backgroundColor: link.highlight ? palette.warmBg : palette.bgSubtle,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: link.highlight ? palette.warmText : palette.textSecondary,
                  }}
                >
                  {link.relativeRisk != null ? `${link.relativeRisk.toFixed(1)}×` : `${link.coOccurrenceDays}次`}
                </Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {/* AI 总结 */}
      <View
        style={[
          styles.card,
          { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
        ]}
      >
        <View style={styles.cardHeader}>
          <Text style={[styles.cardTitle, { color: palette.textTertiary }]}>AI 总结</Text>
          <Text style={[styles.cardHint, { color: palette.textTertiary }]}>{aiConfig.model}</Text>
        </View>

        <View style={styles.actionRow}>
          <Pressable
            onPress={() => void handleGenerate()}
            disabled={generating || scopedEntries.length === 0}
            style={[
              styles.primaryBtn,
              {
                backgroundColor: palette.accent,
                opacity: generating || scopedEntries.length === 0 ? 0.5 : 1,
              },
            ]}
          >
            {generating ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryBtnText}>生成总结</Text>
            )}
          </Pressable>
          <Pressable
            onPress={() => setShowDigest((v) => !v)}
            style={[
              styles.ghostBtn,
              { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={{ fontSize: 12, color: palette.textSecondary }}>
              {showDigest ? '收起摘要' : '查看摘要'}
            </Text>
          </Pressable>
        </View>

        {errorText && (
          <Text style={[styles.errorText, { color: palette.danger }]}>{errorText}</Text>
        )}

        {showDigest && (
          <View
            style={[
              styles.digestBox,
              { backgroundColor: palette.bgApp, borderColor: palette.borderSubtle },
            ]}
          >
            <Text style={[styles.digestText, { color: palette.textSecondary }]}>
              {JSON.stringify(digest, null, 2)}
            </Text>
          </View>
        )}

        {topicReports.length > 1 && (
          <View style={[styles.tagWrap, { marginTop: 10 }]}>
            {topicReports.slice(0, 6).map((r) => {
              const active = activeReport?.id === r.id;
              return (
                <Pressable
                  key={r.id}
                  onPress={() => setSelectedReportId(r.id)}
                  style={[
                    styles.pill,
                    {
                      backgroundColor: active ? palette.accentSoft : palette.bgApp,
                      borderColor: active ? palette.accent : palette.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: active ? '600' : '400',
                      color: active ? palette.accentText : palette.textSecondary,
                    }}
                  >
                    {r.periodKey}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}

        {activeReport ? (
          <View
            style={[
              styles.reportBox,
              { backgroundColor: palette.bgSubtle, borderColor: palette.borderSubtle },
            ]}
          >
            <View style={styles.cardHeader}>
              <Text style={[styles.reportMeta, { color: palette.textTertiary, marginBottom: 0 }]}>
                {activeReport.periodKey} · {activeReport.modelName ?? 'AI'}
              </Text>
              <Pressable
                onPress={handleExportReport}
                style={[styles.smallBtn, { backgroundColor: palette.bgSurface }]}
              >
                <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                  {reportNotice ?? '导出'}
                </Text>
              </Pressable>
            </View>
            <Text style={[styles.reportBody, { color: palette.textPrimary }]}>
              {activeReport.markdownContent}
            </Text>
          </View>
        ) : (
          <Text style={[styles.emptyHint, { color: palette.textTertiary, marginTop: 12 }]}>
            在设置中填入模型密钥后，点击「生成总结」即可分析当前周期的记录规律。
          </Text>
        )}
      </View>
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
  badge: {
    borderRadius: RADII.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  topicTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  pill: {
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
    gap: 8,
  },
  cardTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  cardHint: {
    fontSize: 11,
  },
  smallBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  sampleHint: {
    borderWidth: 1,
    borderRadius: RADII.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
  },
  emptyHint: {
    fontSize: 12,
    lineHeight: 19,
  },
  liftSection: {
    marginBottom: 10,
  },
  liftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  liftLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
  },
  liftRates: {
    fontSize: 11,
  },
  liftBadge: {
    borderRadius: RADII.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
    minWidth: 44,
    alignItems: 'center',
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
  subHeading: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 8,
    marginBottom: 8,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  tagPill: {
    borderRadius: RADII.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  primaryBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 16,
    paddingVertical: 8,
    minWidth: 88,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  ghostBtn: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  errorText: {
    fontSize: 12,
    marginTop: 10,
  },
  digestBox: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: RADII.sm,
    padding: 11,
  },
  digestText: {
    fontSize: 11,
    lineHeight: 17,
  },
  reportBox: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
  },
  reportMeta: {
    fontSize: 11,
    marginBottom: 6,
  },
  reportBody: {
    fontSize: 13,
    lineHeight: 22,
  },
});
