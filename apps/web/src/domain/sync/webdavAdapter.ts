import type { SyncEnvelope } from '@/db/types';
import {
  bytesToBase64,
  decodeSyncPayload,
  encodeSyncPayload,
  utf8ToBytes,
} from './cryptoEnvelope';

export const DEFAULT_WEBDAV_FILENAME = 'ji-sync-v1.json';

export interface WebDavConfig {
  endpointUrl: string;
  username: string;
  password: string;
  fileName?: string;
  passphrase?: string;
}

export interface WebDavResponseLike {
  ok: boolean;
  status: number;
  headers?: {
    get(name: string): string | null;
  };
  text(): Promise<string>;
}

export type WebDavFetcher = (
  url: string,
  init: {
    method: 'GET' | 'PUT';
    headers: Record<string, string>;
    body?: string;
  }
) => Promise<WebDavResponseLike>;

export class SyncNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SyncNetworkError';
  }
}

export class SyncConflictError extends Error {
  constructor(message = '远端数据已更新，正在重新合并') {
    super(message);
    this.name = 'SyncConflictError';
  }
}

export interface RemotePullResult {
  envelope: SyncEnvelope | null;
  etag: string | null;
}

export interface RemoteSyncAdapter {
  readonly key: string;
  testConnection(): Promise<void>;
  pull(): Promise<RemotePullResult>;
  push(envelope: SyncEnvelope, expectedEtag: string | null): Promise<{ etag: string | null }>;
}

const defaultWebDavFetcher: WebDavFetcher = (url, init) => fetch(url, init);

export function resolveWebDavTargetUrl(endpointUrl: string, fileName = DEFAULT_WEBDAV_FILENAME): string {
  const trimmed = endpointUrl.trim();
  if (!trimmed) {
    throw new SyncNetworkError('请先填写 WebDAV 服务地址');
  }
  if (trimmed.endsWith('.json')) {
    return trimmed;
  }
  const cleanBase = trimmed.replace(/\/+$/, '');
  const cleanFile = fileName.replace(/^\/+/, '');
  return `${cleanBase}/${cleanFile}`;
}

function buildBasicAuthHeader(username: string, password: string): string {
  const token = bytesToBase64(utf8ToBytes(`${username}:${password}`));
  return `Basic ${token}`;
}

/**
 * 标准 WebDAV 同步适配器（兼容坚果云、Nextcloud、NAS、Alist 等）
 * - 使用标准 HTTP GET / PUT 与 ETag + If-Match 乐观并发控制；
 * - 支持可选端到端 AES-256-GCM 加密。
 */
export class WebDavSyncAdapter implements RemoteSyncAdapter {
  readonly key = 'webdav';

  constructor(
    private readonly config: WebDavConfig,
    private readonly fetcher: WebDavFetcher = defaultWebDavFetcher
  ) {}

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      ...extra,
    };
    if (this.config.username.trim() || this.config.password) {
      headers.Authorization = buildBasicAuthHeader(
        this.config.username.trim(),
        this.config.password
      );
    }
    return headers;
  }

  private targetUrl(): string {
    return resolveWebDavTargetUrl(
      this.config.endpointUrl,
      this.config.fileName || DEFAULT_WEBDAV_FILENAME
    );
  }

  async testConnection(): Promise<void> {
    const url = this.targetUrl();
    let res: WebDavResponseLike;
    try {
      res = await this.fetcher(url, {
        method: 'GET',
        headers: this.buildHeaders(),
      });
    } catch {
      throw new SyncNetworkError('无法连接同步服务，请检查地址、网络或跨域设置');
    }

    if (res.status === 401 || res.status === 403) {
      throw new SyncNetworkError('账号或应用密码无效，请检查 WebDAV 凭证');
    }
    if (res.status === 404 || res.ok) {
      return;
    }
    throw new SyncNetworkError(`同步服务返回异常状态（${res.status}）`);
  }

  async pull(): Promise<RemotePullResult> {
    const url = this.targetUrl();
    let res: WebDavResponseLike;
    try {
      res = await this.fetcher(url, {
        method: 'GET',
        headers: this.buildHeaders(),
      });
    } catch {
      throw new SyncNetworkError('拉取远端数据失败，请检查网络连接');
    }

    if (res.status === 404) {
      return { envelope: null, etag: null };
    }
    if (res.status === 401 || res.status === 403) {
      throw new SyncNetworkError('账号或应用密码无效，请检查 WebDAV 凭证');
    }
    if (!res.ok) {
      throw new SyncNetworkError(`拉取远端数据失败（状态码 ${res.status}）`);
    }

    const rawText = await res.text();
    if (!rawText.trim()) {
      return { envelope: null, etag: res.headers?.get('etag') ?? null };
    }

    const envelope = await decodeSyncPayload(rawText, this.config.passphrase);
    return {
      envelope,
      etag: res.headers?.get('etag') ?? null,
    };
  }

  async push(
    envelope: SyncEnvelope,
    expectedEtag: string | null
  ): Promise<{ etag: string | null }> {
    const url = this.targetUrl();
    const payload = await encodeSyncPayload(envelope, this.config.passphrase);

    const extraHeaders: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (expectedEtag) {
      extraHeaders['If-Match'] = expectedEtag;
    }

    let res: WebDavResponseLike;
    try {
      res = await this.fetcher(url, {
        method: 'PUT',
        headers: this.buildHeaders(extraHeaders),
        body: payload,
      });
    } catch {
      throw new SyncNetworkError('上传同步数据失败，请检查网络连接');
    }

    if (res.status === 412) {
      throw new SyncConflictError();
    }
    if (res.status === 401 || res.status === 403) {
      throw new SyncNetworkError('账号或应用密码无效，无法写入远端目录');
    }
    if (res.status === 409) {
      throw new SyncNetworkError('远端目录不存在，请先在网盘中创建对应文件夹');
    }
    if (!res.ok) {
      throw new SyncNetworkError(`上传同步数据失败（状态码 ${res.status}）`);
    }

    return { etag: res.headers?.get('etag') ?? null };
  }
}
