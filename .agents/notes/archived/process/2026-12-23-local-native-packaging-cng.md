# Agent Note: 基于 Expo CNG 的本地原生打包管线（Android APK / iOS Xcode）

Status: implemented
Archived: 2026-12-23

## Problem

应用优先面向个人自用与跨平台分发，需要脱离云端构建排队与账号绑定，直接在本机编译可安装的 Android `.apk` 与 iOS `.app` / `.xcarchive`；同时希望保持仓库轻量干净，不将动辄数千行的生成态 `ios/`、`android/` 原生目录长期提交进 Git。

## Decision

采用 **Expo CNG（Continuous Native Generation）+ 本地原生编译脚本** 方案：

1. **单一真相源（`app.json` + `assets/`）**：应用图标（1024×1024 无透明通道）、Android 自适应图标前景、启动屏图标、Favicon 与中文本地化权限说明统一声明在 `app.json`，`ios/`、`android/` 与 `build-outputs/` 全部加入 `.gitignore`，按需由 `npx expo prebuild` 可复现生成。
2. **本机打包与体检脚本（`scripts/build/`）**：
   - `scripts/build/doctor.mjs`（`npm run build:doctor`）：探测本机 JDK、Android SDK、Xcode 与 CocoaPods 状态并输出精确补齐命令；
   - `scripts/build/build-android-local.sh`（`npm run build:android:apk` / `build:android:debug`）：自动探测 Homebrew OpenJDK 17/21 与 Android SDK，默认构建主流 `arm64-v8a` 轻量化单架构 APK（可通过 `ANDROID_ARCHS` 环境变量覆盖）；当工作区所在卷剩余空间不足 4GB 时自动借用系统盘临时目录完成 `expo prebuild` 与 `./gradlew assembleRelease`，编完仅将最终 APK 拷回 `build-outputs/` 并自动清理临时目录；
   - `scripts/build/build-ios-local.sh`（`npm run build:ios:sim` / `build:ios:archive`）：自动注入 `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`（无需强改系统全局 `xcode-select`），将 Xcode `DerivedData` 写入系统临时目录并采用单架构 `arm64` 加速编译，输出 `.app` 或 `.xcarchive` 至 `build-outputs/`。

## Alternatives considered

- **使用 Expo EAS Build 云端打包为主链路** — 零本地 SDK/CocoaPods 维护成本。但受免费额度、排队耗时及 Expo 账号绑定限制，且用户明确偏好本地打包控制权。
- **Eject 并将 `ios/` 与 `android/` 永久提交入 Git 仓库** — 可自由手改任意原生工程文件。但每次升级 Expo SDK 或增减原生插件都会引入大面积原生 Diff 与维护负担；当前所有原生需求均可由 Expo Config Plugins 声明式覆盖。

## Consequences

- **收益**：仓库保持轻量纯 TypeScript + 资源文件；本机可完全离线复现 Android APK 与 iOS Xcode 归档，不依赖任何第三方云编译服务。
- **代价与触发重访信号**：开发者本机需一次性安装 Android SDK/JDK 17（编 Android）或 CocoaPods（编 iOS）；若未来需要接入无官方 Config Plugin 的深度原生代码（如自定义桌面小组件 WidgetKit），再评估局部 Config Plugin 或保留对应原生扩展目录。

## Verification

执行 `npx expo prebuild --platform android --no-install` 与 `npx expo prebuild --platform ios --no-install` 验证原生工程零报错生成，执行 `npm run build:doctor` 验证环境体检输出，并跑通 `npm run verify-notes`、`npm run typecheck`、`npm test` 与 Web 导出。
