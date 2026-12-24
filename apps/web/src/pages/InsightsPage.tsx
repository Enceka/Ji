import React, { useMemo, useState } from 'react';
import { TopicIcon } from '@/components/TopicIcon';
import type { ReportPeriodType } from '@/db/types';
import {
  buildAnalysisDigest,
  buildComparisonDigest,
  resolvePeriodWindows,
  type ComparisonMode,
} from '@/domain/ai/digestBuilder';
import { formatReportAsMarkdown } from '@/domain/ai/llmClient';
import { analyzeLocalCorrelations, MIN_SAMPLE_FOR_INSIGHTS } from '@/domain/analytics/correlations';
import { analyzeCrossTopicLinks } from '@/domain/analytics/crossTopic';
import { useWebApp } from '@/state/WebAppContext';

function downloadText(filename: string, text: string, mime = 'text/markdown;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function InsightsPage() {
  const {
    topics,
    allEntries,
    weatherBaselines,
    baselineSyncing,
    reports,
    aiConfig,
    syncWeatherBaseline,
    generateAiReport,
  } = useWebApp();

  const now = useMemo(() => new Date(), []);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [periodType, setPeriodType] = useState<ReportPeriodType>('year');
  const [compareMode, setCompareMode] = useState<ComparisonMode>('none');
  const [includeNotes, setIncludeNotes] = useState(true);
  const [showDigest, setShowDigest] = useState(false);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const activeTopic = useMemo(
    () => topics.find((t) => t.id === selectedTopicId) ?? topics[0] ?? null,
    [topics, selectedTopicId]
  );

  const effectiveCompareMode: ComparisonMode =
    periodType === 'year' && compareMode === 'mom' ? 'yoy' : compareMode;

  const { periodKey, filteredEntries, compareKey, compareLabel, compareEntries } = useMemo(() => {
    const win = resolvePeriodWindows(periodType, effectiveCompareMode, now);
    const list = activeTopic
      ? allEntries.filter(
          (x) =>
            x.entry.topicId === activeTopic.id &&
            x.entry.occurredAt >= win.current.startMs &&
            x.entry.occurredAt <= win.current.endMs
        )
      : [];
    const prevList =
      activeTopic && win.previous
        ? allEntries.filter(
            (x) =>
              x.entry.topicId === activeTopic.id &&
              x.entry.occurredAt >= win.previous!.startMs &&
              x.entry.occurredAt <= win.previous!.endMs
          )
        : [];
    return {
      periodKey: win.current.periodKey,
      filteredEntries: list,
      compareKey: win.previous?.periodKey ?? null,
      compareLabel: win.compareLabel,
      compareEntries: prevList,
    };
  }, [activeTopic, allEntries, periodType, effectiveCompareMode, now]);

  const correlation = useMemo(
    () => analyzeLocalCorrelations(filteredEntries, weatherBaselines),
    [filteredEntries, weatherBaselines]
  );

  const crossLinks = useMemo(
    () =>
      activeTopic
        ? analyzeCrossTopicLinks({
            targetTopicId: activeTopic.id,
            topics,
            allEntries,
          })
        : [],
    [activeTopic, topics, allEntries]
  );

  const notedCount = useMemo(
    () => filteredEntries.filter((x) => x.entry.note.trim().length > 0).length,
    [filteredEntries]
  );

  const comparisonDigest = useMemo(() => {
    if (!activeTopic || !compareKey || !compareLabel) return null;
    return buildComparisonDigest({
      topicName: activeTopic.name,
      periodType,
      comparisonLabel: compareLabel,
      currentPeriodKey: periodKey,
      currentEntries: filteredEntries,
      previousPeriodKey: compareKey,
      previousEntries: compareEntries,
      baselines: weatherBaselines,
      crossTopicLinks: crossLinks,
      includeNotes,
      quantified: activeTopic.severityScale > 1,
    });
  }, [
    activeTopic,
    compareKey,
    compareLabel,
    periodType,
    periodKey,
    filteredEntries,
    compareEntries,
    weatherBaselines,
    crossLinks,
    includeNotes,
  ]);

  const digestPreview = useMemo(() => {
    if (!activeTopic) return '';
    if (comparisonDigest) {
      return JSON.stringify(comparisonDigest, null, 2);
    }
    return JSON.stringify(
      buildAnalysisDigest({
        topicName: activeTopic.name,
        periodType,
        periodKey,
        entries: filteredEntries,
        baselines: weatherBaselines,
        crossTopicLinks: crossLinks,
        includeNotes,
        quantified: activeTopic.severityScale > 1,
      }),
      null,
      2
    );
  }, [
    activeTopic,
    comparisonDigest,
    periodType,
    periodKey,
    filteredEntries,
    weatherBaselines,
    crossLinks,
    includeNotes,
  ]);

  const topicReports = useMemo(
    () => (activeTopic ? reports.filter((r) => r.topicId === activeTopic.id) : []),
    [reports, activeTopic]
  );

  const activeReport = useMemo(
    () => topicReports.find((r) => r.id === selectedReportId) ?? topicReports[0] ?? null,
    [topicReports, selectedReportId]
  );

  const handleSyncBaseline = async () => {
    setNotice(null);
    try {
      const res = await syncWeatherBaseline(180);
      setNotice(`已同步环境基线，共缓存 ${res.totalCachedDays} 天`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '同步失败，请稍后重试');
    }
  };

  const handleGenerateAi = async () => {
    if (!activeTopic || generating) return;
    setGenerating(true);
    setThinking(false);
    setStreamingText('');
    setNotice(null);
    try {
      const created = await generateAiReport({
        topicId: activeTopic.id,
        topicName: activeTopic.name,
        periodType,
        periodKey,
        entries: filteredEntries,
        baselines: weatherBaselines,
        crossTopicLinks: crossLinks,
        includeNotes,
        quantified: activeTopic.severityScale > 1,
        comparisonDigest,
        onProgress: (text, phase) => {
          if (phase === 'thinking') {
            setThinking(true);
          } else {
            setThinking(false);
            setStreamingText(text);
          }
        },
      });
      setSelectedReportId(created.id);
      setNotice(comparisonDigest ? '已生成并保存双周期对比总结' : '已生成并保存分析总结');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '生成失败，请检查设置');
    } finally {
      setGenerating(false);
      setThinking(false);
      setStreamingText(null);
    }
  };

  return (
    <div className="page-inner">
      <div className="page-header">
        <div>
          <h1 className="page-title">规律</h1>
        </div>
      </div>

      {notice && <div className="notice">{notice}</div>}

      {topics.length > 0 && (
        <div className="chip-row" style={{ marginBottom: 12 }}>
          {topics.map((t) => (
            <button
              key={t.id}
              className={`chip ${activeTopic?.id === t.id ? 'active' : ''}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              onClick={() => {
                setSelectedTopicId(t.id);
                setSelectedReportId(null);
              }}
            >
              <TopicIcon icon={t.icon} size={15} /> {t.name}
            </button>
          ))}
        </div>
      )}

      <div className="switcher">
        {(
          [
            ['month', '本月'],
            ['quarter', '本季'],
            ['year', '全年'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={periodType === k ? 'active' : ''} onClick={() => setPeriodType(k)}>
            {label}
          </button>
        ))}
      </div>

      <div className="chip-row" style={{ marginBottom: 12 }}>
        {(periodType === 'year'
          ? ([
              ['none', '单周期'],
              ['yoy', '对比去年'],
            ] as const)
          : ([
              ['none', '单周期'],
              ['mom', '环比对比'],
              ['yoy', '同比对比'],
            ] as const)
        ).map(([k, label]) => (
          <button
            key={k}
            className={`chip ${effectiveCompareMode === k ? 'active' : ''}`}
            onClick={() => setCompareMode(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {comparisonDigest && (
        <div className="card">
          <div className="entry-top" style={{ marginBottom: 8 }}>
            <strong>双周期对比</strong>
            <span className="badge">{comparisonDigest.comparisonLabel}</span>
          </div>
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginBottom: 10 }}>
            <div className="kpi-card">
              <div className="kpi-label">本期次数</div>
              <div className="kpi-value">{comparisonDigest.current.totalEntries}</div>
              <div className="kpi-sub">{comparisonDigest.current.periodKey}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">对比期</div>
              <div className="kpi-value">{comparisonDigest.previous.totalEntries}</div>
              <div className="kpi-sub">{comparisonDigest.previous.periodKey}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">次数变化</div>
              <div className="kpi-value">
                {comparisonDigest.delta.entriesDiff >= 0
                  ? `+${comparisonDigest.delta.entriesDiff}`
                  : comparisonDigest.delta.entriesDiff}
              </div>
              <div className="kpi-sub">
                {comparisonDigest.delta.entriesPct != null
                  ? `${comparisonDigest.delta.entriesPct >= 0 ? '+' : ''}${comparisonDigest.delta.entriesPct}%`
                  : '上期无记录'}
              </div>
            </div>
          </div>
          {comparisonDigest.delta.avgSeverityDiff != null && (
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
              平均程度：{comparisonDigest.current.avgSeverity} 级 vs {comparisonDigest.previous.avgSeverity}{' '}
              级（{comparisonDigest.delta.avgSeverityDiff >= 0 ? '+' : ''}
              {comparisonDigest.delta.avgSeverityDiff}）
            </div>
          )}
          {comparisonDigest.factorChanges.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {comparisonDigest.factorChanges.slice(0, 3).map((fc) => (
                <div key={fc.factor} className="lift-row">
                  <span>{fc.factor}</span>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {Math.round(fc.currentShare * 100)}% vs {Math.round(fc.previousShare * 100)}%（
                    {fc.diffPctPoints >= 0 ? '+' : ''}
                    {fc.diffPctPoints}%）
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="card">
        <div className="entry-top" style={{ marginBottom: 8 }}>
          <strong>环境对照</strong>
          <button
            className="btn-pill"
            disabled={baselineSyncing}
            onClick={() => void handleSyncBaseline()}
          >
            {baselineSyncing ? '同步中…' : '同步环境基线'}
          </button>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 12 }}>
          当前样本 {correlation.sampleCount} 条（含天气 {correlation.weatherCoveredCount} 条 · 基线{' '}
          {correlation.baselineDaysCount} 天）
          {!correlation.isSufficientSample && ` · 累计 ${MIN_SAMPLE_FOR_INSIGHTS} 条后更稳定`}
        </div>

        {correlation.riskLifts.length > 0 && (
          <div style={{ marginBottom: 12 }}>
            {correlation.riskLifts.map((lift) => (
              <div key={lift.key} className="lift-row">
                <div>
                  <strong>{lift.label}</strong>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                    发生率 {Math.round(lift.exposedRate * 100)}% vs 平时{' '}
                    {Math.round(lift.controlRate * 100)}%
                  </div>
                </div>
                <span className={`badge ${lift.highlight ? 'warm' : ''}`}>
                  {lift.relativeRisk != null ? `${lift.relativeRisk}×` : '—'}
                </span>
              </div>
            ))}
          </div>
        )}

        {correlation.factors.map((f) => (
          <div key={f.key} className="dist-row">
            <span className="dist-name">{f.label}</span>
            <div className="dist-track">
              <div
                className={`dist-fill ${f.highlight ? 'high' : ''}`}
                style={{ width: `${Math.round(f.share * 100)}%` }}
              />
            </div>
            <span style={{ width: 52, textAlign: 'right', color: 'var(--text-secondary)' }}>
              {Math.round(f.share * 100)}%
            </span>
          </div>
        ))}

        {correlation.topTags.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 6 }}>高频标签</div>
            <div className="chip-row">
              {correlation.topTags.map((t) => (
                <span key={t.tag} className="badge">
                  {t.tag} · {t.count}次
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {crossLinks.length > 0 && (
        <div className="card">
          <strong style={{ display: 'block', marginBottom: 8 }}>关联事件</strong>
          {crossLinks.map((link) => (
            <div key={`${link.sourceTopicId}-${link.lagDays}`} className="lift-row">
              <div>
                <strong>
                  {link.sourceTopicName} → {link.lagLabel}
                </strong>
                <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                  共现 {link.coOccurrenceDays}/{link.exposedDays} 天（平时{' '}
                  {Math.round(link.controlRate * 100)}%）
                </div>
              </div>
              <span className={`badge ${link.highlight ? 'warm' : ''}`}>
                {link.relativeRisk != null ? `${link.relativeRisk}×` : `${Math.round(link.exposedRate * 100)}%`}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="entry-top" style={{ marginBottom: 8 }}>
          <strong>AI 总结</strong>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn-ghost" onClick={() => setShowDigest((v) => !v)}>
              {showDigest ? '收起摘要' : '查看摘要'}
            </button>
            <button
              className="btn-primary"
              disabled={generating || !activeTopic}
              onClick={() => void handleGenerateAi()}
            >
              {generating ? (thinking ? '思考中…' : '生成中…') : comparisonDigest ? '生成对比总结' : '生成总结'}
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            marginBottom: 8,
            fontSize: 12,
            color: 'var(--text-secondary)',
          }}
        >
          <span>
            {correlation.isSufficientSample
              ? `当前 ${correlation.sampleCount} 条，已达建议样本量`
              : `建议累计 ${MIN_SAMPLE_FOR_INSIGHTS} 条以上规律更稳健（当前 ${correlation.sampleCount} 条，可先试跑）`}
          </span>
          <button
            className={`chip ${includeNotes ? 'active' : ''}`}
            onClick={() => setIncludeNotes((v) => !v)}
          >
            {includeNotes ? `包含备注（${notedCount} 条）` : '不包含备注'}
          </button>
        </div>

        {showDigest && <pre className="pre-box">{digestPreview}</pre>}

        {topicReports.length > 0 && (
          <div className="chip-row" style={{ marginTop: 10 }}>
            {topicReports.slice(0, 6).map((rep) => (
              <button
                key={rep.id}
                className={`chip ${activeReport?.id === rep.id ? 'active' : ''}`}
                onClick={() => setSelectedReportId(rep.id)}
              >
                {rep.periodKey}
              </button>
            ))}
          </div>
        )}

        {generating ? (
          <div className="report-box">
            <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 6 }}>
              {thinking
                ? '模型正在思考…'
                : aiConfig.streamEnabled === false
                  ? '正在等待模型返回…'
                  : '正在实时接收分析内容…'}
            </div>
            {streamingText || '等待模型输出…'}
          </div>
        ) : activeReport ? (
          <div className="report-box">
            <div className="entry-top" style={{ marginBottom: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                {activeReport.periodKey} · {activeReport.modelName ?? 'AI'}
              </span>
              <button
                className="btn-pill"
                onClick={() =>
                  downloadText(
                    `ji-report-${activeReport.periodKey}.md`,
                    formatReportAsMarkdown(activeReport, activeTopic?.name ?? '事件')
                  )
                }
              >
                导出
              </button>
            </div>
            {activeReport.markdownContent}
          </div>
        ) : (
          <div style={{ fontSize: 13, color: 'var(--text-tertiary)', marginTop: 6 }}>
            点击「生成总结」获取当前周期的 AI 规律解读
          </div>
        )}
      </div>
    </div>
  );
}
