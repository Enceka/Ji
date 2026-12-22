import { MemoryStore } from './memoryStore';
import type { JiStore } from './types';

let sharedStorePromise: Promise<JiStore> | null = null;

/**
 * Web 端存储入口（.web.ts 平台文件隔离，避免 Metro 将 expo-sqlite / wa-sqlite.wasm 打包进 Web 产物）
 */
export function getSharedStore(): Promise<JiStore> {
  if (sharedStorePromise) return sharedStorePromise;

  sharedStorePromise = (async () => {
    const webStore = new MemoryStore('ji_app_store_v1');
    await webStore.init();
    return webStore;
  })();

  return sharedStorePromise;
}
