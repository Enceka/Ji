package app.ji.core

import org.json.JSONArray
import org.json.JSONObject

object JsonCodec {
    private fun JSONObject.optNullableLong(key: String): Long? =
        if (has(key) && !isNull(key)) getLong(key) else null

    private fun JSONObject.optNullableDouble(key: String): Double? =
        if (has(key) && !isNull(key)) getDouble(key) else null

    private fun JSONObject.optNullableInt(key: String): Int? =
        if (has(key) && !isNull(key)) getInt(key) else null

    private fun JSONObject.optNullableString(key: String): String? =
        if (has(key) && !isNull(key)) getString(key) else null

    private fun JSONArray.toStringList(): List<String> =
        (0 until length()).map { getString(it) }

    fun encodeStringList(items: List<String>): String = JSONArray(items).toString()

    fun decodeStringList(raw: String?): List<String> =
        if (raw.isNullOrBlank()) emptyList() else runCatching { JSONArray(raw).toStringList() }.getOrDefault(emptyList())

    fun encodeEnvelope(env: SyncEnvelope): String {
        val root = JSONObject()
        root.put("schemaVersion", env.schemaVersion)
        root.put("exportedAt", env.exportedAt)
        root.put("deviceId", env.deviceId)

        val records = JSONObject()
        records.put("topics", JSONArray(env.records.topics.map { t ->
            JSONObject().apply {
                put("id", t.id)
                put("name", t.name)
                put("icon", t.icon)
                put("colorToken", t.colorToken)
                put("severityScale", t.severityScale)
                put("quickTags", JSONArray(t.quickTags))
                put("enabledProviders", JSONArray(t.enabledProviders))
                put("isArchived", t.isArchived)
                put("createdAt", t.createdAt)
                put("updatedAt", t.updatedAt)
                put("deletedAt", t.deletedAt ?: JSONObject.NULL)
                put("deviceId", t.deviceId)
                put("syncVersion", t.syncVersion)
            }
        }))
        records.put("entries", JSONArray(env.records.entries.map { e ->
            JSONObject().apply {
                put("id", e.id)
                put("topicId", e.topicId)
                put("occurredAt", e.occurredAt)
                put("recordedAt", e.recordedAt)
                put("isBackfill", e.isBackfill)
                put("severity", e.severity)
                put("tags", JSONArray(e.tags))
                put("note", e.note)
                put("enrichmentStatus", e.enrichmentStatus)
                put("updatedAt", e.updatedAt)
                put("deletedAt", e.deletedAt ?: JSONObject.NULL)
                put("deviceId", e.deviceId)
                put("syncVersion", e.syncVersion)
            }
        }))
        records.put("contexts", JSONArray(env.records.contexts.map { c ->
            JSONObject().apply {
                put("id", c.id)
                put("entryId", c.entryId)
                put("providerKey", c.providerKey)
                put("sourceMode", c.sourceMode)
                put("capturedAt", c.capturedAt)
                put("latitude", c.latitude ?: JSONObject.NULL)
                put("longitude", c.longitude ?: JSONObject.NULL)
                put("locationLabel", c.locationLabel ?: JSONObject.NULL)
                put("temperatureC", c.temperatureC ?: JSONObject.NULL)
                put("humidityPct", c.humidityPct ?: JSONObject.NULL)
                put("pressureHpa", c.pressureHpa ?: JSONObject.NULL)
                put("tempDelta24hC", c.tempDelta24hC ?: JSONObject.NULL)
                put("aqi", c.aqi ?: JSONObject.NULL)
                put("pm25", c.pm25 ?: JSONObject.NULL)
                put("weatherCode", c.weatherCode ?: JSONObject.NULL)
                put("rawPayloadJson", c.rawPayloadJson ?: JSONObject.NULL)
                put("updatedAt", c.updatedAt)
                put("deletedAt", c.deletedAt ?: JSONObject.NULL)
                put("deviceId", c.deviceId)
                put("syncVersion", c.syncVersion)
            }
        }))
        records.put("reminders", JSONArray(env.records.reminders.map { r ->
            JSONObject().apply {
                put("id", r.id)
                put("topicId", r.topicId)
                put("enabled", r.enabled)
                put("strategy", r.strategy)
                put("triggerTimeHhmm", r.triggerTimeHhmm)
                put("lookbackHours", r.lookbackHours)
                put("updatedAt", r.updatedAt)
                put("deletedAt", r.deletedAt ?: JSONObject.NULL)
                put("deviceId", r.deviceId)
                put("syncVersion", r.syncVersion)
            }
        }))
        records.put("reports", JSONArray(env.records.reports.map { r ->
            JSONObject().apply {
                put("id", r.id)
                put("topicId", r.topicId)
                put("periodType", r.periodType)
                put("periodKey", r.periodKey)
                put("engineType", r.engineType)
                put("modelName", r.modelName ?: JSONObject.NULL)
                put("summaryJson", r.summaryJson)
                put("markdownContent", r.markdownContent)
                put("createdAt", r.createdAt)
                put("updatedAt", r.updatedAt)
                put("deletedAt", r.deletedAt ?: JSONObject.NULL)
                put("deviceId", r.deviceId)
                put("syncVersion", r.syncVersion)
            }
        }))
        root.put("records", records)
        return root.toString()
    }

    fun decodeEnvelope(jsonStr: String): SyncEnvelope {
        val root = JSONObject(jsonStr)
        val rec = root.getJSONObject("records")
        val topicsArr = rec.optJSONArray("topics") ?: JSONArray()
        val entriesArr = rec.optJSONArray("entries") ?: JSONArray()
        val contextsArr = rec.optJSONArray("contexts") ?: JSONArray()
        val remindersArr = rec.optJSONArray("reminders") ?: JSONArray()
        val reportsArr = rec.optJSONArray("reports") ?: JSONArray()

        val topics = (0 until topicsArr.length()).map { i ->
            val o = topicsArr.getJSONObject(i)
            EventTopic(
                id = o.getString("id"),
                name = o.getString("name"),
                icon = o.getString("icon"),
                colorToken = o.optString("colorToken", "accent"),
                severityScale = o.optInt("severityScale", 5),
                quickTags = o.optJSONArray("quickTags")?.toStringList() ?: emptyList(),
                enabledProviders = o.optJSONArray("enabledProviders")?.toStringList() ?: emptyList(),
                isArchived = o.optBoolean("isArchived", false),
                createdAt = o.getLong("createdAt"),
                updatedAt = o.getLong("updatedAt"),
                deletedAt = o.optNullableLong("deletedAt"),
                deviceId = o.getString("deviceId"),
                syncVersion = o.optInt("syncVersion", 1),
            )
        }

        val entries = (0 until entriesArr.length()).map { i ->
            val o = entriesArr.getJSONObject(i)
            EventEntry(
                id = o.getString("id"),
                topicId = o.getString("topicId"),
                occurredAt = o.getLong("occurredAt"),
                recordedAt = o.getLong("recordedAt"),
                isBackfill = o.optBoolean("isBackfill", false),
                severity = o.optInt("severity", 3),
                tags = o.optJSONArray("tags")?.toStringList() ?: emptyList(),
                note = o.optString("note", ""),
                enrichmentStatus = o.optString("enrichmentStatus", "pending"),
                updatedAt = o.getLong("updatedAt"),
                deletedAt = o.optNullableLong("deletedAt"),
                deviceId = o.getString("deviceId"),
                syncVersion = o.optInt("syncVersion", 1),
            )
        }

        val contexts = (0 until contextsArr.length()).map { i ->
            val o = contextsArr.getJSONObject(i)
            ContextSnapshot(
                id = o.getString("id"),
                entryId = o.getString("entryId"),
                providerKey = o.getString("providerKey"),
                sourceMode = o.optString("sourceMode", "live"),
                capturedAt = o.getLong("capturedAt"),
                latitude = o.optNullableDouble("latitude"),
                longitude = o.optNullableDouble("longitude"),
                locationLabel = o.optNullableString("locationLabel"),
                temperatureC = o.optNullableDouble("temperatureC"),
                humidityPct = o.optNullableDouble("humidityPct"),
                pressureHpa = o.optNullableDouble("pressureHpa"),
                tempDelta24hC = o.optNullableDouble("tempDelta24hC"),
                aqi = o.optNullableInt("aqi"),
                pm25 = o.optNullableDouble("pm25"),
                weatherCode = o.optNullableString("weatherCode"),
                rawPayloadJson = o.optNullableString("rawPayloadJson"),
                updatedAt = o.getLong("updatedAt"),
                deletedAt = o.optNullableLong("deletedAt"),
                deviceId = o.getString("deviceId"),
                syncVersion = o.optInt("syncVersion", 1),
            )
        }

        val reminders = (0 until remindersArr.length()).map { i ->
            val o = remindersArr.getJSONObject(i)
            ReminderRule(
                id = o.getString("id"),
                topicId = o.getString("topicId"),
                enabled = o.optBoolean("enabled", true),
                strategy = o.optString("strategy", "next_day_morning"),
                triggerTimeHhmm = o.optString("triggerTimeHhmm", "09:30"),
                lookbackHours = o.optInt("lookbackHours", 24),
                updatedAt = o.getLong("updatedAt"),
                deletedAt = o.optNullableLong("deletedAt"),
                deviceId = o.getString("deviceId"),
                syncVersion = o.optInt("syncVersion", 1),
            )
        }

        val reports = (0 until reportsArr.length()).map { i ->
            val o = reportsArr.getJSONObject(i)
            AnalysisReport(
                id = o.getString("id"),
                topicId = o.getString("topicId"),
                periodType = o.getString("periodType"),
                periodKey = o.getString("periodKey"),
                engineType = o.optString("engineType", "ai"),
                modelName = o.optNullableString("modelName"),
                summaryJson = o.optString("summaryJson", "{}"),
                markdownContent = o.optString("markdownContent", ""),
                createdAt = o.getLong("createdAt"),
                updatedAt = o.getLong("updatedAt"),
                deletedAt = o.optNullableLong("deletedAt"),
                deviceId = o.getString("deviceId"),
                syncVersion = o.optInt("syncVersion", 1),
            )
        }

        return SyncEnvelope(
            schemaVersion = root.optInt("schemaVersion", 1),
            exportedAt = root.getLong("exportedAt"),
            deviceId = root.getString("deviceId"),
            records = SyncEnvelopeRecords(topics, entries, contexts, reminders, reports),
        )
    }

    fun encodeEncryptedPackage(pkg: EncryptedSyncPackage): String = JSONObject().apply {
        put("format", pkg.format)
        put("kdf", pkg.kdf)
        put("iterations", pkg.iterations)
        put("cipher", pkg.cipher)
        put("saltB64", pkg.saltB64)
        put("ivB64", pkg.ivB64)
        put("ciphertextB64", pkg.ciphertextB64)
    }.toString()

    fun decodeEncryptedPackage(jsonStr: String): EncryptedSyncPackage {
        val o = JSONObject(jsonStr)
        return EncryptedSyncPackage(
            format = o.getString("format"),
            kdf = o.getString("kdf"),
            iterations = o.getInt("iterations"),
            cipher = o.getString("cipher"),
            saltB64 = o.getString("saltB64"),
            ivB64 = o.getString("ivB64"),
            ciphertextB64 = o.getString("ciphertextB64"),
        )
    }
}
