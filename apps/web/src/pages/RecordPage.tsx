import { tileColors } from '@/appearance';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EntryDetailModal, QuickRecordModal, TopicManageModal, type QuickTimePreset } from '@/components/Modals';
import { defaultSeverityLabels, TopicIcon } from '@/components/TopicIcon';
import type { EntryWithContext, EventTopic } from '@/db/types';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';
import { useWebApp } from '@/state/WebAppContext';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const SEV_COLORS = ['var(--sev-0)', 'var(--sev-1)', 'var(--sev-2)', 'var(--sev-3)', 'var(--sev-4)', 'var(--sev-5)'];
const SEV_LABELS = ['', '轻微', '偏轻', '中度', '较重', '严重'];

function formatHeaderDate(now: Date): string {
  return `${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS[now.getDay()]}`;
}

function formatEntryTime(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `今天 ${hh}:${mm}`;
  }
  const y = new Date(now.getTime() - 86400000);
  if (
    d.getFullYear() === y.getFullYear() &&
    d.getMonth() === y.getMonth() &&
    d.getDate() === y.getDate()
  ) {
    return `昨天 ${hh}:${mm}`;
  }
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

function QuickMenu({ topics, open, manage }: {
  topics: EventTopic[];
  open: (topic: EventTopic) => void;
  manage: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const dismiss = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) setExpanded(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [expanded]);

  function close() {
    setExpanded(false);
    button.current?.focus();
  }

  return (
    <div className="quick-menu" ref={menu} onKeyDown={(event) => {
      if (event.key === 'Escape') close();
    }}>
      <button ref={button} className="glass-add" aria-label="记一笔" aria-expanded={expanded}
        onClick={() => topics.length ? setExpanded(!expanded) : manage()}>
        ＋
      </button>
      {expanded && (
        <div className="quick-choices" onClick={close}>
          {topics.map((topic) => (
            <button key={topic.id} onClick={() => open(topic)}>
              <TopicIcon icon={topic.icon} size={20} />
              <span>{topic.name}</span>
            </button>
          ))}
          <button onClick={manage}>管理事件</button>
        </div>
      )}
    </div>
  );
}

export function RecordPage() {
  const {
    interfaceStyle,
    topics,
    allTopics,
    topicSeverityLabels,
    monthCounts,
    recentEntries,
    yesterdayPrompt,
    defaultCity,
    enrichingEntryIds,
    recordEvent,
    updateEntry,
    retryEnrichment,
    createTopic,
    updateTopic,
    deleteTopic,
    deleteEntry,
    dismissYesterdayPrompt,
  } = useWebApp();

  const [quickTopic, setQuickTopic] = useState<EventTopic | null>(null);
  const [quickPreset, setQuickPreset] = useState<QuickTimePreset>('now');
  const [detailEntry, setDetailEntry] = useState<EntryWithContext | null>(null);
  const [manageOpen, setManageOpen] = useState(false);

  const today = useMemo(() => new Date(), []);

  const openQuick = (topic: EventTopic, preset: QuickTimePreset = 'now') => {
    setQuickTopic(topic);
    setQuickPreset(preset);
  };

  return (
    <div className="page-inner">
      <div className="page-header record-header">
        {interfaceStyle.id === 'glass' ? (
          <>
            <div>
              <h1 className="page-title">{today.getMonth() + 1}月{today.getDate()}日</h1>
              <div className="page-date">{today.toLocaleDateString('zh-CN', { weekday: 'long' })}</div>
            </div>
            <QuickMenu topics={topics} open={openQuick} manage={() => setManageOpen(true)} />
          </>
        ) : (
          <>
            <div>
              <div className="page-date">{formatHeaderDate(today)}</div>
              <h1 className="page-title">记录</h1>
            </div>
            {topics[0] && (
              <button className="btn-primary" aria-label="记一笔" onClick={() => openQuick(topics[0], 'now')}>
                ＋{interfaceStyle.topicLayout !== 'list' && ' 记一笔'}
              </button>
            )}
          </>
        )}
      </div>

      {yesterdayPrompt && (
        <div className="banner">
          <div className="banner-title">昨天未记「{yesterdayPrompt.topic.name}」</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              className="btn-warm"
              onClick={() => openQuick(yesterdayPrompt.topic, 'yesterday')}
            >
              补记昨天
            </button>
            <button className="btn-link" onClick={() => void dismissYesterdayPrompt()}>
              无事
            </button>
          </div>
        </div>
      )}

      <div className="section-row">
        <span>常用事件</span>
        <button className="section-action" onClick={() => setManageOpen(true)}>
          管理
        </button>
      </div>

      {topics.length === 0 ? (
        <div className="card" style={{ textAlign: 'center', padding: '24px 16px' }}>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>还没有常用事件</div>
          <button className="btn-primary" onClick={() => setManageOpen(true)}>
            ＋ 新建第一个事件
          </button>
        </div>
      ) : (
        <div className="topic-grid">
          {topics.map((t, idx) => (
            <button
              key={t.id}
              className="topic-card"
              style={{ '--tile': tileColors[idx % tileColors.length] } as React.CSSProperties}
              onClick={() => openQuick(t, 'now')}
            >
              <div className="topic-head">
                <span className="topic-icon">
                  <TopicIcon icon={t.icon} size={interfaceStyle.id === 'glass' ? 30 : 24} />
                </span>
                <span aria-hidden="true" className="topic-plus">＋</span>
              </div>
              <div className="topic-name">{t.name}</div>
              <div className="topic-meta">本月 {monthCounts[t.id] ?? 0} 次</div>
            </button>
          ))}
        </div>
      )}

      {recentEntries.length > 0 && (
        <div className="section-row">
          <span>最近记录</span>
          <span>{recentEntries.length} 条</span>
        </div>
      )}

      {recentEntries.map((item) => {
        const weather = mergeContextSnapshots(item.contexts);
        const isEnriching = Boolean(enrichingEntryIds[item.entry.id]);
        const sev = Math.min(5, Math.max(1, item.entry.severity));
        return (
          <div
            key={item.entry.id}
            className="entry-card"
            role="button"
            tabIndex={0}
            onClick={() => setDetailEntry(item)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setDetailEntry(item);
              }
            }}
          >
            <div className="entry-top">
              <div className="entry-title-group">
                {(item.topic?.severityScale ?? 5) > 1 && (
                  <span className="sev-dot" style={{ background: SEV_COLORS[sev] }} />
                )}
                <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <TopicIcon icon={item.topic?.icon} size={16} /> {item.topic?.name ?? '事件'}
                </strong>
                {(item.topic?.severityScale ?? 5) > 1 && (
                  <span className="badge">
                    {sev}级·
                    {topicSeverityLabels[item.entry.topicId]?.[sev - 1] ??
                      defaultSeverityLabels(item.topic?.severityScale ?? 5)[sev - 1] ??
                      SEV_LABELS[sev]}
                  </span>
                )}
                {item.entry.isBackfill && <span className="badge warm">补记</span>}
              </div>
              <span style={{ fontSize: 12, color: 'var(--text-tertiary)', whiteSpace: 'nowrap' }}>
                {formatEntryTime(item.entry.occurredAt)}
              </span>
            </div>

            {item.entry.tags.length > 0 && (
              <div className="chip-row" style={{ marginBottom: item.entry.note ? 6 : 0 }}>
                {item.entry.tags.map((tag) => (
                  <span key={tag} className="badge">
                    {tag}
                  </span>
                ))}
              </div>
            )}

            {item.entry.note && (
              <div className="entry-note">{item.entry.note}</div>
            )}

            <div className={weather ? 'ctx-bar' : 'ctx-action'}>
              {weather ? (
                <div className="chip-row">
                  {weather.locationLabel && <span className="ctx-chip">{weather.locationLabel}</span>}
                  {weather.weatherText && <span className="ctx-chip">{weather.weatherText}</span>}
                  {weather.temperatureC != null && (
                    <span className="ctx-chip">{weather.temperatureC}°C</span>
                  )}
                  {weather.humidityPct != null && (
                    <span className="ctx-chip">湿度 {Math.round(weather.humidityPct)}%</span>
                  )}
                  {weather.tempDelta24hC != null && (
                    <span className="ctx-chip">温差 {weather.tempDelta24hC}°C</span>
                  )}
                  {weather.pm25 != null && (
                    <span className="ctx-chip">PM2.5 {Math.round(weather.pm25)}</span>
                  )}
                  {weather.pressureDelta24hHpa != null && Math.abs(weather.pressureDelta24hHpa) >= 4 && (
                    <span className="ctx-chip">
                      气压 {weather.pressureDelta24hHpa > 0 ? '+' : ''}
                      {weather.pressureDelta24hHpa}hPa
                    </span>
                  )}
                  {weather.allergyCategory && (
                    <span className="ctx-chip">过敏 {weather.allergyCategory}</span>
                  )}
                  {weather.pm10 != null && weather.pm10 > 80 && (
                    <span className="ctx-chip">PM10 {Math.round(weather.pm10)}</span>
                  )}
                  {weather.dust != null && weather.dust >= 50 && (
                    <span className="ctx-chip">扬沙 {Math.round(weather.dust)}</span>
                  )}
                  {weather.uvIndex != null && weather.uvIndex >= 5 && (
                    <span className="ctx-chip">紫外线 {weather.uvIndex.toFixed(1)}</span>
                  )}
                  {weather.sleepHours != null && (
                    <span className="ctx-chip">睡眠 {weather.sleepHours.toFixed(1)}h</span>
                  )}
                  {weather.steps != null && (
                    <span className="ctx-chip">步数 {Math.round(weather.steps)}</span>
                  )}
                  {weather.restingHr != null && (
                    <span className="ctx-chip">心率 {Math.round(weather.restingHr)}</span>
                  )}
                </div>
              ) : (
                isEnriching && <span>正在获取天气…</span>
              )}

              {!weather && !isEnriching && (
                <button
                  className="btn-pill"
                  onClick={(e) => {
                    e.stopPropagation();
                    void retryEnrichment(item.entry.id);
                  }}
                >
                  补充天气
                </button>
              )}
            </div>
          </div>
        );
      })}

      <QuickRecordModal
        topic={quickTopic}
        severityLabels={quickTopic ? topicSeverityLabels[quickTopic.id] : undefined}
        initialPreset={quickPreset}
        defaultCity={defaultCity}
        onClose={() => setQuickTopic(null)}
        onSubmit={async (payload) => {
          await recordEvent(payload);
        }}
      />

      <EntryDetailModal
        item={detailEntry}
        severityLabels={detailEntry ? topicSeverityLabels[detailEntry.entry.topicId] : undefined}
        onClose={() => setDetailEntry(null)}
        onSave={async (id, patch, refetch, city) => {
          await updateEntry(id, patch, refetch, city);
        }}
        onRefetch={retryEnrichment}
        onDelete={deleteEntry}
      />

      <TopicManageModal
        visible={manageOpen}
        topics={allTopics}
        topicSeverityLabels={topicSeverityLabels}
        onClose={() => setManageOpen(false)}
        onUpdate={updateTopic}
        onCreate={async (input, labels) => {
          await createTopic(input, labels);
        }}
        onDelete={deleteTopic}
      />
    </div>
  );
}
