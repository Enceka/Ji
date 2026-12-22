# Agent Note: WebDAV 全平台多端同步、可选端到端加密与 Web IndexedDB 存储升级

Status: implemented

## Problem

v0.1–v0.2 仅支持纯本地存储与手动 JSON 导入导出，无法在手机与电脑 Web 端之间自动保持数据一致；同时 Web 端此前依赖 `localStorage`（约 5MB 容量上限），长期连续记录多年事件与天气快照后存在触顶风险。项目需要一套零自建后端、零厂商生态锁定、支持端到端隐私保护的同步方案，并提前解除 Web 存储容量瓶颈。

## Decision

1. **WebDAV 标准同步协议（`src/domain/sync/webdavAdapter.ts`、`src/domain/sync/syncEngine.ts`）**：
   - 使用标准 HTTP `GET` / `PUT` + Basic Auth 对接任意标准 WebDAV 服务（坚果云、Nextcloud、NAS、Alist 等），在 iOS、Android、Web 及未来桌面端完全通用，无需自建服务器或绑定单一云厂商。
   - 同步流程严格执行「拉取远端 `SyncEnvelope` → 本地确定性 LWW 合并（含软删除墓碑）→ 携带 `If-Match: <ETag>` 回推合并结果」；若远端返回 `412 Precondition Failed` 并发冲突，`SyncEngine` 自动重试拉取-合并-回推（最多 2 次），杜绝后写覆盖先写。
2. **可选端到端加密（`src/domain/sync/cryptoEnvelope.ts`）**：
   - 用户留空同步口令时，远端存放标准 `SyncEnvelope` 明文 JSON（依赖 HTTPS 传输）；
   - 用户填写同步口令后，客户端通过 Web Crypto API 执行 `PBKDF2-SHA256`（120,000 次迭代，随机 16 字节盐）派生密钥并以 `AES-256-GCM`（随机 12 字节 IV）加密，落盘为 `ji-e2ee-v1` 密文包，云盘服务商无法读取任何个人健康与生活记录。
   - WebDAV 密码与加密口令分别存入平台隔离的安全存储（移动端 `expo-secure-store`，Web 端 `.web.ts` 隔离模块）。
3. **Web 存储升级至 IndexedDB（`src/db/indexedDbStore.ts`、`src/db/createStore.web.ts`）**：
   - Web 端优先使用浏览器原生 `IndexedDB`（`ji_app_idb`）持久化完整 `JiStore` 状态，首次初始化时自动检测并无损迁移旧 `localStorage`（`ji_app_store_v1`）数据；隐私模式禁用 `IndexedDB` 时平滑回退至 `MemoryStore`。

## Alternatives considered

- **一期直接集成 iCloud Drive / CloudKit** — 在 Apple 生态内无感免配置体验最佳。但无法服务 Android 与非 Safari Web 端，且强依赖 Apple Developer 付费账号配置 Entitlements；作为后续可选 `RemoteSyncAdapter` 补充更合理。
- **自建云端同步后端（Supabase / Cloudflare D1）** — 可支持实时推送与细粒度增量同步。但引入账号登录体系、云端运维与持续托管成本，违背轻量个人应用与数据自主权定位。
- **WebDAV 同步时不做 ETag 乐观并发检查，直接覆盖上传** — 实现省去 412 重试逻辑。但当手机和电脑几乎同时点击同步时，后上传的一端可能直接覆盖另一端刚推送的新记录。

## Consequences

- **收益**：一套代码打通全平台低成本同步，支持端到端密文保护与并发冲突自动收敛；Web 端存储空间由 5MB 扩展至数百 MB 且兼容旧数据平滑迁移。
- **代价与触发重访信号**：
  - 部分网盘的 WebDAV 服务默认未开启浏览器 CORS 响应头，Web 端直连可能受浏览器跨域限制（移动端原生直连不受影响）；若后续 Web 用户普遍反馈网盘 CORS 阻断，可提供极简个人自部署反向代理脚本或轻量云同步适配器。
  - `ji-e2ee-v1` 依赖 `crypto.subtle`，若部分旧款移动端 JS 运行时未提供 Web Crypto，系统已明确给出中文提示并允许明文 HTTPS 同步；如强需全机型移动端 E2EE，可在后续引入纯 TS/原生 AES-GCM 实现替换底层原语。

## Verification

运行 `npm test` 执行 `tests/sync-webdav-and-idb.test.ts`，验证 AES-256-GCM 加解密与错口令拒绝、移动端 SQLite 与 Web IndexedDB 经 Mock WebDAV 并发写入触发 412 自动重试并收敛、以及旧 `localStorage` 至 `IndexedDB` 的无损自动迁移。
