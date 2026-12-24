/// <reference types="vite/client" />

export function registerOfflineServiceWorker(): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return;

  const register = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        window.addEventListener('online', () => {
          void reg.update().catch(() => {});
        });
      })
      .catch(() => {
        // Ignore registration errors in restricted contexts (e.g. insecure non-localhost HTTP)
      });
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}
