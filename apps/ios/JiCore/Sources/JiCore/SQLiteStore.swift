import Foundation
import SQLite3

public enum SQLiteStoreError: Error, LocalizedError {
    case openFailed(String)
    case execFailed(String)
    case prepareFailed(String)
    case stepFailed(String)

    public var errorDescription: String? {
        switch self {
        case .openFailed(let m): return "数据库打开失败：\(m)"
        case .execFailed(let m): return "数据库执行失败：\(m)"
        case .prepareFailed(let m): return "SQL 准备失败：\(m)"
        case .stepFailed(let m): return "SQL 写入失败：\(m)"
        }
    }
}

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

/// Pure C SQLite3 store adhering strictly to spec/schema.sql (v2 Sync-Ready).
public final class SQLiteStore: @unchecked Sendable {
    private var db: OpaquePointer?
    private let lock = NSRecursiveLock()
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init(path: String = ":memory:") throws {
        var handle: OpaquePointer?
        let flags = SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX
        let rc = sqlite3_open_v2(path, &handle, flags, nil)
        guard rc == SQLITE_OK, let handle else {
            let msg = handle.flatMap { String(cString: sqlite3_errmsg($0)) } ?? "rc=\(rc)"
            if let handle { sqlite3_close(handle) }
            throw SQLiteStoreError.openFailed(msg)
        }
        self.db = handle
        try migrate()
    }

    deinit {
        if let db {
            sqlite3_close(db)
        }
    }

    private func withLock<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    private func exec(_ sql: String) throws {
        try withLock {
            var errMsg: UnsafeMutablePointer<CChar>?
            let rc = sqlite3_exec(db, sql, nil, nil, &errMsg)
            if rc != SQLITE_OK {
                let message = errMsg.map { String(cString: $0) } ?? "rc=\(rc)"
                sqlite3_free(errMsg)
                throw SQLiteStoreError.execFailed(message)
            }
        }
    }

    private func inTransaction<T>(_ body: () throws -> T) throws -> T {
        try withLock {
            try exec("SAVEPOINT ji_tx")
            do {
                let value = try body()
                try exec("RELEASE SAVEPOINT ji_tx")
                return value
            } catch {
                try? exec("ROLLBACK TO SAVEPOINT ji_tx")
                try? exec("RELEASE SAVEPOINT ji_tx")
                throw error
            }
        }
    }

    private func migrate() throws {
        _ = try? exec("PRAGMA journal_mode = WAL;")
        _ = try? exec("PRAGMA synchronous = NORMAL;")
        try exec("""
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS event_topics (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          icon TEXT NOT NULL,
          color_token TEXT NOT NULL,
          severity_scale INTEGER NOT NULL DEFAULT 5,
          quick_tags_json TEXT NOT NULL DEFAULT '[]',
          enabled_providers_json TEXT NOT NULL DEFAULT '["open_meteo_weather","open_meteo_aqi"]',
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          device_id TEXT NOT NULL,
          sync_version INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS event_entries (
          id TEXT PRIMARY KEY NOT NULL,
          topic_id TEXT NOT NULL,
          occurred_at INTEGER NOT NULL,
          recorded_at INTEGER NOT NULL,
          is_backfill INTEGER NOT NULL DEFAULT 0,
          severity INTEGER NOT NULL DEFAULT 3,
          tags_json TEXT NOT NULL DEFAULT '[]',
          note TEXT NOT NULL DEFAULT '',
          enrichment_status TEXT NOT NULL DEFAULT 'pending',
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          device_id TEXT NOT NULL,
          sync_version INTEGER NOT NULL DEFAULT 1,
          FOREIGN KEY (topic_id) REFERENCES event_topics(id)
        );

        CREATE TABLE IF NOT EXISTS context_snapshots (
          id TEXT PRIMARY KEY NOT NULL,
          entry_id TEXT NOT NULL,
          provider_key TEXT NOT NULL,
          source_mode TEXT NOT NULL,
          captured_at INTEGER NOT NULL,
          latitude REAL,
          longitude REAL,
          location_label TEXT,
          temperature_c REAL,
          humidity_pct REAL,
          pressure_hpa REAL,
          temp_delta_24h_c REAL,
          aqi INTEGER,
          pm25 REAL,
          weather_code TEXT,
          raw_payload_json TEXT,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          device_id TEXT NOT NULL,
          sync_version INTEGER NOT NULL DEFAULT 1,
          FOREIGN KEY (entry_id) REFERENCES event_entries(id),
          UNIQUE(entry_id, provider_key)
        );

        CREATE TABLE IF NOT EXISTS reminder_rules (
          id TEXT PRIMARY KEY NOT NULL,
          topic_id TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          strategy TEXT NOT NULL DEFAULT 'next_day_morning',
          trigger_time_hhmm TEXT NOT NULL DEFAULT '09:00',
          lookback_hours INTEGER NOT NULL DEFAULT 24,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          device_id TEXT NOT NULL,
          sync_version INTEGER NOT NULL DEFAULT 1,
          FOREIGN KEY (topic_id) REFERENCES event_topics(id)
        );

        CREATE TABLE IF NOT EXISTS analysis_reports (
          id TEXT PRIMARY KEY NOT NULL,
          topic_id TEXT NOT NULL,
          period_type TEXT NOT NULL,
          period_key TEXT NOT NULL,
          engine_type TEXT NOT NULL,
          model_name TEXT,
          summary_json TEXT NOT NULL,
          markdown_content TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          device_id TEXT NOT NULL,
          sync_version INTEGER NOT NULL DEFAULT 1,
          FOREIGN KEY (topic_id) REFERENCES event_topics(id)
        );

        CREATE TABLE IF NOT EXISTS daily_weather_baseline (
          id TEXT PRIMARY KEY NOT NULL,
          city_key TEXT NOT NULL,
          date_key TEXT NOT NULL,
          temp_min_c REAL,
          temp_max_c REAL,
          temp_delta_c REAL,
          humidity_mean_pct REAL,
          pm25_mean REAL,
          updated_at INTEGER NOT NULL,
          deleted_at INTEGER,
          device_id TEXT NOT NULL,
          sync_version INTEGER NOT NULL DEFAULT 1,
          UNIQUE(city_key, date_key)
        );

        CREATE TABLE IF NOT EXISTS sync_metadata (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_entries_topic_occurred ON event_entries(topic_id, occurred_at DESC);
        CREATE INDEX IF NOT EXISTS idx_entries_enrichment ON event_entries(enrichment_status) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_entries_updated ON event_entries(updated_at);
        CREATE INDEX IF NOT EXISTS idx_topics_updated ON event_topics(updated_at);
        CREATE INDEX IF NOT EXISTS idx_contexts_entry ON context_snapshots(entry_id);
        CREATE INDEX IF NOT EXISTS idx_baseline_city_date ON daily_weather_baseline(city_key, date_key);
        """)
    }

    // MARK: - Helpers

    private func prepare(_ sql: String) throws -> OpaquePointer {
        var stmt: OpaquePointer?
        let rc = sqlite3_prepare_v2(db, sql, -1, &stmt, nil)
        guard rc == SQLITE_OK, let stmt else {
            let msg = db.flatMap { String(cString: sqlite3_errmsg($0)) } ?? "rc=\(rc)"
            throw SQLiteStoreError.prepareFailed("\(msg) | SQL: \(sql)")
        }
        return stmt
    }

    private func bindText(_ stmt: OpaquePointer, _ idx: Int32, _ value: String?) {
        if let value {
            sqlite3_bind_text(stmt, idx, value, -1, SQLITE_TRANSIENT)
        } else {
            sqlite3_bind_null(stmt, idx)
        }
    }

    private func bindInt64(_ stmt: OpaquePointer, _ idx: Int32, _ value: Int64?) {
        if let value {
            sqlite3_bind_int64(stmt, idx, value)
        } else {
            sqlite3_bind_null(stmt, idx)
        }
    }

    private func bindDouble(_ stmt: OpaquePointer, _ idx: Int32, _ value: Double?) {
        if let value {
            sqlite3_bind_double(stmt, idx, value)
        } else {
            sqlite3_bind_null(stmt, idx)
        }
    }

    private func colString(_ stmt: OpaquePointer, _ idx: Int32) -> String? {
        guard sqlite3_column_type(stmt, idx) != SQLITE_NULL,
              let ptr = sqlite3_column_text(stmt, idx) else { return nil }
        return String(cString: ptr)
    }

    private func colInt64(_ stmt: OpaquePointer, _ idx: Int32) -> Int64? {
        guard sqlite3_column_type(stmt, idx) != SQLITE_NULL else { return nil }
        return sqlite3_column_int64(stmt, idx)
    }

    private func colDouble(_ stmt: OpaquePointer, _ idx: Int32) -> Double? {
        guard sqlite3_column_type(stmt, idx) != SQLITE_NULL else { return nil }
        return sqlite3_column_double(stmt, idx)
    }

    private func encodeStringArray(_ arr: [String]) -> String {
        guard let data = try? encoder.encode(arr),
              let str = String(data: data, encoding: .utf8) else { return "[]" }
        return str
    }

    private func decodeStringArray(_ raw: String?) -> [String] {
        guard let raw, let data = raw.data(using: .utf8),
              let arr = try? decoder.decode([String].self, from: data) else { return [] }
        return arr
    }

    // MARK: - Metadata & Device ID

    public func getMeta(_ key: String) throws -> String? {
        try withLock {
            let stmt = try prepare("SELECT value FROM sync_metadata WHERE key = ? LIMIT 1")
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, key)
            if sqlite3_step(stmt) == SQLITE_ROW {
                return colString(stmt, 0)
            }
            return nil
        }
    }

    public func setMeta(_ key: String, value: String, nowMs: EpochMs = DateKeyFormatter.nowMs()) throws {
        try withLock {
            let stmt = try prepare("""
                INSERT INTO sync_metadata (key, value, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, key)
            bindText(stmt, 2, value)
            bindInt64(stmt, 3, nowMs)
            guard sqlite3_step(stmt) == SQLITE_DONE else {
                throw SQLiteStoreError.stepFailed("setMeta")
            }
        }
    }

    public func getDeviceId() throws -> String {
        if let existing = try getMeta("device_id"), !existing.isEmpty {
            return existing
        }
        let created = "dev-ios-\(UUIDv7.generate())"
        try setMeta("device_id", value: created)
        return created
    }

    // MARK: - Default Topics Seeding

    public func ensureDefaultTopics(nowMs: EpochMs = DateKeyFormatter.nowMs()) throws {
        let existing = try listTopics(includeArchived: true, includeDeleted: true)
        if !existing.isEmpty { return }
        let devId = try getDeviceId()
        let defaults: [(String, String, Int, [String])] = [
            ("鼻炎鼻塞", "🌬️", 5, ["单侧鼻塞", "晨起喷嚏", "流清涕", "户外吹风", "换季"]),
            ("偏头痛", "☁️", 5, ["熬夜", "吹风", "眼疲劳", "经期"]),
            ("午后咖啡", "☕", 1, ["美式", "拿铁", "两杯"]),
            ("晚睡", "🌙", 3, ["刷手机", "加班", "失眠"]),
        ]
        for (idx, item) in defaults.enumerated() {
            let ts = nowMs + Int64(idx)
            let topic = EventTopic(
                id: UUIDv7.generate(nowMs: ts),
                name: item.0,
                icon: item.1,
                colorToken: "accent",
                severityScale: item.2,
                quickTags: item.3,
                enabledProviders: ["open_meteo_weather", "open_meteo_aqi"],
                isArchived: false,
                createdAt: ts,
                updatedAt: ts,
                deletedAt: nil,
                deviceId: devId,
                syncVersion: 1
            )
            try upsertTopic(topic)
        }
    }

    // MARK: - Topics

    public func listTopics(includeArchived: Bool = false, includeDeleted: Bool = false) throws -> [EventTopic] {
        try withLock {
            var clauses: [String] = []
            if !includeDeleted { clauses.append("deleted_at IS NULL") }
            if !includeArchived { clauses.append("is_archived = 0") }
            let whereSql = clauses.isEmpty ? "" : "WHERE " + clauses.joined(separator: " AND ")
            let stmt = try prepare("SELECT * FROM event_topics \(whereSql) ORDER BY created_at ASC")
            defer { sqlite3_finalize(stmt) }
            var rows: [EventTopic] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                rows.append(readTopicRow(stmt))
            }
            return rows
        }
    }

    public func getTopicById(_ id: String, includeDeleted: Bool = false) throws -> EventTopic? {
        try withLock {
            let sql = includeDeleted
                ? "SELECT * FROM event_topics WHERE id = ? LIMIT 1"
                : "SELECT * FROM event_topics WHERE id = ? AND deleted_at IS NULL LIMIT 1"
            let stmt = try prepare(sql)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, id)
            return sqlite3_step(stmt) == SQLITE_ROW ? readTopicRow(stmt) : nil
        }
    }

    public func upsertTopic(_ topic: EventTopic) throws {
        try withLock {
            let stmt = try prepare("""
                INSERT INTO event_topics (
                  id, name, icon, color_token, severity_scale, quick_tags_json,
                  enabled_providers_json, is_archived, created_at, updated_at,
                  deleted_at, device_id, sync_version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  name = excluded.name,
                  icon = excluded.icon,
                  color_token = excluded.color_token,
                  severity_scale = excluded.severity_scale,
                  quick_tags_json = excluded.quick_tags_json,
                  enabled_providers_json = excluded.enabled_providers_json,
                  is_archived = excluded.is_archived,
                  updated_at = excluded.updated_at,
                  deleted_at = excluded.deleted_at,
                  device_id = excluded.device_id,
                  sync_version = excluded.sync_version
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, topic.id)
            bindText(stmt, 2, topic.name)
            bindText(stmt, 3, topic.icon)
            bindText(stmt, 4, topic.colorToken)
            sqlite3_bind_int(stmt, 5, Int32(topic.severityScale))
            bindText(stmt, 6, encodeStringArray(topic.quickTags))
            bindText(stmt, 7, encodeStringArray(topic.enabledProviders))
            sqlite3_bind_int(stmt, 8, topic.isArchived ? 1 : 0)
            bindInt64(stmt, 9, topic.createdAt)
            bindInt64(stmt, 10, topic.updatedAt)
            bindInt64(stmt, 11, topic.deletedAt)
            bindText(stmt, 12, topic.deviceId)
            sqlite3_bind_int(stmt, 13, Int32(topic.syncVersion))
            guard sqlite3_step(stmt) == SQLITE_DONE else {
                throw SQLiteStoreError.stepFailed("upsertTopic")
            }
        }
    }

    public func softDeleteTopic(_ id: String, nowMs: EpochMs = DateKeyFormatter.nowMs()) throws {
        try inTransaction {
            guard var existing = try getTopicById(id, includeDeleted: false) else { return }
            let devId = try getDeviceId()
            existing.deletedAt = nowMs
            existing.updatedAt = nowMs
            existing.deviceId = devId
            existing.syncVersion += 1
            try upsertTopic(existing)

            let entryStmt = try prepare("""
                UPDATE event_entries
                SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1
                WHERE topic_id = ? AND deleted_at IS NULL
            """)
            defer { sqlite3_finalize(entryStmt) }
            bindInt64(entryStmt, 1, nowMs)
            bindInt64(entryStmt, 2, nowMs)
            bindText(entryStmt, 3, devId)
            bindText(entryStmt, 4, id)
            guard sqlite3_step(entryStmt) == SQLITE_DONE else {
                throw SQLiteStoreError.stepFailed("softDeleteTopic.entries")
            }

            let ruleStmt = try prepare("""
                UPDATE reminder_rules
                SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1
                WHERE topic_id = ? AND deleted_at IS NULL
            """)
            defer { sqlite3_finalize(ruleStmt) }
            bindInt64(ruleStmt, 1, nowMs)
            bindInt64(ruleStmt, 2, nowMs)
            bindText(ruleStmt, 3, devId)
            bindText(ruleStmt, 4, id)
            guard sqlite3_step(ruleStmt) == SQLITE_DONE else {
                throw SQLiteStoreError.stepFailed("softDeleteTopic.reminders")
            }
        }
    }

    private func readTopicRow(_ stmt: OpaquePointer) -> EventTopic {
        EventTopic(
            id: colString(stmt, 0) ?? "",
            name: colString(stmt, 1) ?? "",
            icon: colString(stmt, 2) ?? "✦",
            colorToken: colString(stmt, 3) ?? "accent",
            severityScale: Int(sqlite3_column_int(stmt, 4)),
            quickTags: decodeStringArray(colString(stmt, 5)),
            enabledProviders: decodeStringArray(colString(stmt, 6)),
            isArchived: sqlite3_column_int(stmt, 7) != 0,
            createdAt: sqlite3_column_int64(stmt, 8),
            updatedAt: sqlite3_column_int64(stmt, 9),
            deletedAt: colInt64(stmt, 10),
            deviceId: colString(stmt, 11) ?? "",
            syncVersion: Int(sqlite3_column_int(stmt, 12))
        )
    }

    // MARK: - Entries

    public func listEntries(
        topicId: String? = nil,
        startMs: EpochMs? = nil,
        endMs: EpochMs? = nil,
        limit: Int? = nil,
        includeDeleted: Bool = false
    ) throws -> [EventEntry] {
        try withLock {
            var clauses: [String] = []
            if !includeDeleted { clauses.append("deleted_at IS NULL") }
            if topicId != nil { clauses.append("topic_id = ?") }
            if startMs != nil { clauses.append("occurred_at >= ?") }
            if endMs != nil { clauses.append("occurred_at <= ?") }
            let whereSql = clauses.isEmpty ? "" : "WHERE " + clauses.joined(separator: " AND ")
            let limitSql = limit != nil ? " LIMIT ?" : ""
            let stmt = try prepare("SELECT * FROM event_entries \(whereSql) ORDER BY occurred_at DESC\(limitSql)")
            defer { sqlite3_finalize(stmt) }
            var idx: Int32 = 1
            if let topicId { bindText(stmt, idx, topicId); idx += 1 }
            if let startMs { bindInt64(stmt, idx, startMs); idx += 1 }
            if let endMs { bindInt64(stmt, idx, endMs); idx += 1 }
            if let limit { sqlite3_bind_int(stmt, idx, Int32(limit)) }
            var rows: [EventEntry] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                rows.append(readEntryRow(stmt))
            }
            return rows
        }
    }

    public func getEntryById(_ id: String, includeDeleted: Bool = false) throws -> EventEntry? {
        try withLock {
            let sql = includeDeleted
                ? "SELECT * FROM event_entries WHERE id = ? LIMIT 1"
                : "SELECT * FROM event_entries WHERE id = ? AND deleted_at IS NULL LIMIT 1"
            let stmt = try prepare(sql)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, id)
            return sqlite3_step(stmt) == SQLITE_ROW ? readEntryRow(stmt) : nil
        }
    }

    public func upsertEntry(_ entry: EventEntry) throws {
        try withLock {
            let stmt = try prepare("""
                INSERT INTO event_entries (
                  id, topic_id, occurred_at, recorded_at, is_backfill, severity,
                  tags_json, note, enrichment_status, updated_at, deleted_at,
                  device_id, sync_version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  topic_id = excluded.topic_id,
                  occurred_at = excluded.occurred_at,
                  recorded_at = excluded.recorded_at,
                  is_backfill = excluded.is_backfill,
                  severity = excluded.severity,
                  tags_json = excluded.tags_json,
                  note = excluded.note,
                  enrichment_status = excluded.enrichment_status,
                  updated_at = excluded.updated_at,
                  deleted_at = excluded.deleted_at,
                  device_id = excluded.device_id,
                  sync_version = excluded.sync_version
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, entry.id)
            bindText(stmt, 2, entry.topicId)
            bindInt64(stmt, 3, entry.occurredAt)
            bindInt64(stmt, 4, entry.recordedAt)
            sqlite3_bind_int(stmt, 5, entry.isBackfill ? 1 : 0)
            sqlite3_bind_int(stmt, 6, Int32(entry.severity))
            bindText(stmt, 7, encodeStringArray(entry.tags))
            bindText(stmt, 8, entry.note)
            bindText(stmt, 9, entry.enrichmentStatus.rawValue)
            bindInt64(stmt, 10, entry.updatedAt)
            bindInt64(stmt, 11, entry.deletedAt)
            bindText(stmt, 12, entry.deviceId)
            sqlite3_bind_int(stmt, 13, Int32(entry.syncVersion))
            guard sqlite3_step(stmt) == SQLITE_DONE else {
                throw SQLiteStoreError.stepFailed("upsertEntry")
            }
        }
    }

    public func softDeleteEntry(_ id: String, nowMs: EpochMs = DateKeyFormatter.nowMs()) throws {
        guard var existing = try getEntryById(id, includeDeleted: false) else { return }
        existing.deletedAt = nowMs
        existing.updatedAt = nowMs
        existing.deviceId = try getDeviceId()
        existing.syncVersion += 1
        try upsertEntry(existing)
    }

    public func listEntriesWithContext(limit: Int? = nil) throws -> [EntryWithContext] {
        let topics = try listTopics(includeArchived: true, includeDeleted: false)
        let topicMap = Dictionary(topics.map { ($0.id, $0) }, uniquingKeysWith: { _, latest in latest })
        let entries = try listEntries(limit: limit)
        let contexts = try listContexts(includeDeleted: false)
        let ctxByEntry = Dictionary(grouping: contexts, by: \.entryId)
        return entries.map { e in
            EntryWithContext(entry: e, topic: topicMap[e.topicId], contexts: ctxByEntry[e.id] ?? [])
        }
    }

    private func readEntryRow(_ stmt: OpaquePointer) -> EventEntry {
        EventEntry(
            id: colString(stmt, 0) ?? "",
            topicId: colString(stmt, 1) ?? "",
            occurredAt: sqlite3_column_int64(stmt, 2),
            recordedAt: sqlite3_column_int64(stmt, 3),
            isBackfill: sqlite3_column_int(stmt, 4) != 0,
            severity: Int(sqlite3_column_int(stmt, 5)),
            tags: decodeStringArray(colString(stmt, 6)),
            note: colString(stmt, 7) ?? "",
            enrichmentStatus: EnrichmentStatus(rawValue: colString(stmt, 8) ?? "pending") ?? .pending,
            updatedAt: sqlite3_column_int64(stmt, 9),
            deletedAt: colInt64(stmt, 10),
            deviceId: colString(stmt, 11) ?? "",
            syncVersion: Int(sqlite3_column_int(stmt, 12))
        )
    }

    // MARK: - Context Snapshots

    public func listContexts(entryId: String? = nil, includeDeleted: Bool = false) throws -> [ContextSnapshot] {
        try withLock {
            var clauses: [String] = []
            if !includeDeleted { clauses.append("deleted_at IS NULL") }
            if entryId != nil { clauses.append("entry_id = ?") }
            let whereSql = clauses.isEmpty ? "" : "WHERE " + clauses.joined(separator: " AND ")
            let stmt = try prepare("SELECT * FROM context_snapshots \(whereSql)")
            defer { sqlite3_finalize(stmt) }
            if let entryId { bindText(stmt, 1, entryId) }
            var rows: [ContextSnapshot] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                rows.append(readContextRow(stmt))
            }
            return rows
        }
    }

    public func upsertContextSnapshot(_ snap: ContextSnapshot) throws {
        try withLock {
            let stmt = try prepare("""
                INSERT INTO context_snapshots (
                  id, entry_id, provider_key, source_mode, captured_at,
                  latitude, longitude, location_label, temperature_c, humidity_pct,
                  pressure_hpa, temp_delta_24h_c, aqi, pm25, weather_code,
                  raw_payload_json, updated_at, deleted_at, device_id, sync_version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(entry_id, provider_key) DO UPDATE SET
                  id = excluded.id,
                  source_mode = excluded.source_mode,
                  captured_at = excluded.captured_at,
                  latitude = excluded.latitude,
                  longitude = excluded.longitude,
                  location_label = excluded.location_label,
                  temperature_c = excluded.temperature_c,
                  humidity_pct = excluded.humidity_pct,
                  pressure_hpa = excluded.pressure_hpa,
                  temp_delta_24h_c = excluded.temp_delta_24h_c,
                  aqi = excluded.aqi,
                  pm25 = excluded.pm25,
                  weather_code = excluded.weather_code,
                  raw_payload_json = excluded.raw_payload_json,
                  updated_at = excluded.updated_at,
                  deleted_at = excluded.deleted_at,
                  device_id = excluded.device_id,
                  sync_version = excluded.sync_version
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, snap.id)
            bindText(stmt, 2, snap.entryId)
            bindText(stmt, 3, snap.providerKey)
            bindText(stmt, 4, snap.sourceMode.rawValue)
            bindInt64(stmt, 5, snap.capturedAt)
            bindDouble(stmt, 6, snap.latitude)
            bindDouble(stmt, 7, snap.longitude)
            bindText(stmt, 8, snap.locationLabel)
            bindDouble(stmt, 9, snap.temperatureC)
            bindDouble(stmt, 10, snap.humidityPct)
            bindDouble(stmt, 11, snap.pressureHpa)
            bindDouble(stmt, 12, snap.tempDelta24hC)
            if let aqi = snap.aqi { sqlite3_bind_int(stmt, 13, Int32(aqi)) } else { sqlite3_bind_null(stmt, 13) }
            bindDouble(stmt, 14, snap.pm25)
            bindText(stmt, 15, snap.weatherCode)
            bindText(stmt, 16, snap.rawPayloadJson)
            bindInt64(stmt, 17, snap.updatedAt)
            bindInt64(stmt, 18, snap.deletedAt)
            bindText(stmt, 19, snap.deviceId)
            sqlite3_bind_int(stmt, 20, Int32(snap.syncVersion))
            guard sqlite3_step(stmt) == SQLITE_DONE else {
                throw SQLiteStoreError.stepFailed("upsertContextSnapshot")
            }
        }
    }

    private func readContextRow(_ stmt: OpaquePointer) -> ContextSnapshot {
        let aqiVal: Int? = sqlite3_column_type(stmt, 12) == SQLITE_NULL ? nil : Int(sqlite3_column_int(stmt, 12))
        return ContextSnapshot(
            id: colString(stmt, 0) ?? "",
            entryId: colString(stmt, 1) ?? "",
            providerKey: colString(stmt, 2) ?? "",
            sourceMode: ContextSourceMode(rawValue: colString(stmt, 3) ?? "live") ?? .live,
            capturedAt: sqlite3_column_int64(stmt, 4),
            latitude: colDouble(stmt, 5),
            longitude: colDouble(stmt, 6),
            locationLabel: colString(stmt, 7),
            temperatureC: colDouble(stmt, 8),
            humidityPct: colDouble(stmt, 9),
            pressureHpa: colDouble(stmt, 10),
            tempDelta24hC: colDouble(stmt, 11),
            aqi: aqiVal,
            pm25: colDouble(stmt, 13),
            weatherCode: colString(stmt, 14),
            rawPayloadJson: colString(stmt, 15),
            updatedAt: sqlite3_column_int64(stmt, 16),
            deletedAt: colInt64(stmt, 17),
            deviceId: colString(stmt, 18) ?? "",
            syncVersion: Int(sqlite3_column_int(stmt, 19))
        )
    }

    // MARK: - Reminders

    public func listReminderRules(includeDeleted: Bool = false) throws -> [ReminderRule] {
        try withLock {
            let whereSql = includeDeleted ? "" : "WHERE deleted_at IS NULL"
            let stmt = try prepare("SELECT * FROM reminder_rules \(whereSql)")
            defer { sqlite3_finalize(stmt) }
            var rows: [ReminderRule] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                rows.append(ReminderRule(
                    id: colString(stmt, 0) ?? "",
                    topicId: colString(stmt, 1) ?? "",
                    enabled: sqlite3_column_int(stmt, 2) != 0,
                    strategy: ReminderStrategy(rawValue: colString(stmt, 3) ?? "next_day_morning") ?? .nextDayMorning,
                    triggerTimeHhmm: colString(stmt, 4) ?? "09:30",
                    lookbackHours: Int(sqlite3_column_int(stmt, 5)),
                    updatedAt: sqlite3_column_int64(stmt, 6),
                    deletedAt: colInt64(stmt, 7),
                    deviceId: colString(stmt, 8) ?? "",
                    syncVersion: Int(sqlite3_column_int(stmt, 9))
                ))
            }
            return rows
        }
    }

    public func upsertReminderRule(_ rule: ReminderRule) throws {
        try withLock {
            let stmt = try prepare("""
                INSERT INTO reminder_rules (
                  id, topic_id, enabled, strategy, trigger_time_hhmm, lookback_hours,
                  updated_at, deleted_at, device_id, sync_version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  topic_id = excluded.topic_id,
                  enabled = excluded.enabled,
                  strategy = excluded.strategy,
                  trigger_time_hhmm = excluded.trigger_time_hhmm,
                  lookback_hours = excluded.lookback_hours,
                  updated_at = excluded.updated_at,
                  deleted_at = excluded.deleted_at,
                  device_id = excluded.device_id,
                  sync_version = excluded.sync_version
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, rule.id)
            bindText(stmt, 2, rule.topicId)
            sqlite3_bind_int(stmt, 3, rule.enabled ? 1 : 0)
            bindText(stmt, 4, rule.strategy.rawValue)
            bindText(stmt, 5, rule.triggerTimeHhmm)
            sqlite3_bind_int(stmt, 6, Int32(rule.lookbackHours))
            bindInt64(stmt, 7, rule.updatedAt)
            bindInt64(stmt, 8, rule.deletedAt)
            bindText(stmt, 9, rule.deviceId)
            sqlite3_bind_int(stmt, 10, Int32(rule.syncVersion))
            guard sqlite3_step(stmt) == SQLITE_DONE else {
                throw SQLiteStoreError.stepFailed("upsertReminderRule")
            }
        }
    }

    // MARK: - Reports

    public func listReports(topicId: String? = nil, includeDeleted: Bool = false) throws -> [AnalysisReport] {
        try withLock {
            var clauses: [String] = []
            if !includeDeleted { clauses.append("deleted_at IS NULL") }
            if topicId != nil { clauses.append("topic_id = ?") }
            let whereSql = clauses.isEmpty ? "" : "WHERE " + clauses.joined(separator: " AND ")
            let stmt = try prepare("SELECT * FROM analysis_reports \(whereSql) ORDER BY created_at DESC")
            defer { sqlite3_finalize(stmt) }
            if let topicId { bindText(stmt, 1, topicId) }
            var rows: [AnalysisReport] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                rows.append(AnalysisReport(
                    id: colString(stmt, 0) ?? "",
                    topicId: colString(stmt, 1) ?? "",
                    periodType: ReportPeriodType(rawValue: colString(stmt, 2) ?? "year") ?? .year,
                    periodKey: colString(stmt, 3) ?? "",
                    engineType: colString(stmt, 4) ?? "ai",
                    modelName: colString(stmt, 5),
                    summaryJson: colString(stmt, 6) ?? "{}",
                    markdownContent: colString(stmt, 7) ?? "",
                    createdAt: sqlite3_column_int64(stmt, 8),
                    updatedAt: sqlite3_column_int64(stmt, 9),
                    deletedAt: colInt64(stmt, 10),
                    deviceId: colString(stmt, 11) ?? "",
                    syncVersion: Int(sqlite3_column_int(stmt, 12))
                ))
            }
            return rows
        }
    }

    public func upsertReport(_ report: AnalysisReport) throws {
        try withLock {
            let stmt = try prepare("""
                INSERT INTO analysis_reports (
                  id, topic_id, period_type, period_key, engine_type, model_name,
                  summary_json, markdown_content, created_at, updated_at, deleted_at,
                  device_id, sync_version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  topic_id = excluded.topic_id,
                  period_type = excluded.period_type,
                  period_key = excluded.period_key,
                  engine_type = excluded.engine_type,
                  model_name = excluded.model_name,
                  summary_json = excluded.summary_json,
                  markdown_content = excluded.markdown_content,
                  updated_at = excluded.updated_at,
                  deleted_at = excluded.deleted_at,
                  device_id = excluded.device_id,
                  sync_version = excluded.sync_version
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, report.id)
            bindText(stmt, 2, report.topicId)
            bindText(stmt, 3, report.periodType.rawValue)
            bindText(stmt, 4, report.periodKey)
            bindText(stmt, 5, report.engineType)
            bindText(stmt, 6, report.modelName)
            bindText(stmt, 7, report.summaryJson)
            bindText(stmt, 8, report.markdownContent)
            bindInt64(stmt, 9, report.createdAt)
            bindInt64(stmt, 10, report.updatedAt)
            bindInt64(stmt, 11, report.deletedAt)
            bindText(stmt, 12, report.deviceId)
            sqlite3_bind_int(stmt, 13, Int32(report.syncVersion))
            guard sqlite3_step(stmt) == SQLITE_DONE else {
                throw SQLiteStoreError.stepFailed("upsertReport")
            }
        }
    }

    // MARK: - Daily Weather Baseline

    public func listWeatherBaselines(cityKey: String) throws -> [DailyWeatherBaseline] {
        try withLock {
            let stmt = try prepare("""
                SELECT * FROM daily_weather_baseline
                WHERE city_key = ? AND deleted_at IS NULL
                ORDER BY date_key ASC
            """)
            defer { sqlite3_finalize(stmt) }
            bindText(stmt, 1, cityKey)
            var rows: [DailyWeatherBaseline] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                rows.append(DailyWeatherBaseline(
                    id: colString(stmt, 0) ?? "",
                    cityKey: colString(stmt, 1) ?? "",
                    dateKey: colString(stmt, 2) ?? "",
                    tempMinC: colDouble(stmt, 3),
                    tempMaxC: colDouble(stmt, 4),
                    tempDeltaC: colDouble(stmt, 5),
                    humidityMeanPct: colDouble(stmt, 6),
                    pm25Mean: colDouble(stmt, 7),
                    updatedAt: sqlite3_column_int64(stmt, 8),
                    deletedAt: colInt64(stmt, 9),
                    deviceId: colString(stmt, 10) ?? "",
                    syncVersion: Int(sqlite3_column_int(stmt, 11))
                ))
            }
            return rows
        }
    }

    public func upsertWeatherBaselines(_ rows: [DailyWeatherBaseline]) throws {
        if rows.isEmpty { return }
        try inTransaction {
            let stmt = try prepare("""
                INSERT INTO daily_weather_baseline (
                  id, city_key, date_key, temp_min_c, temp_max_c, temp_delta_c,
                  humidity_mean_pct, pm25_mean, updated_at, deleted_at, device_id, sync_version
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(city_key, date_key) DO UPDATE SET
                  temp_min_c = excluded.temp_min_c,
                  temp_max_c = excluded.temp_max_c,
                  temp_delta_c = excluded.temp_delta_c,
                  humidity_mean_pct = excluded.humidity_mean_pct,
                  pm25_mean = excluded.pm25_mean,
                  updated_at = excluded.updated_at,
                  deleted_at = excluded.deleted_at,
                  device_id = excluded.device_id,
                  sync_version = excluded.sync_version
            """)
            defer { sqlite3_finalize(stmt) }
            for row in rows {
                sqlite3_reset(stmt)
                sqlite3_clear_bindings(stmt)
                bindText(stmt, 1, row.id)
                bindText(stmt, 2, row.cityKey)
                bindText(stmt, 3, row.dateKey)
                bindDouble(stmt, 4, row.tempMinC)
                bindDouble(stmt, 5, row.tempMaxC)
                bindDouble(stmt, 6, row.tempDeltaC)
                bindDouble(stmt, 7, row.humidityMeanPct)
                bindDouble(stmt, 8, row.pm25Mean)
                bindInt64(stmt, 9, row.updatedAt)
                bindInt64(stmt, 10, row.deletedAt)
                bindText(stmt, 11, row.deviceId)
                sqlite3_bind_int(stmt, 12, Int32(row.syncVersion))
                guard sqlite3_step(stmt) == SQLITE_DONE else {
                    throw SQLiteStoreError.stepFailed("upsertWeatherBaselines")
                }
            }
        }
    }

    // MARK: - SyncEnvelope Export & LWW Merge

    public func exportSyncEnvelope(nowMs: EpochMs = DateKeyFormatter.nowMs()) throws -> SyncEnvelope {
        let deviceId = try getDeviceId()
        return SyncEnvelope(
            schemaVersion: 1,
            exportedAt: nowMs,
            deviceId: deviceId,
            records: SyncEnvelopeRecords(
                topics: try listTopics(includeArchived: true, includeDeleted: true),
                entries: try listEntries(limit: nil, includeDeleted: true),
                contexts: try listContexts(includeDeleted: true),
                reminders: try listReminderRules(includeDeleted: true),
                reports: try listReports(includeDeleted: true)
            )
        )
    }

    public func mergeSyncEnvelope(_ envelope: SyncEnvelope) throws -> MergeResult {
        try inTransaction {
            var result = MergeResult()

            var localTopics = Dictionary(
                try listTopics(includeArchived: true, includeDeleted: true).map { ($0.id, $0) },
                uniquingKeysWith: { a, b in SyncMerge.shouldIncomingWin(local: a, incoming: b) ? b : a }
            )
            for incoming in envelope.records.topics {
                if SyncMerge.shouldIncomingWin(local: localTopics[incoming.id], incoming: incoming) {
                    try upsertTopic(incoming)
                    localTopics[incoming.id] = incoming
                    result.topicsMerged += 1
                }
            }

            var localEntries = Dictionary(
                try listEntries(limit: nil, includeDeleted: true).map { ($0.id, $0) },
                uniquingKeysWith: { a, b in SyncMerge.shouldIncomingWin(local: a, incoming: b) ? b : a }
            )
            for incoming in envelope.records.entries {
                if SyncMerge.shouldIncomingWin(local: localEntries[incoming.id], incoming: incoming) {
                    try upsertEntry(incoming)
                    localEntries[incoming.id] = incoming
                    result.entriesMerged += 1
                }
            }

            var localContexts = Dictionary(
                try listContexts(includeDeleted: true).map { ("\($0.entryId)::\($0.providerKey)", $0) },
                uniquingKeysWith: { a, b in SyncMerge.shouldIncomingWin(local: a, incoming: b) ? b : a }
            )
            for incoming in envelope.records.contexts {
                let key = "\(incoming.entryId)::\(incoming.providerKey)"
                if SyncMerge.shouldIncomingWin(local: localContexts[key], incoming: incoming) {
                    try upsertContextSnapshot(incoming)
                    localContexts[key] = incoming
                    result.contextsMerged += 1
                }
            }

            var localReminders = Dictionary(
                try listReminderRules(includeDeleted: true).map { ($0.id, $0) },
                uniquingKeysWith: { a, b in SyncMerge.shouldIncomingWin(local: a, incoming: b) ? b : a }
            )
            for incoming in envelope.records.reminders {
                if SyncMerge.shouldIncomingWin(local: localReminders[incoming.id], incoming: incoming) {
                    try upsertReminderRule(incoming)
                    localReminders[incoming.id] = incoming
                    result.remindersMerged += 1
                }
            }

            var localReports = Dictionary(
                try listReports(includeDeleted: true).map { ($0.id, $0) },
                uniquingKeysWith: { a, b in SyncMerge.shouldIncomingWin(local: a, incoming: b) ? b : a }
            )
            for incoming in envelope.records.reports {
                if SyncMerge.shouldIncomingWin(local: localReports[incoming.id], incoming: incoming) {
                    try upsertReport(incoming)
                    localReports[incoming.id] = incoming
                    result.reportsMerged += 1
                }
            }

            return result
        }
    }
}
