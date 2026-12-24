import type { AnalysisDigest, PeriodComparisonDigest } from './digestBuilder';

export const ANALYSIS_SYSTEM_PROMPT = `你是一位严谨、克制的个人生活与健康记录数据分析助手。
请只根据用户提供的结构化统计摘要（包含时间、标签、天气环境以及用户备注样本 notableSamples），用简洁自然的中文输出规律观察，严禁编造摘要中不存在的数字或因果结论。

分析要点：
- 若 isSufficientSample 为 false（总条数低于 recommendedMinSamples），请在开头温和提示样本量尚少，结论仅供参考；
- 若 notableSamples 中包含用户备注（如睡姿、饮食、作息、环境细节等），请主动归纳备注里反复出现的共性线索，并与时间/标签/天气交叉印证；
- 若 quantified 为 false，说明该事件仅记录发生次数而非程度评分，请勿强行评价“平均严重度”。

输出请严格分为三个简短部分：
1. **主要规律**：直接归纳时间、环境、高频标签与备注中可见的共性特征。
2. **待验证假设**：提出 1–2 条谨慎的诱因猜测，明确标注「尚需更多记录验证」。
3. **下次可补充记录**：建议 1–2 个轻量标签或备注维度，帮助用户下阶段验证规律。

最后加一句简短提示：「仅基于个人历史记录整理，不构成医疗诊断或治疗建议。」`;

export function resolveAnalysisSystemPrompt(options?: {
  systemPrompt?: string | null;
  customPreference?: string | null;
}): string {
  const base = options?.systemPrompt?.trim() || ANALYSIS_SYSTEM_PROMPT;
  const pref = options?.customPreference?.trim();
  return pref ? `${base}\n\n用户补充偏好：\n${pref}` : base;
}

export function buildAnalysisUserPrompt(digest: AnalysisDigest): string {
  const periodLabel =
    digest.periodType === 'year'
      ? `${digest.periodKey} 年度`
      : digest.periodType === 'quarter'
        ? `${digest.periodKey} 季度`
        : `${digest.periodKey} 月度`;

  return [
    `请分析我在「${periodLabel}」关于「${digest.topic}」的统计摘要与备注样本，寻找可能的时间、环境或生活习惯规律：`,
    '```json',
    JSON.stringify(digest, null, 2),
    '```',
  ].join('\n');
}

export function buildComparisonUserPrompt(comparison: PeriodComparisonDigest): string {
  return [
    `请对比分析我在「${comparison.comparisonLabel}」关于「${comparison.topic}」的两个周期变化（发生频次、程度、环境因素占比与备注线索的异同），并指出可能原因与下阶段可验证项：`,
    '```json',
    JSON.stringify(comparison, null, 2),
    '```',
  ].join('\n');
}
