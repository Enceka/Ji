# Agent Note: 每日环境基线对照组（Lift）与跨事件滞后关联分析

Status: implemented

## Problem

仅统计发作日的环境占比（例如「发作日中有 68% 湿度 < 35%」）存在基线偏差：如果某座城市冬季本来就有 70% 的日子湿度低于 35%，那么 68% 并不代表低湿诱发了发作。同时，用户在多主题追踪场景下（如「午后咖啡」与「偏头痛」）需要发现不同事件之间同日或次日的滞后关联。

## Decision

1. **本地每日环境基线表（`src/db/migrations/002_weather_baseline.ts`、`src/domain/context/baselineService.ts`）**：
   - 新增 `daily_weather_baseline` 表按 `UNIQUE(city_key, date_key)` 缓存每日最高/最低温、日温差、日均湿度与日均 PM2.5；表结构沿用 UUIDv7 与 Sync-Ready 元数据列，但因属于可从 Open-Meteo Archive 重拉的公开历史气象缓存，不进入 `SyncEnvelope`，避免跨设备同步包膨胀。
   - `WeatherBaselineService.syncRange` 批量拉取 Open-Meteo Archive 与 Air Quality 小时/日数据并聚合入库，用户在洞察页可一键刷新最近 180–365 天基线。
2. **对照组相对风险倍数（`src/domain/analytics/correlations.ts`）**：
   - 当存在 ≥ 14 天基线数据时，`analyzeLocalCorrelations` 将全部基线日划分为暴露日与对照日，计算条件发作率 $p_1$、对照发作率 $p_0$ 及相对风险倍数 $\text{RR} = p_1 / p_0$（要求暴露日与对照日各 ≥ 3 天），当 $\text{RR} \ge 1.5$ 且暴露发作日 ≥ 3 天时高亮提示。
3. **跨事件滞后关联（`src/domain/analytics/crossTopic.ts`）**：
   - `analyzeCrossTopicLinks` 在观察时间跨度内对每个其他活跃主题计算 Lag-0（同日）与 Lag-1（次日）的条件发生率及相对风险倍数，对同一来源主题仅保留更显著的一个滞后窗口以控制噪声。
4. **AI 摘要联动（`src/domain/ai/digestBuilder.ts`）**：
   - 将 `riskLifts` 与 `crossTopicLinks` 紧凑注入 `AnalysisDigest`，使 AI 年度复盘能直接基于对照组风险倍数而非原始占比提出归因假设。

## Alternatives considered

- **把 `daily_weather_baseline` 一并打入 `SyncEnvelope` 同步到云盘** — 换设备后无需重拉历史天气。但 1 年 365 天 × 多城市基线会让同步包显著膨胀，且公开历史天气本就可由目标设备按需几百毫秒重拉，不值得污染个人同步载荷。
- **使用更复杂的逻辑回归 / 机器学习模型在端侧拟合权重** — 理论上能控制多因子共线性。但在个人记录典型样本量（每年 30–150 条）下复杂模型极易过拟合且结果难以向用户直观解释；可解释的对照组相对风险倍数（Lift）更稳健且用户一眼能懂。

## Consequences

- **收益**：用户不仅能看到「发作时天气怎样」，还能直接看到「干燥/大温差/喝咖啡后风险翻了几倍」，极大提升长期记录的回报感与 AI 总结准确度。
- **代价与触发重访信号**：基线按用户当前常用城市按日拉取；若用户一年内长期跨多城市居住，后续可按发作记录中占比最高的多个城市分段关联基线。

## Verification

运行 `npm test` 执行 `tests/baseline-lift-and-cross-topic.test.ts`，验证 Open-Meteo 基线拉取落库、`SyncEnvelope` 不含基线缓存、365 天仿真数据下相对风险倍数精度与跨事件 Lag-1 关联检测。
