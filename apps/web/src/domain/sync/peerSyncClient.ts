import type { JiStore, MergeResult } from '@/db/types';
import { decodeSyncPayload, encodeSyncPayload } from './cryptoEnvelope';

export interface PeerHttpResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type PeerHttpFetcher = (
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
  }
) => Promise<PeerHttpResponse>;

const defaultPeerFetcher: PeerHttpFetcher = (url, init) => fetch(url, init);

function normalizePeerBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('请填写对方设备地址（如 http://192.168.1.8:17820）');
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export class PeerSyncClient {
  constructor(private readonly fetcher: PeerHttpFetcher = defaultPeerFetcher) {}

  async ping(baseUrl: string, pairCode: string): Promise<void> {
    const base = normalizePeerBase(baseUrl);
    const code = pairCode.trim();
    if (!code) throw new Error('请填写 6 位配对码');

    let resp: PeerHttpResponse;
    try {
      resp = await this.fetcher(`${base}/ji-peer-ping`, {
        method: 'GET',
        headers: { 'X-Ji-Pair-Code': code },
      });
    } catch {
      throw new Error('连接失败，请确认设备在同一局域网且对方已开启服务');
    }

    if (resp.status === 401) {
      throw new Error('配对码不正确，请核对对方屏幕上的 6 位配对码');
    }
    if (!resp.ok) {
      throw new Error(`连接失败（状态码 ${resp.status}）`);
    }
  }

  async syncWithPeer(
    store: JiStore,
    params: { baseUrl: string; pairCode: string; passphrase?: string }
  ): Promise<MergeResult> {
    const base = normalizePeerBase(params.baseUrl);
    const code = params.pairCode.trim();
    const pass = params.passphrase?.trim() ?? '';
    if (!code) throw new Error('请填写 6 位配对码');

    const localEnv = await store.exportSyncEnvelope();
    const body = await encodeSyncPayload(localEnv, pass || null);

    let resp: PeerHttpResponse;
    try {
      resp = await this.fetcher(`${base}/ji-peer-sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Ji-Pair-Code': code,
        },
        body,
      });
    } catch {
      throw new Error('连接失败，请确认设备在同一局域网且对方已开启服务');
    }

    const respText = await resp.text();
    if (resp.status === 401) {
      throw new Error('配对码不正确，请核对对方屏幕上的 6 位配对码');
    }
    if (!resp.ok) {
      try {
        const parsed = JSON.parse(respText) as { error?: string };
        if (parsed.error) throw new Error(parsed.error);
      } catch (e) {
        if (e instanceof Error && e.message && !e.message.includes('JSON')) throw e;
      }
      throw new Error(`同步失败（状态码 ${resp.status}）`);
    }

    const remoteEnv = await decodeSyncPayload(respText, pass || null);
    return store.mergeSyncEnvelope(remoteEnv);
  }
}
