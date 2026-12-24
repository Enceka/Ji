import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerOfflineServiceWorker } from './platform/pwa';
import './styles.css';

registerOfflineServiceWorker();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
