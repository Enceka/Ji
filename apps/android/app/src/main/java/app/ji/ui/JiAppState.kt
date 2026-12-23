package app.ji.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.ji.core.*
import app.ji.data.JiSqliteStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.ZoneId

data class YesterdayPrompt(val topic: EventTopic, val yesterdayKey: String)

class JiAppController(context: Context) {
    private val store = JiSqliteStore(context.applicationContext)
    private val prefs = context.applicationContext.getSharedPreferences("ji_secrets", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    var topics by mutableStateOf<List<EventTopic>>(emptyList())
    var allTopics by mutableStateOf<List<EventTopic>>(emptyList())
    var monthCounts by mutableStateOf<Map<String, Int>>(emptyMap())
    var allEntries by mutableStateOf<List<EntryWithContext>>(emptyList())
    var baselines by mutableStateOf<List<DailyWeatherBaseline>>(emptyList())
    var reports by mutableStateOf<List<AnalysisReport>>(emptyList())
    var yesterdayPrompt by mutableStateOf<YesterdayPrompt?>(null)
    var defaultCityKey by mutableStateOf(PresetCity.DEFAULT_KEY)
    var autoWeatherEnabled by mutableStateOf(true)
    var themePref by mutableStateOf("system")
    var aiConfig by mutableStateOf(AiClientConfig())
    var webdavConfig by mutableStateOf(WebDavConfig())
    var enrichingIds by mutableStateOf<Set<String>>(emptySet())
    var baselineSyncing by mutableStateOf(false)
    var syncing by mutableStateOf(false)

    init {
        store.ensureDefaultTopics()
        reload()
    }

    fun reload() {
        val every = store.listTopics(includeArchived = true)
        val active = every.filter { !it.isArchived }
        val entries = store.listEntriesWithContext()
        val zone = ZoneId.systemDefault()
        val monthStartMs = LocalDate.now(zone).withDayOfMonth(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val counts = entries.filter { it.entry.occurredAt >= monthStartMs }.groupingBy { it.entry.topicId }.eachCount()

        val city = store.getMeta("default_city_key") ?: PresetCity.DEFAULT_KEY
        val autoW = (store.getMeta("auto_weather_enabled") ?: "1") != "0"
        val theme = store.getMeta("theme_preference") ?: "system"

        var prompt: YesterdayPrompt? = null
        val primary = active.firstOrNull()
        if (primary != null) {
            val yKey = LocalDate.now(zone).minusDays(1).toString()
            val dismissed = store.getMeta("dismiss_backfill_${primary.id}_$yKey") == "1"
            val logged = entries.any {
                it.entry.topicId == primary.id && DateKeyUtils.formatLocalDateKey(it.entry.occurredAt, zone) == yKey
            }
            if (!dismissed && !logged) prompt = YesterdayPrompt(primary, yKey)
        }

        allTopics = every
        topics = active
        monthCounts = counts
        allEntries = entries
        defaultCityKey = city
        baselines = store.listWeatherBaselines(city)
        reports = store.listReports()
        yesterdayPrompt = prompt
        autoWeatherEnabled = autoW
        themePref = theme
        aiConfig = AiClientConfig(
            baseUrl = store.getMeta("ai_base_url") ?: "https://api.deepseek.com/v1",
            model = store.getMeta("ai_model") ?: "deepseek-chat",
            apiKey = prefs.getString("ai_api_key", "") ?: "",
        )
        webdavConfig = WebDavConfig(
            endpointUrl = store.getMeta("webdav_endpoint_url") ?: "",
            username = store.getMeta("webdav_username") ?: "",
            password = prefs.getString("webdav_password", "") ?: "",
            passphrase = prefs.getString("webdav_passphrase", "") ?: "",
        )
    }

    fun recordEvent(
        topicId: String,
        occurredAt: Long,
        isBackfill: Boolean,
        severity: Int,
        tags: List<String>,
        note: String,
        overrideCityKey: String? = null,
    ) {
        val now = System.currentTimeMillis()
        val entry = EventEntry(
            id = UUIDv7.generate(now),
            topicId = topicId,
            occurredAt = occurredAt,
            recordedAt = now,
            isBackfill = isBackfill,
            severity = severity,
            tags = tags,
            note = note.trim(),
            enrichmentStatus = if (autoWeatherEnabled) "pending" else "done",
            updatedAt = now,
            deviceId = store.getDeviceId(),
        )
        store.upsertEntry(entry)
        reload()
        if (autoWeatherEnabled) triggerEnrichment(entry.id, overrideCityKey)
    }

    fun updateEntry(entry: EventEntry, severity: Int, tags: List<String>, note: String) {
        store.upsertEntry(entry.copy(
            severity = severity,
            tags = tags,
            note = note.trim(),
            updatedAt = System.currentTimeMillis(),
            syncVersion = entry.syncVersion + 1,
        ))
        reload()
    }

    fun deleteEntry(entryId: String) {
        store.softDeleteEntry(entryId)
        reload()
    }

    fun triggerEnrichment(entryId: String, overrideCityKey: String? = null) {
        val target = store.listEntries().firstOrNull { it.id == entryId } ?: return
        val city = PresetCity.lookup(overrideCityKey ?: defaultCityKey)
        val devId = store.getDeviceId()
        enrichingIds = enrichingIds + entryId
        scope.launch {
            val snaps = withContext(Dispatchers.IO) {
                WeatherClient.fetchSnapshots(target.id, target.occurredAt, city, devId)
            }
            for (s in snaps) store.upsertContext(s)
            store.upsertEntry(target.copy(
                enrichmentStatus = if (snaps.isNotEmpty()) "done" else "failed",
                updatedAt = System.currentTimeMillis(),
                syncVersion = target.syncVersion + 1,
            ))
            enrichingIds = enrichingIds - entryId
            reload()
        }
    }

    fun dismissYesterday() {
        val p = yesterdayPrompt ?: return
        store.setMeta("dismiss_backfill_${p.topic.id}_${p.yesterdayKey}", "1")
        reload()
    }

    fun createTopic(name: String, icon: String, scale: Int, quickTags: List<String>) {
        val now = System.currentTimeMillis()
        store.upsertTopic(EventTopic(
            id = UUIDv7.generate(now),
            name = name.trim(),
            icon = icon,
            severityScale = scale,
            quickTags = quickTags,
            createdAt = now,
            updatedAt = now,
            deviceId = store.getDeviceId(),
        ))
        reload()
    }

    fun setTopicArchived(topic: EventTopic, archived: Boolean) {
        store.upsertTopic(topic.copy(
            isArchived = archived,
            updatedAt = System.currentTimeMillis(),
            syncVersion = topic.syncVersion + 1,
        ))
        reload()
    }

    fun setTheme(pref: String) {
        store.setMeta("theme_preference", pref)
        themePref = pref
    }

    fun setCity(cityKey: String) {
        store.setMeta("default_city_key", cityKey)
        reload()
    }

    fun setAutoWeather(enabled: Boolean) {
        store.setMeta("auto_weather_enabled", if (enabled) "1" else "0")
        reload()
    }

    fun saveAi(cfg: AiClientConfig) {
        store.setMeta("ai_base_url", cfg.baseUrl.trim())
        store.setMeta("ai_model", cfg.model.trim())
        prefs.edit().putString("ai_api_key", cfg.apiKey.trim()).apply()
        reload()
    }

    fun testAi(cfg: AiClientConfig, onDone: (String) -> Unit) {
        scope.launch {
            val msg = withContext(Dispatchers.IO) {
                runCatching { AiClient.testConnection(cfg); "模型连接正常" }.getOrElse { it.message ?: "连接失败" }
            }
            onDone(msg)
        }
    }

    fun saveWebDav(cfg: WebDavConfig) {
        store.setMeta("webdav_endpoint_url", cfg.endpointUrl.trim())
        store.setMeta("webdav_username", cfg.username.trim())
        prefs.edit()
            .putString("webdav_password", cfg.password)
            .putString("webdav_passphrase", cfg.passphrase.trim())
            .apply()
        reload()
    }

    fun testWebDav(cfg: WebDavConfig, onDone: (String) -> Unit) {
        scope.launch {
            val msg = withContext(Dispatchers.IO) {
                runCatching { WebDavClient.testConnection(cfg); "同步地址连接正常" }.getOrElse { it.message ?: "连接失败" }
            }
            onDone(msg)
        }
    }

    fun syncNow(cfg: WebDavConfig, onDone: (String) -> Unit) {
        saveWebDav(cfg)
        syncing = true
        scope.launch {
            val msg = withContext(Dispatchers.IO) {
                runCatching {
                    val res = WebDavClient.sync(cfg, store::exportSyncEnvelope, store::mergeSyncEnvelope)
                    "同步完成：合入 ${res.merged.entriesMerged} 条记录"
                }.getOrElse { it.message ?: "同步失败" }
            }
            syncing = false
            reload()
            onDone(msg)
        }
    }

    fun syncBaseline(onDone: (String) -> Unit) {
        baselineSyncing = true
        val city = PresetCity.lookup(defaultCityKey)
        val devId = store.getDeviceId()
        scope.launch {
            val msg = withContext(Dispatchers.IO) {
                runCatching {
                    val rows = WeatherClient.fetchDailyBaselines(city, devId)
                    store.upsertWeatherBaselines(rows)
                    "已同步环境基线，共缓存 ${store.listWeatherBaselines(city.key).size} 天"
                }.getOrElse { it.message ?: "同步失败" }
            }
            baselineSyncing = false
            reload()
            onDone(msg)
        }
    }

    fun generateAiReport(
        topic: EventTopic,
        periodType: String,
        periodKey: String,
        entries: List<EntryWithContext>,
        crossLinks: List<CrossTopicLink>,
        onDone: (String) -> Unit,
    ) {
        val digest = JiAnalytics.buildDigestJson(topic.name, periodType, periodKey, entries, baselines, crossLinks)
        val cfg = aiConfig
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching { AiClient.generateInsight(cfg, digest) }
            }
            res.onSuccess { md ->
                val now = System.currentTimeMillis()
                store.upsertReport(AnalysisReport(
                    id = UUIDv7.generate(now),
                    topicId = topic.id,
                    periodType = periodType,
                    periodKey = periodKey,
                    modelName = cfg.model,
                    summaryJson = digest,
                    markdownContent = md,
                    createdAt = now,
                    updatedAt = now,
                    deviceId = store.getDeviceId(),
                ))
                reload()
                onDone("已生成并保存分析总结")
            }.onFailure {
                onDone(it.message ?: "生成失败")
            }
        }
    }

    fun exportJsonBackup(): String = JsonCodec.encodeEnvelope(store.exportSyncEnvelope())
    fun exportCsv(): String = JiAnalytics.exportEntriesToCsv(allEntries)
}
