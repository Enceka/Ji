package app.ji.data

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import app.ji.core.*

/** Pure Android SQLiteOpenHelper implementing spec/schema.sql (v2 Sync-Ready). */
class JiSqliteStore(context: Context) : SQLiteOpenHelper(context, "ji_native.db", null, 2) {

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.setForeignKeyConstraintsEnabled(true)
        if (!db.isReadOnly) {
            db.enableWriteAheadLogging()
        }
    }

    override fun onCreate(db: SQLiteDatabase) {
        val statements = listOf(
            """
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
            )
            """,
            """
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
            )
            """,
            """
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
            )
            """,
            """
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
            )
            """,
            """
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
            )
            """,
            """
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
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS sync_metadata (
              key TEXT PRIMARY KEY NOT NULL,
              value TEXT NOT NULL,
              updated_at INTEGER NOT NULL
            )
            """,
            "CREATE INDEX IF NOT EXISTS idx_entries_topic_occurred ON event_entries(topic_id, occurred_at DESC)",
            "CREATE INDEX IF NOT EXISTS idx_entries_updated ON event_entries(updated_at)",
            "CREATE INDEX IF NOT EXISTS idx_contexts_entry ON context_snapshots(entry_id)",
            "CREATE INDEX IF NOT EXISTS idx_baseline_city_date ON daily_weather_baseline(city_key, date_key)",
        )
        statements.forEach { db.execSQL(it) }
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        onCreate(db)
    }

    private fun Cursor.optLong(col: Int): Long? = if (isNull(col)) null else getLong(col)
    private fun Cursor.optDouble(col: Int): Double? = if (isNull(col)) null else getDouble(col)
    private fun Cursor.optInt(col: Int): Int? = if (isNull(col)) null else getInt(col)
    private fun Cursor.optString(col: Int): String? = if (isNull(col)) null else getString(col)

    fun getMeta(key: String): String? {
        readableDatabase.rawQuery("SELECT value FROM sync_metadata WHERE key = ? LIMIT 1", arrayOf(key)).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }

    fun setMeta(key: String, value: String, nowMs: Long = System.currentTimeMillis()) {
        val cv = ContentValues().apply {
            put("key", key)
            put("value", value)
            put("updated_at", nowMs)
        }
        writableDatabase.insertWithOnConflict("sync_metadata", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getDeviceId(): String {
        val existing = getMeta("device_id")
        if (!existing.isNullOrEmpty()) return existing
        val created = "dev-android-${UUIDv7.generate()}"
        setMeta("device_id", created)
        return created
    }

    fun ensureDefaultTopics(nowMs: Long = System.currentTimeMillis()) {
        if (listTopics(includeArchived = true, includeDeleted = true).isNotEmpty()) return
        val devId = getDeviceId()
        val defaults = listOf(
            Triple("鼻炎鼻塞", "🌬️", 5) to listOf("单侧鼻塞", "晨起喷嚏", "流清涕", "户外吹风", "换季"),
            Triple("偏头痛", "☁️", 5) to listOf("熬夜", "吹风", "眼疲劳", "经期"),
            Triple("午后咖啡", "☕", 1) to listOf("美式", "拿铁", "两杯"),
            Triple("晚睡", "🌙", 3) to listOf("刷手机", "加班", "失眠"),
        )
        defaults.forEachIndexed { idx, (meta, tags) ->
            val ts = nowMs + idx
            upsertTopic(EventTopic(
                id = UUIDv7.generate(ts),
                name = meta.first,
                icon = meta.second,
                severityScale = meta.third,
                quickTags = tags,
                createdAt = ts,
                updatedAt = ts,
                deviceId = devId,
            ))
        }
    }

    fun listTopics(includeArchived: Boolean = false, includeDeleted: Boolean = false): List<EventTopic> {
        val clauses = mutableListOf<String>()
        if (!includeDeleted) clauses.add("deleted_at IS NULL")
        if (!includeArchived) clauses.add("is_archived = 0")
        val where = if (clauses.isEmpty()) "" else "WHERE ${clauses.joinToString(" AND ")}"
        val out = mutableListOf<EventTopic>()
        readableDatabase.rawQuery("SELECT * FROM event_topics $where ORDER BY created_at ASC", null).use { c ->
            while (c.moveToNext()) {
                out.add(EventTopic(
                    id = c.getString(0),
                    name = c.getString(1),
                    icon = c.getString(2),
                    colorToken = c.getString(3),
                    severityScale = c.getInt(4),
                    quickTags = JsonCodec.decodeStringList(c.getString(5)),
                    enabledProviders = JsonCodec.decodeStringList(c.getString(6)),
                    isArchived = c.getInt(7) != 0,
                    createdAt = c.getLong(8),
                    updatedAt = c.getLong(9),
                    deletedAt = c.optLong(10),
                    deviceId = c.getString(11),
                    syncVersion = c.getInt(12),
                ))
            }
        }
        return out
    }

    fun upsertTopic(t: EventTopic) {
        val cv = ContentValues().apply {
            put("id", t.id)
            put("name", t.name)
            put("icon", t.icon)
            put("color_token", t.colorToken)
            put("severity_scale", t.severityScale)
            put("quick_tags_json", JsonCodec.encodeStringList(t.quickTags))
            put("enabled_providers_json", JsonCodec.encodeStringList(t.enabledProviders))
            put("is_archived", if (t.isArchived) 1 else 0)
            put("created_at", t.createdAt)
            put("updated_at", t.updatedAt)
            if (t.deletedAt != null) put("deleted_at", t.deletedAt) else putNull("deleted_at")
            put("device_id", t.deviceId)
            put("sync_version", t.syncVersion)
        }
        writableDatabase.insertWithOnConflict("event_topics", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun softDeleteTopic(id: String, nowMs: Long = System.currentTimeMillis()) {
        val devId = getDeviceId()
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.execSQL(
                "UPDATE event_topics SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1 WHERE id = ? AND deleted_at IS NULL",
                arrayOf<Any>(nowMs, nowMs, devId, id),
            )
            db.execSQL(
                "UPDATE event_entries SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1 WHERE topic_id = ? AND deleted_at IS NULL",
                arrayOf<Any>(nowMs, nowMs, devId, id),
            )
            db.execSQL(
                "UPDATE reminder_rules SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1 WHERE topic_id = ? AND deleted_at IS NULL",
                arrayOf<Any>(nowMs, nowMs, devId, id),
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    private fun Cursor.readEntry(): EventEntry = EventEntry(
        id = getString(0),
        topicId = getString(1),
        occurredAt = getLong(2),
        recordedAt = getLong(3),
        isBackfill = getInt(4) != 0,
        severity = getInt(5),
        tags = JsonCodec.decodeStringList(getString(6)),
        note = getString(7),
        enrichmentStatus = getString(8),
        updatedAt = getLong(9),
        deletedAt = optLong(10),
        deviceId = getString(11),
        syncVersion = getInt(12),
    )

    fun listEntries(limit: Int? = null, includeDeleted: Boolean = false): List<EventEntry> {
        val where = if (includeDeleted) "" else "WHERE deleted_at IS NULL"
        val limitSql = if (limit != null) " LIMIT $limit" else ""
        val out = mutableListOf<EventEntry>()
        readableDatabase.rawQuery("SELECT * FROM event_entries $where ORDER BY occurred_at DESC$limitSql", null).use { c ->
            while (c.moveToNext()) {
                out.add(c.readEntry())
            }
        }
        return out
    }

    fun getEntryById(id: String, includeDeleted: Boolean = false): EventEntry? {
        val sql = if (includeDeleted) {
            "SELECT * FROM event_entries WHERE id = ? LIMIT 1"
        } else {
            "SELECT * FROM event_entries WHERE id = ? AND deleted_at IS NULL LIMIT 1"
        }
        readableDatabase.rawQuery(sql, arrayOf(id)).use { c ->
            return if (c.moveToFirst()) c.readEntry() else null
        }
    }

    fun upsertEntry(e: EventEntry) {
        val cv = ContentValues().apply {
            put("id", e.id)
            put("topic_id", e.topicId)
            put("occurred_at", e.occurredAt)
            put("recorded_at", e.recordedAt)
            put("is_backfill", if (e.isBackfill) 1 else 0)
            put("severity", e.severity)
            put("tags_json", JsonCodec.encodeStringList(e.tags))
            put("note", e.note)
            put("enrichment_status", e.enrichmentStatus)
            put("updated_at", e.updatedAt)
            if (e.deletedAt != null) put("deleted_at", e.deletedAt) else putNull("deleted_at")
            put("device_id", e.deviceId)
            put("sync_version", e.syncVersion)
        }
        writableDatabase.insertWithOnConflict("event_entries", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun softDeleteEntry(id: String, nowMs: Long = System.currentTimeMillis()) {
        val existing = getEntryById(id, includeDeleted = false) ?: return
        upsertEntry(existing.copy(deletedAt = nowMs, updatedAt = nowMs, deviceId = getDeviceId(), syncVersion = existing.syncVersion + 1))
    }

    fun listContexts(includeDeleted: Boolean = false): List<ContextSnapshot> {
        val where = if (includeDeleted) "" else "WHERE deleted_at IS NULL"
        val out = mutableListOf<ContextSnapshot>()
        readableDatabase.rawQuery("SELECT * FROM context_snapshots $where", null).use { c ->
            while (c.moveToNext()) {
                out.add(ContextSnapshot(
                    id = c.getString(0),
                    entryId = c.getString(1),
                    providerKey = c.getString(2),
                    sourceMode = c.getString(3),
                    capturedAt = c.getLong(4),
                    latitude = c.optDouble(5),
                    longitude = c.optDouble(6),
                    locationLabel = c.optString(7),
                    temperatureC = c.optDouble(8),
                    humidityPct = c.optDouble(9),
                    pressureHpa = c.optDouble(10),
                    tempDelta24hC = c.optDouble(11),
                    aqi = c.optInt(12),
                    pm25 = c.optDouble(13),
                    weatherCode = c.optString(14),
                    rawPayloadJson = c.optString(15),
                    updatedAt = c.getLong(16),
                    deletedAt = c.optLong(17),
                    deviceId = c.getString(18),
                    syncVersion = c.getInt(19),
                ))
            }
        }
        return out
    }

    fun upsertContext(s: ContextSnapshot) {
        val cv = ContentValues().apply {
            put("id", s.id)
            put("entry_id", s.entryId)
            put("provider_key", s.providerKey)
            put("source_mode", s.sourceMode)
            put("captured_at", s.capturedAt)
            if (s.latitude != null) put("latitude", s.latitude) else putNull("latitude")
            if (s.longitude != null) put("longitude", s.longitude) else putNull("longitude")
            if (s.locationLabel != null) put("location_label", s.locationLabel) else putNull("location_label")
            if (s.temperatureC != null) put("temperature_c", s.temperatureC) else putNull("temperature_c")
            if (s.humidityPct != null) put("humidity_pct", s.humidityPct) else putNull("humidity_pct")
            if (s.pressureHpa != null) put("pressure_hpa", s.pressureHpa) else putNull("pressure_hpa")
            if (s.tempDelta24hC != null) put("temp_delta_24h_c", s.tempDelta24hC) else putNull("temp_delta_24h_c")
            if (s.aqi != null) put("aqi", s.aqi) else putNull("aqi")
            if (s.pm25 != null) put("pm25", s.pm25) else putNull("pm25")
            if (s.weatherCode != null) put("weather_code", s.weatherCode) else putNull("weather_code")
            if (s.rawPayloadJson != null) put("raw_payload_json", s.rawPayloadJson) else putNull("raw_payload_json")
            put("updated_at", s.updatedAt)
            if (s.deletedAt != null) put("deleted_at", s.deletedAt) else putNull("deleted_at")
            put("device_id", s.deviceId)
            put("sync_version", s.syncVersion)
        }
        writableDatabase.insertWithOnConflict("context_snapshots", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun listEntriesWithContext(): List<EntryWithContext> {
        val topicMap = listTopics(includeArchived = true).associateBy { it.id }
        val ctxMap = listContexts().groupBy { it.entryId }
        return listEntries().map { e -> EntryWithContext(e, topicMap[e.topicId], ctxMap[e.id].orEmpty()) }
    }

    fun listReports(includeDeleted: Boolean = false): List<AnalysisReport> {
        val where = if (includeDeleted) "" else "WHERE deleted_at IS NULL"
        val out = mutableListOf<AnalysisReport>()
        readableDatabase.rawQuery("SELECT * FROM analysis_reports $where ORDER BY created_at DESC", null).use { c ->
            while (c.moveToNext()) {
                out.add(AnalysisReport(
                    id = c.getString(0),
                    topicId = c.getString(1),
                    periodType = c.getString(2),
                    periodKey = c.getString(3),
                    engineType = c.getString(4),
                    modelName = c.optString(5),
                    summaryJson = c.getString(6),
                    markdownContent = c.getString(7),
                    createdAt = c.getLong(8),
                    updatedAt = c.getLong(9),
                    deletedAt = c.optLong(10),
                    deviceId = c.getString(11),
                    syncVersion = c.getInt(12),
                ))
            }
        }
        return out
    }

    fun upsertReport(r: AnalysisReport) {
        val cv = ContentValues().apply {
            put("id", r.id)
            put("topic_id", r.topicId)
            put("period_type", r.periodType)
            put("period_key", r.periodKey)
            put("engine_type", r.engineType)
            if (r.modelName != null) put("model_name", r.modelName) else putNull("model_name")
            put("summary_json", r.summaryJson)
            put("markdown_content", r.markdownContent)
            put("created_at", r.createdAt)
            put("updated_at", r.updatedAt)
            if (r.deletedAt != null) put("deleted_at", r.deletedAt) else putNull("deleted_at")
            put("device_id", r.deviceId)
            put("sync_version", r.syncVersion)
        }
        writableDatabase.insertWithOnConflict("analysis_reports", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun listWeatherBaselines(cityKey: String): List<DailyWeatherBaseline> {
        val out = mutableListOf<DailyWeatherBaseline>()
        readableDatabase.rawQuery(
            "SELECT * FROM daily_weather_baseline WHERE city_key = ? AND deleted_at IS NULL ORDER BY date_key ASC",
            arrayOf(cityKey),
        ).use { c ->
            while (c.moveToNext()) {
                out.add(DailyWeatherBaseline(
                    id = c.getString(0),
                    cityKey = c.getString(1),
                    dateKey = c.getString(2),
                    tempMinC = c.optDouble(3),
                    tempMaxC = c.optDouble(4),
                    tempDeltaC = c.optDouble(5),
                    humidityMeanPct = c.optDouble(6),
                    pm25Mean = c.optDouble(7),
                    updatedAt = c.getLong(8),
                    deletedAt = c.optLong(9),
                    deviceId = c.getString(10),
                    syncVersion = c.getInt(11),
                ))
            }
        }
        return out
    }

    fun upsertWeatherBaselines(rows: List<DailyWeatherBaseline>) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            for (r in rows) {
                val cv = ContentValues().apply {
                    put("id", r.id)
                    put("city_key", r.cityKey)
                    put("date_key", r.dateKey)
                    if (r.tempMinC != null) put("temp_min_c", r.tempMinC) else putNull("temp_min_c")
                    if (r.tempMaxC != null) put("temp_max_c", r.tempMaxC) else putNull("temp_max_c")
                    if (r.tempDeltaC != null) put("temp_delta_c", r.tempDeltaC) else putNull("temp_delta_c")
                    if (r.humidityMeanPct != null) put("humidity_mean_pct", r.humidityMeanPct) else putNull("humidity_mean_pct")
                    if (r.pm25Mean != null) put("pm25_mean", r.pm25Mean) else putNull("pm25_mean")
                    put("updated_at", r.updatedAt)
                    if (r.deletedAt != null) put("deleted_at", r.deletedAt) else putNull("deleted_at")
                    put("device_id", r.deviceId)
                    put("sync_version", r.syncVersion)
                }
                db.insertWithOnConflict("daily_weather_baseline", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun listReminderRules(includeDeleted: Boolean = false): List<ReminderRule> {
        val where = if (includeDeleted) "" else "WHERE deleted_at IS NULL"
        val out = mutableListOf<ReminderRule>()
        readableDatabase.rawQuery("SELECT * FROM reminder_rules $where ORDER BY updated_at DESC", null).use { c ->
            while (c.moveToNext()) {
                out.add(ReminderRule(
                    id = c.getString(0),
                    topicId = c.getString(1),
                    enabled = c.getInt(2) != 0,
                    strategy = c.getString(3),
                    triggerTimeHhmm = c.getString(4),
                    lookbackHours = c.getInt(5),
                    updatedAt = c.getLong(6),
                    deletedAt = c.optLong(7),
                    deviceId = c.getString(8),
                    syncVersion = c.getInt(9),
                ))
            }
        }
        return out
    }

    fun upsertReminderRule(r: ReminderRule) {
        val cv = ContentValues().apply {
            put("id", r.id)
            put("topic_id", r.topicId)
            put("enabled", if (r.enabled) 1 else 0)
            put("strategy", r.strategy)
            put("trigger_time_hhmm", r.triggerTimeHhmm)
            put("lookback_hours", r.lookbackHours)
            put("updated_at", r.updatedAt)
            if (r.deletedAt != null) put("deleted_at", r.deletedAt) else putNull("deleted_at")
            put("device_id", r.deviceId)
            put("sync_version", r.syncVersion)
        }
        writableDatabase.insertWithOnConflict("reminder_rules", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun exportSyncEnvelope(nowMs: Long = System.currentTimeMillis()): SyncEnvelope = SyncEnvelope(
        schemaVersion = 1,
        exportedAt = nowMs,
        deviceId = getDeviceId(),
        records = SyncEnvelopeRecords(
            topics = listTopics(includeArchived = true, includeDeleted = true),
            entries = listEntries(limit = null, includeDeleted = true),
            contexts = listContexts(includeDeleted = true),
            reminders = listReminderRules(includeDeleted = true),
            reports = listReports(includeDeleted = true),
        ),
    )

    fun mergeSyncEnvelope(env: SyncEnvelope): MergeResult {
        var tM = 0
        var eM = 0
        var cM = 0
        var remM = 0
        var repM = 0

        val localTopics = listTopics(includeArchived = true, includeDeleted = true).associateBy { it.id }.toMutableMap()
        val localEntries = listEntries(limit = null, includeDeleted = true).associateBy { it.id }.toMutableMap()
        val localContexts = listContexts(includeDeleted = true).associateBy { "${it.entryId}::${it.providerKey}" }.toMutableMap()
        val localReminders = listReminderRules(includeDeleted = true).associateBy { it.id }.toMutableMap()
        val localReports = listReports(includeDeleted = true).associateBy { it.id }.toMutableMap()

        val db = writableDatabase
        db.beginTransaction()
        try {
            for (inc in env.records.topics) {
                val loc = localTopics[inc.id]
                if (loc == null || SyncMerge.shouldIncomingWin(loc.updatedAt, loc.deviceId, inc.updatedAt, inc.deviceId)) {
                    upsertTopic(inc)
                    localTopics[inc.id] = inc
                    tM++
                }
            }
            for (inc in env.records.entries) {
                val loc = localEntries[inc.id]
                if (loc == null || SyncMerge.shouldIncomingWin(loc.updatedAt, loc.deviceId, inc.updatedAt, inc.deviceId)) {
                    upsertEntry(inc)
                    localEntries[inc.id] = inc
                    eM++
                }
            }
            for (inc in env.records.contexts) {
                val key = "${inc.entryId}::${inc.providerKey}"
                val loc = localContexts[key]
                if (loc == null || SyncMerge.shouldIncomingWin(loc.updatedAt, loc.deviceId, inc.updatedAt, inc.deviceId)) {
                    upsertContext(inc)
                    localContexts[key] = inc
                    cM++
                }
            }
            for (inc in env.records.reminders) {
                val loc = localReminders[inc.id]
                if (loc == null || SyncMerge.shouldIncomingWin(loc.updatedAt, loc.deviceId, inc.updatedAt, inc.deviceId)) {
                    upsertReminderRule(inc)
                    localReminders[inc.id] = inc
                    remM++
                }
            }
            for (inc in env.records.reports) {
                val loc = localReports[inc.id]
                if (loc == null || SyncMerge.shouldIncomingWin(loc.updatedAt, loc.deviceId, inc.updatedAt, inc.deviceId)) {
                    upsertReport(inc)
                    localReports[inc.id] = inc
                    repM++
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return MergeResult(tM, eM, cM, remM, repM)
    }
}
