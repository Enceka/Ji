import { describe, expect, it } from 'vitest';
import { SqliteStore } from '@/db/sqliteStore';
import { RecordingService } from '@/domain/recording/recordingService';
import { decodeSyncPayload, encodeSyncPayload } from '@/domain/sync/cryptoEnvelope';
import { PeerSyncClient, type PeerHttpFetcher } from '@/domain/sync/peerSyncClient';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

describe('LAN Peer-to-Peer Sync Client (ji-peer-sync-v1)', () => {
  it('performs bidirectional E2EE merge with a peer server and rejects invalid pair codes', async () => {
    const serverStore = new SqliteStore(createNodeSqliteExecutor());
    const clientStore = new SqliteStore(createNodeSqliteExecutor());
    await serverStore.init();
    await clientStore.init();

    const recServer = new RecordingService(serverStore);
    const recClient = new RecordingService(clientStore);
    const topicA = await recServer.createTopic({ name: '鼻炎鼻塞' });
    await recServer.recordEvent({
      topicId: topicA.id,
      occurredAt: 1_760_000_000_000,
      recordedAt: 1_760_000_000_000,
      severity: 3,
      note: '来自服务端设备',
    });

    const topicB = await recClient.createTopic({ name: '偏头痛' });
    await recClient.recordEvent({
      topicId: topicB.id,
      occurredAt: 1_760_000_060_000,
      recordedAt: 1_760_000_060_000,
      severity: 4,
      note: '来自客户端设备',
    });

    const expectedCode = '482910';
    const passphrase = 'shared-lan-passphrase';

    const mockServerFetcher: PeerHttpFetcher = async (url, init) => {
      if (init.headers['X-Ji-Pair-Code'] !== expectedCode) {
        return { ok: false, status: 401, async text() { return '{"error":"配对码不正确"}'; } };
      }
      if (url.endsWith('/ji-peer-ping')) {
        return { ok: true, status: 200, async text() { return '{"ok":true}'; } };
      }
      if (url.endsWith('/ji-peer-sync')) {
        const incoming = await decodeSyncPayload(init.body ?? '', passphrase);
        await serverStore.mergeSyncEnvelope(incoming);
        const outbound = await serverStore.exportSyncEnvelope();
        const encoded = await encodeSyncPayload(outbound, passphrase);
        return { ok: true, status: 200, async text() { return encoded; } };
      }
      return { ok: false, status: 404, async text() { return '{"error":"not found"}'; } };
    };

    const peerClient = new PeerSyncClient(mockServerFetcher);

    await expect(peerClient.ping('192.168.1.8:17820', '000000')).rejects.toThrow('配对码不正确');
    await expect(peerClient.ping('192.168.1.8:17820', expectedCode)).resolves.toBeUndefined();

    const merged = await peerClient.syncWithPeer(clientStore, {
      baseUrl: 'http://192.168.1.8:17820',
      pairCode: expectedCode,
      passphrase,
    });
    expect(merged.entriesMerged).toBe(1);
    expect(merged.topicsMerged).toBe(1);

    expect((await serverStore.listEntries({})).length).toBe(2);
    expect((await clientStore.listEntries({})).length).toBe(2);
  });
});
