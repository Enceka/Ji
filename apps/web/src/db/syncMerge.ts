import type { SyncColumns } from './types';

/**
 * 确定性 Last-Write-Wins (LWW) 比较：
 * 1. updatedAt 更大者胜出；
 * 2. 毫秒时间戳完全相同时，按 deviceId 字典序更大者胜出，确保多端合并收敛到完全一致状态。
 */
export function shouldIncomingWin(
  local: Pick<SyncColumns, 'updatedAt' | 'deviceId'> | null,
  incoming: Pick<SyncColumns, 'updatedAt' | 'deviceId'>
): boolean {
  if (!local) return true;
  if (incoming.updatedAt !== local.updatedAt) {
    return incoming.updatedAt > local.updatedAt;
  }
  return incoming.deviceId > local.deviceId;
}
