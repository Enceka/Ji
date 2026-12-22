import type { AnalysisDigest } from './digestBuilder';

export const ANALYSIS_SYSTEM_PROMPT = `你是一位严谨、克制的个人生活与健康记录数据分析助手。
请只根据用户提供的结构化统计摘要，用简洁自然的中文输出规律观察，严禁编造摘要中不存在的数字或因果结论。

输出请严格分为三个简短部分：
1. **主要规律**：直接归纳数据中可见的时间、季节与环境关联特征（如样本较少需明确指出）。
2. **待验证假设**：提出 1–2 条谨慎的诱因猜测，明确标注「尚需更多记录验证」。
3. **下次可补充记录**：建议 1–2 个轻量标签或习惯对照维度，帮助用户下阶段验证规律。

最后加一句简短提示：「仅基于个人历史记录整理，不构成医疗诊断或治疗建议。」`;

export function buildAnalysisUserPrompt(digest: AnalysisDigest): string {
  const periodLabel =
    digest.periodType === 'year'
      ? `${digest.periodKey} 年度`
      : digest.periodType === 'quarter'
        ? `${digest.periodKey} 季度`
        : `${digest.periodKey} 月度`;

  return [
    `请分析我在「${periodLabel}」关于「${digest.topic}」的统计摘要，寻找可能的时间与环境规律：`,
    '```json',
    JSON.stringify(digest, null, 2),
    '```',
  ].join('\n');
}
