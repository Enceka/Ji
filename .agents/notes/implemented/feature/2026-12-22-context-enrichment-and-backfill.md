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
3. **三合一城市与定位解析（自动定位 / 任意城市搜索 / 快捷选择）**：
   - **自动定位**：iOS 使用原生 `CoreLocation` + `CLGeocoder`，Android 使用原生 `LocationManager`（`ACCESS_COARSE_LOCATION`，免 Google Play 服务）+ `Geocoder`，Web 使用浏览器 `navigator.geolocation` + 反向地理编码；在设置页支持一键「自动定位」并落盘为当前常用城市坐标。
   - **可配置城市/区县搜索源**：三端默认使用 OpenStreetMap Nominatim 行政区划过滤源（`class=boundary|place`，`accept-language=zh-CN`，精确支持省市区县及同名区县层级区分），并在「设置 → 天气与定位」二级页支持用户切换 `OpenStreetMap` / `Open-Meteo` 或配置自定义搜索接口（支持 `{query}` 模板，持久化于 `sync_metadata.geocoding_provider` 与 `geocoding_custom_url`），离线时自动回退至内置 20 个常用城市模糊匹配。
   - **持久化与单次覆盖**：选定或定位后的城市对象持久化在 `sync_metadata.default_city_json`（并同步 `default_city_key` 兼容每日天气基线缓存）；记录与补记弹窗仍支持单条事件临时切换发生城市。
4. **断网容错与重试**：全部 Provider 失败时保持 `enrichmentStatus = 'pending'`，应用启动时自动调用 `processPendingQueue` 补拉，同时支持在记录卡片点击「补充天气」手动触发重试。

## Alternatives considered

- **直接绑定 Apple WeatherKit 或和风天气商业 API** — 与系统天气贴合度高或中国区网格更细。但需开发者账号签发 JWT / 申请 API Key 且受平台与配额限制，不利于 Web 端与个人用户零配置开箱即用；通过 `ContextProvider` 接口保留后续扩展能力。
- **保存时同步等待定位与天气返回再落盘** — 实现无需 `pending` 队列。但在弱网或定位冷启动时会造成 3–10 秒卡顿甚至超时丢数据，破坏 3 秒速记核心体验。

## Consequences

- **收益**：免 API Key 全球可用、实时与历史补记均自动匹配准确时段天气、断网不丢记录且联网自动补齐。
- **代价与触发重访信号**：任意城市搜索依赖 Open-Meteo Geocoding 在线服务（离线仅支持内置 20 城）；若未来需要完全离线的全国县级市词典，可在 `spec/` 中内置精简版城市坐标表。

## Verification

运行 `npm test` 执行 `tests/context-enrichment.test.ts`，验证 Forecast / Archive 端点自动路由、24 小时温差计算、AQI 局部降级与断网 `pending` 队列恢复补齐。
