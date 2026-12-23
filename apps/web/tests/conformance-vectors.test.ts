import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { shouldIncomingWin } from '@/db/syncMerge';
import type { DailyWeatherBaseline, EntryWithContext, EventEntry, EventTopic } from '@/db/types';
import { analyzeLocalCorrelations } from '@/domain/analytics/correlations';
import { decodeSyncPayload, SyncCryptoError } from '@/domain/sync/cryptoEnvelope';

const VEC_DIR = path.resolve(import.meta.dirname, '../../../spec/conformance-vectors');

describe('Cross-Platform Spec Conformance Vectors (Web TypeScript)', () => {
  it('decrypts golden crypto-e2ee-v1.json vector identically and rejects wrong passphrase', async () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(VEC_DIR, 'crypto-e2ee-v1.json'), 'utf8')
    );
    const decoded = await decodeSyncPayload(
      JSON.stringify(raw.encryptedPackage),
      raw.passphrase
    );
    expect(decoded).toEqual(raw.expectedEnvelope);

    await expect(
      decodeSyncPayload(JSON.stringify(raw.encryptedPackage), raw.wrongPassphrase)
    ).rejects.toThrow(SyncCryptoError);
  });

  it('matches golden sync-lww-merge.json deterministic LWW cases', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(VEC_DIR, 'sync-lww-merge.json'), 'utf8')
    );
    for (const c of raw.cases) {
      expect(shouldIncomingWin(c.local, c.incoming), c.name).toBe(c.expectedIncomingWins);
    }
  });

  it('matches golden analytics-lift.json relative risk lift exact numbers', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(VEC_DIR, 'analytics-lift.json'), 'utf8')
    );
    const topic: EventTopic = {
      id: '019b4a00-0000-7000-8000-000000000101',
      name: '鼻炎鼻塞',
      icon: '🌬️',
      colorToken: 'accent',
      severityScale: 5,
      quickTags: [],
      enabledProviders: [],
      isArchived: false,
      createdAt: 1798000000000,
      updatedAt: 1798000000000,
      deletedAt: null,
      deviceId: 'dev-1',
      syncVersion: 1,
    };

    const baselines: DailyWeatherBaseline[] = raw.baselines.map(
      (b: Record<string, unknown>, idx: number) => ({
        id: `b-${idx}`,
        cityKey: 'beijing',
        dateKey: String(b.dateKey),
        tempMinC: Number(b.tempMinC),
        tempMaxC: Number(b.tempMaxC),
        tempDeltaC: Number(b.tempDeltaC),
        humidityMeanPct: Number(b.humidityMeanPct),
        pm25Mean: Number(b.pm25Mean),
        updatedAt: 1798000000000,
        deletedAt: null,
        deviceId: 'dev-1',
        syncVersion: 1,
      })
    );

    const entries: EntryWithContext[] = (raw.eventDateKeys as string[]).map((dk, idx) => {
      const [y, m, d] = dk.split('-').map(Number);
      const ts = new Date(y, m - 1, d, 9, 0, 0).getTime();
      const entry: EventEntry = {
        id: `e-${idx}`,
        topicId: topic.id,
        occurredAt: ts,
        recordedAt: ts,
        isBackfill: false,
        severity: 3,
        tags: [],
        note: '',
        enrichmentStatus: 'done',
        updatedAt: ts,
        deletedAt: null,
        deviceId: 'dev-1',
        syncVersion: 1,
      };
      return { entry, topic, contexts: [] };
    });

    const report = analyzeLocalCorrelations(entries, baselines);
    const dry = report.riskLifts.find((r) => r.key === 'humidity_lt_35');
    expect(dry).toMatchObject(raw.expected.humidity_lt_35);
  });
});
