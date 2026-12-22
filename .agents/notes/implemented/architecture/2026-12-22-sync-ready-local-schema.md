# Agent Note: 纯本地 SQLite 与 Day-0 全平台同步就绪数据契约

Status: implemented

## Problem

一期产品定位为纯本地离线应用（无账号、零后端、隐私优先），但后续计划支持移动端、Web 端与桌面端之间的多方式数据同步（如 WebDAV、iCloud、对象存储或自建服务）。如果一期按单机自增整数主键和物理硬删除建表，二期开启多端同步将面临主键冲突、已删数据复活与全表重构的高昂代价。

## Decision

一期数据全部持久化在本机，但在 `src/db/migrations/001_initial.ts` 与 `src/db/types.ts` 中从 Day 0 落地 **Sync-Ready 数据契约**：

1. **统一主键与同步元数据**：`event_topics`、`event_entries`、`context_snapshots`、`reminder_rules`、`analysis_reports` 五张业务表全部使用客户端生成的时间有序 **UUIDv7**（`src/db/uuidv7.ts`）为主键，并标配 `updated_at`、`deleted_at`（软删除墓碑）、`device_id`、`sync_version` 四项同步列。
2. **双时间戳记录语义**：`event_entries` 区分 `occurred_at`（实际发生时间）与 `recorded_at`（操作记录时间），配合 `is_backfill` 标识补记事件；记录时差超过 3 小时自动标为补记。
3. **软删除与确定性合并**：业务删除仅写入 `deleted_at` 并递增 `sync_version`，查询默认过滤 `deleted_at IS NULL`。跨设备合并经由 `src/db/syncMerge.ts` 的 `shouldIncomingWin` 按 `(updatedAt, deviceId)` 执行确定性 Last-Write-Wins；`context_snapshots` 通过 `UNIQUE(entry_id, provider_key)` 保证幂等去重。
4. **统一 `SyncEnvelope` 导入导出格式**：`exportSyncEnvelope` / `mergeSyncEnvelope` 导出并合并包含墓碑在内的完整结构化包，一期「导出 JSON 备份」即与未来 `SyncAdapter` 协议同构。

## Alternatives considered

- **一期先用自增整数主键 + 物理硬删除，二期再迁移** — 初始建表最简短。但积累一年真实数据后更改主键类型并补齐设备标识和墓碑语义风险极高，且无法解决多设备离线已产生数据的主键冲突。
- **从 Day 0 引入完整 CRDT 引擎（如 Automerge / PowerSync）** — 可处理细粒度富文本并发编辑。但个人事件记录属于短结构化数据，极少发生同毫秒多端并发编辑同一条备注，引入重型 CRDT 会显著增加包体积与维护成本。

## Consequences

- **收益**：现阶段零后端、零账号即可全离线运行，同时已具备跨设备无冲突合并、防已删数据复活与一键接入任意 `SyncAdapter` 的完整地基。
- **代价与触发重访信号**：软删除墓碑会长期留存于库中；个人记录年均体量极小（MB 级），若单库软删除记录突破 10 万条时再引入基于同步水印的墓碑清理机制（GC）。

## Verification

运行 `npm test` 执行 `tests/uuidv7-and-sync.test.ts`，验证 UUIDv7 单调唯一性、`SqliteStore` 与 `MemoryStore` 双端离线写入交叉合并、软删除墓碑不复活及 `context_snapshots` 幂等去重。
