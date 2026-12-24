# Agent Note: 全平台纯原生 Monorepo 架构（iOS SwiftUI + Android Compose + Desktop Rust/GPUI + Web Vite）

Status: implemented

> 取代已归档决策：[Expo 跨平台架构](../../archived/architecture/2026-12-22-expo-mobile-web-stack.md)、[Expo CNG 本地打包管线](../../archived/process/2026-12-23-local-native-packaging-cng.md)。

## Problem

基于 Expo (React Native) 的 v1.0.0 版本虽然验证了完整产品闭环，但实测本地打包后 Android 单架构 APK 达 31 MB、iOS 未压缩 `.app` 达 44 MB（其中 75% 为 React Native / Hermes / Expo 动画库等跨平台运行底座），且 Web 端也因 `react-native-web` 达到 1.2 MB；对于「专注轻记一事」的长期个人工具而言体积过重，且后续桌面端规划采用 Rust + GPUI，继续维持 JS 跨平台框架收益不足。

## Decision

在保留 `v1.0.0-expo` Git 标签留档的前提下，仓库重构为**全平台纯原生 Monorepo**：

1. **跨端单一真相源（`spec/`）**：
   - `spec/schema.sql`：统一 SQLite v2 表结构（Sync-Ready UUIDv7、软删除墓碑、`daily_weather_baseline`）；
   - `spec/sync-envelope.schema.json`：统一 `SyncEnvelope v1` 与 `ji-e2ee-v1`（PBKDF2-SHA256 120,000 次 + AES-256-GCM）线上格式；
   - `spec/design-tokens.json`：统一纸墨明暗色板、六种界面风格、圆角、1–5 级严重度色阶与极简中文标签；
   - `spec/conformance-vectors/*.json`：跨语言黄金一致性测试向量（加解密密文、LWW 冲突合并、对照组 Lift 计算），各端单元测试共同校验，确保四端算法与加密字节级互通。
2. **四端各采用最地道轻量的原生技术栈**：
   - `apps/web/`：极简 Vite + React + 纯 CSS，直接复用原有纯 TypeScript 领域层（`src/db/`、`src/domain/`）与 `IndexedDB`，构建时通过零依赖插件自动生成内容哈希版本化的离线 Service Worker（`dist/sw.js`，预缓存 App Shell 与全部 JS/CSS 资源、离线导航回退、断网恢复自动补拉待 enrich 天气队列，绝不劫持跨域天气/AI/WebDAV 请求）；
   - `apps/ios/`：纯 Swift + SwiftUI + `JiCore` Swift Package（系统自带 SQLite3 / CryptoKit / URLSession / CoreLocation / UserNotifications / Keychain，零第三方依赖）；
   - `apps/android/`：纯 Kotlin + Jetpack Compose + 原生 `SQLiteOpenHelper` / `javax.crypto` / `HttpURLConnection`（零 NDK/CMake，目标 APK ~3–5 MB）；
   - `apps/desktop/`：纯 Rust + GPUI 0.3（`ji-core` 领域包 `rusqlite` + `ureq` + `aes-gcm` + `pbkdf2`，`ji-app` 原生 GPU 渲染桌面端，启用 `runtime_shaders` 无需额外安装 Metal 编译工具链）。

## Alternatives considered

- **保留 Expo (React Native) 并做包体瘦身** — 维持单一 TypeScript 代码库迭代效率最高。但即使压缩 `.so` 并卸掉 `expo-router`/`reanimated`，Android APK 下限仍在 11–14 MB，无法达到纯原生 2–5 MB 级轻量化与原生启动手感，且无法与桌面端 Rust + GPUI 形成原生生态一致性。
- **共享 Rust Core（`crates/ji-core` + UniFFI）+ 原生 UI** — 领域逻辑只需维护一份 Rust 实现。但需引入 `cargo-ndk` / XCFramework 跨语言编译链，且打包进 Android `.so` 与 iOS Framework 会增加 3–5 MB 体积与跨边界调试复杂度；本项目核心领域逻辑约 1,200 行，用各端纯原生实现配合 `spec/conformance-vectors/` 黄金向量校验，工具链最纯粹、包体最小。

## Consequences

- **收益**：四端均达到各自平台理论轻量下限（Web ~200 KB、iOS ~2 MB、Android ~4 MB、Desktop ~6 MB），零跨平台引擎黑盒，且通过 `SyncEnvelope v1` 与 `ji-e2ee-v1` 实现四端经 WebDAV 无缝互通。
- **代价与触发重访信号**：核心领域逻辑变更需在四端分别同步并跑通对应黄金测试向量；若未来领域算法复杂度膨胀（超过 5,000 行且高频迭代）导致多端同步成本过高，再评估抽离共享 `crates/ji-core`。

## Verification

- `npm run verify-notes` 校验本笔记及已封存的 Expo 归档笔记 SHA-256 封印全部通过；
- `apps/web/` 全部单元测试（含黄金一致性向量验证）通过，且 `vite build` 静态产物远小于原 Expo Web 体积；
- 后续 `apps/ios/`（`swift test` + `xcodebuild`）、`apps/android/`（`./gradlew testReleaseUnitTest assembleRelease`）、`apps/desktop/`（`cargo test`）均跑通同一份 `spec/conformance-vectors/`。
