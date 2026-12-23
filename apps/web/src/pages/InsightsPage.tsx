import React, { useMemo, useState } from 'react';
import { TopicIcon } from '@/components/TopicIcon';
import type { ReportPeriodType } from '@/db/types';
import { buildAnalysisDigest } from '@/domain/ai/digestBuilder';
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
    syncWeatherBaseline,
    generateAiReport,
  } = useWebApp();

  const now = useMemo(() => new Date(), []);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [periodType, setPeriodType] = useState<ReportPeriodType>('year');
  const [includeNotes, setIncludeNotes] = useState(true);
  const [showDigest, setShowDigest] = useState(false);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const activeTopic = useMemo(
    () => topics.find((t) => t.id === selectedTopicId) ?? topics[0] ?? null,
    [topics, selectedTopicId]
  );

  const { periodKey, filteredEntries } = useMemo(() => {
    const y = now.getFullYear();
    const m = now.getMonth();
    const q = Math.floor(m / 3) + 1;
    let startMs = new Date(y, 0, 1).getTime();
    let endMs = new Date(y, 11, 31, 23, 59, 59, 999).getTime();
    let key = String(y);
    if (periodType === 'month') {
      startMs = new Date(y, m, 1).getTime();
      endMs = new Date(y, m + 1, 0, 23, 59, 59, 999).getTime();
      key = `${y}-${String(m + 1).padStart(2, '0')}`;
    } else if (periodType === 'quarter') {
      startMs = new Date(y, (q - 1) * 3, 1).getTime();
      endMs = new Date(y, q * 3, 0, 23, 59, 59, 999).getTime();
      key = `${y}-Q${q}`;
    }
    const list = activeTopic
      ? allEntries.filter(
          (x) =>
            x.entry.topicId === activeTopic.id &&
            x.entry.occurredAt >= startMs &&
            x.entry.occurredAt <= endMs
        )
      : [];
    return { periodKey: key, filteredEntries: list };
  }, [activeTopic, allEntries, periodType, now]);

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

  const digestPreview = useMemo(() => {
    if (!activeTopic) return '';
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
  }, [activeTopic, periodType, periodKey, filteredEntries, weatherBaselines, crossLinks, includeNotes]);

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
      });
      setSelectedReportId(created.id);
      setNotice('已生成并保存分析总结');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '生成失败，请检查设置');
    } finally {
      setGenerating(false);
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
              {generating ? '生成中…' : '生成总结'}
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

        {activeReport ? (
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
