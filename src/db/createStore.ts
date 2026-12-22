import { createExpoSqliteExecutor } from './expoSqliteExecutor';
import { SqliteStore } from './sqliteStore';
import type { JiStore } from './types';

let sharedStorePromise: Promise<JiStore> | null = null;

/**
 * 移动端（iOS / Android）原生 SQLite 存储入口
 */
export function getSharedStore(): Promise<JiStore> {
  if (sharedStorePromise) return sharedStorePromise;

  sharedStorePromise = (async () => {
    const executor = await createExpoSqliteExecutor('ji.db');
    const sqliteStore = new SqliteStore(executor);
    await sqliteStore.init();
    return sqliteStore;
  })();

  return sharedStorePromise;
}
