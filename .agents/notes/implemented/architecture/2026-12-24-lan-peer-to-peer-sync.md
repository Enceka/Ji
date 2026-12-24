# Agent Note: 局域网点对点双向同步协议（互为服务端与客户端）

Status: implemented

## Problem

部分用户没有配置 WebDAV 网盘或不想依赖公网第三方服务器，希望在同一局域网（或 Tailscale 等虚拟内网）内直接让手机与电脑互相同步记录，且任意原生端（Desktop / Android / iOS）都可以临时作为服务端或客户端发起双向对齐，同时复用现有无损合并与端到端加密能力。

## Decision

在保留 WebDAV 云同步与本地 JSON 备份的基础上，落地无中心局域网双向同步协议 **`ji-peer-sync-v1`**，直接复用 `SyncEnvelope v1`、`mergeSyncEnvelope`（LWW + 软删除墓碑）与 `ji-e2ee-v1` 端到端加密：

1. **三端内置零依赖 HTTP/1.1 轻量服务端（默认端口 `17820`，冲突自动回退随机端口）**：
   - **Desktop（Rust）**：`apps/desktop/ji-core/src/peer_sync.rs` 使用标准库 `std::net::TcpListener`，配合 `UdpSocket` 探测局域网 IP；
   - **iOS（Swift）**：`apps/ios/JiCore/Sources/JiCore/PeerSync.swift` 使用系统原生 `Network.framework`（`NWListener` / `NWConnection`），在 `Info.plist` 声明 `NSLocalNetworkUsageDescription`；
   - **Android（Kotlin）**：`apps/android/app/src/main/java/app/ji/core/PeerSync.kt` 使用标准 `java.net.ServerSocket` 与 `NetworkInterface` 探测局域网 IP；
   - **Web（浏览器）**：受浏览器安全沙箱限制不能监听端口，通过 `apps/web/src/domain/sync/peerSyncClient.ts` 作为纯客户端直连任意原生端服务端（服务端统一返回 `Access-Control-Allow-Origin: *` 与 `OPTIONS` 预检响应）。
2. **单次往返双向对齐与安全门禁**：
   - 服务端每次开启生成 6 位随机配对码（支持刷新与随时停止，移动端退出同步页自动关闭监听释放端口）；
   - 所有请求强制校验请求头 `X-Ji-Pair-Code`（常量时间比较，错误返回 `401`）；提供 `GET /ji-peer-ping` 探测接口与 `POST /ji-peer-sync` 双向交换接口（单请求体上限 32 MB）；
   - 客户端 `POST` 己方 `SyncEnvelope`（填写加密口令时自动封装为 `ji-e2ee-v1` 密文）→ 服务端解密并 `mergeSyncEnvelope` 落库后，将最新合并结果立即作为响应返回 → 客户端再 `mergeSyncEnvelope` 一次，单次请求完成双端完全一致。
3. **统一设置入口**：四端「设置 → 数据与同步（多端同步）」内置「局域网点对点同步」区块，原生三端可一键开关「本机服务」并展示本机地址与 6 位配对码，四端均可填写对方地址、配对码与可选加密口令执行「测试连接」与「立即双向同步」。

## Alternatives considered

- **采用 WebRTC DataChannel 实现含公网 Web 的全端 P2P** — 浏览器也能双向互联且具备 NAT 穿透能力。但需额外部署 STUN/TURN 与信令服务器（或人工来回扫码拷贝 SDP），复杂度和运维成本违背纯本地轻量定位。
- **仅依赖 mDNS/Bonjour 自动发现而不支持手填地址** — 免输 IP 更方便。但部分企业 Wi-Fi、手机热点或虚拟内网会拦截组播，先提供直连地址 + 6 位配对码保证 100% 连通，后续可叠加自动发现或二维码扫码。

## Consequences

- **收益**：无需任何公网账号或第三方网盘，手机与电脑在同一局域网或内网下点一下即可完成双向加密同步；协议零外部依赖，四端完全互通。
- **代价与触发重访信号**：移动端系统会在切后台或锁屏后挂起监听端口，因此手机端定位为「停留在同步页时按需互传」；Web 若部署在公网 HTTPS 下会被浏览器 Mixed Content 拦截对局域网 `http://` 的直连（此时沿用 WebDAV 或 JSON 导入导出）。若后续高频使用局域网同步，可在现有 `ji-peer-sync-v1` 之上增量增加 Bonjour/NSD 发现与二维码扫描。

## Verification

- Desktop：`npm run desktop:test` 执行 `test_peer_sync_bidirectional_and_e2ee_and_auth` 验证真实回环 TCP 服务端 ↔ 客户端双向 E2EE 合并与 `401` 配对码拒绝；
- iOS：`npm run ios:test` 执行 `testPeerSyncBidirectionalE2EEAndAuth` 验证真实 `NWListener` 服务端 ↔ 客户端双向 E2EE 合并与鉴权；
- Android：`npm run android:test` 执行 `peerSyncBidirectionalE2EEAndAuth` 验证真实 `ServerSocket` 服务端 ↔ 客户端双向 E2EE 合并与鉴权；
- Web：`npm run web:test` 执行 `apps/web/tests/peer-sync.test.ts` 验证客户端双向 E2EE 合并与错误提示。
