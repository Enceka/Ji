import React, { useState } from 'react';
import { OnboardingView } from '@/components/OnboardingView';
import { InsightsPage } from '@/pages/InsightsPage';
import { RecordPage } from '@/pages/RecordPage';
import { ReviewPage } from '@/pages/ReviewPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { useWebApp, WebAppProvider } from '@/state/WebAppContext';

type TabKey = 'record' | 'review' | 'insights' | 'settings';

const NAV_ITEMS: Array<{ key: TabKey; label: string; icon: string }> = [
  { key: 'record', label: '记录', icon: '✦' },
  { key: 'review', label: '回顾', icon: '◫' },
  { key: 'insights', label: '规律', icon: '◈' },
  { key: 'settings', label: '设置', icon: '⚙' },
];

function Shell() {
  const { ready, needsOnboarding, allEntries } = useWebApp();
  const [tab, setTab] = useState<TabKey>('record');

  if (ready && needsOnboarding) {
    return <OnboardingView />;
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div>
          <div className="logo-row">
            <span className="brand-mark">记</span>
            <span className="brand-name">记</span>
          </div>
          <nav className="side-nav">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                className={`side-btn ${tab === item.key ? 'active' : ''}`}
                onClick={() => setTab(item.key)}
              >
                <span>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>
        <div className="side-footer">累计 {allEntries.length} 条记录</div>
      </aside>

      <main className="main-area">
        {!ready ? (
          <div className="page-inner" style={{ color: 'var(--text-tertiary)', paddingTop: 40 }}>
            加载中…
          </div>
        ) : (
          <>
            {tab === 'record' && <RecordPage />}
            {tab === 'review' && <ReviewPage />}
            {tab === 'insights' && <InsightsPage />}
            {tab === 'settings' && <SettingsPage />}
          </>
        )}
      </main>

      <nav className="bottom-nav">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.key}
            className={`tab-btn ${tab === item.key ? 'active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            <span style={{ fontSize: 16 }}>{item.icon}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

export function App() {
  return (
    <WebAppProvider>
      <Shell />
    </WebAppProvider>
  );
}
