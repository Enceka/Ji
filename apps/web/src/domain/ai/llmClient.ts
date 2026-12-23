import type {
  AnalysisReport,
  DailyWeatherBaseline,
  EntryWithContext,
  JiStore,
  ReportPeriodType,
} from '@/db/types';
import { uuidv7 } from '@/db/uuidv7';
import type { CrossTopicLink } from '@/domain/analytics/crossTopic';
import type { HttpResponseLike } from '@/domain/context/types';
import { buildAnalysisDigest, type AnalysisDigest } from './digestBuilder';
import { isLocalEndpoint } from './presets';
import {
  buildAnalysisUserPrompt,
  resolveAnalysisSystemPrompt,
} from './promptTemplates';

export const DEFAULT_AI_TIMEOUT_SEC = 120;

export function normalizeTimeoutSec(val?: number | null): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return DEFAULT_AI_TIMEOUT_SEC;
  return Math.min(600, Math.max(10, Math.round(val)));
}

export interface AiClientConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutSec?: number;
  customPreference?: string;
  systemPrompt?: string;
}

export type PostFetcher = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  }
) => Promise<HttpResponseLike>;

const defaultPostFetcher: PostFetcher = (url, init) => fetch(url, init);

interface ChatCompletionPayload {
  choices?: Array<{
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
}

export class AiAnalysisError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiAnalysisError';
  }
}

export function formatReportAsMarkdown(report: AnalysisReport, topicName: string): string {
  const created = new Date(report.createdAt);
  const dateLabel = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}-${String(created.getDate()).padStart(2, '0')}`;
  return [
    `# ${topicName} · ${report.periodKey} 总结`,
    '',
    `- 生成日期：${dateLabel}`,
    `- 模型：${report.modelName ?? 'AI'}`,
    '',
    report.markdownContent.trim(),
    '',
  ].join('\n');
}

export class OpenAICompatibleClient {
  constructor(private readonly fetcher: PostFetcher = defaultPostFetcher) {}

  private resolveRequestConfig(config: AiClientConfig): {
    endpoint: string;
    model: string;
    authToken: string;
  } {
    const baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
    const apiKey = config.apiKey.trim();
    const model = config.model.trim();

    if (!baseUrl) throw new AiAnalysisError('请先填写模型接口地址');
    if (!model) throw new AiAnalysisError('请先填写模型名称');
    if (!apiKey && !isLocalEndpoint(baseUrl)) {
      throw new AiAnalysisError('请先在设置中填写 API 密钥');
    }

    const endpoint = baseUrl.endsWith('/chat/completions')
      ? baseUrl
      : `${baseUrl}/chat/completions`;

    return {
      endpoint,
      model,
      authToken: apiKey || 'local-ollama',
    };
  }

  private async postChat(
    config: AiClientConfig,
    body: Record<string, unknown>
  ): Promise<ChatCompletionPayload> {
    const { endpoint, authToken } = this.resolveRequestConfig(config);
    const timeoutSec = normalizeTimeoutSec(config.timeoutSec);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutSec * 1000) : null;

    let response: HttpResponseLike;
    try {
      response = await this.fetcher(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(body),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (err) {
      if (controller?.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new AiAnalysisError(`请求超时（超过 ${timeoutSec} 秒），可在 AI 设置中调大超时时长`);
      }
      throw new AiAnalysisError('网络连接失败，请检查接口地址或网络状态');
    } finally {
      if (timer) clearTimeout(timer);
    }

    if (response.status === 401 || response.status === 403) {
      throw new AiAnalysisError('API 密钥无效或无权限，请检查设置');
    }
    if (response.status === 429) {
      throw new AiAnalysisError('接口请求过于频繁或额度不足，请稍后再试');
    }

    let payload: ChatCompletionPayload;
    try {
      payload = (await response.json()) as ChatCompletionPayload;
    } catch {
      throw new AiAnalysisError(`接口返回了无法解析的内容（状态码 ${response.status}）`);
    }

    if (!response.ok) {
      const detail = payload.error?.message ? `：${payload.error.message}` : '';
      throw new AiAnalysisError(`接口请求失败（${response.status}）${detail}`);
    }

    return payload;
  }

  async testConnection(config: AiClientConfig): Promise<void> {
    const { model } = this.resolveRequestConfig(config);
    const payload = await this.postChat(config, {
      model,
      max_tokens: 4,
      temperature: 0,
      messages: [{ role: 'user', content: 'ok' }],
    });
    const msg = payload.choices?.[0]?.message;
    const hasReply =
      typeof msg?.content === 'string' || typeof msg?.reasoning_content === 'string';
    if (!hasReply) {
      throw new AiAnalysisError('连接已到达，但响应格式不兼容 OpenAI 协议');
    }
  }

  async generateInsight(config: AiClientConfig, digest: AnalysisDigest): Promise<string> {
    const { model } = this.resolveRequestConfig(config);
    const systemContent = resolveAnalysisSystemPrompt({
      systemPrompt: config.systemPrompt,
      customPreference: config.customPreference,
    });
    const payload = await this.postChat(config, {
      model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: systemContent },
        { role: 'user', content: buildAnalysisUserPrompt(digest) },
      ],
    });

    const content = payload.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new AiAnalysisError('模型未返回有效文本内容');
    }
    return content;
  }
}

export class AnalysisService {
  constructor(
    private readonly store: JiStore,
    private readonly client: OpenAICompatibleClient = new OpenAICompatibleClient()
  ) {}

  async generateAndSaveReport(params: {
    topicId: string;
    topicName: string;
    periodType: ReportPeriodType;
    periodKey: string;
    entries: EntryWithContext[];
    baselines?: DailyWeatherBaseline[];
    crossTopicLinks?: CrossTopicLink[];
    includeNotes?: boolean;
    quantified?: boolean;
    config: AiClientConfig;
    nowMs?: number;
  }): Promise<AnalysisReport> {
    const nowMs = params.nowMs ?? Date.now();
    const digest = buildAnalysisDigest({
      topicName: params.topicName,
      periodType: params.periodType,
      periodKey: params.periodKey,
      entries: params.entries,
      baselines: params.baselines,
      crossTopicLinks: params.crossTopicLinks,
      includeNotes: params.includeNotes ?? true,
      quantified: params.quantified,
      nowMs,
    });

    const markdownContent = await this.client.generateInsight(params.config, digest);
    const deviceId = await this.store.getDeviceId();

    const report: AnalysisReport = {
      id: uuidv7(nowMs),
      topicId: params.topicId,
      periodType: params.periodType,
      periodKey: params.periodKey,
      engineType: 'ai',
      modelName: params.config.model.trim(),
      summaryJson: JSON.stringify(digest),
      markdownContent,
      createdAt: nowMs,
      updatedAt: nowMs,
      deletedAt: null,
      deviceId,
      syncVersion: 1,
    };

    await this.store.upsertReport(report);
    return report;
  }

  async listReports(topicId?: string): Promise<AnalysisReport[]> {
    return this.store.listReports(topicId);
  }
}
