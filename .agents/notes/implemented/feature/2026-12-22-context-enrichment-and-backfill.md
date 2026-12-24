# Agent Note: 多源上下文异步采集管道与补记历史天气回填策略

Status: implemented

## Problem

用户记录「鼻炎鼻塞」等事件时需要自动附带当时的环境上下文（温度、湿度、气压、24 小时温差、AQI、PM2.5），但必须同时满足两个硬约束：记录保存必须无阻塞（绝不能因弱网或定位慢卡住保存），且用户次日补记昨天事件时必须回填「事件发生时刻」的历史天气而非当前实时天气。

## Decision

领域层 `src/domain/context/` 实现插件化、非阻塞的 `ContextEnrichmentPipeline`：

1. **先落盘后异步采集**：`RecordingService.recordEvent` 立即将记录以 `enrichmentStatus = 'pending'` 落盘并刷新 UI，随后由 `AppContext` 在后台异步调用 `pipeline.enrichEntry(entry.id)`，不阻塞保存流程。
2. **实时 vs 历史自动路由与扩展环境指标**：
   - **默认免 Key 源（Open-Meteo）**：根据 `|nowMs - occurredAt| > 3–6 小时` 自动切换 Forecast API 与 Historical Archive API；除基础温湿度、气压、24 小时温差、PM2.5、AQI 外，四端同步扩展采集 **24 小时气压变化（`pressureDelta24hHpa`）、露点温度（`dewPointC`）、体感温度（`apparentTempC`）、风速（`windSpeedKmh`）、降水量（`precipitationMm`）、PM10（`pm10`）、扬沙/沙尘（`dust`）、臭氧（`ozone`）、二氧化氮（`no2`）与紫外线指数（`uvIndex`）**；
   - **可选国内精细源（和风天气 QWeather，BYOK）**：用户可在「设置 → 天气与定位」选填专属 API Host 与个人免费 Key（请求头 `X-QW-Api-Key`）；实时记录时优先抓取和风实况天气（`/weather/v1/current/{lat}/{lon}`）、国内实时空气质量（`/airquality/v1/current/{lat}/{lon}`）与生活健康指数（`/v7/indices/1d?type=7,9`：**过敏指数 / 感冒指数**），补记历史日期时自动回退 Open-Meteo Archive 兜底；
   - **可选移动端系统健康数据（`device_health`）**：默认关闭（`sync_metadata.health_sync_enabled = "0"`），绝不在启动时自动弹窗请求权限；仅当用户主动进入「设置 → 健康数据」开启开关或点击「授权并测试读取今日数据」时，iOS 调用原生 Apple HealthKit（`HealthKitService.swift`），Android 调用 Jetpack Health Connect（`HealthConnectService.kt`）申请只读权限并读取当日**睡眠时长（`sleepHours`，合并重叠睡眠区间）、步数（`steps`）与静息心率（`restingHr`）**。开启后每次记录/补记同步写入一条 `provider_key = "device_health"` 快照（与天气快照解耦，不阻塞或跳过离线天气重试队列）；Web 与 Desktop 端自动解析、展示与分析跨端同步而来的健康快照；
   - **零 Schema 破坏的扩展序列化**：全部扩展气象与健康指标以统一的扁平 camelCase JSON 存入 `context_snapshots.raw_payload_json`，`spec/schema.sql` 与 `SyncEnvelope v1` 保持 100% 向后兼容，并参与四端本地相关性统计（新增「气压骤降 > 5hPa」「PM10 > 100」「过敏易发 ≥ 3 级」「睡眠不足 < 6h」）、AI 摘要与 CSV 导出。
3. **三合一城市与定位解析（自动定位 / 任意城市搜索 / 快捷选择）**：
   - **自动定位**：iOS 使用原生 `CoreLocation` + `CLGeocoder`，Android 使用原生 `LocationManager`（`ACCESS_COARSE_LOCATION`，免 Google Play 服务）+ `Geocoder`，Web 使用浏览器 `navigator.geolocation` + 反向地理编码；在设置页支持一键「自动定位」并落盘为当前常用城市坐标。
   - **可配置城市/区县搜索源**：三端默认使用 OpenStreetMap Nominatim 行政区划过滤源（`class=boundary|place`，`accept-language=zh-CN`，精确支持省市区县及同名区县层级区分），并在「设置 → 天气与定位」二级页支持用户切换 `OpenStreetMap` / `Open-Meteo` 或配置自定义搜索接口（支持 `{query}` 模板，持久化于 `sync_metadata.geocoding_provider` 与 `geocoding_custom_url`），离线时自动回退至内置 20 个常用城市模糊匹配。
   - **持久化与单次覆盖**：选定或定位后的城市对象持久化在 `sync_metadata.default_city_json`（并同步 `default_city_key` 兼容每日天气基线缓存）；记录与补记弹窗仍支持单条事件临时切换发生城市。
4. **断网容错与重试**：全部 Provider 失败时保持 `enrichmentStatus = 'pending'`，应用启动时自动调用 `processPendingQueue` 补拉，同时支持在记录卡片点击「补充天气」手动触发重试。

## Alternatives considered

- **直接绑定 Apple WeatherKit 或和风天气商业 API** — 与系统天气贴合度高或中国区网格更细。但需开发者账号签发 JWT / 申请 API Key 且受平台与配额限制，不利于 Web 端与个人用户零配置开箱即用；通过 `ContextProvider` 接口保留后续扩展能力。
- **保存时同步等待定位与天气返回再落盘** — 实现无需 `pending` 队列。但在弱网或定位冷启动时会造成 3–10 秒卡顿甚至超时丢数据，破坏 3 秒速记核心体验。

## Consequences

- **收益**：免 API Key 全球可用、实时与历史补记均自动匹配准确时段天气、断网不丢记录且联网自动补齐；移动端系统健康数据采用用户显式授权开启，兼顾隐私边界与「睡眠不足 ↔ 发作规律」深度关联能力。
- **代价与触发重访信号**：iOS HealthKit 真机运行依赖包含 HealthKit 能力的签名证书（未签名 IPA 或免付费个人签名需在正式签名后生效），Android Health Connect 需系统已安装或内置 Google Health Connect 服务（Android 14+ 原生内置）；未满足条件时设置页明确提示并优雅降级，不影响基础记录与天气采集。

## Verification

运行 `npm run web:test` 执行 `apps/web/tests/context-enrichment.test.ts`（含 `device_health` 合并、`sleep_lt_6` 相关性与 AI 摘要测试），并通过四端单元测试与打包门禁（`ios:test` / `ios:build-sim` / `ios:build-ipa` / `android:test` / `android:build-release` / `desktop:test` / `desktop:build-mac`）。
