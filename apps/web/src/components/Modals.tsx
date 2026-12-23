import React, { useEffect, useState } from 'react';
import type { EntryWithContext, EventTopic } from '@/db/types';
import { PRESET_CITIES, searchCities, type PresetCity } from '@/domain/context/cities';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';
import { formatLocalDateKey, type UpdateTopicInput } from '@/domain/recording/recordingService';

const SEV_LABELS: Record<number, string> = {
  1: '轻微',
  2: '偏轻',
  3: '中度',
  4: '较重',
  5: '严重',
};

const DAY_SLOTS = [
  { label: '晨起', hour: 8 },
  { label: '午间', hour: 13 },
  { label: '傍晚', hour: 19 },
  { label: '深夜', hour: 23 },
] as const;

const ICON_CHOICES = ['🌬️', '☁️', '☕', '🌙', '🏃', '💊', '🌿', '✦'];

export type QuickTimePreset = 'now' | 'morning' | 'yesterday' | 'custom';

function parseDateHour(dateKey: string, hour: number): number {
  const m = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return Date.now();
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour, 0, 0, 0).getTime();
}

export function QuickRecordModal({
  topic,
  initialPreset = 'now',
  customMs,
  defaultCity,
  onClose,
  onSubmit,
}: {
  topic: EventTopic | null;
  initialPreset?: QuickTimePreset;
  customMs?: number;
  defaultCity: PresetCity;
  onClose: () => void;
  onSubmit: (p: {
    topicId: string;
    occurredAt: number;
    isBackfill: boolean;
    severity: number;
    tags: string[];
    note: string;
    overrideCity?: PresetCity | null;
  }) => Promise<void>;
}) {
  const [preset, setPreset] = useState<QuickTimePreset>(initialPreset);
  const [dateKey, setDateKey] = useState(formatLocalDateKey(Date.now() - 2 * 86400000));
  const [hour, setHour] = useState(9);
  const [severity, setSeverity] = useState(3);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [overrideCity, setOverrideCity] = useState<PresetCity | null>(null);
  const [cityQuery, setCityQuery] = useState('');
  const [cityResults, setCityResults] = useState<PresetCity[]>([]);
  const [cityOpen, setCityOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!topic) return;
    setPreset(initialPreset);
    setDateKey(formatLocalDateKey(customMs ?? Date.now() - 2 * 86400000));
    setHour(9);
    setSeverity(Math.min(3, Math.max(1, topic.severityScale)));
    setTags([]);
    setNote('');
    setOverrideCity(null);
    setCityQuery('');
    setCityResults([]);
    setCityOpen(false);
  }, [topic, initialPreset, customMs]);

  if (!topic) return null;

  const isBackfill = preset === 'yesterday' || preset === 'custom';
  const levels = Array.from({ length: Math.max(1, topic.severityScale) }, (_, i) => i + 1);
  const activeCity = overrideCity ?? defaultCity;

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const now = new Date();
      let occurredAt = now.getTime();
      if (preset === 'morning') {
        occurredAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 8, 30).getTime();
      } else if (preset === 'yesterday') {
        const y = new Date(now.getTime() - 86400000);
        occurredAt = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 9, 0).getTime();
      } else if (preset === 'custom') {
        occurredAt = parseDateHour(dateKey, hour);
      }
      await onSubmit({
        topicId: topic.id,
        occurredAt,
        isBackfill,
        severity: topic.severityScale <= 1 ? 1 : severity,
        tags,
        note,
        overrideCity,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="entry-top" style={{ marginBottom: 12 }}>
          <strong>
            {topic.icon} {topic.name}
          </strong>
          <button className="btn-pill muted" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="field">
          <label>时间</label>
          <div className="chip-row">
            {(
              [
                ['now', '刚刚'],
                ['morning', '今早'],
                ['yesterday', '昨天'],
                ['custom', '指定日期'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                className={`chip ${preset === k ? 'active' : ''}`}
                onClick={() => setPreset(k)}
              >
                {label}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
              <input
                type="date"
                className="input"
                value={dateKey}
                onChange={(e) => setDateKey(e.target.value)}
              />
              <div className="chip-row">
                {DAY_SLOTS.map((s) => (
                  <button
                    key={s.label}
                    className={`chip ${hour === s.hour ? 'active' : ''}`}
                    onClick={() => setHour(s.hour)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {topic.severityScale > 1 && (
          <div className="field">
            <label>程度</label>
            <div className="sev-grid">
              {levels.map((lv) => (
                <button
                  key={lv}
                  className={`sev-btn ${severity === lv ? 'active' : ''}`}
                  onClick={() => setSeverity(lv)}
                >
                  <strong>{lv}</strong>
                  <span>{SEV_LABELS[lv] ?? `${lv}级`}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {topic.quickTags.length > 0 && (
          <div className="field">
            <label>标签</label>
            <div className="chip-row">
              {topic.quickTags.map((t) => (
                <button
                  key={t}
                  className={`chip ${tags.includes(t) ? 'active' : ''}`}
                  onClick={() =>
                    setTags((prev) =>
                      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
                    )
                  }
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="field">
          <label>备注</label>
          <input
            className="input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="选填，一句话记录当时情况"
          />
        </div>

        <div
          style={{
            background: 'var(--bg-subtle)',
            borderRadius: 10,
            padding: '8px 11px',
            fontSize: 12,
            color: 'var(--text-secondary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            marginBottom: 14,
          }}
        >
          <span>{isBackfill ? '☁️ 补记自动补充对应日期历史天气' : '☁️ 保存后自动补充当前天气'}</span>
          <button className="btn-pill" onClick={() => setCityOpen((v) => !v)}>
            {activeCity.label} ▾
          </button>
        </div>

        {cityOpen && (
          <div style={{ marginBottom: 14 }}>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <input
                className="input"
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
                placeholder="输入城市名搜索"
              />
              <button
                className="btn-ghost"
                onClick={async () => {
                  if (cityQuery.trim()) setCityResults(await searchCities(cityQuery));
                }}
              >
                搜索
              </button>
            </div>
            <div className="chip-row">
              {(cityResults.length > 0 ? cityResults : PRESET_CITIES).map((c) => (
                <button
                  key={`${c.key}-${c.label}`}
                  className={`chip ${activeCity.key === c.key ? 'active' : ''}`}
                  onClick={() => {
                    setOverrideCity(c);
                    setCityOpen(false);
                  }}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn-ghost" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" style={{ flex: 1 }} disabled={saving} onClick={() => void handleSave()}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EntryDetailModal({
  item,
  onClose,
  onSave,
  onRefetch,
  onDelete,
}: {
  item: EntryWithContext | null;
  onClose: () => void;
  onSave: (
    entryId: string,
    patch: { occurredAt: number; severity: number; tags: string[]; note: string },
    refetch: boolean,
    overrideCityKey?: string | null
  ) => Promise<void>;
  onRefetch: (entryId: string, overrideCityKey?: string | null) => Promise<boolean>;
  onDelete: (entryId: string) => Promise<void>;
}) {
  const [dateKey, setDateKey] = useState('');
  const [hour, setHour] = useState(9);
  const [severity, setSeverity] = useState(3);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [overrideCityKey, setOverrideCityKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!item) return;
    setDateKey(formatLocalDateKey(item.entry.occurredAt));
    setHour(new Date(item.entry.occurredAt).getHours());
    setSeverity(item.entry.severity);
    setTags(item.entry.tags);
    setNote(item.entry.note);
    setOverrideCityKey(null);
    setConfirmDelete(false);
  }, [item]);

  if (!item) return null;
  const weather = mergeContextSnapshots(item.contexts);
  const scale = Math.max(1, item.topic?.severityScale ?? 5);
  const allTags = Array.from(new Set([...(item.topic?.quickTags ?? []), ...item.entry.tags]));

  const handleSave = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const nextMs = parseDateHour(dateKey, hour);
      const changed = formatLocalDateKey(nextMs) !== formatLocalDateKey(item.entry.occurredAt);
      await onSave(
        item.entry.id,
        { occurredAt: nextMs, severity, tags, note },
        changed || overrideCityKey !== null,
        overrideCityKey
      );
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="entry-top" style={{ marginBottom: 12 }}>
          <strong>{item.topic?.icon ?? '✦'} 编辑记录</strong>
          <button className="btn-pill muted" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="field">
          <label>日期</label>
          <input type="date" className="input" value={dateKey} onChange={(e) => setDateKey(e.target.value)} />
        </div>

        {scale > 1 && (
          <div className="field">
            <label>程度</label>
            <div className="sev-grid">
              {Array.from({ length: scale }, (_, i) => i + 1).map((lv) => (
                <button
                  key={lv}
                  className={`sev-btn ${severity === lv ? 'active' : ''}`}
                  onClick={() => setSeverity(lv)}
                >
                  <strong>{lv}</strong>
                  <span>{SEV_LABELS[lv] ?? `${lv}级`}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {allTags.length > 0 && (
          <div className="field">
            <label>标签</label>
            <div className="chip-row">
              {allTags.map((t) => (
                <button
                  key={t}
                  className={`chip ${tags.includes(t) ? 'active' : ''}`}
                  onClick={() =>
                    setTags((prev) =>
                      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
                    )
                  }
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="field">
          <label>备注</label>
          <textarea
            className="input"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div
          style={{
            background: 'var(--bg-subtle)',
            borderRadius: 10,
            padding: 12,
            marginBottom: 14,
            fontSize: 12,
          }}
        >
          <div className="entry-top" style={{ marginBottom: 6 }}>
            <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>当时天气</span>
            <button
              className="btn-pill"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onRefetch(item.entry.id, overrideCityKey);
                } finally {
                  setBusy(false);
                }
              }}
            >
              重拉天气
            </button>
          </div>
          {weather ? (
            <div className="chip-row">
              {weather.locationLabel && <span className="ctx-chip">{weather.locationLabel}</span>}
              {weather.weatherText && <span className="ctx-chip">{weather.weatherText}</span>}
              {weather.temperatureC != null && <span className="ctx-chip">{weather.temperatureC}°C</span>}
              {weather.humidityPct != null && (
                <span className="ctx-chip">湿度 {Math.round(weather.humidityPct)}%</span>
              )}
              {weather.tempDelta24hC != null && (
                <span className="ctx-chip">温差 {weather.tempDelta24hC}°C</span>
              )}
              {weather.pm25 != null && <span className="ctx-chip">PM2.5 {Math.round(weather.pm25)}</span>}
            </div>
          ) : (
            <span style={{ color: 'var(--text-tertiary)' }}>暂无天气，点击重拉天气补充</span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button
            className="btn-ghost"
            style={{
              color: confirmDelete ? '#fff' : 'var(--danger)',
              background: confirmDelete ? 'var(--danger)' : 'var(--bg-surface)',
              borderColor: confirmDelete ? 'var(--danger)' : 'var(--border-subtle)',
            }}
            onClick={async () => {
              if (!confirmDelete) {
                setConfirmDelete(true);
                return;
              }
              await onDelete(item.entry.id);
              onClose();
            }}
          >
            {confirmDelete ? '确认删除' : '删除'}
          </button>
          <button className="btn-primary" style={{ flex: 1 }} disabled={busy} onClick={() => void handleSave()}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

export function TopicManageModal({
  visible,
  topics,
  onClose,
  onUpdate,
  onCreate,
}: {
  visible: boolean;
  topics: EventTopic[];
  onClose: () => void;
  onUpdate: (id: string, patch: UpdateTopicInput) => Promise<void>;
  onCreate: (input: {
    name: string;
    icon: string;
    severityScale: number;
    quickTags: string[];
  }) => Promise<void>;
}) {
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🌿');
  const [scale, setScale] = useState(5);
  const [tagsRaw, setTagsRaw] = useState('');

  if (!visible) return null;

  const active = topics.filter((t) => !t.isArchived);
  const archived = topics.filter((t) => t.isArchived);

  const handleSave = async () => {
    if (!name.trim()) return;
    const quickTags = tagsRaw
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (editingId === 'new') {
      await onCreate({ name: name.trim(), icon, severityScale: scale, quickTags });
    } else if (editingId) {
      await onUpdate(editingId, { name: name.trim(), icon, severityScale: scale, quickTags });
    }
    setEditingId(null);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="entry-top" style={{ marginBottom: 12 }}>
          <strong>{editingId === 'new' ? '新增事件' : editingId ? '编辑事件' : '管理事件'}</strong>
          <button
            className="btn-pill muted"
            onClick={() => (editingId ? setEditingId(null) : onClose())}
          >
            {editingId ? '‹' : '✕'}
          </button>
        </div>

        {editingId ? (
          <>
            <div className="field">
              <label>名称</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <label>图标</label>
              <div className="chip-row">
                {ICON_CHOICES.map((ch) => (
                  <button
                    key={ch}
                    className={`chip ${icon === ch ? 'active' : ''}`}
                    onClick={() => setIcon(ch)}
                  >
                    {ch}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>程度档位</label>
              <div className="chip-row">
                {[
                  [1, '仅计次'],
                  [3, '3 级'],
                  [5, '5 级'],
                ].map(([v, label]) => (
                  <button
                    key={String(v)}
                    className={`chip ${scale === v ? 'active' : ''}`}
                    onClick={() => setScale(Number(v))}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>常用标签（逗号或顿号分隔）</label>
              <input className="input" value={tagsRaw} onChange={(e) => setTagsRaw(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn-ghost" onClick={() => setEditingId(null)}>
                返回
              </button>
              <button className="btn-primary" style={{ flex: 1 }} onClick={() => void handleSave()}>
                保存
              </button>
            </div>
          </>
        ) : (
          <>
            {active.map((t) => (
              <div key={t.id} className="setting-row">
                <div className="setting-info">
                  <div className="setting-title">
                    {t.icon} {t.name}
                  </div>
                  <div className="setting-desc">
                    {t.severityScale <= 1 ? '仅计次' : `${t.severityScale} 级`}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="btn-pill"
                    onClick={() => {
                      setEditingId(t.id);
                      setName(t.name);
                      setIcon(t.icon);
                      setScale(t.severityScale);
                      setTagsRaw(t.quickTags.join('、'));
                    }}
                  >
                    编辑
                  </button>
                  {active.length > 1 && (
                    <button
                      className="btn-pill muted"
                      onClick={() => void onUpdate(t.id, { isArchived: true })}
                    >
                      归档
                    </button>
                  )}
                </div>
              </div>
            ))}
            {archived.length > 0 && (
              <>
                <div className="section-row">已归档</div>
                {archived.map((t) => (
                  <div key={t.id} className="setting-row">
                    <span style={{ color: 'var(--text-tertiary)', fontSize: 14 }}>
                      {t.icon} {t.name}
                    </span>
                    <button
                      className="btn-pill muted"
                      onClick={() => void onUpdate(t.id, { isArchived: false })}
                    >
                      恢复
                    </button>
                  </div>
                ))}
              </>
            )}
            <button
              className="btn-primary"
              style={{ width: '100%', marginTop: 14 }}
              onClick={() => {
                setEditingId('new');
                setName('');
                setIcon('🌿');
                setScale(5);
                setTagsRaw('');
              }}
            >
              ＋ 新增事件
            </button>
          </>
        )}
      </div>
    </div>
  );
}
