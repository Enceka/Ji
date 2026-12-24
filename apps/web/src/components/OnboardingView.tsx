import React, { useState } from 'react';
import { useWebApp } from '@/state/WebAppContext';

const ICON_CHOICES = ['📝', '✦', '☀️', '🌙', '☕', '🌿', '🏃', '⭐'];

export function OnboardingView() {
  const { createTopic, completeOnboarding } = useWebApp();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('📝');
  const [quantified, setQuantified] = useState(false);
  const [tagsText, setTagsText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      const quickTags = tagsText
        .split(/[,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 8);
      await createTopic({
        name: trimmed,
        icon,
        severityScale: quantified ? 5 : 1,
        quickTags,
      });
      await completeOnboarding();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
        background: 'var(--bg-app)',
      }}
    >
      <div style={{ width: '100%', maxWidth: 440 }}>
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div
            className="brand-mark"
            style={{ width: 48, height: 48, fontSize: 22, margin: '0 auto 10px' }}
          >
            记
          </div>
          <h1 style={{ fontSize: 24, margin: '0 0 6px' }}>欢迎使用「记」</h1>
          <p style={{ fontSize: 13, color: 'var(--text-tertiary)', margin: 0 }}>
            随手记下生活里的点滴，慢慢看见规律
          </p>
        </div>

        <div className="card" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <span style={{ color: 'var(--accent)', fontWeight: 700 }}>✦</span>
              <span>
                <strong>自由定义事件</strong> · 记录任何你想追踪的事
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <span style={{ color: 'var(--accent)', fontWeight: 700 }}>☁</span>
              <span>
                <strong>自动补充气象</strong> · 记录时附带温湿度与空气质量
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <span style={{ color: 'var(--accent)', fontWeight: 700 }}>◈</span>
              <span>
                <strong>按期复盘规律</strong> · 支持月度、季度、年度与对比
              </span>
            </div>
          </div>
        </div>

        <div className="card">
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>
            创建第一个事件
          </div>

          <div className="field">
            <label>事件名称</label>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreate();
              }}
              placeholder="输入事件名称"
              autoFocus
            />
          </div>

          <div className="field">
            <label>图标</label>
            <div className="chip-row">
              {ICON_CHOICES.map((em) => (
                <button
                  key={em}
                  type="button"
                  className={`chip ${icon === em ? 'active' : ''}`}
                  onClick={() => setIcon(em)}
                >
                  {em}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>记录方式</label>
            <div className="chip-row">
              <button
                type="button"
                className={`chip ${!quantified ? 'active' : ''}`}
                onClick={() => setQuantified(false)}
              >
                仅记次数
              </button>
              <button
                type="button"
                className={`chip ${quantified ? 'active' : ''}`}
                onClick={() => setQuantified(true)}
              >
                1–5 级程度
              </button>
            </div>
          </div>

          <div className="field">
            <label>常用标签（选填，空格或逗号分隔）</label>
            <input
              className="input"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="输入常用标签，用空格分隔"
            />
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <button
              type="button"
              className="btn-ghost"
              style={{ flex: 1 }}
              disabled={submitting}
              onClick={() => void completeOnboarding()}
            >
              先逛逛
            </button>
            <button
              type="button"
              className="btn-primary"
              style={{ flex: 2 }}
              disabled={!name.trim() || submitting}
              onClick={() => void handleCreate()}
            >
              {submitting ? '创建中…' : '创建并开始'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
