# Agent Note: 大数据集同步事务批处理、级联软删除与容量门禁

Status: implemented

## Problem

随着个人连续多年记录积累（数千至上万条事件与多源环境快照），原有四端实现暴露出五类跨端一致性与性能隐患：
1. **单行自动提交瓶颈**：iOS、Android 与 Desktop 的 `mergeSyncEnvelope` 逐条执行 SQLite 写入而未包裹单事务，上万行合并在磁盘模式下触发上万次 `fsync` 导致数十秒卡顿；
2. **上下文快照判重不一致**：`context_snapshots` 业务唯一键为 `(entry_id, provider_key)`，但 iOS 与 Android 在 `mergeSyncEnvelope` 中按随机主键 `id` 查本地旧值，导致异地设备重新拉取的旧快照可能覆盖本地更新快照，且外部备份若含重复主键会触发 iOS 字典构造崩溃；
3. **删除事件遗留孤儿记录**：Desktop 的 `soft_delete_topic` 会级联软删除名下 `event_entries` 与 `reminder_rules`，而 Web、iOS 与 Android 仅标记 `event_topics.deleted_at`，导致被删事件的数千条记录继续残留在列表与统计中；
4. **硬编码行数截断与占位符溢出**：多处查询写死 `5,000` / `50,000` 条上限（Android `softDeleteEntry` 与 `triggerEnrichment` 甚至通过拉取前 5,000 条列表线性查找目标记录，超出后静默失效），且 Web `SqliteStore.listContextsByEntryIds` 一次性拼接全部 `IN (?, ...)` 参数，超过 `SQLITE_MAX_VARIABLE_NUMBER`（999）会直接报错；
5. **点对点大包传输瓶颈**：Desktop `ureq` 客户端响应体默认限制 `10 MB`（低于协议约定的 `32 MB`），iOS `NWConnection` 接收循环在每个 TCP 分片重复扫描并解析完整缓冲区头部，Web Base64 编解码在多 MB 密文上逐字符 `indexOf` 线性查找。

## Decision

1. **单事务原子合并与 WAL 模式**：iOS（`SAVEPOINT ji_tx`）、Android（`beginTransaction`）与 Desktop（`unchecked_transaction` + 预编译语句复用）统一将 `mergeSyncEnvelope` 及批量基线写入置于单事务内执行，并默认启用 SQLite `WAL` 日志模式。
2. **统一 `(entryId, providerKey)` 上下文 LWW 语义**：四端 `mergeSyncEnvelope` 均以 `(entry_id, provider_key)` 作为上下文快照的冲突比较键，`ON CONFLICT(entry_id, provider_key)` 同步更新 `id = excluded.id`；iOS 字典构建统一使用 `uniquingKeysWith` 按 LWW 消解重复键。
3. **四端一致的级联软删除墓碑**：Web（`MemoryStore` / `SqliteStore`）、iOS 与 Android 的 `softDeleteTopic` 对齐 Desktop 行为，在标记主题墓碑的同时级联写入该主题下未删除 `event_entries` 与 `reminder_rules` 的 `deleted_at`、`updated_at`、`device_id` 并递增 `sync_version`。
4. **消除隐式截断与 SQL 参数上限**：移除全量加载、导出与合并路径上的 `5,000` / `50,000` 硬截断；Android 补齐按主键索引 `O(1)` 查询的 `getEntryById`；Web `SqliteStore.listContextsByEntryIds` 按 `500` 条分批查询并在内存归并排序。
5. **大包同步与计算热路径优化**：原生三端 `UUIDv7` 补齐与 Web 对齐的 12 位同毫秒单调递增序列（RFC 9562 §6.2），消除批量写入同毫秒乱序；Desktop `PeerSyncClient` 显式放开响应体上限至 `32 MB`，三端点对点同步超时提升至 `60s`；iOS `PeerSyncServer` 改为只解析一次 HTTP 头并预分配 `Content-Length` 缓冲区增量追加；iOS `DateKeyFormatter` 采用整数历法换算替代高频 `Calendar` 实例分配；四端跨事件滞后关联改为 `O(N)` 单次扫描起止日期；Web Base64 改为 `128` 项静态查表与分块拼接。

## Alternatives considered

- **在列表与导出层维持 5,000 条硬上限并提示用户归档旧年数据** — 可完全规避大包传输与大表查询开销。但本应用的核心价值正是跨年度（连续多年）规律发现与同比分析，截断历史年份会直接破坏多年热力图、同比对比与全量备份无损语义。
- **使用 SQLite `ON DELETE CASCADE` 物理外键级联删除** — 数据库自动清理子表无需手写级联更新。但物理删除不产生 `deleted_at` 墓碑，跨设备同步时另一端旧快照会把已删除主题下的记录重新写回或引发外键冲突，违背 Sync-Ready 软删除铁律。

## Consequences

- **收益**：四端在万级记录、数万条上下文快照与多年气象基线下保持毫秒至百毫秒级本地统计、单事务原子合并与多 MB 端到端加密点对点同步；删除主题与跨设备重拉天气在四端收敛到完全一致的墓碑状态。
- **代价与触发重访信号**：全量加载进内存的模型在 1–3 万条结构化短记录（约数 MB 至十余 MB）内开销可控；若未来引入原图附件或单库记录突破 10 万条，需将回顾与洞察页下沉为按年份/周期的 SQL 聚合查询并将同步协议升级为基于 `updated_at` 水印的增量分页拉取。
