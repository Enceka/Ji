# Agent Note: 多源上下文异步采集管道与补记历史天气回填策略

Status: implemented

## Problem

用户记录「鼻炎鼻塞」等事件时需要自动附带当时的环境上下文（温度、湿度、气压、24 小时温差、AQI、PM2.5），但必须同时满足两个硬约束：记录保存必须无阻塞（绝不能因弱网或定位慢卡住保存），且用户次日补记昨天事件时必须回填「事件发生时刻」的历史天气而非当前实时天气。

## Decision

领域层 `src/domain/context/` 实现插件化、非阻塞的 `ContextEnrichmentPipeline`：

1. **先落盘后异步采集**：`RecordingService.recordEvent` 立即将记录以 `enrichmentStatus = 'pending'` 落盘并刷新 UI，随后由 `AppContext` 在后台异步调用 `pipeline.enrichEntry(entry.id)`，不阻塞保存流程。
2. **实时 vs 历史自动路由**：`src/domain/context/openMeteoProviders.ts` 根据 `|nowMs - occurredAt| > 3 小时` 自动切换端点：
   - 3 小时内走 Open-Meteo Forecast API（`past_days=1&forecast_days=1`）提取当前小时气象并计算近 24 小时温差（`tempDelta24hC`）；
   - 超过 3 小时走 Open-Meteo Historical Archive API（按 `occurredAt` 前一天至当天范围）回填对应小时温湿度、气压、WMO 天气代码与 24 小时温差；
   - `OpenMeteoAirQualityProvider` 并行拉取 `pm2_5` 与 `us_aqi`，单字段缺失或空气质量端点异常时不影响天气快照落盘。
3. **定位、常驻城市回退与单次城市覆盖**：移动端通过 `src/platform/location.ts`（`expo-location`）获取定位，未授权或失败时静默回退至 `src/domain/context/cities.ts` 中的用户常用城市；Web 端通过 `.web.ts` 隔离文件直接使用常用城市，避免浏览器频繁弹出定位授权框。同时 `enrichEntry` 支持传入 `overrideLocation`，允许用户在出差补记或编辑历史记录时按单条事件覆盖发生城市并重拉对应城市天气。
4. **断网容错与重试**：全部 Provider 失败时保持 `enrichmentStatus = 'pending'`，应用启动时自动调用 `processPendingQueue` 补拉，同时支持在记录卡片点击「补充天气」手动触发重试。

## Alternatives considered

- **直接绑定 Apple WeatherKit 或和风天气商业 API** — 与系统天气贴合度高或中国区网格更细。但需开发者账号签发 JWT / 申请 API Key 且受平台与配额限制，不利于 Web 端与个人用户零配置开箱即用；通过 `ContextProvider` 接口保留后续扩展能力。
- **保存时同步等待定位与天气返回再落盘** — 实现无需 `pending` 队列。但在弱网或定位冷启动时会造成 3–10 秒卡顿甚至超时丢数据，破坏 3 秒速记核心体验。

## Consequences

- **收益**：免 API Key 全球可用、实时与历史补记均自动匹配准确时段天气、断网不丢记录且联网自动补齐。
- **代价与触发重访信号**：内置常用城市覆盖 12 个国内主要城市；若未来用户频繁记录海外或县级市出差事件，可在城市选择器中增加免费地理编码搜索框（Open-Meteo Geocoding API）。

## Verification

运行 `npm test` 执行 `tests/context-enrichment.test.ts`，验证 Forecast / Archive 端点自动路由、24 小时温差计算、AQI 局部降级与断网 `pending` 队列恢复补齐。
