# Ji（记）工程协作与决策治理契约

本文档是本仓库的最高本地工程契约（优先于外部通用提示词）。任何人或 AI Agent 在本仓库开发时，必须先读本文档并遵守其中的硬性门禁。

## 1. 项目定位与架构铁律

- **定位**：轻量、全平台纯原生（iOS SwiftUI / Android Kotlin Compose / Desktop Rust+GPUI / 轻量 Web）、统一风格、纯中文的个人记录与规律发现应用。
- **Monorepo 目录与分层边界**：
  - `spec/` 为四端共同遵守的单一真相源（`schema.sql`、`sync-envelope.schema.json`、`design-tokens.json`、`conformance-vectors/` 黄金一致性测试向量）；各端算法与加密实现必须通过同一份测试向量。
  - `apps/web/`、`apps/ios/`、`apps/android/`、`apps/desktop/` 各自保持领域层与 UI 层解耦；UI 视图**严禁直接写 SQL 或裸调外部天气/AI/WebDAV HTTP 接口**，必须经由各自领域服务调用。
- **Sync-Ready 铁律**：
  - 所有持久化业务表必须使用客户端生成的 **UUIDv7** 主键，并包含 `updated_at`、`deleted_at`（软删除墓碑）、`device_id`、`sync_version` 字段。
  - 删除操作默认写 `deleted_at` 软删除，查询层默认过滤 `deleted_at IS NULL`。
- **非阻塞记录铁律**：
  - 记录事件必须先落本地 SQLite 并立即反馈成功，上下文采集（定位/天气/AQI）一律异步执行并支持离线队列重试。
- **界面文案极简铁律**：
  - 面向用户的 UI 文案必须保持克制、极简、自然中文；**严禁在界面中暴露内部工程术语**（如 SQLite、UUIDv7、Sync-Ready、SyncEnvelope、SyncAdapter、BYOK、软删除墓碑等），**严禁堆砌多余的自我标榜或解释性标语**（如「本地离线安全」「隐私完全自主」「纯离线确定性计算」等）。
  - 标题、标签与按钮文案优先控制在 2–6 字内，确保移动端窄屏不折行、不错位；辅助说明精简到一行以内。

## 2. 工程决策笔记规范（本地自包含，参考 DeepSeek Harness 方法论）

代码只能说明「系统现在怎么跑」，说明不了「为什么这样定、放弃了什么」。所有**非平凡改动**必须与决策笔记同仓库、同提交落盘，接受 `npm run verify-notes` 机械校验。

### 2.1 先判要不要写（防过度留痕）

**严禁立 Note（直接改代码）**：
- 纯样式微调、错别字、排版格式化、无歧义局部重命名；
- 不改行为的依赖补丁、版本号打标；
- 单模块内看 diff 即懂的常规 CRUD 或显式小修补。

**必须立 Note（命中任一项即为非平凡）**：
- 改变系统行为、架构分层或跨文件模块契约；
- 改变落盘 Schema、同步协议、导入导出格式、网络/AI 协议或配置格式；
- 改变工具链、门禁脚本、测试策略；
- 涉及多技术方案取舍、为隐蔽约束做妥协、或破坏性重构/功能删减。

> 判不准时的检验问题：**只看代码和单测，三个月后的维护者推导得出当初为什么这样定、放弃了什么吗？推导不出就必须写。**

### 2.2 目录即状态（禁止建总 INDEX.md）

所有笔记存放于 `.agents/notes/{状态}/{类别}/yyyy-mm-dd-{slug}.md`：

- **4 个状态目录**：
  - `proposed/`：动手前的方案稿（必填 Problem / Proposal / Alternatives considered / Acceptance criteria / Risks）。
  - `implemented/`：已落地的现行契约（**全篇现在时**，严禁保留 `## Proposal` / `## Acceptance criteria` 等计划态标题；代码改事实、路径或默认值时就地同步更新）。
  - `rejected/`：明确否决的方案（防后来者重踩老坑；无防坑价值的直接删除）。
  - `archived/`：被新决定彻底取代的旧契约（**永久只读**，由 `npm run archive-note` 写入 `Archived: YYYY-MM-DD` 并在 `manifest.json` 记录 SHA-256 封印，禁止手动篡改）。
- **6 个固定分类（严禁自造）**：
  - `feature` | `bug-fix` | `simplification` | `architecture` | `process` | `testing`

### 2.3 写作硬规则

1. **备选方案先写最强理由，再写为何不用**：严禁稻草人式对比；没有真实权衡过的选项不要硬编。
2. **收益与代价并列**：`## Consequences` 必须同时写清确定性收益与代价/触发重访信号。
3. **禁止翻转旧笔记的决定**：路径、参数、符号变更可就地更新；若核心决定翻转，必须新开笔记并用 `npm run archive-note` 封存旧篇、在新篇里写明互链。
4. **代码与笔记同提交**：提案落地施工完成时，随同一批改动将笔记从 `proposed/` 迁入 `implemented/` 并改写为现在时。

## 3. 提交与版本控制门禁

- **Git 提交信息铁律**：
  - 所有 Git Commit 标题（Subject）与正文描述（Body）**必须全部使用英文**（遵循 Conventional Commits 规范，如 `feat(scope): ...`、`fix(scope): ...`、`perf(scope): ...`），**严禁在 Commit 标题或描述中使用中文**。
  - 非平凡改动除简明标题行外，必须补充简洁的英文正文描述（说明改动范围、核心机制与关键取舍）。

- **提交前必跑门禁**：
  每次涉及笔记或非平凡代码改动提交前，必须执行并全绿通过：

```bash
npm run verify-notes
```

若归档被取代的旧决策：

```bash
npm run archive-note -- .agents/notes/implemented/<类别>/<旧文件名>.md --superseded-by .agents/notes/implemented/<类别>/<新文件名>.md
```
