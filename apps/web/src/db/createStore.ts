import { createBrowserIndexedDbBackend, IndexedDbStore } from './indexedDbStore';
import { MemoryStore } from './memoryStore';
import type { JiStore } from './types';

let sharedStorePromise: Promise<JiStore> | null = null;

/**
 * Web 端存储入口（.web.ts 平台文件隔离）：
 * - 优先使用 IndexedDB（支持数百 MB 多年记录，并自动从旧 localStorage 无损迁移）；
 * - 若浏览器隐私模式禁用 IndexedDB，优雅回退至 localStorage MemoryStore。
 */
export function getSharedStore(): Promise<JiStore> {
  if (sharedStorePromise) return sharedStorePromise;

  sharedStorePromise = (async () => {
    const idbBackend = createBrowserIndexedDbBackend();
    if (idbBackend) {
      const idbStore = new IndexedDbStore(idbBackend);
      await idbStore.init();
      return idbStore;
    }

    const fallback = new MemoryStore('ji_app_store_v1');
    await fallback.init();
    return fallback;
  })();

  return sharedStorePromise;
}
