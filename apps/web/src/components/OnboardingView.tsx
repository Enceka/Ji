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
    <main className="welcome">
      <div className="welcome-inner">
        <div className="logo-row">
          <span className="brand-mark">记</span>
          <h1 className="page-title">想记点什么？</h1>
        </div>
        <p>选一件常做的事，给它起个名字。</p>
        <p>记录时可附上天气，月底再回看规律。</p>
        <div className="welcome-form">
          <div className="field">
            <label htmlFor="first-name">事件名称</label>
            <input
              className="input"
              id="first-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreate();
              }}
              placeholder="例如，散步"
              autoFocus
            />
          </div>

          <div className="field">
            <label>图标</label>
            <div className="icon-choices">
              {ICON_CHOICES.map((em) => (
                <button
                  key={em}
                  aria-pressed={icon === em}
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
            <label htmlFor="first-tags">常用标签（选填）</label>
            <input
              className="input"
              id="first-tags"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="用空格或逗号分隔"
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
    </main>
  );
}
