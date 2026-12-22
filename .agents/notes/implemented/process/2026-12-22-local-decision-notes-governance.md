# Agent Note: 本地自包含的工程决策笔记与机械门禁体系

Status: implemented

## Problem

在 AI 辅助的高频迭代中，每次新会话都只能看到当前代码，看不到架构边界背后的权衡、为隐蔽约束做出的妥协以及曾经否决过的技术路线。项目需要一套与代码同仓库、可机械校验的决策记录体系，同时保持仓库轻量化、不引入外部 Skill 包与额外第三方依赖。

## Decision

本仓库直接内置零依赖的本地决策笔记体系，落地三项组成：

1. **总契约**：根目录 `AGENTS.md` 明确定义非平凡改动判定红线、四态目录（`proposed` / `implemented` / `rejected` / `archived`）、六类固定白名单（`feature` / `bug-fix` / `simplification` / `architecture` / `process` / `testing`）及同提交纪律。
2. **目录即状态**：笔记统一存放在 `.agents/notes/{status}/{class}/yyyy-mm-dd-{slug}.md`，不设全局 `INDEX.md`，避免多人或多分支并行时索引文件反复冲突。
3. **机械门禁、归档脚本与 CI 自动校验**：`scripts/notes/verify-notes.mjs` 与 `scripts/notes/archive-note.mjs` 仅使用 Node.js 内置模块运行（`npm run verify-notes` / `npm run archive-note`），强制检查目录白名单、文件命名、必备小节、Alternatives 实质内容、`implemented/` 禁止计划态标题、相对死链以及 `archived/manifest.json` 的 SHA-256 只增不改封印；同时 `.github/workflows/ci.yml` 在每次 `push`/`pull_request` 自动串行执行 `verify-notes`、`typecheck`、`test` 与 Web 导出构建。不引入静态决策看板生成器，保持治理工具链极简。

## Alternatives considered

- **通过 `npx skills add` 安装外部 `write-notes-like-deepseek` Skill 包** — 开箱即用，自带看板生成与上游更新。但本项目希望工程治理规则完全本地化、零外部 Skill 绑定与零额外 `tsx` 运行时依赖，自建约 250 行零依赖 Node ESM 脚本维护成本极低且完全可控。
- **仅在 `README.md` 或 `docs/ADR/` 用散文约定记录决策** — 零脚本成本、格式自由。但缺少退出码兜底的散文约定在多轮 AI 迭代中极易腐化（出现计划态标题残留、空备选方案或死链），无法形成硬约束。

## Consequences

- **收益**：零第三方依赖即可运行全部门禁；决策与代码同仓演进，新会话可通过 `AGENTS.md` 与 `.agents/notes/` 快速还原系统约束。
- **代价与触发重访信号**：需要维护本地 `scripts/notes/` 脚本与 `.github/workflows/ci.yml`；决策检索直接依赖编辑器搜索与目录结构，若未来决策篇数突破百篇且维护人数增多，再按需评估只读检索工具。

## Verification

在仓库根目录执行 `npm run verify-notes`，确认退出码为 `0` 且输出当前各状态笔记统计。
