import { describe, expect, it } from 'vitest';
import { SqliteStore } from '@/db/sqliteStore';
import type { ContextSnapshot, EntryWithContext, EventEntry, EventTopic } from '@/db/types';
import { uuidv7 } from '@/db/uuidv7';
import { buildAnalysisDigest, buildComparisonDigest } from '@/domain/ai/digestBuilder';
import {
  AiAnalysisError,
  AnalysisService,
  formatReportAsMarkdown,
  OpenAICompatibleClient,
  type PostFetcher,
} from '@/domain/ai/llmClient';
import {
  buildMonthSummary,
  buildQuarterSummary,
  buildYearSummary,
} from '@/domain/analytics/aggregators';
import { analyzeLocalCorrelations } from '@/domain/analytics/correlations';
import { createNodeSqliteExecutor } from './helpers/nodeSqliteExecutor';

function makeSimulatedYearEntries(): EntryWithContext[] {
  const topic: EventTopic = {
    id: uuidv7(1767225600000),
    name: '鼻炎鼻塞',
    icon: '🌬️',
    colorToken: 'accent',
    severityScale: 5,
    quickTags: ['晨起喷嚏', '室内干燥'],
    enabledProviders: ['open_meteo_weather', 'open_meteo_aqi'],
    isArchived: false,
    createdAt: 1767225600000,
    updatedAt: 1767225600000,
    deletedAt: null,
    deviceId: 'dev-sim',
    syncVersion: 1,
  };

  // 构造 2026 年模拟数据：4月(8次)、11月(12次，最高峰)、12月(6次)，7月整月 0 次（确保连续无事 >= 31 天）
  const schedule: Array<{ month: number; days: number[]; hum: number; delta: number; pm25: number; sev: number }> = [
    { month: 3, days: [2, 5, 8, 11, 14, 18, 22, 26], hum: 28, delta: 12, pm25: 88, sev: 3 },
    { month: 10, days: [1, 3, 5, 7, 9, 12, 14, 16, 19, 21, 24, 28], hum: 22, delta: 13, pm25: 95, sev: 4 },
    { month: 11, days: [2, 6, 10, 14, 18, 22], hum: 25, delta: 11, pm25: 60, sev: 3 },
  ];

  const items: EntryWithContext[] = [];
  for (const group of schedule) {
    for (const day of group.days) {
      const occurredAt = new Date(2026, group.month, day, 8, 15, 0).getTime();
      const entryId = uuidv7(occurredAt);
      const entry: EventEntry = {
        id: entryId,
        topicId: topic.id,
        occurredAt,
        recordedAt: occurredAt + 60_000,
        isBackfill: false,
        severity: group.sev,
        tags: ['晨起喷嚏', '室内干燥'],
        note: '早上起床鼻塞明显',
        enrichmentStatus: 'done',
        updatedAt: occurredAt,
        deletedAt: null,
        deviceId: 'dev-sim',
        syncVersion: 1,
      };
      const ctx: ContextSnapshot = {
        id: uuidv7(occurredAt + 1),
        entryId,
        providerKey: 'open_meteo_weather',
        sourceMode: 'live',
        capturedAt: occurredAt + 1000,
        latitude: 39.9042,
        longitude: 116.4074,
        locationLabel: '北京',
        temperatureC: 2,
        humidityPct: group.hum,
        pressureHpa: 1022,
        tempDelta24hC: group.delta,
        aqi: 110,
        pm25: group.pm25,
        weatherCode: '0',
        rawPayloadJson: null,
        updatedAt: occurredAt,
        deletedAt: null,
        deviceId: 'dev-sim',
        syncVersion: 1,
      };
      items.push({ entry, topic, contexts: [ctx] });
    }
  }
  return items;
}

describe('Analytics Aggregators, Correlations & BYOK AI Engine', () => {
  it('computes month, quarter, year summaries and local environmental correlations on 365-day data', () => {
    const entries = makeSimulatedYearEntries();
    const decEnd = new Date(2026, 11, 31, 23, 0, 0).getTime();

    const mNov = buildMonthSummary(entries, 2026, 10, decEnd);
    expect(mNov.totalCount).toBe(12);
    expect(mNov.avgSeverity).toBe(4);

    const q4 = buildQuarterSummary(entries, 2026, 4);
    expect(q4.totalCount).toBe(18);
    expect(q4.peakTimeLabel).toBe('晨起');
    expect(q4.months.map((m) => m.count)).toEqual([0, 12, 6]);

    const y2026 = buildYearSummary(entries, 2026, decEnd);
    expect(y2026.totalCount).toBe(26);
    expect(y2026.heatmapDays).toHaveLength(365);
    expect(y2026.peakMonth).toEqual({ month: 11, count: 12 });
    expect(y2026.longestClearStreakDays).toBeGreaterThanOrEqual(180);

    const corr = analyzeLocalCorrelations(entries);
    expect(corr.isSufficientSample).toBe(true);
    const lowHum = corr.factors.find((f) => f.key === 'humidity_lt_35');
    expect(lowHum?.share).toBe(1);
    expect(lowHum?.highlight).toBe(true);
    expect(corr.topTags[0].tag).toBe('晨起喷嚏');
  });

  it('strips precise coordinates and caps digest size under 3000 chars even for 1000 entries', () => {
    const base = makeSimulatedYearEntries();
    const massive: EntryWithContext[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const sample = base[i % base.length];
      massive.push({
        ...sample,
        entry: {
          ...sample.entry,
          id: uuidv7(1767225600000 + i),
          note: `第 ${i} 次超长测试备注内容，用来验证摘要截断与体量控制是否严格生效，避免发给大模型超出预算。`,
        },
      });
    }

    const digest = buildAnalysisDigest({
      topicName: '鼻炎鼻塞',
      periodType: 'year',
      periodKey: '2026',
      entries: massive,
      nowMs: new Date(2026, 11, 22).getTime(),
    });

    const serialized = JSON.stringify(digest);
    expect(serialized.length).toBeLessThan(3000);
    expect(serialized).not.toContain('latitude');
    expect(serialized).not.toContain('longitude');
    expect(serialized).not.toContain('39.9042');
    expect(serialized).not.toContain('116.4074');
    expect(digest.cities).toEqual(['北京']);
    expect(digest.totalEntries).toBe(1000);
    // Stratified note sampling should span from earliest to latest entries rather than only the last 12
    expect(digest.notableSamples.length).toBe(12);
    expect(digest.notableSamples[0].date < digest.notableSamples[11].date).toBe(true);
  });

  it('persists AI analysis report on success and surfaces friendly Chinese errors on 401/network/invalid JSON', async () => {
    const store = new SqliteStore(createNodeSqliteExecutor());
    await store.init();
    const entries = makeSimulatedYearEntries();
    const topic = entries[0].topic!;
    await store.upsertTopic(topic);

    const okFetcher: PostFetcher = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          choices: [{ message: { content: '### 主要规律\n- 11 月干燥期高发。' } }],
        };
      },
    });

    const okService = new AnalysisService(store, new OpenAICompatibleClient(okFetcher));
    const report = await okService.generateAndSaveReport({
      topicId: topic.id,
      topicName: topic.name,
      periodType: 'year',
      periodKey: '2026',
      entries,
      config: { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-test', model: 'deepseek-chat' },
    });

    expect(report.markdownContent).toContain('主要规律');
    const storedReports = await store.listReports(topic.id);
    expect(storedReports).toHaveLength(1);

    const exportedMd = formatReportAsMarkdown(report, topic.name);
    expect(exportedMd).toContain('# 鼻炎鼻塞 · 2026 总结');
    expect(exportedMd).toContain('deepseek-chat');

    // Local Ollama testConnection succeeds without an API key
    const ollamaClient = new OpenAICompatibleClient(async () => ({
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content: 'ok' } }] };
      },
    }));
    await expect(
      ollamaClient.testConnection({
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
        model: 'qwen2.5',
      })
    ).resolves.toBeUndefined();

    // Reasoning model returning content: null + reasoning_content on max_tokens=4 over LAN IP without API key
    const reasoningClient = new OpenAICompatibleClient(async () => ({
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content: null, reasoning_content: 'thinking...' } }] };
      },
    }));
    await expect(
      reasoningClient.testConnection({
        baseUrl: 'http://192.168.1.10:18081/v1',
        apiKey: '',
        model: 'local/qwen4-35b-a3b',
      })
    ).resolves.toBeUndefined();

    // Remote endpoint without API key fails before network call
    await expect(
      ollamaClient.testConnection({
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-chat',
      })
    ).rejects.toThrow('API 密钥');

    // 401 unauthorized
    const authFailClient = new OpenAICompatibleClient(async () => ({
      ok: false,
      status: 401,
      async json() {
        return { error: { message: 'Invalid API key' } };
      },
    }));
    await expect(
      authFailClient.generateInsight(
        { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-bad', model: 'deepseek-chat' },
        buildAnalysisDigest({ topicName: '鼻炎鼻塞', periodType: 'year', periodKey: '2026', entries })
      )
    ).rejects.toThrow(AiAnalysisError);

    // Network failure
    const netFailClient = new OpenAICompatibleClient(async () => {
      throw new Error('ECONNREFUSED');
    });
    await expect(
      netFailClient.generateInsight(
        { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-ok', model: 'deepseek-chat' },
        buildAnalysisDigest({ topicName: '鼻炎鼻塞', periodType: 'year', periodKey: '2026', entries })
      )
    ).rejects.toThrow('网络连接失败');

    // Timeout triggers friendly Chinese error mentioning configured seconds
    const abortClient = new OpenAICompatibleClient(async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    });
    await expect(
      abortClient.generateInsight(
        { baseUrl: 'http://127.0.0.1:18081/v1', apiKey: '', model: 'local/test', timeoutSec: 180 },
        buildAnalysisDigest({ topicName: '鼻炎鼻塞', periodType: 'year', periodKey: '2026', entries })
      )
    ).rejects.toThrow('180 秒');

    // Custom preference & custom system prompt override
    let capturedSystem = '';
    const customPromptClient = new OpenAICompatibleClient(async (_url, init) => {
      const parsed = JSON.parse(init.body) as { messages: Array<{ role: string; content: string }> };
      capturedSystem = parsed.messages.find((m) => m.role === 'system')?.content ?? '';
      return {
        ok: true,
        status: 200,
        async json() {
          return { choices: [{ message: { content: '自定义总结' } }] };
        },
      };
    });
    await customPromptClient.generateInsight(
      {
        baseUrl: 'http://127.0.0.1:18081/v1',
        apiKey: '',
        model: 'local/test',
        systemPrompt: '你是自定义分析助手',
        customPreference: '输出控制在 100 字以内',
      },
      buildAnalysisDigest({ topicName: '鼻炎鼻塞', periodType: 'year', periodKey: '2026', entries })
    );
    expect(capturedSystem).toContain('你是自定义分析助手');
    expect(capturedSystem).toContain('输出控制在 100 字以内');

    // Invalid JSON
    const badJsonClient = new OpenAICompatibleClient(async () => ({
      ok: true,
      status: 200,
      async json() {
        throw new SyntaxError('Unexpected token');
      },
    }));
    await expect(
      badJsonClient.generateInsight(
        { baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-ok', model: 'deepseek-chat' },
        buildAnalysisDigest({ topicName: '鼻炎鼻塞', periodType: 'year', periodKey: '2026', entries })
      )
    ).rejects.toThrow('无法解析');
  });

  it('streams SSE chunks (including thinking phase) and builds dual-period comparison digest', async () => {
    const entries = makeSimulatedYearEntries();
    const novEntries = entries.filter((e) => new Date(e.entry.occurredAt).getMonth() === 10);
    const decEntries = entries.filter((e) => new Date(e.entry.occurredAt).getMonth() === 11);

    const cmp = buildComparisonDigest({
      topicName: '鼻炎鼻塞',
      periodType: 'month',
      comparisonLabel: '环比（2026-12 vs 2026-11）',
      currentPeriodKey: '2026-12',
      currentEntries: decEntries,
      previousPeriodKey: '2026-11',
      previousEntries: novEntries,
    });
    expect(cmp.delta.entriesDiff).toBe(-6);
    expect(cmp.delta.entriesPct).toBe(-50);
    expect(cmp.delta.avgSeverityDiff).toBe(-1);

    const ssePayload = [
      'data: {"choices":[{"delta":{"reasoning_content":"分析两月差异..."}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"### 对比变化\\n"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"12月较11月减少50%。"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const encoder = new TextEncoder();
    const sseClient = new OpenAICompatibleClient(async (_url, init) => {
      const reqBody = JSON.parse(init.body) as { stream?: boolean };
      expect(reqBody.stream).toBe(true);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of ssePayload) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      });
      return {
        ok: true,
        status: 200,
        headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
        body: stream,
        async json() {
          throw new Error('should not call json on SSE stream');
        },
      };
    });

    const phases: string[] = [];
    const partials: string[] = [];
    const finalMd = await sseClient.generateInsight(
      { baseUrl: 'http://127.0.0.1:18081/v1', apiKey: '', model: 'local/test' },
      cmp.current,
      {
        onProgress: (text, phase) => {
          phases.push(phase);
          if (text) partials.push(text);
        },
      }
    );
    expect(phases).toContain('thinking');
    expect(phases).toContain('streaming');
    expect(partials[0]).toBe('### 对比变化\n');
    expect(finalMd).toBe('### 对比变化\n12月较11月减少50%。');

    // streamEnabled=false falls back to non-streaming request even when onProgress is passed
    let capturedStreamFlag: boolean | undefined;
    const nonStreamClient = new OpenAICompatibleClient(async (_url, init) => {
      const reqBody = JSON.parse(init.body) as { stream?: boolean };
      capturedStreamFlag = reqBody.stream;
      return {
        ok: true,
        status: 200,
        async json() {
          return { choices: [{ message: { content: '### 非流式结论\n- 运行正常。' } }] };
        },
      };
    });
    const nonStreamMd = await nonStreamClient.generateInsight(
      { baseUrl: 'http://127.0.0.1:18081/v1', apiKey: '', model: 'local/test', streamEnabled: false },
      cmp.current,
      { onProgress: () => {} }
    );
    expect(capturedStreamFlag).toBe(false);
    expect(nonStreamMd).toContain('非流式结论');
  });
});
