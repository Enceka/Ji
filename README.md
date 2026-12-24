# 记（Ji）

轻量的全平台纯原生个人记录与规律发现应用。支持 **iOS**、**Android**、**macOS / Linux / Windows 桌面端** 与 **Web**。

## 使用示例

应用本身不预设事件类型，你可以自由创建任何想追踪的事项。

例如，记录 **鼻炎鼻塞**：

1. 创建一个名为「鼻炎鼻塞」的事件，开启 1–5 级程度评分，并设置常用标签（如「晨起喷嚏」「户外吹风」）。
2. 每次发作时点一下记录（或次日收到温和提醒后补记），顺手补充备注；应用在后台自动关联当时的温度、湿度、气压、24 小时温差与空气质量（可选关联系统健康数据）。
3. 积累一段时间后，在「回顾」中查看月历、季度时段分布、全年热力图与 12 个月趋势，在「规律 / 洞察」中对照平时天气基线计算环境风险，或接入自己的 AI 接口对脱敏统计与备注线索做总结与环比/同比分析。

## 核心功能

- **自由定义与快速记录**：自定义事件名称、Emoji 或图片图标、仅记次数或 2–5 级自定义程度标签；支持即时记录、昨日/前日或任意日期补记与时间编辑，并可自定义每日或次日补记提醒时间。
- **自动环境上下文**：本地记录即时落盘，后台异步拉取 Open-Meteo 实时与历史气象及空气质量（可选配置个人和风天气 API 补充国内实测与过敏指数）；iOS / Android 支持授权后附带当日睡眠、步数与静息心率。
- **月 / 季 / 年回顾与统计**：月历色块、季度各月与时段分布、全年 365 天热力图、12 个月趋势图、180 天气象基线风险倍数（发生日 vs 平时）以及跨事件滞后关联。
- **自带模型 AI 分析**：兼容 OpenAI 协议接口（DeepSeek、OpenAI、Gemini、本地 Ollama 等），支持自定义超时时长、流式/非流式输出切换、就地连接测试、分析偏好与完整系统提示词编辑，以及双周期环比/同比对比分析与 Markdown 导出。
- **多端同步与数据便携**：
  - **局域网点对点双向同步**：原生端互为服务端与客户端，支持 UDP 自动发现附近设备、二维码生成与手机扫码一键双向合并，可选端到端加密口令；
  - **WebDAV 云同步**：支持端到端加密（PBKDF2 + AES-GCM）与无损合并；
  - **本地备份**：支持完整 JSON 备份导出/合并导入，以及分析表格 CSV 导出。
- **界面风格与离线体验**：内置六套界面风格（纸墨、质感一代/二代/三代、液态玻璃、磁贴）与浅色/深色/跟随系统独立切换；Web 端支持 PWA 离线缓存。

## 平台与目录结构

```text
Ji/
├── spec/                  # 四端共享单一真相源（Schema、同步协议、设计令牌、一致性测试向量）
├── apps/
│   ├── ios/               # iOS 纯原生（Swift + SwiftUI + JiCore SPM）
│   ├── android/           # Android 纯原生（Kotlin + Jetpack Compose + SQLite）
│   ├── desktop/           # 桌面端纯原生（Rust + GPUI + ji-core）
│   └── web/               # 轻量 Web / PWA（Vite + React + TypeScript + IndexedDB）
├── scripts/               # 各端构建与工程门禁脚本
└── .agents/notes/         # 工程决策笔记
```

## 本地开发与打包

### 环境要求

- **Web**：Node.js 20+
- **iOS**：macOS + Xcode 16+
- **Android**：JDK 17 + Android SDK（`ANDROID_HOME`）
- **Desktop**：Rust toolchain（Linux 需 Wayland / X11 与图形开发库）

### 常用命令

```bash
# 校验工程决策笔记
npm run verify-notes

# Web 开发、测试与构建
npm run web:dev
npm run web:typecheck && npm run web:test && npm run web:build

# iOS 核心单测、模拟器构建与未签名 IPA 打包
npm run ios:test
npm run ios:build-sim
npm run ios:build-ipa

# Android 单测与 Release APK 打包
npm run android:test
npm run android:build-release

# Desktop 核心单测、本地运行与打包
npm run desktop:test
npm run desktop:run
npm run desktop:build-mac
npm run desktop:build-linux
```

## 工程协作

本仓库的架构约定与工程决策规范见 [AGENTS.md](./AGENTS.md)。

## 许可证

本项目基于 [GNU General Public License v3.0 (GPL-3.0)](./LICENSE) 开源。

- 你可以自由使用、学习、修改与再分发本项目；
- 任何修改或衍生版本对外分发时，须同样以 GPL-3.0 协议开放源代码并保留原作者版权声明。
