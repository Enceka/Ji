import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildServiceWorkerSource } from '@/platform/swTemplate';

interface MockResponse {
  ok: boolean;
  body: string;
  clone(): MockResponse;
}

function makeRes(body: string, ok = true): MockResponse {
  return {
    ok,
    body,
    clone() {
      return makeRes(body, ok);
    },
  };
}

describe('Web PWA Offline Service Worker', () => {
  it('precaches build assets, purges stale caches, serves offline shell/assets, and bypasses cross-origin APIs', async () => {
    const swCode = buildServiceWorkerSource({
      cacheVersion: 'abc1234567',
      precacheUrls: ['/', '/index.html', '/manifest.json', '/assets/index-hash1.js'],
    });

    const store = new Map<string, Map<string, MockResponse>>([
      ['ji-pwa-oldversion', new Map([['/index.html', makeRes('stale-html')]])],
      ['other-app-cache', new Map([['/keep', makeRes('keep')]])],
    ]);

    const keyOf = (req: string | { url: string }) => {
      const raw = typeof req === 'string' ? req : req.url;
      return raw.startsWith('http') ? new URL(raw).pathname : raw;
    };

    const cachesMock = {
      async open(name: string) {
        if (!store.has(name)) store.set(name, new Map());
        const bucket = store.get(name)!;
        return {
          async addAll(urls: string[]) {
            for (const u of urls) bucket.set(keyOf(u), makeRes(`cached:${u}`));
          },
          async put(req: string | { url: string }, res: MockResponse) {
            bucket.set(keyOf(req), res);
          },
        };
      },
      async keys() {
        return [...store.keys()];
      },
      async delete(name: string) {
        return store.delete(name);
      },
      async match(req: string | { url: string }) {
        const k = keyOf(req);
        for (const bucket of store.values()) {
          if (bucket.has(k)) return bucket.get(k);
        }
        return undefined;
      },
    };

    let online = true;
    let skipWaitingCalled = false;
    let claimed = false;
    const listeners = new Map<string, (ev: any) => void>();

    const sandbox: Record<string, unknown> = {
      URL,
      caches: cachesMock,
      fetch: async (req: string | { url: string }) => {
        if (!online) throw new Error('offline');
        return makeRes(`network:${keyOf(req)}`);
      },
      self: {
        location: { origin: 'https://ji.local' },
        addEventListener(type: string, cb: (ev: any) => void) {
          listeners.set(type, cb);
        },
        skipWaiting: async () => {
          skipWaitingCalled = true;
        },
        clients: {
          claim: async () => {
            claimed = true;
          },
        },
      },
    };
    vm.runInNewContext(swCode, sandbox);

    // 1. Install precaches all assets and skips waiting
    const installWaits: Promise<unknown>[] = [];
    listeners.get('install')!({ waitUntil: (p: Promise<unknown>) => installWaits.push(p) });
    await Promise.all(installWaits);
    expect(skipWaitingCalled).toBe(true);
    expect(store.get('ji-pwa-abc1234567')?.has('/assets/index-hash1.js')).toBe(true);

    // 2. Activate purges old ji-pwa-* caches while leaving unrelated caches intact
    const activateWaits: Promise<unknown>[] = [];
    listeners.get('activate')!({ waitUntil: (p: Promise<unknown>) => activateWaits.push(p) });
    await Promise.all(activateWaits);
    expect(claimed).toBe(true);
    expect(store.has('ji-pwa-oldversion')).toBe(false);
    expect(store.has('other-app-cache')).toBe(true);

    // 3. Offline navigation falls back to cached /index.html
    online = false;
    let navResp: Promise<MockResponse> | null = null;
    listeners.get('fetch')!({
      request: { url: 'https://ji.local/review', method: 'GET', mode: 'navigate' },
      respondWith: (p: Promise<MockResponse>) => {
        navResp = p;
      },
    });
    expect((await navResp!)?.body).toBe('cached:/index.html');

    // 4. Offline hashed asset serves cache-first without hitting network
    let assetResp: Promise<MockResponse> | null = null;
    listeners.get('fetch')!({
      request: { url: 'https://ji.local/assets/index-hash1.js', method: 'GET', mode: 'cors' },
      respondWith: (p: Promise<MockResponse>) => {
        assetResp = p;
      },
    });
    expect((await assetResp!)?.body).toBe('cached:/assets/index-hash1.js');

    // 5. Cross-origin API (Open-Meteo / QWeather / AI) and POST requests are never intercepted
    let intercepted = false;
    listeners.get('fetch')!({
      request: { url: 'https://api.open-meteo.com/v1/forecast', method: 'GET', mode: 'cors' },
      respondWith: () => {
        intercepted = true;
      },
    });
    listeners.get('fetch')!({
      request: { url: 'https://ji.local/api/sync', method: 'POST', mode: 'cors' },
      respondWith: () => {
        intercepted = true;
      },
    });
    expect(intercepted).toBe(false);
  });
});
