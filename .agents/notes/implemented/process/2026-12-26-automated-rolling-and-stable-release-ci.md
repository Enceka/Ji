# Agent Note: 滚动预发布与双入口正式版自动发布流水线

Status: implemented

## Problem

原有 `.github/workflows/ci.yml` 仅在每次提交与 PR 时将各平台构建产物上传为临时 Actions Artifacts（存在保留期限制、目录产物丢失 Unix 可执行权限且未进入 GitHub Releases），缺少面向用户的持续滚动预发布包、正式版多端版本号统一收敛机制，以及兼顾「主干直推 Conventional Commits」与「社区 PR / 首次贡献者致谢」的自动化更新日志生成能力。

## Decision

1. **可复用单次编译流水线（`build.yml`）**：将决策门禁与六端测试打包抽离至 `.github/workflows/build.yml`（`workflow_call`），统一产出带版本标识的单文件发布归档（macOS `.dmg`、Windows `.zip`、Linux `.tar.gz`、Android `.apk`、iOS 未签名 `.ipa`、Web PWA `.zip`），保留可执行位与签名结构，供日常 CI 与正式发版复用而不重复编译。
2. **单固定标签 `rolling` 滚动预发布（`ci.yml`）**：`main` 分支每次 `push` 在全部测试与构建通过后，由 `publish-rolling` 任务原子更新唯一的 `rolling` Git 标签与 GitHub `Pre-release`，原地覆盖上传固定文件名的六端安装包与 `SHA256SUMS.txt`，并通过 `concurrency` 组自动取消过期并发发布，绝不挤占正式版 `Latest` 徽章。
3. **双入口正式版发布与四端版本对齐（`release.yml` + `scripts/release/`）**：正式发版同时支持推送 `v[0-9]*` 标签（配套本地 `npm run release:tag -- <semver>`）与 GitHub Actions 网页 `workflow_dispatch` 手动输入版本号一键发版；`scripts/release/bump-version.mjs` 统一同步根目录与 Web `package.json`、Desktop `Cargo.toml` / `Cargo.lock`（及 `build-desktop-mac.sh` 动态读取）、Android `versionName` / 单调递增 `versionCode` 与 iOS `Info.plist`，全程仅依赖默认 `GITHUB_TOKEN`。
4. **混合双引擎更新日志与首次贡献者识别（`generate-release-notes.mjs` + `.github/release.yml`）**：自动寻址上一个语义化版本标签作为对比基线，解析区间内英文 Conventional Commits 按类别输出变更明细，并同时合并 GitHub 官方 `releases/generate-notes` 接口与 Git 历史作者集比对，自动输出全部贡献者（`Contributors`）与首次贡献者高亮致谢（`New Contributors`）。

## Alternatives considered

- **接入 `googleapis/release-please-action` 自动维护发版 PR** — 可自动计算 SemVer 并在仓库内维护 `CHANGELOG.md`。但默认 `GITHUB_TOKEN` 创建的标签不会触发后续多平台打包工作流，必须额外申请并轮换个人访问令牌（PAT）；同时仓库常年挂置机器人 PR，且对 `Info.plist`、`build.gradle.kts`、`Cargo.toml` 与 `package.json` 四类异构清单的版本号同步配置繁琐。
- **仅使用 `gh release create --generate-notes` 原生生成更新日志** — 零脚本即可获得 GitHub 官方首次贡献者与 PR 列表。但官方生成器主要提取已合并的 Pull Request，在单人或核心维护者直接向 `main` 推送提交的开发节奏下，生成的正文往往缺失具体功能、性能与修复条目。
- **每次 `main` 推送按日期或 Commit SHA 创建独立预发布标签** — 可保留每一次历史构建快照。但高频提交会迅速在 GitHub Releases 页面堆积数百个预发布条目，淹没正式版本且令外部固定下载链接失效。

## Consequences

- **收益**：零第三方运行时依赖与零额外 PAT 私钥即可完成持续 `rolling` 预发布与双入口正式发版；无论是直接推送 `main` 还是合并外部 PR，均能自动生成分类清晰的更新日志并准确致谢贡献者与首次贡献者。
- **代价与触发重访信号**：当前 iOS 与 macOS 产物采用无证书/Ad-hoc 构建分发；若后续接入 Apple Developer 正式签名公证（Notarization）或 Android Release Keystore 签名，需在 `build.yml` 中按需注入仓库加密证书 Secrets。
