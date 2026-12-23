package app.ji.core

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.Base64
import kotlin.math.round

data class GeocodingConfig(
    val provider: String = "nominatim", // nominatim | open_meteo | custom
    val customUrl: String = "",
)

data class AiClientConfig(
    val baseUrl: String = "https://api.deepseek.com/v1",
    val model: String = "deepseek-chat",
    val apiKey: String = "",
    val timeoutSec: Int = 120,
    val customPreference: String = "",
    val systemPrompt: String = "",
) {
    fun resolvedSystemPrompt(): String {
        val base = systemPrompt.trim().ifEmpty { DEFAULT_SYSTEM_PROMPT }
        val pref = customPreference.trim()
        return if (pref.isEmpty()) base else "$base\n\n用户补充偏好：\n$pref"
    }

    companion object {
        val DEFAULT_SYSTEM_PROMPT = """
            你是一位严谨、克制的个人生活与健康记录数据分析助手。
            请只根据用户提供的结构化统计摘要（包含时间、标签、天气环境以及用户备注样本 notableSamples），用简洁自然的中文输出规律观察，严禁编造摘要中不存在的数字或因果结论。

            分析要点：
            - 若 isSufficientSample 为 false（总条数低于 recommendedMinSamples），请在开头温和提示样本量尚少，结论仅供参考；
            - 若 notableSamples 中包含用户备注（如睡姿、饮食、作息、环境细节等），请主动归纳备注里反复出现的共性线索，并与时间/标签/天气交叉印证；
            - 若 quantified 为 false，说明该事件仅记录发生次数而非程度评分，请勿强行评价“平均严重度”。

            输出请严格分为三个简短部分：
            1. **主要规律**：直接归纳时间、环境、高频标签与备注中可见的共性特征。
            2. **待验证假设**：提出 1–2 条谨慎的诱因猜测，明确标注「尚需更多记录验证」。
            3. **下次可补充记录**：建议 1–2 个轻量标签或备注维度，帮助用户下阶段验证规律。

            最后加一句简短提示：「仅基于个人历史记录整理，不构成医疗诊断或治疗建议。」
        """.trimIndent()
    }
}

data class WebDavConfig(
    val endpointUrl: String = "",
    val username: String = "",
    val password: String = "",
    val passphrase: String = "",
)

data class SyncRunSummary(
    val hadRemoteData: Boolean,
    val merged: MergeResult,
    val retries: Int,
    val syncedAt: Long,
)

object HttpLite {
    data class Resp(val status: Int, val body: String, val etag: String?)

    fun request(
        urlStr: String,
        method: String = "GET",
        headers: Map<String, String> = emptyMap(),
        body: String? = null,
        readTimeoutMs: Int = 25_000,
    ): Resp {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = readTimeoutMs
            for ((k, v) in headers) setRequestProperty(k, v)
            if (body != null) {
                doOutput = true
                OutputStreamWriter(outputStream, StandardCharsets.UTF_8).use { it.write(body) }
            }
        }
        val status = conn.responseCode
        val stream = if (status in 200..399) conn.inputStream else conn.errorStream
        val text = stream?.use { BufferedReader(InputStreamReader(it, StandardCharsets.UTF_8)).readText() } ?: ""
        val etag = conn.getHeaderField("ETag")
        conn.disconnect()
        return Resp(status, text, etag)
    }
}

object WeatherClient {
    fun fetchSnapshots(
        entryId: String,
        occurredAt: Long,
        city: PresetCity,
        deviceId: String,
        nowMs: Long = System.currentTimeMillis(),
    ): List<ContextSnapshot> {
        val isHistorical = (nowMs - occurredAt) > 6L * 3600L * 1000L
        val mode = if (isHistorical) "historical" else "live"
        val dateKey = DateKeyUtils.formatLocalDateKey(occurredAt)
        val out = mutableListOf<ContextSnapshot>()

        runCatching {
            val url = if (!isHistorical) {
                "https://api.open-meteo.com/v1/forecast?latitude=${city.latitude}&longitude=${city.longitude}&current=temperature_2m,relative_humidity_2m,surface_pressure,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1"
            } else {
                "https://archive-api.open-meteo.com/v1/archive?latitude=${city.latitude}&longitude=${city.longitude}&start_date=$dateKey&end_date=$dateKey&daily=temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,weather_code&timezone=auto"
            }
            val resp = HttpLite.request(url)
            if (resp.status == 200) {
                val root = JSONObject(resp.body)
                val cur = root.optJSONObject("current")
                val daily = root.optJSONObject("daily")
                var temp = cur?.optDouble("temperature_2m")?.takeIf { !it.isNaN() }
                var hum = cur?.optDouble("relative_humidity_2m")?.takeIf { !it.isNaN() }
                val press = cur?.optDouble("surface_pressure")?.takeIf { !it.isNaN() }
                var code = if (cur != null && cur.has("weather_code")) cur.optInt("weather_code").toString() else null
                var delta: Double? = null

                val hi = daily?.optJSONArray("temperature_2m_max")?.optDouble(0)?.takeIf { !it.isNaN() }
                val lo = daily?.optJSONArray("temperature_2m_min")?.optDouble(0)?.takeIf { !it.isNaN() }
                if (hi != null && lo != null) {
                    delta = round((hi - lo) * 10.0) / 10.0
                    if (temp == null) temp = round(((hi + lo) / 2.0) * 10.0) / 10.0
                }
                if (hum == null) {
                    hum = daily?.optJSONArray("relative_humidity_2m_mean")?.optDouble(0)?.takeIf { !it.isNaN() }
                }
                if (code == null) {
                    val wcArr = daily?.optJSONArray("weather_code")
                    if (wcArr != null && wcArr.length() > 0 && !wcArr.isNull(0)) code = wcArr.optInt(0).toString()
                }

                out.add(ContextSnapshot(
                    id = UUIDv7.generate(nowMs),
                    entryId = entryId,
                    providerKey = "open_meteo_weather",
                    sourceMode = mode,
                    capturedAt = nowMs,
                    latitude = city.latitude,
                    longitude = city.longitude,
                    locationLabel = city.label,
                    temperatureC = temp,
                    humidityPct = hum,
                    pressureHpa = press,
                    tempDelta24hC = delta,
                    weatherCode = code,
                    updatedAt = nowMs,
                    deviceId = deviceId,
                ))
            }
        }

        runCatching {
            val url = if (!isHistorical) {
                "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${city.latitude}&longitude=${city.longitude}&current=pm2_5,us_aqi&timezone=auto"
            } else {
                "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${city.latitude}&longitude=${city.longitude}&start_date=$dateKey&end_date=$dateKey&hourly=pm2_5,us_aqi&timezone=auto"
            }
            val resp = HttpLite.request(url)
            if (resp.status == 200) {
                val root = JSONObject(resp.body)
                var pm25: Double? = null
                var aqi: Int? = null
                val cur = root.optJSONObject("current")
                if (cur != null) {
                    pm25 = cur.optDouble("pm2_5").takeIf { !it.isNaN() }
                    aqi = cur.optDouble("us_aqi").takeIf { !it.isNaN() }?.let { round(it).toInt() }
                } else {
                    val hourly = root.optJSONObject("hourly")
                    val pmArr = hourly?.optJSONArray("pm2_5")
                    if (pmArr != null) {
                        val vals = (0 until pmArr.length()).mapNotNull { i ->
                            if (!pmArr.isNull(i)) pmArr.optDouble(i).takeIf { !it.isNaN() } else null
                        }
                        if (vals.isNotEmpty()) pm25 = round(vals.average() * 10.0) / 10.0
                    }
                }
                if (pm25 != null || aqi != null) {
                    out.add(ContextSnapshot(
                        id = UUIDv7.generate(nowMs + 1),
                        entryId = entryId,
                        providerKey = "open_meteo_aqi",
                        sourceMode = mode,
                        capturedAt = nowMs,
                        latitude = city.latitude,
                        longitude = city.longitude,
                        locationLabel = city.label,
                        aqi = aqi,
                        pm25 = pm25,
                        updatedAt = nowMs,
                        deviceId = deviceId,
                    ))
                }
            }
        }

        return out
    }

    fun searchCities(query: String, config: GeocodingConfig = GeocodingConfig()): List<PresetCity> {
        val q = query.trim()
        if (q.isEmpty()) return PresetCity.ALL
        val localHits = PresetCity.ALL.filter {
            it.label.contains(q, ignoreCase = true) || it.key.contains(q, ignoreCase = true)
        }
        return runCatching {
            val encoded = java.net.URLEncoder.encode(q, "UTF-8")
            val url = when (config.provider) {
                "open_meteo" -> "https://geocoding-api.open-meteo.com/v1/search?name=$encoded&count=8&language=zh&format=json"
                "custom" -> {
                    val tpl = config.customUrl.trim()
                    when {
                        tpl.isEmpty() -> "https://nominatim.openstreetmap.org/search?q=$encoded&format=json&addressdetails=1&accept-language=zh-CN&dedupe=1&limit=8"
                        tpl.contains("{query}") -> tpl.replace("{query}", encoded)
                        else -> "$tpl${if (tpl.contains("?")) "&" else "?"}q=$encoded"
                    }
                }
                else -> "https://nominatim.openstreetmap.org/search?q=$encoded&format=json&addressdetails=1&accept-language=zh-CN&dedupe=1&limit=8"
            }
            val resp = HttpLite.request(url, headers = mapOf("User-Agent" to "JiApp/2.0"))
            if (resp.status != 200) return localHits
            val body = resp.body.trim()
            if (body.startsWith("[")) {
                val arr = JSONArray(body)
                val rawList = (0 until arr.length()).map { arr.getJSONObject(it) }
                val adminOnly = rawList.filter {
                    val cls = it.optString("class")
                    cls == "boundary" || cls == "place"
                }
                val pool = adminOnly.ifEmpty { rawList }
                val seen = mutableSetOf<String>()
                val out = mutableListOf<PresetCity>()
                for (o in pool) {
                    val lat = o.optString("lat").toDoubleOrNull() ?: continue
                    val lon = o.optString("lon").toDoubleOrNull() ?: continue
                    val displayName = o.optString("display_name")
                    val rawName = o.optString("name").ifBlank { displayName.substringBefore(",") }.trim()
                    if (rawName.isEmpty()) continue
                    val label = rawName.substringBefore("/").trim()
                    val parts = displayName.split(",")
                        .map { it.trim() }
                        .filter { it.isNotEmpty() && it != rawName && it != label && !it.matches(Regex("^\\d{4,6}$")) }
                    val region = parts.take(3).joinToString(" · ").takeIf { it.isNotBlank() }
                    val dedupe = "$label|${region ?: ""}"
                    if (!seen.add(dedupe)) continue
                    out.add(PresetCity(
                        key = PresetCity.customKey(lat, lon),
                        label = label,
                        latitude = round(lat * 10000.0) / 10000.0,
                        longitude = round(lon * 10000.0) / 10000.0,
                        region = region,
                    ))
                }
                return out.ifEmpty { localHits }
            }

            val arr = JSONObject(body).optJSONArray("results") ?: return localHits
            val hits = (0 until arr.length()).mapNotNull { i ->
                val o = arr.getJSONObject(i)
                val name = o.optString("name").trim()
                val lat = o.optDouble("latitude")
                val lon = o.optDouble("longitude")
                if (name.isEmpty() || lat.isNaN() || lon.isNaN()) return@mapNotNull null
                val parts = listOf(o.optString("admin2"), o.optString("admin1"), o.optString("country"))
                    .filter { it.isNotBlank() && it != name }
                    .distinct()
                PresetCity(
                    key = PresetCity.customKey(lat, lon),
                    label = name,
                    latitude = round(lat * 10000.0) / 10000.0,
                    longitude = round(lon * 10000.0) / 10000.0,
                    region = parts.joinToString(" · ").takeIf { it.isNotBlank() },
                )
            }
            hits.ifEmpty { localHits }
        }.getOrDefault(localHits)
    }

    fun fetchDailyBaselines(
        city: PresetCity,
        deviceId: String,
        daysBack: Int = 180,
        nowMs: Long = System.currentTimeMillis(),
    ): List<DailyWeatherBaseline> {
        val endMs = nowMs - 86_400_000L
        val startMs = endMs - daysBack.coerceAtLeast(14) * 86_400_000L
        val sDate = DateKeyUtils.formatLocalDateKey(startMs)
        val eDate = DateKeyUtils.formatLocalDateKey(endMs)
        val url = "https://archive-api.open-meteo.com/v1/archive?latitude=${city.latitude}&longitude=${city.longitude}&start_date=$sDate&end_date=$eDate&daily=temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean&timezone=auto"
        val resp = HttpLite.request(url)
        if (resp.status != 200) return emptyList()
        val daily = JSONObject(resp.body).optJSONObject("daily") ?: return emptyList()
        val times = daily.optJSONArray("time") ?: return emptyList()
        val maxArr = daily.optJSONArray("temperature_2m_max")
        val minArr = daily.optJSONArray("temperature_2m_min")
        val humArr = daily.optJSONArray("relative_humidity_2m_mean")

        return (0 until times.length()).map { i ->
            val hi = maxArr?.takeIf { i < it.length() && !it.isNull(i) }?.optDouble(i)
            val lo = minArr?.takeIf { i < it.length() && !it.isNull(i) }?.optDouble(i)
            val hum = humArr?.takeIf { i < it.length() && !it.isNull(i) }?.optDouble(i)
            val delta = if (hi != null && lo != null) round((hi - lo) * 10.0) / 10.0 else null
            DailyWeatherBaseline(
                id = UUIDv7.generate(nowMs + i),
                cityKey = city.key,
                dateKey = times.getString(i),
                tempMinC = lo,
                tempMaxC = hi,
                tempDeltaC = delta,
                humidityMeanPct = hum,
                pm25Mean = null,
                updatedAt = nowMs,
                deviceId = deviceId,
            )
        }
    }
}

object AiClient {
    private val localHostPattern = Regex(
        "^https?://(localhost|127\\.0\\.0\\.1|\\[::1]|10\\.\\d+\\.\\d+\\.\\d+|192\\.168\\.\\d+\\.\\d+|172\\.(1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+|[^/]+\\.local)(:\\d+)?(/|$)",
        RegexOption.IGNORE_CASE,
    )

    private fun isLocal(url: String): Boolean = localHostPattern.containsMatchIn(url.trim())

    private fun postRaw(config: AiClientConfig, body: JSONObject): JSONObject {
        val base = config.baseUrl.trim().trimEnd('/')
        val model = config.model.trim()
        val key = config.apiKey.trim()
        val timeoutSec = config.timeoutSec.coerceIn(10, 600)
        require(base.isNotEmpty()) { "请先填写模型接口地址" }
        require(model.isNotEmpty()) { "请先填写模型名称" }
        require(key.isNotEmpty() || isLocal(base)) { "请先在设置中填写 API 密钥" }

        val endpoint = if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
        val resp = try {
            HttpLite.request(
                urlStr = endpoint,
                method = "POST",
                headers = mapOf(
                    "Content-Type" to "application/json",
                    "Authorization" to "Bearer ${key.ifEmpty { "local-ollama" }}",
                ),
                body = body.toString(),
                readTimeoutMs = timeoutSec * 1000,
            )
        } catch (e: java.net.SocketTimeoutException) {
            throw IllegalStateException("请求超时（超过 $timeoutSec 秒），可在 AI 设置中调大超时时长", e)
        }
        if (resp.status == 401 || resp.status == 403) throw IllegalStateException("API 密钥无效或无权限")
        if (resp.status !in 200..299) throw IllegalStateException("接口请求失败（状态码 ${resp.status}）")
        return JSONObject(resp.body)
    }

    fun testConnection(config: AiClientConfig) {
        val body = JSONObject().apply {
            put("model", config.model.trim())
            put("max_tokens", 4)
            put("temperature", 0)
            put("messages", JSONArray().put(JSONObject().put("role", "user").put("content", "ok")))
        }
        val root = postRaw(config, body)
        val msg = root.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("message")
        val hasReply = msg != null && (
            (msg.has("content") && !msg.isNull("content")) ||
                (msg.has("reasoning_content") && !msg.isNull("reasoning_content"))
            )
        if (!hasReply) throw IllegalStateException("连接已到达，但响应格式不兼容 OpenAI 协议")
    }

    fun generateInsight(config: AiClientConfig, digestJson: String): String {
        val sys = config.resolvedSystemPrompt()
        val body = JSONObject().apply {
            put("model", config.model.trim())
            put("temperature", 0.3)
            put("messages", JSONArray().apply {
                put(JSONObject().put("role", "system").put("content", sys))
                put(JSONObject().put("role", "user").put("content", "以下是本周期的脱敏统计摘要与备注样本 JSON，请据此生成规律总结：\n\n$digestJson"))
            })
        }
        val root = postRaw(config, body)
        val content = root.optJSONArray("choices")
            ?.optJSONObject(0)
            ?.optJSONObject("message")
            ?.optString("content")
            ?.trim()
        if (content.isNullOrEmpty()) throw IllegalStateException("模型未返回有效文本内容")
        return content
    }
}

object WebDavClient {
    private fun authHeaders(config: WebDavConfig): Map<String, String> {
        if (config.username.isEmpty() && config.password.isEmpty()) return emptyMap()
        val token = Base64.getEncoder().encodeToString("${config.username}:${config.password}".toByteArray(StandardCharsets.UTF_8))
        return mapOf("Authorization" to "Basic $token")
    }

    fun testConnection(config: WebDavConfig) {
        val url = config.endpointUrl.trim()
        require(url.startsWith("http")) { "请先填写有效的 WebDAV 同步地址" }
        val resp = HttpLite.request(url, method = "HEAD", headers = authHeaders(config))
        if (resp.status == 401 || resp.status == 403) throw IllegalStateException("账号或应用密码不正确")
        if (resp.status !in 200..299 && resp.status != 404 && resp.status != 405) {
            throw IllegalStateException("连接失败（状态码 ${resp.status}）")
        }
    }

    fun sync(
        config: WebDavConfig,
        exportEnvelope: (Long) -> SyncEnvelope,
        mergeEnvelope: (SyncEnvelope) -> MergeResult,
        maxRetries: Int = 2,
    ): SyncRunSummary {
        val url = config.endpointUrl.trim()
        require(url.startsWith("http")) { "请先填写有效的 WebDAV 同步地址" }
        val nowMs = System.currentTimeMillis()
        var retries = 0

        while (true) {
            val getResp = HttpLite.request(url, method = "GET", headers = authHeaders(config))
            if (getResp.status == 401 || getResp.status == 403) throw IllegalStateException("账号或应用密码不正确")

            var remoteEnv: SyncEnvelope? = null
            if (getResp.status == 200 && getResp.body.isNotBlank()) {
                val obj = JSONObject(getResp.body)
                remoteEnv = if (obj.optString("format") == CryptoEnvelope.FORMAT) {
                    CryptoEnvelope.decrypt(JsonCodec.decodeEncryptedPackage(getResp.body), config.passphrase)
                } else {
                    JsonCodec.decodeEnvelope(getResp.body)
                }
            } else if (getResp.status != 404 && getResp.status !in 200..299) {
                throw IllegalStateException("拉取远端数据失败（状态码 ${getResp.status}）")
            }

            val merged = remoteEnv?.let(mergeEnvelope) ?: MergeResult()
            val outgoing = exportEnvelope(nowMs)
            val pass = config.passphrase.trim()
            val payload = if (pass.isNotEmpty()) {
                JsonCodec.encodeEncryptedPackage(CryptoEnvelope.encrypt(outgoing, pass))
            } else {
                JsonCodec.encodeEnvelope(outgoing)
            }

            val putHeaders = authHeaders(config).toMutableMap()
            putHeaders["Content-Type"] = "application/json; charset=utf-8"
            if (!getResp.etag.isNullOrBlank()) putHeaders["If-Match"] = getResp.etag

            val putResp = HttpLite.request(url, method = "PUT", headers = putHeaders, body = payload)
            if (putResp.status == 412 && retries < maxRetries) {
                retries += 1
                continue
            }
            if (putResp.status !in 200..299) {
                throw IllegalStateException("上传同步数据失败（状态码 ${putResp.status}）")
            }
            return SyncRunSummary(hadRemoteData = remoteEnv != null, merged = merged, retries = retries, syncedAt = nowMs)
        }
    }
}
