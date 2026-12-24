import React, { useMemo, useState } from 'react';
import { TopicIcon } from '@/components/TopicIcon';
import { QuickRecordModal } from '@/components/Modals';
import {
  buildMonthSummary,
  buildQuarterSummary,
  buildYearSummary,
} from '@/domain/analytics/aggregators';
import { formatLocalDateKey } from '@/domain/recording/recordingService';
import { useWebApp } from '@/state/WebAppContext';

type PeriodTab = 'month' | 'quarter' | 'year';

const WEEK_HEADERS = ['一', '二', '三', '四', '五', '六', '日'];
const SEV_BG = ['var(--sev-0)', 'var(--sev-1)', 'var(--sev-2)', 'var(--sev-3)', 'var(--sev-4)', 'var(--sev-5)'];

export function ReviewPage() {
  const { topics, topicSeverityLabels, allEntries, defaultCity, recordEvent } = useWebApp();
  const now = useMemo(() => new Date(), []);

  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [period, setPeriod] = useState<PeriodTab>('month');
  const [year, setYear] = useState(now.getFullYear());
  const [monthIndex, setMonthIndex] = useState(now.getMonth());
  const [quarter, setQuarter] = useState<1 | 2 | 3 | 4>(
    (Math.floor(now.getMonth() / 3) + 1) as 1 | 2 | 3 | 4
  );
  const [selectedDay, setSelectedDay] = useState<number>(now.getDate());
  const [selectedHmDate, setSelectedHmDate] = useState<string | null>(null);
  const [backfillMs, setBackfillMs] = useState<number | null>(null);

  const activeTopic = useMemo(
    () => topics.find((t) => t.id === selectedTopicId) ?? topics[0] ?? null,
    [topics, selectedTopicId]
  );

  const topicEntries = useMemo(
    () => (activeTopic ? allEntries.filter((x) => x.entry.topicId === activeTopic.id) : []),
    [allEntries, activeTopic]
  );

  const monthSummary = useMemo(
    () => buildMonthSummary(topicEntries, year, monthIndex),
    [topicEntries, year, monthIndex]
  );

  const quarterSummary = useMemo(
    () => buildQuarterSummary(topicEntries, year, quarter),
    [topicEntries, year, quarter]
  );

  const yearSummary = useMemo(
    () => buildYearSummary(topicEntries, year),
    [topicEntries, year]
  );

  const monthDays = useMemo(() => {
    const first = new Date(year, monthIndex, 1);
    const total = new Date(year, monthIndex + 1, 0).getDate();
    const leadingBlanks = (first.getDay() + 6) % 7;
    return { total, leadingBlanks };
  }, [year, monthIndex]);

  const selectedDayKey = useMemo(
    () => formatLocalDateKey(new Date(year, monthIndex, selectedDay, 12).getTime()),
    [year, monthIndex, selectedDay]
  );

  const selectedDayEntries = useMemo(
    () => topicEntries.filter((x) => formatLocalDateKey(x.entry.occurredAt) === selectedDayKey),
    [topicEntries, selectedDayKey]
  );

  const selectedHmCell = useMemo(
    () => yearSummary.heatmapDays.find((d) => d.dateKey === selectedHmDate) ?? null,
    [yearSummary.heatmapDays, selectedHmDate]
  );

  const stepMonth = (delta: number) => {
    const d = new Date(year, monthIndex + delta, 1);
    setYear(d.getFullYear());
    setMonthIndex(d.getMonth());
    setSelectedDay(1);
  };

  return (
    <div className="page-inner">
      <div className="page-header">
        <div>
          <h1 className="page-title">回顾</h1>
        </div>
      </div>

      {topics.length > 0 && (
        <div className="chip-row" style={{ marginBottom: 12 }}>
          {topics.map((t) => (
            <button
              key={t.id}
              className={`chip ${activeTopic?.id === t.id ? 'active' : ''}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
              onClick={() => setSelectedTopicId(t.id)}
            >
              <TopicIcon icon={t.icon} size={15} /> {t.name}
            </button>
          ))}
        </div>
      )}

      <div className="switcher">
        {(
          [
            ['month', '月度'],
            ['quarter', '季度'],
            ['year', '年度'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} className={period === k ? 'active' : ''} onClick={() => setPeriod(k)}>
            {label}
          </button>
        ))}
      </div>

      {period === 'month' && (
        <>
          <div className="entry-top" style={{ marginBottom: 12 }}>
            <button className="btn-ghost" onClick={() => stepMonth(-1)}>
              ‹ 上月
            </button>
            <strong>
              {year} 年 {monthIndex + 1} 月
            </strong>
            <button className="btn-ghost" onClick={() => stepMonth(1)}>
              下月 ›
            </button>
          </div>

          <div className="kpi-row">
            <div className="kpi-card">
              <div className="kpi-label">本月次数</div>
              <div className="kpi-val">{monthSummary.totalCount}</div>
              <div className="kpi-sub">
                较上月 {monthSummary.deltaFromPrev >= 0 ? `+${monthSummary.deltaFromPrev}` : monthSummary.deltaFromPrev}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">平均程度</div>
              <div className="kpi-val">{monthSummary.avgSeverity ?? '—'}</div>
              <div className="kpi-sub">1–{activeTopic?.severityScale ?? 5} 级</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">最长平稳</div>
              <div className="kpi-val">{monthSummary.longestClearStreakDays} 天</div>
              <div className="kpi-sub">连续无记录</div>
            </div>
          </div>

          <div className="card">
            <div className="cal-grid" style={{ marginBottom: 6 }}>
              {WEEK_HEADERS.map((w) => (
                <div
                  key={w}
                  style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-tertiary)' }}
                >
                  {w}
                </div>
              ))}
            </div>
            <div className="cal-grid">
              {Array.from({ length: monthDays.leadingBlanks }).map((_, i) => (
                <div key={`blank-${i}`} />
              ))}
              {Array.from({ length: monthDays.total }, (_, i) => i + 1).map((day) => {
                const maxSev = Math.min(5, monthSummary.dailyMaxSeverity[day] ?? 0);
                const isSelected = selectedDay === day;
                return (
                  <button
                    key={day}
                    className={`cal-cell ${isSelected ? 'selected' : ''}`}
                    style={{
                      background: SEV_BG[maxSev],
                      color: maxSev >= 4 ? '#fff' : 'var(--text-primary)',
                    }}
                    onClick={() => setSelectedDay(day)}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="card">
            <div className="entry-top" style={{ marginBottom: 8 }}>
              <strong>
                {monthIndex + 1}月{selectedDay}日（{selectedDayEntries.length} 条）
              </strong>
              {activeTopic && (
                <button
                  className="btn-pill"
                  onClick={() => setBackfillMs(new Date(year, monthIndex, selectedDay, 9).getTime())}
                >
                  ＋ 补记当日
                </button>
              )}
            </div>
            {selectedDayEntries.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>当天无记录</div>
            ) : (
              selectedDayEntries.map((item) => (
                <div
                  key={item.entry.id}
                  style={{
                    padding: '7px 0',
                    borderTop: '1px solid var(--border-subtle)',
                    fontSize: 13,
                  }}
                >
                  <div className="entry-top" style={{ marginBottom: 2 }}>
                    <span>
                      程度 {item.entry.severity} 级
                      {item.entry.tags.length > 0 ? ` · ${item.entry.tags.join('、')}` : ''}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
                      {String(new Date(item.entry.occurredAt).getHours()).padStart(2, '0')}:
                      {String(new Date(item.entry.occurredAt).getMinutes()).padStart(2, '0')}
                    </span>
                  </div>
                  {item.entry.note && (
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {item.entry.note}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </>
      )}

      {period === 'quarter' && (
        <>
          <div className="entry-top" style={{ marginBottom: 12 }}>
            <button className="btn-ghost" onClick={() => setYear((y) => y - 1)}>
              ‹ {year - 1}
            </button>
            <div className="seg">
              {([1, 2, 3, 4] as const).map((q) => (
                <button key={q} className={quarter === q ? 'active' : ''} onClick={() => setQuarter(q)}>
                  Q{q}
                </button>
              ))}
            </div>
            <button className="btn-ghost" onClick={() => setYear((y) => y + 1)}>
              {year + 1} ›
            </button>
          </div>

          <div className="kpi-row">
            <div className="kpi-card">
              <div className="kpi-label">本季次数</div>
              <div className="kpi-val">{quarterSummary.totalCount}</div>
              <div className="kpi-sub">
                {quarterSummary.deltaPct == null
                  ? '暂无环比'
                  : `较上季 ${quarterSummary.deltaPct >= 0 ? `+${quarterSummary.deltaPct}%` : `${quarterSummary.deltaPct}%`}`}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">高发时段</div>
              <div className="kpi-val">{quarterSummary.peakTimeLabel ?? '—'}</div>
              <div className="kpi-sub">平均 {quarterSummary.avgSeverity ?? '—'} 级</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">平均湿度</div>
              <div className="kpi-val">
                {quarterSummary.avgHumidityPct != null ? `${Math.round(quarterSummary.avgHumidityPct)}%` : '—'}
              </div>
              <div className="kpi-sub">发作日均值</div>
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>各月分布</div>
            <div className="bar-chart">
              {(() => {
                const maxVal = Math.max(1, ...quarterSummary.months.map((m) => m.count));
                return quarterSummary.months.map((m) => {
                  const barPx = m.count > 0 ? Math.max(8, Math.round((m.count / maxVal) * 88)) : 3;
                  return (
                    <div key={m.month} className="bar-col">
                      <span className="bar-val">{m.count > 0 ? m.count : ''}</span>
                      <div className="bar-track">
                        <div
                          className={`bar-fill ${m.count === 0 ? 'empty' : ''}`}
                          style={{ height: `${barPx}px` }}
                        />
                      </div>
                      <span className="bar-label">{m.label}</span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>时段分布</div>
            {quarterSummary.timeOfDayBuckets.map((b) => (
              <div key={b.label} className="dist-row">
                <span className="dist-name">{b.label}</span>
                <div className="dist-track">
                  <div className="dist-fill" style={{ width: `${Math.round(b.share * 100)}%` }} />
                </div>
                <span style={{ width: 48, textAlign: 'right', color: 'var(--text-secondary)' }}>
                  {b.count} 次
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {period === 'year' && (
        <>
          <div className="entry-top" style={{ marginBottom: 12 }}>
            <button className="btn-ghost" onClick={() => setYear((y) => y - 1)}>
              ‹ {year - 1} 年
            </button>
            <strong>{year} 年</strong>
            <button className="btn-ghost" onClick={() => setYear((y) => y + 1)}>
              {year + 1} 年 ›
            </button>
          </div>

          <div className="kpi-row">
            <div className="kpi-card">
              <div className="kpi-label">全年次数</div>
              <div className="kpi-val">{yearSummary.totalCount}</div>
              <div className="kpi-sub">覆盖 {yearSummary.activeDaysCount} 天</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">峰值月份</div>
              <div className="kpi-val">
                {yearSummary.peakMonth ? `${yearSummary.peakMonth.month} 月` : '—'}
              </div>
              <div className="kpi-sub">
                {yearSummary.peakMonth ? `${yearSummary.peakMonth.count} 次` : '暂无'}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">最长平稳</div>
              <div className="kpi-val">{yearSummary.longestClearStreakDays} 天</div>
              <div className="kpi-sub">连续无记录</div>
            </div>
          </div>

          <div className="card">
            <div className="entry-top" style={{ marginBottom: 8 }}>
              <strong style={{ fontSize: 13 }}>全年热力图</strong>
              <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                {selectedHmCell
                  ? `${selectedHmCell.label} · ${selectedHmCell.count}次${selectedHmCell.humidityPct != null ? ` · 湿度${Math.round(selectedHmCell.humidityPct)}%` : ''}`
                  : '点选方格查看当日'}
              </span>
            </div>
            <div className="hm-wrap">
              <div className="hm-grid">
                {yearSummary.heatmapDays.map((cell) => {
                  const sev = Math.min(5, cell.maxSeverity);
                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      title={`${cell.label} ${cell.count}次`}
                      className="hm-day"
                      style={{
                        background: SEV_BG[sev],
                        borderColor:
                          selectedHmDate === cell.dateKey ? 'var(--text-primary)' : 'transparent',
                      }}
                      onClick={() => setSelectedHmDate(cell.dateKey)}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          <div className="card">
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>12 个月趋势</div>
            <div className="bar-chart compact">
              {(() => {
                const maxVal = Math.max(1, ...yearSummary.monthlyCounts.map((m) => m.count));
                return yearSummary.monthlyCounts.map((m) => {
                  const barPx = m.count > 0 ? Math.max(8, Math.round((m.count / maxVal) * 88)) : 3;
                  return (
                    <div key={m.month} className="bar-col">
                      <span className="bar-val">{m.count > 0 ? m.count : ''}</span>
                      <div className="bar-track">
                        <div
                          className={`bar-fill ${m.count === 0 ? 'empty' : ''}`}
                          style={{ height: `${barPx}px` }}
                        />
                      </div>
                      <span className="bar-label">{m.month}</span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </>
      )}

      <QuickRecordModal
        topic={backfillMs != null ? activeTopic : null}
        severityLabels={activeTopic ? topicSeverityLabels[activeTopic.id] : undefined}
        initialPreset="custom"
        customMs={backfillMs ?? undefined}
        defaultCity={defaultCity}
        onClose={() => setBackfillMs(null)}
        onSubmit={async (payload) => {
          await recordEvent(payload);
        }}
      />
    </div>
  );
}
