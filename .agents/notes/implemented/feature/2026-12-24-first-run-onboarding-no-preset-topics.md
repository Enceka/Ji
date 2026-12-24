# Agent Note: 移除默认预置事件并提供首次初始引导

Status: implemented

## Problem

应用此前在首次启动时自动通过 `ensureDefaultTopics` / `ensure_default_topic` 写入默认事件（如「鼻炎鼻塞」「偏头痛」「午后咖啡」），既会让无相关需求的新用户产生多余数据需要手动清理，也缺少首次打开时的简要介绍与创建引导。

## Decision

在 Web、iOS、Android、Desktop 四端统一调整首次启动契约：

1. **启动不自动预置任何事件**：四端应用入口移除启动期的 `ensureDefaultTopics` / `ensure_default_topic` 调用（底层测试辅助函数仅保留供单元测试使用），新安装默认事件列表为空；已存量用户的本地事件不受影响。
2. **极简初始引导（`onboarding_completed`）**：
   - 仅当 `sync_metadata` 中 `onboarding_completed != "1"` 且本地事件表为空（`allTopics.isEmpty`）时全屏展示初始引导；老用户已有事件自动跳过引导，零打扰。
   - 引导页仅包含 3 条核心能力一句话提示（自由定义事件、自动补充气象、按期复盘规律）与一个极简创建表单（事件名称、Emoji 图标、记录方式「仅记次数 / 1–5 级程度」、选填常用标签），支持「创建并开始」或「先逛逛」跳过（均写入 `onboarding_completed = "1"`）。
3. **零事件空态兜底**：用户跳过引导或删除全部事件后，四端「记录」页展示空态卡片与「新建第一个事件」入口，避免空白界面或空引用。

## Alternatives considered

- **在引导页提供一键勾选导入预置事件包（如过敏、睡眠、偏头痛模板）** — 新手上手略快一步。但容易重新把特定场景强加给用户，且增加勾选步骤；保持纯空白自定义输入加简短占位提示更克制通用。
- **把 `onboarding_completed` 放进多端同步包（`SyncEnvelope`）** — 换新设备登录同步后免再看引导。但新设备在同步拉取前本地为空，同步合入事件后因 `allTopics` 非空本就会自动跳过引导，因此无需扩展同步协议字段。

## Consequences

- **收益**：首次打开清爽无多余预置数据，3 秒即可看懂应用用途并创建自己的第一个事件；老用户无感知平滑升级。
- **代价与触发重访信号**：新用户首次记录前需多花几秒命名第一个事件；若后续用户反馈需要多步引导（如首次顺手定位或设置提醒），可在现有引导组件中按需扩展步骤。

## Verification

- `npm run verify-notes` 通过笔记校验；
- Web (`npm run web:typecheck && npm run web:test && npm run web:build`)、iOS (`ios:test` / `ios:build-sim` / `ios:build-ipa`)、Android (`android:test` / `android:build-release`)、Desktop (`desktop:test` / `desktop:build-mac`) 全端通过。
