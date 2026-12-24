import React, { useState } from 'react';
import { GlassDock } from '@/components/GlassDock';
import { OnboardingView } from '@/components/OnboardingView';
import { InsightsPage } from '@/pages/InsightsPage';
import { RecordPage } from '@/pages/RecordPage';
import { ReviewPage } from '@/pages/ReviewPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { useWebApp, WebAppProvider } from '@/state/WebAppContext';

type TabKey = 'record' | 'review' | 'insights' | 'settings';

const NAV_ITEMS: Array<{ key: TabKey; label: string }> = [
  { key: 'record', label: '记录' },
  { key: 'review', label: '回顾' },
  { key: 'insights', label: '规律' },
  { key: 'settings', label: '设置' },
];

function Shell() {
  const { ready, needsOnboarding, allEntries, interfaceStyle } = useWebApp();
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
          </div>
          <nav className="side-nav">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                aria-current={tab === item.key ? 'page' : undefined}
                className={`side-btn ${tab === item.key ? 'active' : ''}`}
                onClick={() => setTab(item.key)}
              >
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

      {interfaceStyle.id === 'glass' ? (
        <GlassDock
          labels={NAV_ITEMS.map((item) => item.label)}
          current={NAV_ITEMS.findIndex((item) => item.key === tab)}
          select={(index) => setTab(NAV_ITEMS[index].key)}
        />
      ) : (
        <nav className="bottom-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              aria-current={tab === item.key ? 'page' : undefined}
              className={`tab-btn ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      )}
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
