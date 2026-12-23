import { describe, expect, it } from 'vitest';
import { SqliteStore } from '@/db/sqliteStore';
import {
  exportEntriesToCsv,
  importSyncEnvelopeJson,
} from '@/domain/portability/portabilityService';
import { RecordingService } from '@/domain/recording/recordingService';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

describe('Portability (CSV Export & SyncEnvelope JSON Import)', () => {
  it('exports UTF-8 BOM CSV with proper escaping and imports SyncEnvelope JSON cleanly', async () => {
    const storeA = new SqliteStore(createNodeSqliteExecutor());
    await storeA.init();
    const recA = new RecordingService(storeA);
    const topic = await recA.createTopic({ name: '鼻炎鼻塞' }, 1797900000000);

    await recA.recordEvent({
      topicId: topic.id,
      occurredAt: new Date(2026, 11, 22, 8, 30, 0).getTime(),
      recordedAt: new Date(2026, 11, 22, 8, 35, 0).getTime(),
      severity: 4,
      tags: ['单侧鼻塞', '晨起喷嚏'],
      note: '出门风大，"冷空气"刺激, 持续半小时',
    });

    const items = await recA.listRecentEntriesWithContext();
    const csv = exportEntriesToCsv(items);

    expect(csv.startsWith('\uFEFF发生时间,记录时间,补记,事件')).toBe(true);
    expect(csv).toContain('鼻炎鼻塞,4,单侧鼻塞 / 晨起喷嚏');
    expect(csv).toContain('"出门风大，""冷空气""刺激, 持续半小时"');

    // Export JSON from Store A and merge-import into fresh Store B
    const envelopeJson = JSON.stringify(await storeA.exportSyncEnvelope());
    const storeB = new SqliteStore(createNodeSqliteExecutor());
    await storeB.init();

    const mergeRes = await importSyncEnvelopeJson(storeB, envelopeJson);
    expect(mergeRes.topicsMerged).toBe(1);
    expect(mergeRes.entriesMerged).toBe(1);

    const importedEntries = await storeB.listEntries();
    expect(importedEntries).toHaveLength(1);
    expect(importedEntries[0].severity).toBe(4);

    // Invalid JSON rejected cleanly
    await expect(importSyncEnvelopeJson(storeB, '{invalid')).rejects.toThrow('不是有效的 JSON');
  });
});
