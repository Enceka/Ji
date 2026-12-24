package app.ji.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Geocoder
import android.location.Location
import android.location.LocationManager
import androidx.core.content.ContextCompat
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
import java.util.Locale
import kotlin.math.round

data class YesterdayPrompt(val topic: EventTopic, val yesterdayKey: String)

class JiAppController(context: Context) {
    private val appContext = context.applicationContext
    private val store = JiSqliteStore(appContext)
    private val prefs = appContext.getSharedPreferences("ji_secrets", Context.MODE_PRIVATE)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    var needsOnboarding by mutableStateOf(false)
    var topics by mutableStateOf<List<EventTopic>>(emptyList())
    var allTopics by mutableStateOf<List<EventTopic>>(emptyList())
    var topicSeverityLabels by mutableStateOf<Map<String, List<String>>>(emptyMap())
    var monthCounts by mutableStateOf<Map<String, Int>>(emptyMap())
    var allEntries by mutableStateOf<List<EntryWithContext>>(emptyList())
    var baselines by mutableStateOf<List<DailyWeatherBaseline>>(emptyList())
    var reports by mutableStateOf<List<AnalysisReport>>(emptyList())
    var yesterdayPrompt by mutableStateOf<YesterdayPrompt?>(null)
    var reminderRule by mutableStateOf<ReminderRule?>(null)
    var defaultCityKey by mutableStateOf(PresetCity.DEFAULT_KEY)
    var defaultCity by mutableStateOf(PresetCity.lookup(PresetCity.DEFAULT_KEY))
    var geocodingConfig by mutableStateOf(GeocodingConfig())
    var qweatherConfig by mutableStateOf(QWeatherConfig())
    var autoWeatherEnabled by mutableStateOf(true)
    var healthSyncEnabled by mutableStateOf(false)
    val styles = InterfaceStyle.load(appContext)
    var interfaceStyle by mutableStateOf(styles.first())
        private set
    var themePref by mutableStateOf("system")
    var aiConfig by mutableStateOf(AiClientConfig())
    var webdavConfig by mutableStateOf(WebDavConfig())
    var enrichingIds by mutableStateOf<Set<String>>(emptySet())
    var baselineSyncing by mutableStateOf(false)
    var syncing by mutableStateOf(false)
    var peerServerUrl by mutableStateOf<String?>(null)
    var peerServerCode by mutableStateOf<String?>(null)
    var peerServerQrUri by mutableStateOf<String?>(null)
    var discoveredPeers by mutableStateOf<List<DiscoveredPeer>>(emptyList())
    var peerSyncing by mutableStateOf(false)
    var savedPeerUrl by mutableStateOf("")
    private var peerServer: PeerSyncServer? = null
    private var peerScanner: PeerDiscoveryScanner? = null

    init {
        reload()
    }

    fun completeOnboarding() {
        store.setMeta("onboarding_completed", "1")
        needsOnboarding = false
    }

    fun reload() {
        val every = store.listTopics(includeArchived = true)
        val active = every.filter { !it.isArchived }
        val entries = store.listEntriesWithContext()
        val zone = ZoneId.systemDefault()
        val monthStartMs = LocalDate.now(zone).withDayOfMonth(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val counts = entries.filter { it.entry.occurredAt >= monthStartMs }.groupingBy { it.entry.topicId }.eachCount()
        val sevMap = mutableMapOf<String, List<String>>()
        for (t in every) {
            val raw = store.getMeta("topic_sev_labels:${t.id}")
            if (!raw.isNullOrBlank()) {
                sevMap[t.id] = JsonCodec.decodeStringList(raw)
            }
        }

        val cityKey = store.getMeta("default_city_key") ?: PresetCity.DEFAULT_KEY
        val resolvedCity = PresetCity.parseStored(store.getMeta("default_city_json"), cityKey)
        val geoProvider = store.getMeta("geocoding_provider") ?: "nominatim"
        val geoCustomUrl = store.getMeta("geocoding_custom_url") ?: ""
        val autoW = (store.getMeta("auto_weather_enabled") ?: "1") != "0"
        val healthSync = (store.getMeta("health_sync_enabled") ?: "0") == "1"
        val styleId = store.getMeta("interface_style")
        val theme = store.getMeta("theme_preference") ?: "system"

        var prompt: YesterdayPrompt? = null
        var primaryRule: ReminderRule? = null
        val primary = active.firstOrNull()
        if (primary != null) {
            val rules = store.listReminderRules()
            primaryRule = rules.firstOrNull { it.topicId == primary.id } ?: run {
                val nowMs = System.currentTimeMillis()
                val created = ReminderRule(
                    id = UUIDv7.generate(nowMs),
                    topicId = primary.id,
                    enabled = true,
                    strategy = "next_day_morning",
                    triggerTimeHhmm = "09:30",
                    lookbackHours = 24,
                    updatedAt = nowMs,
                    deviceId = store.getDeviceId(),
                )
                store.upsertReminderRule(created)
                created
            }
            val yKey = LocalDate.now(zone).minusDays(1).toString()
            val dismissed = store.getMeta("dismiss_backfill_${primary.id}_$yKey") == "1"
            val logged = entries.any {
                it.entry.topicId == primary.id && DateKeyUtils.formatLocalDateKey(it.entry.occurredAt, zone) == yKey
            }
            if (primaryRule.enabled && !dismissed && !logged) prompt = YesterdayPrompt(primary, yKey)
        }

        val savedOnboarding = store.getMeta("onboarding_completed") ?: "0"
        allTopics = every
        topics = active
        needsOnboarding = savedOnboarding != "1" && every.isEmpty()
        topicSeverityLabels = sevMap
        monthCounts = counts
        allEntries = entries
        defaultCityKey = resolvedCity.key
        defaultCity = resolvedCity
        geocodingConfig = GeocodingConfig(geoProvider, geoCustomUrl)
        qweatherConfig = QWeatherConfig(
            apiHost = store.getMeta("qweather_api_host") ?: "",
            apiKey = prefs.getString("qweather_api_key", "") ?: "",
        )
        baselines = store.listWeatherBaselines(resolvedCity.key)
        reports = store.listReports()
        yesterdayPrompt = prompt
        reminderRule = primaryRule
        autoWeatherEnabled = autoW
        healthSyncEnabled = healthSync
        interfaceStyle = styles.firstOrNull { it.id == styleId } ?: styles.first()
        themePref = theme
        aiConfig = AiClientConfig(
            baseUrl = store.getMeta("ai_base_url") ?: "https://api.deepseek.com/v1",
            model = store.getMeta("ai_model") ?: "deepseek-chat",
            apiKey = prefs.getString("ai_api_key", "") ?: "",
            timeoutSec = (store.getMeta("ai_timeout_sec")?.toIntOrNull() ?: 120).coerceIn(10, 600),
            streamEnabled = (store.getMeta("ai_stream_enabled") ?: "1") != "0",
            customPreference = store.getMeta("ai_custom_preference") ?: "",
            systemPrompt = store.getMeta("ai_system_prompt") ?: "",
        )
        webdavConfig = WebDavConfig(
            endpointUrl = store.getMeta("webdav_endpoint_url") ?: "",
            username = store.getMeta("webdav_username") ?: "",
            password = prefs.getString("webdav_password", "") ?: "",
            passphrase = prefs.getString("webdav_passphrase", "") ?: "",
        )
        savedPeerUrl = store.getMeta("peer_sync_url") ?: ""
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
        if (autoWeatherEnabled || healthSyncEnabled) triggerEnrichment(entry.id, overrideCityKey)
    }

    fun updateEntry(
        entry: EventEntry,
        occurredAt: Long,
        severity: Int,
        tags: List<String>,
        note: String,
        refetchWeather: Boolean = false,
    ) {
        val zone = ZoneId.systemDefault()
        val oldDay = DateKeyUtils.formatLocalDateKey(entry.occurredAt, zone)
        val newDay = DateKeyUtils.formatLocalDateKey(occurredAt, zone)
        store.upsertEntry(entry.copy(
            occurredAt = occurredAt,
            severity = severity,
            tags = tags,
            note = note.trim(),
            updatedAt = System.currentTimeMillis(),
            syncVersion = entry.syncVersion + 1,
        ))
        reload()
        if ((refetchWeather || oldDay != newDay) && (autoWeatherEnabled || healthSyncEnabled)) {
            triggerEnrichment(entry.id)
        }
    }

    fun deleteEntry(entryId: String) {
        store.softDeleteEntry(entryId)
        reload()
    }

    fun triggerEnrichment(entryId: String, overrideCityKey: String? = null) {
        val target = store.listEntries().firstOrNull { it.id == entryId } ?: return
        val city = if (overrideCityKey != null) PresetCity.lookup(overrideCityKey) else defaultCity
        val devId = store.getDeviceId()
        val qw = qweatherConfig
        val fetchWeather = autoWeatherEnabled
        val fetchHealth = healthSyncEnabled && HealthConnectService.isAvailable(appContext)
        enrichingIds = enrichingIds + entryId
        scope.launch {
            if (fetchWeather) {
                val snaps = withContext(Dispatchers.IO) {
                    WeatherClient.fetchSnapshots(target.id, target.occurredAt, city, devId, qw)
                }
                for (s in snaps) store.upsertContext(s)
                store.upsertEntry(target.copy(
                    enrichmentStatus = if (snaps.isNotEmpty()) "done" else "failed",
                    updatedAt = System.currentTimeMillis(),
                    syncVersion = target.syncVersion + 1,
                ))
            }
            if (fetchHealth) {
                val metrics = withContext(Dispatchers.IO) {
                    HealthConnectService.fetchMetrics(appContext, target.occurredAt)
                }
                metrics.toRawPayloadJson()?.let { rawJson ->
                    val now = System.currentTimeMillis()
                    val isHistorical = (now - target.occurredAt) > 3 * 3600 * 1000L
                    store.upsertContext(ContextSnapshot(
                        id = UUIDv7.generate(now),
                        entryId = target.id,
                        providerKey = "device_health",
                        sourceMode = if (isHistorical) "historical" else "live",
                        capturedAt = now,
                        rawPayloadJson = rawJson,
                        updatedAt = now,
                        deviceId = devId,
                    ))
                }
            }
            enrichingIds = enrichingIds - entryId
            reload()
        }
    }

    fun isHealthAvailable(): Boolean = HealthConnectService.isAvailable(appContext)
    fun healthStatusText(): String = HealthConnectService.statusDescription(appContext)

    fun setHealthSync(enabled: Boolean) {
        store.setMeta("health_sync_enabled", if (enabled) "1" else "0")
        reload()
    }

    fun checkHealthPermissions(onDone: (hasAny: Boolean) -> Unit) {
        scope.launch {
            val granted = withContext(Dispatchers.IO) {
                HealthConnectService.grantedPermissions(appContext)
            }
            onDone(granted.any { it in HealthConnectService.PERMISSIONS })
        }
    }

    fun testReadTodayHealth(onDone: (String) -> Unit) {
        scope.launch {
            val metrics = withContext(Dispatchers.IO) {
                HealthConnectService.fetchMetrics(appContext, System.currentTimeMillis())
            }
            onDone(metrics.summaryText())
        }
    }

    fun saveQWeatherConfig(cfg: QWeatherConfig) {
        store.setMeta("qweather_api_host", cfg.apiHost.trim())
        prefs.edit().putString("qweather_api_key", cfg.apiKey.trim()).apply()
        reload()
    }

    fun testQWeather(cfg: QWeatherConfig, onDone: (String) -> Unit) {
        scope.launch {
            val msg = withContext(Dispatchers.IO) {
                runCatching { WeatherClient.testQWeatherConnection(cfg); "和风天气连接正常" }
                    .getOrElse { it.message ?: "连接失败" }
            }
            onDone(msg)
        }
    }

    fun dismissYesterday() {
        val p = yesterdayPrompt ?: return
        store.setMeta("dismiss_backfill_${p.topic.id}_${p.yesterdayKey}", "1")
        reload()
    }

    fun updateReminderRule(enabled: Boolean, strategy: String, triggerTimeHhmm: String): ReminderRule? {
        val current = reminderRule ?: return null
        val next = current.copy(
            enabled = enabled,
            strategy = strategy,
            triggerTimeHhmm = triggerTimeHhmm,
            updatedAt = System.currentTimeMillis(),
            syncVersion = current.syncVersion + 1,
        )
        store.upsertReminderRule(next)
        ReminderNotifier.schedule(appContext, next)
        reload()
        return next
    }

    fun cycleReminderRule(): ReminderRule? {
        val current = reminderRule ?: return null
        val next = when {
            !current.enabled -> current.copy(enabled = true, strategy = "next_day_morning", triggerTimeHhmm = "09:30")
            current.strategy == "next_day_morning" -> current.copy(strategy = "same_day_evening", triggerTimeHhmm = "21:00")
            else -> current.copy(enabled = false)
        }.copy(
            updatedAt = System.currentTimeMillis(),
            syncVersion = current.syncVersion + 1,
        )
        store.upsertReminderRule(next)
        ReminderNotifier.schedule(appContext, next)
        reload()
        return next
    }

    fun createTopic(name: String, icon: String, scale: Int, quickTags: List<String>, severityLabels: List<String> = emptyList()) {
        val now = System.currentTimeMillis()
        val id = UUIDv7.generate(now)
        store.upsertTopic(EventTopic(
            id = id,
            name = name.trim(),
            icon = icon.ifBlank { "✦" },
            severityScale = scale,
            quickTags = quickTags,
            createdAt = now,
            updatedAt = now,
            deviceId = store.getDeviceId(),
        ))
        if (severityLabels.isNotEmpty()) {
            store.setMeta("topic_sev_labels:$id", JsonCodec.encodeStringList(severityLabels))
        }
        reload()
    }

    fun updateTopic(topic: EventTopic, name: String, icon: String, scale: Int, quickTags: List<String>, severityLabels: List<String>) {
        store.upsertTopic(topic.copy(
            name = name.trim(),
            icon = icon.ifBlank { "✦" },
            severityScale = scale,
            quickTags = quickTags,
            updatedAt = System.currentTimeMillis(),
            syncVersion = topic.syncVersion + 1,
        ))
        store.setMeta("topic_sev_labels:${topic.id}", JsonCodec.encodeStringList(severityLabels))
        reload()
    }

    fun deleteTopic(topicId: String) {
        store.softDeleteTopic(topicId)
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

    fun selectInterfaceStyle(style: InterfaceStyle) {
        store.setMeta("interface_style", style.id)
        interfaceStyle = style
    }

    fun setTheme(pref: String) {
        store.setMeta("theme_preference", pref)
        themePref = pref
    }

    fun setCity(cityKey: String) {
        setCity(PresetCity.lookup(cityKey))
    }

    fun setCity(city: PresetCity) {
        store.setMeta("default_city_key", city.key)
        store.setMeta("default_city_json", city.encodeJson())
        reload()
    }

    fun saveGeocodingConfig(cfg: GeocodingConfig) {
        store.setMeta("geocoding_provider", cfg.provider)
        store.setMeta("geocoding_custom_url", cfg.customUrl.trim())
        reload()
    }

    fun searchCities(query: String, override: GeocodingConfig? = null, onDone: (List<PresetCity>) -> Unit) {
        val cfg = override ?: geocodingConfig
        scope.launch {
            val hits = withContext(Dispatchers.IO) { WeatherClient.searchCities(query, cfg) }
            onDone(hits)
        }
    }

    @SuppressLint("MissingPermission")
    fun detectCurrentLocation(onDone: (String) -> Unit) {
        val granted = ContextCompat.checkSelfPermission(appContext, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            onDone("未获得定位权限，请允许定位或直接搜索城市")
            return
        }
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val lm = appContext.getSystemService(Context.LOCATION_SERVICE) as LocationManager
                    val providers = lm.getProviders(true)
                    var best: Location? = null
                    for (p in providers) {
                        val loc = runCatching { lm.getLastKnownLocation(p) }.getOrNull() ?: continue
                        if (best == null || loc.time > best.time) best = loc
                    }
                    val found = best ?: throw IllegalStateException("暂未获取到系统定位，请打开定位开关或直接搜索城市")
                    val lat = round(found.latitude * 10000.0) / 10000.0
                    val lon = round(found.longitude * 10000.0) / 10000.0
                    var label = "当前位置"
                    runCatching {
                        @Suppress("DEPRECATION")
                        val addrs = Geocoder(appContext, Locale.SIMPLIFIED_CHINESE).getFromLocation(lat, lon, 1)
                        val addr = addrs?.firstOrNull()
                        val name = addr?.locality ?: addr?.subAdminArea ?: addr?.adminArea
                        if (!name.isNullOrBlank()) label = name
                    }
                    PresetCity(
                        key = PresetCity.customKey(lat, lon, prefix = "gps"),
                        label = label,
                        latitude = lat,
                        longitude = lon,
                    )
                }
            }
            result.onSuccess { city ->
                setCity(city)
                onDone("已定位到：${city.label}")
            }.onFailure { err ->
                onDone(err.message ?: "定位失败，请直接搜索城市")
            }
        }
    }

    fun setAutoWeather(enabled: Boolean) {
        store.setMeta("auto_weather_enabled", if (enabled) "1" else "0")
        reload()
    }

    fun saveAi(cfg: AiClientConfig) {
        val clamped = cfg.timeoutSec.coerceIn(10, 600)
        store.setMeta("ai_base_url", cfg.baseUrl.trim())
        store.setMeta("ai_model", cfg.model.trim())
        store.setMeta("ai_timeout_sec", clamped.toString())
        store.setMeta("ai_stream_enabled", if (cfg.streamEnabled) "1" else "0")
        store.setMeta("ai_custom_preference", cfg.customPreference.trim())
        store.setMeta("ai_system_prompt", cfg.systemPrompt.trim())
        prefs.edit().putString("ai_api_key", cfg.apiKey.trim()).apply()
        reload()
    }

    fun testAi(cfg: AiClientConfig, onDone: (ok: Boolean, msg: String) -> Unit) {
        scope.launch {
            val t0 = System.currentTimeMillis()
            val (ok, msg) = withContext(Dispatchers.IO) {
                runCatching {
                    AiClient.testConnection(cfg)
                    val ms = System.currentTimeMillis() - t0
                    true to "模型连接正常（$ms ms）"
                }.getOrElse { false to (it.message ?: "连接失败") }
            }
            onDone(ok, msg)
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

    fun startPeerServer(passphrase: String = "", onDone: (String) -> Unit) {
        stopPeerServer()
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    PeerSyncServer(
                        preferredPort = PeerSyncDefaults.DEFAULT_PORT,
                        pairCode = PeerSyncDefaults.generatePairCode(),
                        passphrase = passphrase,
                        exportEnvelope = { store.exportSyncEnvelope() },
                        mergeEnvelope = { store.mergeSyncEnvelope(it) },
                        onMerged = { scope.launch { reload() } },
                    )
                }
            }
            result.onSuccess { srv ->
                peerServer = srv
                peerServerUrl = srv.lanUrl
                peerServerCode = srv.pairCode
                peerServerQrUri = srv.qrUri
                peerScanner?.setExcludedUrl(srv.lanUrl)
                onDone("已开启本机局域网同步服务")
            }.onFailure { err ->
                onDone(err.message ?: "启动局域网服务失败")
            }
        }
    }

    fun stopPeerServer() {
        peerServer?.stop()
        peerServer = null
        peerServerUrl = null
        peerServerCode = null
        peerServerQrUri = null
        peerScanner?.setExcludedUrl(null)
    }

    fun startPeerDiscovery() {
        if (peerScanner != null) return
        peerScanner = PeerDiscoveryScanner(excludeUrl = peerServerUrl) { peers ->
            scope.launch { discoveredPeers = peers }
        }
    }

    fun stopPeerDiscovery() {
        peerScanner?.stop()
        peerScanner = null
        discoveredPeers = emptyList()
    }

    fun testPeerConnection(url: String, pairCode: String, onDone: (String) -> Unit) {
        val cleaned = url.trim()
        store.setMeta("peer_sync_url", cleaned)
        savedPeerUrl = cleaned
        scope.launch {
            val msg = withContext(Dispatchers.IO) {
                runCatching {
                    PeerSyncClient.ping(cleaned, pairCode)
                    "局域网设备连接正常，配对码有效"
                }.getOrElse { it.message ?: "连接失败" }
            }
            onDone(msg)
        }
    }

    fun syncWithPeer(url: String, pairCode: String, passphrase: String, onDone: (String) -> Unit) {
        val cleaned = url.trim()
        store.setMeta("peer_sync_url", cleaned)
        savedPeerUrl = cleaned
        peerSyncing = true
        scope.launch {
            val msg = withContext(Dispatchers.IO) {
                runCatching {
                    val res = PeerSyncClient.syncWithPeer(
                        baseUrl = cleaned,
                        pairCode = pairCode,
                        passphrase = passphrase,
                        exportEnvelope = { store.exportSyncEnvelope() },
                        mergeEnvelope = { store.mergeSyncEnvelope(it) },
                    )
                    "双向同步完成：合入 ${res.entriesMerged} 条记录、${res.topicsMerged} 个事件"
                }.getOrElse { it.message ?: "同步失败" }
            }
            peerSyncing = false
            reload()
            onDone(msg)
        }
    }

    fun syncBaseline(onDone: (String) -> Unit) {
        baselineSyncing = true
        val city = defaultCity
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
        includeNotes: Boolean = true,
        comparisonJson: String? = null,
        comparisonLabel: String? = null,
        comparisonPeriodKey: String? = null,
        onProgress: ((partialText: String, isThinking: Boolean) -> Unit)? = null,
        onDone: (String) -> Unit,
    ) {
        val digest = comparisonJson ?: JiAnalytics.buildDigestJson(
            topic.name,
            periodType,
            periodKey,
            entries,
            baselines,
            crossLinks,
            includeNotes = includeNotes,
            quantified = topic.severityScale > 1,
        )
        val userPromptOverride = comparisonLabel?.let { label ->
            "请对比分析我在「$label」关于「${topic.name}」的两个周期变化（发生频次、程度、环境因素占比与备注线索的异同），并指出可能原因与下阶段可验证项：\n\n$digest"
        }
        val cfg = aiConfig
        scope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    AiClient.generateInsightStream(cfg, digest, userPromptOverride) { partial, thinking ->
                        if (onProgress != null) {
                            scope.launch { onProgress(partial, thinking) }
                        }
                    }
                }
            }
            res.onSuccess { md ->
                val now = System.currentTimeMillis()
                store.upsertReport(AnalysisReport(
                    id = UUIDv7.generate(now),
                    topicId = topic.id,
                    periodType = periodType,
                    periodKey = comparisonPeriodKey ?: periodKey,
                    modelName = cfg.model,
                    summaryJson = digest,
                    markdownContent = md,
                    createdAt = now,
                    updatedAt = now,
                    deviceId = store.getDeviceId(),
                ))
                reload()
                onDone(if (comparisonJson != null) "已生成并保存双周期对比总结" else "已生成并保存分析总结")
            }.onFailure {
                onDone(it.message ?: "生成失败")
            }
        }
    }

    fun exportJsonBackup(): String = JsonCodec.encodeEnvelope(store.exportSyncEnvelope())
    fun exportCsv(): String = JiAnalytics.exportEntriesToCsv(allEntries)

    fun importJsonBackup(jsonText: String): String {
        return runCatching {
            val cleaned = jsonText.removePrefix("\uFEFF").trim()
            val env = JsonCodec.decodeEnvelope(cleaned)
            val merged = store.mergeSyncEnvelope(env)
            reload()
            "导入完成：合入 ${merged.entriesMerged} 条记录、${merged.topicsMerged} 个事件"
        }.getOrElse {
            "导入失败：文件格式无效或不是备份文件"
        }
    }
}
