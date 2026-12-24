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
3. **局域网自动发现（UDP 广播信标 `ji-peer-beacon-v1`，端口 `17821`）**：
   - 原生三端开启本机服务后，后台每 1.5 秒向 `255.255.255.255:17821`（及回环 `127.0.0.1:17821` 供本机测试）广播轻量 JSON 信标 `{"app":"ji","v":1,"name":"<设备名>","url":"http://<ip>:<port>","encrypted":bool}`；**严禁在广播包中包含 6 位配对码或任何用户数据**；
   - 原生三端进入同步页面时自动监听 UDP `17821`（开启 `SO_REUSEADDR` / `SO_REUSEPORT`），按 `url` 去重、过滤本机地址、超过 8 秒未收到心跳自动过期，在界面以「附近设备」胶囊列出，点击即可免输 IP 填入对方地址。
4. **二维码生成与手机扫码一键同步（`ji-sync://peer?url=<encoded>&code=<6digits>`）**：
   - 开启本机服务时自动生成包含地址与 6 位配对码的 `ji-sync://peer?...` 二维码：Desktop 采用纯 Rust `qrcode`（无 C 依赖）渲染 PNG、iOS 采用系统原生 `CoreImage` (`CIFilter.qrCodeGenerator`)、Android 采用 `com.google.zxing:core`（R8 裁剪后仅数十 KB，无 GMS 依赖）渲染 `ImageBitmap`；
   - iOS（系统原生 `AVFoundation` `AVCaptureMetadataOutput`）与 Android（系统原生 `Camera2` + `ImageReader` YUV + ZXing `QR_CODE`）提供「扫码一键同步」，识别合法二维码后自动回填对方地址与 6 位配对码并立即触发一次双向同步；
   - 保留手动输入地址与配对码作为跨网段 / Tailscale / 热点禁广播场景的兜底入口。
5. **统一设置入口**：四端「设置 → 数据与同步（多端同步）」内置「局域网点对点同步」区块，原生三端可一键开关「本机服务」并展示同步二维码、本机地址与 6 位配对码，并自动展示「附近设备」；iOS / Android 支持「扫码一键同步」，四端均可填写对方地址、配对码与可选加密口令执行「测试连接」与「立即双向同步」。

## Alternatives considered

- **采用 WebRTC DataChannel 实现含公网 Web 的全端 P2P** — 浏览器也能双向互联且具备 NAT 穿透能力。但需额外部署 STUN/TURN 与信令服务器（或人工来回扫码拷贝 SDP），复杂度和运维成本违背纯本地轻量定位。
- **使用 Android CameraX / MLKit Barcode 扫描或引入重型第三方 mDNS 库** — 封装更厚、自带完整扫码 UI。但会引入大量原生 `.so` 或 Google Play Services 依赖导致 APK 暴涨并破坏离线独立性；改用 UDP `17821` 极简信标 + 系统原生 `AVFoundation` / `Camera2` + `zxing:core` 既零 GMS 依赖又保持轻量体积。
- **在 UDP 广播信标里直接附带配对码以实现完全无感同步** — 连配对码都不用输或扫。但在公共 Wi-Fi 下会被同网段任意监听者直接截获配对码，因此明确禁止广播配对码，需要用户在对方屏幕扫码或手输 6 位配对码完成授权。

## Consequences

- **收益**：同一局域网下打开同步页即可自动发现附近设备，手机端扫电脑或另一部手机屏幕的二维码即可一步完成双向加密同步；跨网段或禁用广播的网络仍可手动输入地址连通；三端零重型依赖，APK / IPA / 桌面包体积可控。
- **代价与触发重访信号**：移动端系统会在切后台或锁屏后挂起监听端口，因此手机端定位为「停留在同步页时按需互传」；部分隔离型企业 Wi-Fi 或手机热点可能拦截 UDP 广播（此时通过扫码或手动输入地址直连）；Web 若部署在公网 HTTPS 下会被浏览器 Mixed Content 拦截对局域网 `http://` 的直连（此时沿用 WebDAV 或 JSON 导入导出）。若未来需要桌面端电脑摄像头反向扫手机，再按需为桌面端补摄像头采集。

## Verification

- Desktop：`npm run desktop:test` 执行 `test_peer_sync_bidirectional_and_e2ee_and_auth` 与 `test_peer_qr_uri_and_udp_discovery` 验证双向 E2EE 合并、`401` 鉴权、二维码 URI 编解码与真实 UDP 信标自动发现；
- iOS：`npm run ios:test` 执行 `testPeerSyncBidirectionalE2EEAndAuth` 与 `testPeerQrUriAndUdpDiscovery` 验证 `NWListener` 双向同步、二维码 URI 与 UDP 信标发现；
- Android：`npm run android:test` 执行 `peerSyncBidirectionalE2EEAndAuth` 与 `peerQrUriAndUdpDiscovery` 验证 `ServerSocket` 双向同步、二维码 URI 与 UDP 信标发现；
- Web：`npm run web:test` 执行 `apps/web/tests/peer-sync.test.ts` 验证客户端双向 E2EE 合并与错误提示。
