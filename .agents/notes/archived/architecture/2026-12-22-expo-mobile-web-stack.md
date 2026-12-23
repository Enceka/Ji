# Agent Note: 移动端与 Web 优先的 Expo + TypeScript 跨平台架构

Status: implemented
Archived: 2026-12-23

## Problem

「记 (Ji)」需要以轻量化单人可长期维护的成本，优先交付 **iOS + Android + Web** 三端统一风格的纯中文应用，同时保证本地通知提醒、设备定位与离线 SQLite 等移动端原生能力可用，并为未来扩展桌面端与全平台同步保留干净的领域层边界。

## Decision

应用采用 **Expo SDK 58 (React Native + Expo Router) + TypeScript** 统一框架，并落地三层隔离：

1. **平台无关领域与存储契约（`src/db/`、`src/domain/`）**：纯 TypeScript 实现事件记录服务（`RecordingService`）、UUIDv7 生成、LWW 同步合并与 SQLite 迁移，严禁引入 React Native 或 DOM 依赖，在 Node.js（Vitest）单元测试中直接运行。
2. **跨平台存储适配策略**：
   - **iOS / Android**：通过 `src/db/createStore.ts` + `src/db/expoSqliteExecutor.ts` 接入原生 `expo-sqlite`，执行 `src/db/migrations/001_initial.ts`；
   - **Web 端**：通过 Metro 平台后缀隔离文件 `src/db/createStore.web.ts` 优先接入 `src/db/indexedDbStore.ts`（浏览器原生 `IndexedDB`，自动从旧 `localStorage` 无损迁移，隐私模式禁用时优雅回退至 `src/db/memoryStore.ts`），彻底避免 `expo-sqlite` 的 `wa-sqlite.wasm` 被打包进 Web 产物及对 HTTP `COOP/COEP` 响应头的强依赖，保证静态导出在任意浏览器开箱即用；
   - **Node 单元测试**：通过 `tests/helpers/nodeSqliteExecutor.ts` 接入 Node 内置 `node:sqlite`（`DatabaseSync(':memory:')`），零外部 C++ 编译即可真跑 `001_initial.ts` 全部 SQL 语句。
3. **统一中文设计系统与响应式壳层（`src/theme/`、`app/(tabs)/_layout.tsx`）**：共享纸白浅色 / 墨灰深色双套 Token；窄屏（`< 768px`）渲染移动端底部 4-Tab 导航，宽屏（`>= 768px`）自动切换为 Web 左侧边栏 + 居中 760px 主画布。

## Alternatives considered

- **Flutter + Dart** — 自绘渲染引擎带来全平台像素级一致的视觉效果与优秀动画性能。但当前开发环境未预装 Flutter SDK，且会导致仓库割裂为 Dart（应用）+ Node（工程脚本）双工具链，增加维护负担。
- **Web 端强行使用 `expo-sqlite` WASM + OPFS** — 与移动端共用同一套 SQLite 引擎。但浏览器 OPFS 强依赖服务端返回 `Cross-Origin-Opener-Policy` 与 `Cross-Origin-Embedder-Policy` 响应头，且在部分隐私浏览模式下不可用，不利于静态分发。
- **Web-first PWA + Capacitor / Tauri 2** — 前端样式最轻快。但在移动端后台本地通知、安全密钥区及后续系统健康数据集成上弱于 Expo 原生生态。

## Consequences

- **收益**：单一 TypeScript 代码库同时交付移动端与 Web 端，领域层可脱离 UI 毫秒级单测，Web 静态构建不依赖特殊服务端响应头。
- **代价与触发重访信号**：`SqliteStore` 与 `IndexedDbStore`/`MemoryStore` 需保持 `JiStore` 契约同步（通过交叉合并单测兜底）；Web 端当前采用整包序列化写入 `IndexedDB`，若单用户记录突破数万条引发序列化延迟，再拆分为按表/按记录独立 `IDBObjectStore` 增量写入。

## Verification

- `npm run typecheck` 通过；
- `npm test` 在 `node:sqlite` 上通过 `SqliteStore` 与 `MemoryStore` 交叉测试；
- `npx expo export --platform web` 成功生成 Web 端静态构建产物。
