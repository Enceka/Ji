# Agent Note: 本地相关性统计与 BYOK AI 摘要分析契约

Status: implemented

## Problem

连续记录数月或一年后，用户需要从事件与环境上下文中发现客观规律（如湿度、温差或 PM2.5 与鼻炎鼻塞的关联）。直接将一年份原始记录拼接发给大模型既浪费 Token、易触发上下文截断，又容易让模型在未经聚合的噪声上产生数值幻觉；同时纯离线场景下用户也需要立即可见的确定性统计结果。

## Decision

落地「**本地确定性统计引擎 + 脱敏摘要驱动的 BYOK AI 洞察**」双层分析体系：

1. **第一层：月/季/年聚合与本地关联引擎（`src/domain/analytics/`）**：
   - `aggregators.ts` 提供月度（环比、均强、最长无事、日历矩阵）、季度（3 月趋势、环比、平均湿度、时段分布）与年度（365 天热力图、12 月趋势、高发月份、最长无事）纯函数聚合；
   - `correlations.ts` 按湿度（`<35%` / `>60%`）、24 小时温差（`>10°C`）、PM2.5（`>75`）、低温（`<5°C`）与标签共现自动分箱统计，并在样本量 `< 15` 条时提示样本仍在积累。
2. **第二层：脱敏摘要与 BYOK 客户端（`src/domain/ai/`、`src/platform/secureConfig*.ts`）**：
   - `digestBuilder.ts`（以及 iOS `Analytics.swift`、Android `Analytics.kt`、Desktop `analytics.rs`）将所选周期内全部记录压缩为紧凑摘要 JSON，**强制剥离精确经纬度（`latitude` / `longitude`）**仅保留城市名与标量统计；默认开启 `includeNotes` 并在周期跨度内按时间轴均匀分层抽取最多 12 条带备注记录（单条截断 48 字），显式携带 `quantified`、`recommendedMinSamples=15`、`isSufficientSample`，既覆盖全年不同季节的自由备注线索（如睡姿、饮食、室内体感），又使 1,000 条记录的摘要体量稳定低于 3,000 字符；
   - **双周期对比分析（环比 / 同比）**：四端洞察页均支持在「单周期 / 环比对比 / 同比对比」（年度视图自动合并为「单周期 / 对比去年」）间切换，离线即刻计算两期发生次数差值/变化率、均强差值与环境因素占比变动；点击「生成对比总结」时自动封装 `mode = "period_comparison"` 的双周期对比摘要发给模型，并以 `"{本期} vs {对比期}"` 作为 `period_key` 落库 `analysis_reports`（零 Schema 迁移）；
   - **SSE 流式输出与非流式兜底**：四端客户端直连用户自填的 OpenAI-compatible `POST /chat/completions` 接口，默认以 `stream: true` 接收 SSE 分片并实时刷新界面；同时识别深度推理模型的 `delta.reasoning_content` 在正文到达前展示「模型正在思考…」状态；若第三方兼容网关忽略 `stream: true` 直接返回 `application/json`，自动无缝降级为标准 JSON 解析。继续支持本机/局域网私网地址免填 API Key、用户可配超时时长（10–600 秒，默认 120 秒）、**自定义分析偏好（`ai_custom_preference`）**与**完整系统提示词覆盖（`ai_system_prompt`，支持一键恢复默认）**；401/429/超时/断网/非法响应均转化为可读中文错误，成功结果持久化入 `analysis_reports` 表；
   - API 密钥在 iOS 存入系统 Keychain、Android 存入私有 SharedPreferences、Web 端隔离存储。
3. **数据可携性（`src/domain/portability/portabilityService.ts`）**：提供 UTF-8 BOM CSV 导出与基于 `SyncEnvelope` 的 JSON 备份导出/跨设备合并导入。

## Alternatives considered

- **由开发者托管后端代理并内置统一 AI 服务** — 用户免配 API Key、开箱即用。但会引入持续 Token 账单、账号计费体系及敏感个人记录经由中转服务器的隐私风险，与轻量纯本地定位冲突。
- **将全量原始记录 JSON 直接发给大模型** — 省去本地聚合代码。但在一年期高频记录下成本高昂，且大模型执行精确频次计数与连续天数统计远不如确定性本地算法可靠。

## Consequences

- **收益**：纯离线即可查看月/季/年视图、环境关联与双周期同比/环比变化；接入任意 OpenAI 兼容模型时 Token 极省、精确坐标零外泄，SSE 实时流式输出显著改善深度推理模型与本地大模型的等待体验，且生成的单周期与对比报告均可随 `SyncEnvelope` 一并备份同步。
- **代价与触发重访信号**：极少数老旧中转代理在开启 `stream: true` 时可能存在缓冲或非标准换行；已通过 `Content-Type: application/json` 自动回退和逐行容错解析覆盖常见兼容差异，若未来遇到完全不支持 `stream` 参数的特殊网关，可在 AI 设置中增加「关闭流式」开关。

## Verification

运行 `npm run web:test` 执行 `apps/web/tests/analytics-and-ai.test.ts` 与 `apps/web/tests/portability.test.ts`，验证 365 天模拟数据聚合、1,000 条记录摘要脱敏与 `< 3000` 字符上限、双周期对比摘要计算、SSE 流式分片（含 `reasoning_content` 思考态）解析、BYOK 客户端成功落库与 401/断网/非法 JSON 容错，以及四端单元测试与构建门禁。
