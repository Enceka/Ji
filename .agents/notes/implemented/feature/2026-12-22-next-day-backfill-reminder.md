# Agent Note: 温和的次日补记提醒机制

Status: implemented

## Problem

个人健康与日常事件常常发作时无暇记录、次日才想起来。缺少提醒会导致长期记录断档，但无条件每日弹窗或在用户已记完当天后仍重复提醒，会造成明显打扰并促使关闭全部通知。

## Decision

领域层 `src/domain/reminders/reminderService.ts` 与平台适配层 `src/platform/notifications*.ts` 落地纯本地、防打扰的补记提醒策略：

1. **两种温和策略持久化到 `reminder_rules` 表**：支持 `next_day_morning`（默认 `09:00`，检查昨日空白）与 `same_day_evening`（`21:00`，检查当日空白），并支持一键关闭；策略配置遵守 Sync-Ready 契约。
2. **已记 / 已点「无事」自动跳过**：`computeUpcomingTriggers` 与 `evaluateReminderDecision` 在生成未来 7 天本地通知计划时，自动排除已有记录或已标记 `backfill_dismissed` 的日期；每当用户完成记录或点击「无事」时立即重新同步队列，避免冗余打扰。
3. **跨平台隔离调度**：移动端（`src/platform/notifications.ts`）通过 `expo-notifications` 维护滚动 7 天本地通知；Web 端（`src/platform/notifications.web.ts`）平滑降级为应用内顶部「昨日未记 · 补记 / 无事」提示条，不将原生通知模块打入 Web 产物。

## Alternatives considered

- **搭建远端推送服务（APNs / FCM）** — 可跨端同步提醒状态。但违背现阶段纯本地零后端定位，引入设备 Token 管理与后端运维成本。
- **固定每日无条件重复本地闹钟** — 实现最简单。但用户刚记录完当天事件次日早 9 点仍会收到提醒，体验割裂。

## Consequences

- **收益**：零服务端成本实现防漏记提醒，且做到「已记不打扰」，同时 Web 端无烦人浏览器通知弹窗。
- **代价与触发重访信号**：移动端系统可能在应用超过 7 天未打开后耗尽滚动调度窗口；若后续出现长期未打开应用导致漏提醒反馈，可结合后台刷新任务续期调度窗口。

## Verification

运行 `npm test` 执行 `tests/reminders.test.ts`，验证提醒决策纯函数全部 5 种分支及 7 天滚动调度自动跳过已记/已忽略日期与关闭清空逻辑。
