import { describe, expect, it } from 'vitest';
import { IndexedDbStore, type AsyncKvBackend } from '@/db/indexedDbStore';
import { MemoryStore } from '@/db/memoryStore';
import { SqliteStore } from '@/db/sqliteStore';
import { RecordingService } from '@/domain/recording/recordingService';
import {
  decodeSyncPayload,
  E2EE_FORMAT_TAG,
  encodeSyncPayload,
  SyncCryptoError,
} from '@/domain/sync/cryptoEnvelope';
import { SyncEngine } from '@/domain/sync/syncEngine';
import {
  SyncNetworkError,
  WebDavSyncAdapter,
  type WebDavFetcher,
} from '@/domain/sync/webdavAdapter';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

function createMockKvBackend(): { backend: AsyncKvBackend; map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    backend: {
      async get(key) {
        return map.get(key) ?? null;
      },
      async set(key, value) {
        map.set(key, value);
      },
    },
  };
}

function createMockWebDavServer() {
  let body: string | null = null;
  let version = 0;
  let injectConflictOnce: (() => Promise<void>) | null = null;

  const currentEtag = () => (version > 0 ? `"v${version}"` : null);

  const fetcher: WebDavFetcher = async (_url, init) => {
    const auth = init.headers.Authorization ?? '';
    if (!auth.startsWith('Basic ')) {
      return { ok: false, status: 401, async text() { return 'Unauthorized'; } };
    }

    if (init.method === 'GET') {
      if (body === null) {
        return { ok: false, status: 404, async text() { return 'Not Found'; } };
      }
      const etag = currentEtag();
      return {
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === 'etag' ? etag : null) },
        async text() { return body!; },
      };
    }

    // PUT
    if (injectConflictOnce) {
      const fn = injectConflictOnce;
      injectConflictOnce = null;
      await fn();
    }

    const ifMatch = init.headers['If-Match'];
    if (ifMatch && currentEtag() && ifMatch !== currentEtag()) {
      return { ok: false, status: 412, async text() { return 'Precondition Failed'; } };
    }

    body = init.body ?? '';
    version += 1;
    const nextEtag = currentEtag();
    return {
      ok: true,
      status: 204,
      headers: { get: (name) => (name.toLowerCase() === 'etag' ? nextEtag : null) },
      async text() { return ''; },
    };
  };

  return {
    fetcher,
    getRawBody: () => body,
    setConflictInjector: (fn: () => Promise<void>) => {
      injectConflictOnce = fn;
    },
  };
}

describe('v0.3 E2EE Crypto, WebDAV SyncEngine & IndexedDB Migration', () => {
  it('encrypts and decrypts SyncEnvelope with AES-256-GCM without leaking plaintext', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const rec = new RecordingService(store);
    const topic = await rec.createTopic({ name: '鼻炎鼻塞' }, 1798000000000);
    await rec.recordEvent({
      topicId: topic.id,
      occurredAt: 1798000001000,
      recordedAt: 1798000001000,
      note: '隐私测试备注内容',
    });

    const envelope = await store.exportSyncEnvelope();
    const encrypted = await encodeSyncPayload(envelope, 'my-strong-passphrase');

    expect(encrypted).toContain(E2EE_FORMAT_TAG);
    expect(encrypted).not.toContain('鼻炎鼻塞');
    expect(encrypted).not.toContain('隐私测试备注内容');

    const decoded = await decodeSyncPayload(encrypted, 'my-strong-passphrase');
    expect(decoded.records.entries).toHaveLength(1);
    expect(decoded.records.entries[0].note).toBe('隐私测试备注内容');

    await expect(decodeSyncPayload(encrypted, '')).rejects.toThrow('已加密');
    await expect(decodeSyncPayload(encrypted, 'wrong-pass')).rejects.toThrow(SyncCryptoError);
  });

  it('syncs Mobile SQLite and Web IndexedDB via encrypted WebDAV and auto-retries on 412 ETag conflict', async () => {
    const server = createMockWebDavServer();
    const davConfig = {
      endpointUrl: 'https://dav.example.com/dav/Ji',
      username: 'user@example.com',
      password: 'app-password',
      passphrase: 'sync-secret-passphrase',
    };

    // Device A: Mobile SQLite
    const storeA = new SqliteStore(createNodeSqliteExecutor());
    await storeA.init();
    const recA = new RecordingService(storeA);
    const engineA = new SyncEngine(storeA);
    const adapterA = new WebDavSyncAdapter(davConfig, server.fetcher);

    // Device B: Web IndexedDB
    const idbMock = createMockKvBackend();
    const storeB = new IndexedDbStore(idbMock.backend, () => null);
    await storeB.init();
    const recB = new RecordingService(storeB);
    const engineB = new SyncEngine(storeB);
    const adapterB = new WebDavSyncAdapter(davConfig, server.fetcher);

    // Connection test succeeds even when remote file does not exist yet (404)
    await expect(adapterA.testConnection()).resolves.toBeUndefined();

    const t0 = 1798000000000;
    const topic = await recA.createTopic({ name: '鼻炎鼻塞' }, t0);
    await recA.recordEvent({
      topicId: topic.id,
      occurredAt: t0 + 1000,
      recordedAt: t0 + 1000,
      note: '手机首条记录',
    });

    // Initial push from Device A -> server stores ciphertext
    const sync1 = await engineA.sync(adapterA, t0 + 2000);
    expect(sync1.hadRemoteData).toBe(false);
    expect(server.getRawBody()).toContain(E2EE_FORMAT_TAG);
    expect(server.getRawBody()).not.toContain('手机首条记录');

    // Device B pulls from server
    const syncB1 = await engineB.sync(adapterB, t0 + 3000);
    expect(syncB1.hadRemoteData).toBe(true);
    expect((await storeB.listEntries()).map((e) => e.note)).toEqual(['手机首条记录']);

    // Concurrent edit scenario: Device A writes locally, while Device B pushes right before A's PUT -> triggers 412
    await recA.recordEvent({
      topicId: topic.id,
      occurredAt: t0 + 5000,
      recordedAt: t0 + 5000,
      note: '手机并发记录',
    });

    server.setConflictInjector(async () => {
      await recB.recordEvent({
        topicId: topic.id,
        occurredAt: t0 + 6000,
        recordedAt: t0 + 6000,
        note: 'Web 抢先写入记录',
      });
      await engineB.sync(adapterB, t0 + 6500);
    });

    // Device A hits 412, auto-retries pull -> merge -> push without losing either device's entry
    const syncA2 = await engineA.sync(adapterA, t0 + 7000);
    expect(syncA2.retries).toBe(1);
    expect(syncA2.merged.entriesMerged).toBeGreaterThanOrEqual(1);

    const notesA = (await storeA.listEntries()).map((e) => e.note);
    expect(notesA).toContain('手机首条记录');
    expect(notesA).toContain('手机并发记录');
    expect(notesA).toContain('Web 抢先写入记录');

    // Device B syncs again -> both converge completely
    await engineB.sync(adapterB, t0 + 8000);
    const notesB = (await storeB.listEntries()).map((e) => e.note);
    expect(notesB).toEqual(notesA);
  });

  it('surfaces friendly Chinese errors for WebDAV 401 and 409 failures', async () => {
    const unauthorizedAdapter = new WebDavSyncAdapter(
      { endpointUrl: 'https://dav.example.com/Ji', username: '', password: '' },
      async () => ({ ok: false, status: 401, async text() { return ''; } })
    );
    await expect(unauthorizedAdapter.testConnection()).rejects.toThrow(SyncNetworkError);

    const missingDirAdapter = new WebDavSyncAdapter(
      { endpointUrl: 'https://dav.example.com/Ji', username: 'u', password: 'p' },
      async () => ({ ok: false, status: 409, async text() { return ''; } })
    );
    const store = new MemoryStore(null);
    await store.init();
    await expect(missingDirAdapter.push(await store.exportSyncEnvelope(), null)).rejects.toThrow(
      '远端目录不存在'
    );
  });

  it('automatically migrates legacy localStorage data into IndexedDB and persists across restarts', async () => {
    // 1. Create legacy localStorage snapshot
    const legacyMem = new MemoryStore(null);
    await legacyMem.init();
    const legacyRec = new RecordingService(legacyMem);
    const t = await legacyRec.createTopic({ name: '偏头痛' }, 1798000000000);
    await legacyRec.recordEvent({
      topicId: t.id,
      occurredAt: 1798000005000,
      recordedAt: 1798000005000,
      note: '旧版 localStorage 记录',
    });
    const legacySerialized = legacyMem.exportSerializedState();

    // 2. First boot of IndexedDbStore with empty IDB -> migrates legacy data automatically
    const { backend, map } = createMockKvBackend();
    const idb1 = new IndexedDbStore(backend, () => legacySerialized);
    await idb1.init();

    expect(map.has('state_v1')).toBe(true);
    const migratedEntries = await idb1.listEntries();
    expect(migratedEntries).toHaveLength(1);
    expect(migratedEntries[0].note).toBe('旧版 localStorage 记录');

    // 3. Write a new record and reboot a fresh IndexedDbStore with no legacy reader -> persists durably
    const rec1 = new RecordingService(idb1);
    await rec1.recordEvent({
      topicId: t.id,
      occurredAt: 1798000010000,
      recordedAt: 1798000010000,
      note: 'IndexedDB 新增记录',
    });

    const idb2 = new IndexedDbStore(backend, () => null);
    await idb2.init();
    const persistedNotes = (await idb2.listEntries()).map((e) => e.note);
    expect(persistedNotes).toEqual(['IndexedDB 新增记录', '旧版 localStorage 记录']);
  });
});
