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
import {
  buildAnalysisDigest,
  type AnalysisDigest,
  type PeriodComparisonDigest,
} from './digestBuilder';
import { isLocalEndpoint } from './presets';
import {
  buildAnalysisUserPrompt,
  buildComparisonUserPrompt,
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
  streamEnabled?: boolean;
  customPreference?: string;
  systemPrompt?: string;
}

export type AiStreamPhase = 'thinking' | 'streaming';
export type AiStreamProgress = (partialText: string, phase: AiStreamPhase) => void;

export interface StreamableHttpResponse extends HttpResponseLike {
  headers?: { get(name: string): string | null } | null;
  body?: ReadableStream<Uint8Array> | null;
}

export type PostFetcher = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  }
) => Promise<StreamableHttpResponse>;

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
      max_tokens: 16,
      temperature: 0,
      stream: false,
      messages: [{ role: 'user', content: 'ok' }],
    });
    const msg = payload.choices?.[0]?.message;
    const hasReply =
      typeof msg?.content === 'string' || typeof msg?.reasoning_content === 'string';
    if (!hasReply) {
      throw new AiAnalysisError('连接已到达，但响应格式不兼容 OpenAI 协议');
    }
  }

  async generateInsight(
    config: AiClientConfig,
    digest: AnalysisDigest,
    options?: {
      onProgress?: AiStreamProgress;
      customUserPrompt?: string;
    }
  ): Promise<string> {
    const { endpoint, model, authToken } = this.resolveRequestConfig(config);
    const systemContent = resolveAnalysisSystemPrompt({
      systemPrompt: config.systemPrompt,
      customPreference: config.customPreference,
    });
    const userContent = options?.customUserPrompt ?? buildAnalysisUserPrompt(digest);
    const onProgress = options?.onProgress;

    if (!onProgress || config.streamEnabled === false) {
      const payload = await this.postChat(config, {
        model,
        temperature: 0.3,
        stream: false,
        messages: [
          { role: 'system', content: systemContent },
          { role: 'user', content: userContent },
        ],
      });

      const content = payload.choices?.[0]?.message?.content?.trim();
      if (!content) {
        throw new AiAnalysisError('模型未返回有效文本内容');
      }
      onProgress?.(content, 'streaming');
      return content;
    }

    const timeoutSec = normalizeTimeoutSec(config.timeoutSec);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutSec * 1000) : null;

    let response: StreamableHttpResponse;
    try {
      response = await this.fetcher(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          stream: true,
          messages: [
            { role: 'system', content: systemContent },
            { role: 'user', content: userContent },
          ],
        }),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch (err) {
      if (timer) clearTimeout(timer);
      if (controller?.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new AiAnalysisError(`请求超时（超过 ${timeoutSec} 秒），可在 AI 设置中调大超时时长`);
      }
      throw new AiAnalysisError('网络连接失败，请检查接口地址或网络状态');
    }

    try {
      if (response.status === 401 || response.status === 403) {
        throw new AiAnalysisError('API 密钥无效或无权限，请检查设置');
      }
      if (response.status === 429) {
        throw new AiAnalysisError('接口请求过于频繁或额度不足，请稍后再试');
      }
      if (!response.ok) {
        let detail = '';
        try {
          const errPayload = (await response.json()) as ChatCompletionPayload;
          if (errPayload.error?.message) detail = `：${errPayload.error.message}`;
        } catch {
          // ignore
        }
        throw new AiAnalysisError(`接口请求失败（${response.status}）${detail}`);
      }

      const contentType = response.headers?.get('content-type')?.toLowerCase() ?? '';
      if (!response.body || contentType.includes('application/json')) {
        let payload: ChatCompletionPayload;
        try {
          payload = (await response.json()) as ChatCompletionPayload;
        } catch {
          throw new AiAnalysisError(`接口返回了无法解析的内容（状态码 ${response.status}）`);
        }
        const text = payload.choices?.[0]?.message?.content?.trim();
        if (!text) throw new AiAnalysisError('模型未返回有效文本内容');
        onProgress(text, 'streaming');
        return text;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let accumulated = '';
      let notifiedThinking = false;

      const processLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') return;
        try {
          const chunk = JSON.parse(dataStr) as {
            choices?: Array<{
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
              };
              message?: { content?: string | null };
            }>;
          };
          const choice = chunk.choices?.[0];
          const deltaText = choice?.delta?.content ?? choice?.message?.content ?? '';
          const thinkingText = choice?.delta?.reasoning_content ?? '';
          if (thinkingText && !accumulated && !notifiedThinking) {
            notifiedThinking = true;
            onProgress('', 'thinking');
          }
          if (deltaText) {
            accumulated += deltaText;
            onProgress(accumulated, 'streaming');
          }
        } catch {
          // ignore non-JSON keepalive lines
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const l of lines) processLine(l);
      }
      if (buffer.trim()) processLine(buffer);

      const finalText = accumulated.trim();
      if (!finalText) {
        throw new AiAnalysisError('模型未返回有效文本内容');
      }
      return finalText;
    } catch (err) {
      if (err instanceof AiAnalysisError) throw err;
      if (controller?.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new AiAnalysisError(`请求超时（超过 ${timeoutSec} 秒），可在 AI 设置中调大超时时长`);
      }
      throw new AiAnalysisError('流式输出中断，请重试');
    } finally {
      if (timer) clearTimeout(timer);
    }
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
    comparisonDigest?: PeriodComparisonDigest | null;
    onProgress?: AiStreamProgress;
    config: AiClientConfig;
    nowMs?: number;
  }): Promise<AnalysisReport> {
    const nowMs = params.nowMs ?? Date.now();
    const digest = params.comparisonDigest
      ? params.comparisonDigest.current
      : buildAnalysisDigest({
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

    const customUserPrompt = params.comparisonDigest
      ? buildComparisonUserPrompt(params.comparisonDigest)
      : undefined;

    const markdownContent = await this.client.generateInsight(params.config, digest, {
      onProgress: params.onProgress,
      customUserPrompt,
    });
    const deviceId = await this.store.getDeviceId();

    const savedPeriodKey = params.comparisonDigest
      ? `${params.comparisonDigest.current.periodKey} vs ${params.comparisonDigest.previous.periodKey}`
      : params.periodKey;

    const report: AnalysisReport = {
      id: uuidv7(nowMs),
      topicId: params.topicId,
      periodType: params.periodType,
      periodKey: savedPeriodKey,
      engineType: 'ai',
      modelName: params.config.model.trim(),
      summaryJson: JSON.stringify(params.comparisonDigest ?? digest),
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
