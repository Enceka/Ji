import { describe, expect, it } from 'vitest';
import { IndexedDbStore } from '../src/db/indexedDbStore';
import type { SqlExecutor, SqlParam } from '../src/db/sqlExecutor';
import { SqliteStore } from '../src/db/sqliteStore';
import type {
  ContextSnapshot,
  DailyWeatherBaseline,
  EventEntry,
  EventTopic,
  SyncEnvelope,
} from '../src/db/types';
import { uuidv7 } from '../src/db/uuidv7';
import {
  buildAnalysisDigest,
  buildComparisonDigest,
} from '../src/domain/ai/digestBuilder';
import {
  buildMonthSummary,
  buildQuarterSummary,
  buildYearSummary,
} from '../src/domain/analytics/aggregators';
import { analyzeLocalCorrelations } from '../src/domain/analytics/correlations';
import { analyzeCrossTopicLinks } from '../src/domain/analytics/crossTopic';
import {
  exportEntriesToCsv,
  importSyncEnvelopeJson,
} from '../src/domain/portability/portabilityService';
import {
  formatLocalDateKey,
  RecordingService,
} from '../src/domain/recording/recordingService';
import {
  decodeSyncPayload,
  encodeSyncPayload,
} from '../src/domain/sync/cryptoEnvelope';

describe('大数据集核心功能与性能压力测试 (10,000+ 记录 / 5 年跨度)', () => {
  it('10,000 条记录 + 20,000 条环境快照 + 1,826 天基线：查询、聚合、相关性、摘要、CSV、级联墓碑与加密同步全链路验证', async () => {
    const holder: { blob: string | null } = { blob: null };
    const storeA = new IndexedDbStore(
      {
        async get() {
          return holder.blob;
        },
        async set(_k, v) {
          holder.blob = v;
        },
      },
      () => null
    );
    await storeA.init();
    const devA = await storeA.getDeviceId();

    const baseYear = 2022;
    const startEpoch = new Date(baseYear, 0, 1, 8, 30, 0, 0).getTime();
    const dayMs = 86_400_000;

    // 4 个主题，覆盖量化（5级/3级）与非量化（1级）
    const topics: EventTopic[] = [
      {
        id: uuidv7(startEpoch),
        name: '鼻炎鼻塞',
        icon: '🌬️',
        colorToken: 'accent',
        severityScale: 5,
        quickTags: ['晨起喷嚏', '单侧鼻塞', '干燥', '吹风'],
        enabledProviders: ['open_meteo_weather', 'open_meteo_aqi'],
        isArchived: false,
        createdAt: startEpoch,
        updatedAt: startEpoch,
        deletedAt: null,
        deviceId: devA,
        syncVersion: 1,
      },
      {
        id: uuidv7(startEpoch + 1),
        name: '偏头痛',
        icon: '☁️',
        colorToken: 'warm',
        severityScale: 5,
        quickTags: ['熬夜', '右颞侧', '畏光'],
        enabledProviders: ['open_meteo_weather'],
        isArchived: false,
        createdAt: startEpoch + 1,
        updatedAt: startEpoch + 1,
        deletedAt: null,
        deviceId: devA,
        syncVersion: 1,
      },
      {
        id: uuidv7(startEpoch + 2),
        name: '午后咖啡',
        icon: '☕',
        colorToken: 'accent',
        severityScale: 1,
        quickTags: ['冰美式', '双份浓缩'],
        enabledProviders: ['open_meteo_weather'],
        isArchived: false,
        createdAt: startEpoch + 2,
        updatedAt: startEpoch + 2,
        deletedAt: null,
        deviceId: devA,
        syncVersion: 1,
      },
      {
        id: uuidv7(startEpoch + 3),
        name: '临时测试事件',
        icon: '📝',
        colorToken: 'accent',
        severityScale: 3,
        quickTags: ['待删'],
        enabledProviders: [],
        isArchived: false,
        createdAt: startEpoch + 3,
        updatedAt: startEpoch + 3,
        deletedAt: null,
        deviceId: devA,
        syncVersion: 1,
      },
    ];

    // 1. 生成 5 年（1,826 天）每日气象基线，每逢干燥日（dayIdx % 5 === 0）湿度 24%，其余湿度 58%
    const baselines: DailyWeatherBaseline[] = [];
    for (let d = 0; d < 1826; d++) {
      const ts = startEpoch + d * dayMs;
      const isDry = d % 5 === 0;
      const isHighDelta = d % 7 === 0;
      baselines.push({
        id: `base-${d}`,
        cityKey: 'nanjing',
        dateKey: formatLocalDateKey(ts),
        tempMinC: isDry ? 2 : 12,
        tempMaxC: isDry ? (isHighDelta ? 16 : 10) : 20,
        tempDeltaC: isHighDelta ? 14 : 8,
        humidityMeanPct: isDry ? 24 : 58,
        pm25Mean: d % 11 === 0 ? 92 : 34,
        updatedAt: ts,
        deletedAt: null,
        deviceId: devA,
        syncVersion: 1,
      });
    }
    await storeA.upsertWeatherBaselines(baselines);

    // 2. 构造 10,000 条记录 + 20,000 条环境/健康快照：
    // - 鼻炎鼻塞 4,000 条（显著集中于干燥日 d % 5 === 0）
    // - 午后咖啡 2,000 条（分布于 d % 4 === 0）
    // - 偏头痛 2,000 条（其中大量发生在喝咖啡次日 d % 4 === 1，形成强 Lag-1 跨事件关联）
    // - 临时测试事件 2,000 条（用于验证大数据量级联软删除）
    const entries: EventEntry[] = [];
    const contexts: ContextSnapshot[] = [];

    for (let i = 0; i < 10_000; i++) {
      let topicIdx: number;
      let dayOffset: number;
      let hourOffset: number;
      if (i < 4000) {
        topicIdx = 0; // 鼻炎鼻塞
        dayOffset = i % 5 < 4 ? ((i * 5) % 1825) - (((i * 5) % 1825) % 5) : i % 1825;
        hourOffset = i % 3 === 0 ? 7 : 8;
      } else if (i < 6000) {
        topicIdx = 2; // 午后咖啡
        const k = i - 4000;
        dayOffset = (k * 4) % 1820;
        hourOffset = 14;
      } else if (i < 8000) {
        topicIdx = 1; // 偏头痛（80% 落在咖啡次日 dayOffset = 4k + 1）
        const k = i - 6000;
        dayOffset = k % 5 < 4 ? ((k * 4) % 1820) + 1 : (k * 3 + 2) % 1820;
        hourOffset = 21;
      } else {
        topicIdx = 3; // 临时测试事件
        dayOffset = (i - 8000) % 1825;
        hourOffset = 11;
      }

      const occurredAt =
        new Date(baseYear, 0, 1, hourOffset, i % 60, 0, 0).getTime() + dayOffset * dayMs;
      const entryId = uuidv7(occurredAt + (i % 900));
      const isDryDay = dayOffset % 5 === 0;
      const hasNote = i % 6 === 0;

      entries.push({
        id: entryId,
        topicId: topics[topicIdx].id,
        occurredAt,
        recordedAt: occurredAt + (i % 10 === 0 ? 5 * 3600_000 : 120_000),
        isBackfill: i % 10 === 0,
        severity: topics[topicIdx].severityScale === 1 ? 1 : (i % topics[topicIdx].severityScale) + 1,
        tags: [topics[topicIdx].quickTags[i % topics[topicIdx].quickTags.length]],
        note: hasNote ? `样本备注#${i}：睡眠侧卧，室内空调较干，包含"引号"与,逗号` : '',
        enrichmentStatus: 'done',
        updatedAt: occurredAt + 1000,
        deletedAt: null,
        deviceId: devA,
        syncVersion: 1,
      });

      contexts.push({
        id: `ctx-w-${i}`,
        entryId,
        providerKey: 'open_meteo_weather',
        sourceMode: 'live',
        capturedAt: occurredAt + 500,
        latitude: 32.0603,
        longitude: 118.7969,
        locationLabel: '南京',
        temperatureC: isDryDay ? 3.5 : 17.2,
        humidityPct: isDryDay ? 26 : 57,
        pressureHpa: 1016,
        tempDelta24hC: dayOffset % 7 === 0 ? 12.5 : 6.0,
        aqi: isDryDay ? 88 : 42,
        pm25: isDryDay ? 82 : 28,
        weatherCode: '0',
        rawPayloadJson: JSON.stringify({
          weatherText: '晴',
          pressureDelta24hHpa: i % 8 === 0 ? -6.2 : 1.1,
          pm10: isDryDay ? 115 : 45,
          allergyLevel: isDryDay ? 3 : 1,
          allergyCategory: isDryDay ? '易发' : '不易发',
        }),
        updatedAt: occurredAt + 1000,
        deletedAt: null,
        deviceId: devA,
        syncVersion: 1,
      });

      contexts.push({
        id: `ctx-h-${i}`,
        entryId,
        providerKey: 'device_health',
        sourceMode: 'live',
        capturedAt: occurredAt + 600,
        latitude: null,
        longitude: null,
        locationLabel: null,
        temperatureC: null,
        humidityPct: null,
        pressureHpa: null,
        tempDelta24hC: null,
        aqi: null,
        pm25: null,
        weatherCode: null,
        rawPayloadJson: JSON.stringify({
          sleepHours: i % 4 === 0 ? 5.2 : 7.4,
          steps: 6800 + (i % 3000),
          restingHr: 62 + (i % 10),
        }),
        updatedAt: occurredAt + 1000,
        deletedAt: null,
        deviceId: devA,
        syncVersion: 1,
      });
    }

    const bulkEnvelope: SyncEnvelope = {
      schemaVersion: 1,
      exportedAt: Date.now(),
      deviceId: devA,
      records: {
        topics,
        entries,
        contexts,
        reminders: [
          {
            id: uuidv7(startEpoch + 50),
            topicId: topics[3].id,
            enabled: true,
            strategy: 'next_day_morning',
            triggerTimeHhmm: '09:30',
            lookbackHours: 24,
            updatedAt: startEpoch + 50,
            deletedAt: null,
            deviceId: devA,
            syncVersion: 1,
          },
        ],
        reports: [],
      },
    };

    const tMergeStart = performance.now();
    const mergeRes = await storeA.mergeSyncEnvelope(bulkEnvelope);
    const mergeMs = performance.now() - tMergeStart;
    expect(mergeRes.topicsMerged).toBe(4);
    expect(mergeRes.entriesMerged).toBe(10_000);
    expect(mergeRes.contextsMerged).toBe(20_000);
    expect(mergeMs).toBeLessThan(3000);
    expect(holder.blob?.length ?? 0).toBeGreaterThan(2_000_000);

    // 幂等重复合并：0 条变更
    const idempotentRes = await storeA.mergeSyncEnvelope(bulkEnvelope);
    expect(idempotentRes.entriesMerged).toBe(0);
    expect(idempotentRes.contextsMerged).toBe(0);

    // 3. 验证全量加载不截断在 5,000 条
    const svc = new RecordingService(storeA);
    const tQueryStart = performance.now();
    const allLoaded = await svc.listRecentEntriesWithContext({});
    const queryMs = performance.now() - tQueryStart;
    expect(allLoaded.length).toBe(10_000);
    expect(allLoaded[0].contexts.length).toBe(2);
    expect(queryMs).toBeLessThan(2000);

    // 4. 验证上下文快照按 (entryId, providerKey) 执行 LWW（不同 id 的旧快照不得覆盖新快照）
    const sampleEntry = entries[0];
    const staleCtxDiffId: ContextSnapshot = {
      ...contexts[0],
      id: 'ctx-stale-different-id',
      temperatureC: -99,
      updatedAt: sampleEntry.occurredAt + 100, // 比本地 +1000 更旧
      deviceId: 'dev-other',
    };
    const staleMerge = await storeA.mergeSyncEnvelope({
      schemaVersion: 1,
      exportedAt: Date.now(),
      deviceId: 'dev-other',
      records: { topics: [], entries: [], contexts: [staleCtxDiffId], reminders: [], reports: [] },
    });
    expect(staleMerge.contextsMerged).toBe(0);

    const newerCtxDiffId: ContextSnapshot = {
      ...contexts[0],
      id: 'ctx-newer-different-id',
      temperatureC: 21.5,
      updatedAt: sampleEntry.occurredAt + 9999, // 比本地更新
      deviceId: 'dev-other',
    };
    const newerMerge = await storeA.mergeSyncEnvelope({
      schemaVersion: 1,
      exportedAt: Date.now(),
      deviceId: 'dev-other',
      records: { topics: [], entries: [], contexts: [newerCtxDiffId], reminders: [], reports: [] },
    });
    expect(newerMerge.contextsMerged).toBe(1);
    const updatedSnap = await storeA.listContextsByEntryIds([sampleEntry.id]);
    expect(updatedSnap.find((c) => c.providerKey === 'open_meteo_weather')?.temperatureC).toBe(21.5);

    // 5. 验证统计引擎、环境对照 Lift、跨事件滞后关联与 AI 紧凑摘要在大数据集下的准确性与耗时
    const tAnalyticsStart = performance.now();
    const rhinitisEntries = allLoaded.filter((x) => x.entry.topicId === topics[0].id);
    expect(rhinitisEntries.length).toBe(4000);

    const monthSum = buildMonthSummary(rhinitisEntries, 2024, 0);
    expect(monthSum.totalCount).toBeGreaterThan(0);

    const quarterSum = buildQuarterSummary(rhinitisEntries, 2024, 1);
    expect(quarterSum.months.length).toBe(3);
    expect(quarterSum.peakTimeLabel).toBe('晨起');

    const year2024 = buildYearSummary(rhinitisEntries, 2024);
    expect(year2024.heatmapDays.length).toBe(366); // 2024 闰年 366 天

    const corr = analyzeLocalCorrelations(rhinitisEntries, baselines);
    expect(corr.isSufficientSample).toBe(true);
    const dryLift = corr.riskLifts.find((r) => r.key === 'humidity_lt_35');
    expect(dryLift).toBeDefined();
    expect(dryLift!.relativeRisk!).toBeGreaterThan(2.0);
    expect(dryLift!.highlight).toBe(true);

    const crossLinks = analyzeCrossTopicLinks({
      targetTopicId: topics[1].id, // 偏头痛
      topics,
      allEntries: allLoaded,
    });
    const coffeeLag = crossLinks.find((l) => l.sourceTopicId === topics[2].id);
    expect(coffeeLag).toBeDefined();
    expect(coffeeLag!.lagDays).toBe(1);
    expect(coffeeLag!.highlight).toBe(true);

    const entries2024 = rhinitisEntries.filter(
      (x) => x.entry.occurredAt >= new Date(2024, 0, 1).getTime() && x.entry.occurredAt < new Date(2025, 0, 1).getTime()
    );
    const entries2023 = rhinitisEntries.filter(
      (x) => x.entry.occurredAt >= new Date(2023, 0, 1).getTime() && x.entry.occurredAt < new Date(2024, 0, 1).getTime()
    );
    const cmpDigest = buildComparisonDigest({
      topicName: topics[0].name,
      periodType: 'year',
      comparisonLabel: '同比（2024 vs 2023）',
      currentPeriodKey: '2024',
      currentEntries: entries2024,
      previousPeriodKey: '2023',
      previousEntries: entries2023,
      baselines,
      crossTopicLinks: crossLinks,
      includeNotes: true,
      quantified: true,
    });
    const cmpJson = JSON.stringify(cmpDigest);
    // 即使每年数百条带备注记录，双周期对比摘要仍保持 Token 紧凑且绝不泄露经纬度
    expect(cmpJson.length).toBeLessThan(8000);
    expect(cmpJson).not.toContain('118.7969');
    expect(cmpDigest.current.notableSamples.length).toBe(12);

    const singleDigestJson = JSON.stringify(
      buildAnalysisDigest({
        topicName: topics[0].name,
        periodType: 'year',
        periodKey: '2024',
        entries: entries2024,
        baselines,
        crossTopicLinks: crossLinks,
        includeNotes: true,
      })
    );
    expect(singleDigestJson.length).toBeLessThan(4500);
    const analyticsMs = performance.now() - tAnalyticsStart;
    expect(analyticsMs).toBeLessThan(3000);

    // 6. 验证 10,000 条记录 CSV 导出（含引号/逗号转义与 BOM）
    const tCsvStart = performance.now();
    const csv = exportEntriesToCsv(allLoaded);
    const csvMs = performance.now() - tCsvStart;
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.trimEnd().split('\n').length).toBe(10_001);
    expect(csv).toContain('""引号""');
    expect(csvMs).toBeLessThan(2000);

    // 7. 验证级联软删除墓碑：删除「临时测试事件」（2,000 条记录 + 1 条提醒规则）
    const deleteTs = startEpoch + 2000 * dayMs;
    await storeA.softDeleteTopic(topics[3].id, deleteTs);
    const afterDeleteActive = await svc.listRecentEntriesWithContext({});
    expect(afterDeleteActive.length).toBe(8000);
    expect((await storeA.listReminderRules()).length).toBe(0);

    const exportedWithTombstones = await storeA.exportSyncEnvelope(deleteTs + 1);
    expect(exportedWithTombstones.records.entries.length).toBe(10_000);
    expect(
      exportedWithTombstones.records.entries.filter((e) => e.deletedAt !== null).length
    ).toBe(2000);

    // 重放删除前的旧全量包，2,000 条墓碑记录绝不复活
    await storeA.mergeSyncEnvelope(bulkEnvelope);
    expect((await storeA.listEntries()).length).toBe(8000);

    // 8. 验证多 MB 级全量包端到端加密（PBKDF2-SHA256 + AES-256-GCM）编解码与新设备导入收敛
    const tCryptoStart = performance.now();
    const encryptedPayload = await encodeSyncPayload(exportedWithTombstones, 'large-dataset-passphrase');
    expect(encryptedPayload.length).toBeGreaterThan(3_000_000);
    const decryptedEnv = await decodeSyncPayload(encryptedPayload, 'large-dataset-passphrase');
    const cryptoMs = performance.now() - tCryptoStart;
    expect(decryptedEnv.records.entries.length).toBe(10_000);
    expect(cryptoMs).toBeLessThan(5000);

    const storeB = new IndexedDbStore(null, () => null);
    await storeB.init();
    await importSyncEnvelopeJson(storeB, JSON.stringify(decryptedEnv));
    expect((await storeB.listEntries()).length).toBe(8000);
    expect((await storeB.listTopics(true)).length).toBe(3);
  });

  it('SqliteStore 在超过 SQLITE_MAX_VARIABLE_NUMBER (999) 的 3,200 个 entryIds 批量查询时自动分批且不越界', async () => {
    const MAX_SQLITE_VARS = 999;
    let queryCalls = 0;

    const mockSql: SqlExecutor = {
      async exec() {},
      async run(_sql: string, params: SqlParam[] = []) {
        if (params.length > MAX_SQLITE_VARS) {
          throw new Error(`too many SQL variables: ${params.length}`);
        }
      },
      async getFirst() {
        return null;
      },
      async getAll<T extends Record<string, unknown>>(_sql: string, params: SqlParam[] = []): Promise<T[]> {
        if (params.length > MAX_SQLITE_VARS) {
          throw new Error(`too many SQL variables: ${params.length}`);
        }
        queryCalls += 1;
        return params.map((id, idx) => ({
          id: `ctx-${String(id)}`,
          entry_id: String(id),
          provider_key: 'open_meteo_weather',
          source_mode: 'live',
          captured_at: 1_760_000_000_000 + idx,
          latitude: null,
          longitude: null,
          location_label: '南京',
          temperature_c: 18,
          humidity_pct: 50,
          pressure_hpa: 1013,
          temp_delta_24h_c: 6,
          aqi: 40,
          pm25: 22,
          weather_code: '0',
          raw_payload_json: null,
          updated_at: 1_760_000_000_000 + idx,
          deleted_at: null,
          device_id: 'dev-sql',
          sync_version: 1,
        })) as unknown as T[];
      },
    };

    const sqlStore = new SqliteStore(mockSql);
    const ids = Array.from({ length: 3200 }, (_, i) => `entry-${i}`);
    const snaps = await sqlStore.listContextsByEntryIds(ids);
    expect(snaps.length).toBe(3200);
    expect(queryCalls).toBe(7); // ceil(3200 / 500) = 7 批，每批 <= 500 参数
  });
});
