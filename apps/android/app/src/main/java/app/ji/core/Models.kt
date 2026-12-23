package app.ji.core

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

data class EventTopic(
    val id: String,
    val name: String,
    val icon: String,
    val colorToken: String = "accent",
    val severityScale: Int = 5,
    val quickTags: List<String> = emptyList(),
    val enabledProviders: List<String> = listOf("open_meteo_weather", "open_meteo_aqi"),
    val isArchived: Boolean = false,
    val createdAt: Long,
    val updatedAt: Long,
    val deletedAt: Long? = null,
    val deviceId: String,
    val syncVersion: Int = 1,
)

data class EventEntry(
    val id: String,
    val topicId: String,
    val occurredAt: Long,
    val recordedAt: Long,
    val isBackfill: Boolean,
    val severity: Int,
    val tags: List<String>,
    val note: String,
    val enrichmentStatus: String = "pending",
    val updatedAt: Long,
    val deletedAt: Long? = null,
    val deviceId: String,
    val syncVersion: Int = 1,
)

data class ContextSnapshot(
    val id: String,
    val entryId: String,
    val providerKey: String,
    val sourceMode: String,
    val capturedAt: Long,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val locationLabel: String? = null,
    val temperatureC: Double? = null,
    val humidityPct: Double? = null,
    val pressureHpa: Double? = null,
    val tempDelta24hC: Double? = null,
    val aqi: Int? = null,
    val pm25: Double? = null,
    val weatherCode: String? = null,
    val rawPayloadJson: String? = null,
    val updatedAt: Long,
    val deletedAt: Long? = null,
    val deviceId: String,
    val syncVersion: Int = 1,
)

data class ReminderRule(
    val id: String,
    val topicId: String,
    val enabled: Boolean = true,
    val strategy: String = "next_day_morning",
    val triggerTimeHhmm: String = "09:30",
    val lookbackHours: Int = 24,
    val updatedAt: Long,
    val deletedAt: Long? = null,
    val deviceId: String,
    val syncVersion: Int = 1,
)

data class AnalysisReport(
    val id: String,
    val topicId: String,
    val periodType: String,
    val periodKey: String,
    val engineType: String = "ai",
    val modelName: String? = null,
    val summaryJson: String,
    val markdownContent: String,
    val createdAt: Long,
    val updatedAt: Long,
    val deletedAt: Long? = null,
    val deviceId: String,
    val syncVersion: Int = 1,
)

data class DailyWeatherBaseline(
    val id: String,
    val cityKey: String,
    val dateKey: String,
    val tempMinC: Double? = null,
    val tempMaxC: Double? = null,
    val tempDeltaC: Double? = null,
    val humidityMeanPct: Double? = null,
    val pm25Mean: Double? = null,
    val updatedAt: Long,
    val deletedAt: Long? = null,
    val deviceId: String,
    val syncVersion: Int = 1,
)

data class EntryWithContext(
    val entry: EventEntry,
    val topic: EventTopic?,
    val contexts: List<ContextSnapshot>,
)

data class SyncEnvelopeRecords(
    val topics: List<EventTopic> = emptyList(),
    val entries: List<EventEntry> = emptyList(),
    val contexts: List<ContextSnapshot> = emptyList(),
    val reminders: List<ReminderRule> = emptyList(),
    val reports: List<AnalysisReport> = emptyList(),
)

data class SyncEnvelope(
    val schemaVersion: Int = 1,
    val exportedAt: Long,
    val deviceId: String,
    val records: SyncEnvelopeRecords,
)

data class EncryptedSyncPackage(
    val format: String = "ji-e2ee-v1",
    val kdf: String = "PBKDF2-SHA256",
    val iterations: Int = 120_000,
    val cipher: String = "AES-256-GCM",
    val saltB64: String,
    val ivB64: String,
    val ciphertextB64: String,
)

data class MergeResult(
    val topicsMerged: Int = 0,
    val entriesMerged: Int = 0,
    val contextsMerged: Int = 0,
    val remindersMerged: Int = 0,
    val reportsMerged: Int = 0,
)

data class PresetCity(
    val key: String,
    val label: String,
    val latitude: Double,
    val longitude: Double,
    val region: String? = null,
) {
    fun encodeJson(): String = org.json.JSONObject().apply {
        put("key", key)
        put("label", label)
        put("latitude", latitude)
        put("longitude", longitude)
        if (!region.isNullOrBlank()) put("region", region)
    }.toString()

    companion object {
        const val DEFAULT_KEY = "beijing"
        val ALL = listOf(
            PresetCity("beijing", "北京", 39.9042, 116.4074),
            PresetCity("shanghai", "上海", 31.2304, 121.4737),
            PresetCity("guangzhou", "广州", 23.1291, 113.2644),
            PresetCity("shenzhen", "深圳", 22.5431, 114.0579),
            PresetCity("hangzhou", "杭州", 30.2741, 120.1551),
            PresetCity("chengdu", "成都", 30.5728, 104.0668),
            PresetCity("nanjing", "南京", 32.0603, 118.7969),
            PresetCity("wuhan", "武汉", 30.5928, 114.3055),
            PresetCity("xian", "西安", 34.3416, 108.9398),
            PresetCity("chongqing", "重庆", 29.5630, 106.5516),
            PresetCity("suzhou", "苏州", 31.2990, 120.5853),
            PresetCity("tianjin", "天津", 39.3434, 117.3616),
            PresetCity("changsha", "长沙", 28.2282, 112.9388),
            PresetCity("xiamen", "厦门", 24.4798, 118.0894),
            PresetCity("qingdao", "青岛", 36.0671, 120.3826),
            PresetCity("hefei", "合肥", 31.8206, 117.2272),
            PresetCity("zhengzhou", "郑州", 34.7466, 113.6253),
            PresetCity("fuzhou", "福州", 26.0745, 119.2965),
            PresetCity("kunming", "昆明", 25.0389, 102.7183),
            PresetCity("shenyang", "沈阳", 41.8057, 123.4315),
        )

        fun lookup(key: String?): PresetCity = ALL.firstOrNull { it.key == key } ?: ALL.first()

        fun customKey(lat: Double, lon: Double, prefix: String = "custom"): String =
            String.format("%s_%.2f_%.2f", prefix, lat, lon)

        fun parseStored(json: String?, fallbackKey: String?): PresetCity {
            if (!json.isNullOrBlank()) {
                runCatching {
                    val o = org.json.JSONObject(json)
                    val label = o.getString("label").trim()
                    if (label.isNotEmpty()) {
                        return PresetCity(
                            key = o.getString("key"),
                            label = label,
                            latitude = o.getDouble("latitude"),
                            longitude = o.getDouble("longitude"),
                            region = o.optString("region").takeIf { it.isNotBlank() },
                        )
                    }
                }
            }
            return lookup(fallbackKey)
        }
    }
}

data class AiProviderPreset(
    val key: String,
    val label: String,
    val baseUrl: String,
    val model: String,
    val requiresApiKey: Boolean,
) {
    companion object {
        val ALL = listOf(
            AiProviderPreset("deepseek", "DeepSeek", "https://api.deepseek.com/v1", "deepseek-chat", true),
            AiProviderPreset("openai", "OpenAI", "https://api.openai.com/v1", "gpt-4o-mini", true),
            AiProviderPreset("gemini", "Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash", true),
            AiProviderPreset("ollama", "Ollama", "http://localhost:11434/v1", "qwen2.5", false),
        )
    }
}

object DateKeyUtils {
    private val formatter = DateTimeFormatter.ISO_LOCAL_DATE

    fun formatLocalDateKey(ms: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        return Instant.ofEpochMilli(ms).atZone(zone).toLocalDate().format(formatter)
    }

    fun parseLocalDateKey(dateKey: String, hour: Int = 12, zone: ZoneId = ZoneId.systemDefault()): Long {
        val date = LocalDate.parse(dateKey, formatter)
        return date.atTime(hour, 0).atZone(zone).toInstant().toEpochMilli()
    }
}
