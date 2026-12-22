import type { JiStore, MergeResult } from '@/db/types';
import {
  SyncConflictError,
  type RemoteSyncAdapter,
} from './webdavAdapter';

export interface SyncRunSummary {
  hadRemoteData: boolean;
  merged: MergeResult;
  retries: number;
  syncedAt: number;
}

const EMPTY_MERGE: MergeResult = {
  topicsMerged: 0,
  entriesMerged: 0,
  contextsMerged: 0,
  remindersMerged: 0,
  reportsMerged: 0,
};

/**
 * 全平台通用同步编排引擎：
 * 拉取远端 SyncEnvelope -> 本地确定性 LWW 合并（含软删除墓碑）-> 回推合并结果；
 * 若遇 412 ETag 并发冲突，自动重试拉取-合并-回推（最多 2 次），确保永不覆盖其他设备并发写入。
 */
export class SyncEngine {
  constructor(private readonly store: JiStore) {}

  async sync(
    adapter: RemoteSyncAdapter,
    nowMs: number = Date.now(),
    maxConflictRetries = 2
  ): Promise<SyncRunSummary> {
    let retries = 0;

    while (true) {
      const pulled = await adapter.pull();
      let merged: MergeResult = { ...EMPTY_MERGE };

      if (pulled.envelope) {
        merged = await this.store.mergeSyncEnvelope(pulled.envelope);
      }

      const outgoing = await this.store.exportSyncEnvelope(nowMs);
      try {
        await adapter.push(outgoing, pulled.etag);
        await this.store.setMeta('last_sync_at', String(nowMs));
        await this.store.setMeta('last_sync_adapter', adapter.key);
        return {
          hadRemoteData: pulled.envelope !== null,
          merged,
          retries,
          syncedAt: nowMs,
        };
      } catch (err) {
        if (err instanceof SyncConflictError && retries < maxConflictRetries) {
          retries += 1;
          continue;
        }
        throw err;
      }
    }
  }
}
