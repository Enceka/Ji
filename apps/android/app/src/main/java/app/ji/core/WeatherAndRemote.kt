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

data class QWeatherConfig(
    val apiHost: String = "",
    val apiKey: String = "",
) {
    val normalizedHost: String
        get() {
            val t = apiHost.trim().trimEnd('/')
            return when {
                t.isEmpty() -> ""
                t.startsWith("http://") || t.startsWith("https://") -> t
                else -> "https://$t"
            }
        }
    val isConfigured: Boolean get() = normalizedHost.isNotEmpty() && apiKey.trim().isNotEmpty()
}

data class AiClientConfig(
    val baseUrl: String = "https://api.deepseek.com/v1",
    val model: String = "deepseek-chat",
    val apiKey: String = "",
    val timeoutSec: Int = 120,
    val streamEnabled: Boolean = true,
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
    fun testQWeatherConnection(config: QWeatherConfig) {
        val host = config.normalizedHost
        val key = config.apiKey.trim()
        if (host.isEmpty()) throw IllegalStateException("请先填写和风天气接口域名（API Host）")
        if (key.isEmpty()) throw IllegalStateException("请先填写和风天气 API 密钥")
        val resp = HttpLite.request(
            "$host/weather/v1/current/39.90/116.41?lang=zh",
            headers = mapOf("X-QW-Api-Key" to key),
            readTimeoutMs = 15_000,
        )
        if (resp.status == 401 || resp.status == 403) {
            throw IllegalStateException("和风天气密钥无效或 API Host 未授权，请核对控制台配置")
        }
        if (resp.status !in 200..299) {
            throw IllegalStateException("和风天气连接失败（状态码 ${resp.status}）")
        }
        val ok = runCatching {
            val obj = JSONObject(resp.body)
            obj.optJSONObject("temperature")?.has("value") == true
        }.getOrDefault(false)
        if (!ok) {
            throw IllegalStateException("和风天气响应格式异常，请核对接口域名")
        }
    }

    private fun fetchQWeatherLive(
        entryId: String,
        city: PresetCity,
        config: QWeatherConfig,
        deviceId: String,
        nowMs: Long,
    ): ContextSnapshot? {
        if (!config.isConfigured) return null
        val host = config.normalizedHost
        val headers = mapOf("X-QW-Api-Key" to config.apiKey.trim())
        val latStr = String.format(java.util.Locale.US, "%.2f", city.latitude)
        val lonStr = String.format(java.util.Locale.US, "%.2f", city.longitude)

        fun getJson(path: String): JSONObject? = runCatching {
            val r = HttpLite.request("$host$path", headers = headers, readTimeoutMs = 12_000)
            if (r.status == 200) JSONObject(r.body) else null
        }.getOrNull()

        val wJson = getJson("/weather/v1/current/$latStr/$lonStr?lang=zh")
        val aJson = getJson("/airquality/v1/current/$latStr/$lonStr?lang=zh")
        val iJson = getJson("/v7/indices/1d?type=7,9&location=$lonStr,$latStr&lang=zh")

        var temp: Double? = null
        var hum: Double? = null
        var press: Double? = null
        var aqi: Int? = null
        var pm25: Double? = null
        val ext = JSONObject().put("endpoint", "qweather")

        wJson?.let { w ->
            w.optJSONObject("temperature")?.optDouble("value")?.takeIf { !it.isNaN() }?.let {
                temp = round(it * 10.0) / 10.0
            }
            w.optJSONObject("feelsLike")?.optDouble("value")?.takeIf { !it.isNaN() }?.let {
                ext.put("apparentTempC", round(it * 10.0) / 10.0)
            }
            if (w.has("humidity") && !w.isNull("humidity")) {
                val h = w.optDouble("humidity").takeIf { !it.isNaN() }
                if (h != null) hum = if (h <= 1.0) round(h * 100.0) else round(h)
            }
            w.optJSONObject("pressure")?.optDouble("value")?.takeIf { !it.isNaN() }?.let {
                press = round(it * 10.0) / 10.0
            }
            w.optJSONObject("dewPoint")?.optDouble("value")?.takeIf { !it.isNaN() }?.let {
                ext.put("dewPointC", round(it * 10.0) / 10.0)
            }
            w.optJSONObject("wind")?.optJSONObject("speed")?.let { spd ->
                val v = spd.optDouble("value").takeIf { !it.isNaN() }
                if (v != null) {
                    val kmh = if (spd.optString("unit") == "m/s") v * 3.6 else v
                    ext.put("windSpeedKmh", round(kmh * 10.0) / 10.0)
                }
            }
            w.optJSONObject("precipitation")?.optJSONObject("amount")?.optDouble("value")?.takeIf { !it.isNaN() }?.let {
                ext.put("precipitationMm", it)
            }
            if (w.has("uvIndex") && !w.isNull("uvIndex")) {
                w.optDouble("uvIndex").takeIf { !it.isNaN() }?.let { ext.put("uvIndex", it) }
            }
            w.optJSONObject("condition")?.optString("text", "")?.trim()?.takeIf { it.isNotEmpty() }?.let {
                ext.put("weatherText", it)
            }
        }

        aJson?.let { a ->
            val indexes = a.optJSONArray("indexes")
            if (indexes != null && indexes.length() > 0) {
                var picked = indexes.optJSONObject(0)
                for (i in 0 until indexes.length()) {
                    val item = indexes.optJSONObject(i)
                    if (item?.optString("code") == "cn-mee") {
                        picked = item
                        break
                    }
                }
                picked?.optDouble("aqi")?.takeIf { !it.isNaN() }?.let { aqi = round(it).toInt() }
            }
            val pollutants = a.optJSONArray("pollutants")
            if (pollutants != null) {
                for (i in 0 until pollutants.length()) {
                    val pol = pollutants.optJSONObject(i) ?: continue
                    val v = pol.optJSONObject("concentration")?.optDouble("value")?.takeIf { !it.isNaN() } ?: continue
                    val r = round(v * 10.0) / 10.0
                    when (pol.optString("code")) {
                        "pm2p5" -> pm25 = r
                        "pm10" -> ext.put("pm10", r)
                        "o3" -> ext.put("ozone", r)
                        "no2" -> ext.put("no2", r)
                    }
                }
            }
        }

        if (iJson?.optString("code") == "200") {
            iJson.optJSONArray("daily")?.let { daily ->
                for (i in 0 until daily.length()) {
                    val item = daily.optJSONObject(i) ?: continue
                    when (item.optString("type")) {
                        "7" -> {
                            item.optString("level").toIntOrNull()?.let { ext.put("allergyLevel", it) }
                            item.optString("category").trim().takeIf { it.isNotEmpty() }?.let { ext.put("allergyCategory", it) }
                        }
                        "9" -> {
                            item.optString("level").toIntOrNull()?.let { ext.put("fluLevel", it) }
                            item.optString("category").trim().takeIf { it.isNotEmpty() }?.let { ext.put("fluCategory", it) }
                        }
                    }
                }
            }
        }
        if (temp == null && hum == null && aqi == null && pm25 == null && !ext.has("allergyLevel")) {
            return null
        }
        return ContextSnapshot(
            id = UUIDv7.generate(nowMs),
            entryId = entryId,
            providerKey = "qweather_live",
            sourceMode = "live",
            capturedAt = nowMs,
            latitude = city.latitude,
            longitude = city.longitude,
            locationLabel = city.label,
            temperatureC = temp,
            humidityPct = hum,
            pressureHpa = press,
            aqi = aqi,
            pm25 = pm25,
            rawPayloadJson = ext.toString(),
            updatedAt = nowMs,
            deviceId = deviceId,
        )
    }

    fun fetchSnapshots(
        entryId: String,
        occurredAt: Long,
        city: PresetCity,
        deviceId: String,
        qweatherConfig: QWeatherConfig = QWeatherConfig(),
        nowMs: Long = System.currentTimeMillis(),
    ): List<ContextSnapshot> {
        val isHistorical = (nowMs - occurredAt) > 6L * 3600L * 1000L
        val mode = if (isHistorical) "historical" else "live"
        val dateKey = DateKeyUtils.formatLocalDateKey(occurredAt)
        val prevDateKey = DateKeyUtils.formatLocalDateKey(occurredAt - 86_400_000L)
        val out = mutableListOf<ContextSnapshot>()

        if (!isHistorical && qweatherConfig.isConfigured) {
            fetchQWeatherLive(entryId, city, qweatherConfig, deviceId, nowMs)?.let { out.add(it) }
        }

        fun lastDouble(arr: JSONArray?): Double? {
            if (arr == null || arr.length() == 0) return null
            val i = arr.length() - 1
            return if (!arr.isNull(i)) arr.optDouble(i).takeIf { !it.isNaN() } else null
        }

        runCatching {
            val url = if (!isHistorical) {
                "https://api.open-meteo.com/v1/forecast?latitude=${city.latitude}&longitude=${city.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,surface_pressure,precipitation,wind_speed_10m,weather_code&hourly=surface_pressure&daily=temperature_2m_max,temperature_2m_min,uv_index_max&timezone=auto&past_days=1&forecast_days=1"
            } else {
                "https://archive-api.open-meteo.com/v1/archive?latitude=${city.latitude}&longitude=${city.longitude}&start_date=$prevDateKey&end_date=$dateKey&daily=temperature_2m_max,temperature_2m_min,apparent_temperature_mean,relative_humidity_2m_mean,dew_point_2m_mean,surface_pressure_mean,precipitation_sum,wind_speed_10m_max,weather_code&timezone=auto"
            }
            val resp = HttpLite.request(url)
            if (resp.status == 200) {
                val root = JSONObject(resp.body)
                val cur = root.optJSONObject("current")
                val daily = root.optJSONObject("daily")
                var temp = cur?.optDouble("temperature_2m")?.takeIf { !it.isNaN() }
                var hum = cur?.optDouble("relative_humidity_2m")?.takeIf { !it.isNaN() }
                var press = cur?.optDouble("surface_pressure")?.takeIf { !it.isNaN() }
                var code = if (cur != null && cur.has("weather_code")) cur.optInt("weather_code").toString() else null
                var delta: Double? = null
                val ext = JSONObject().put("endpoint", if (isHistorical) "archive" else "forecast")

                if (cur != null) {
                    cur.optDouble("apparent_temperature").takeIf { !it.isNaN() }?.let { ext.put("apparentTempC", it) }
                    cur.optDouble("dew_point_2m").takeIf { !it.isNaN() }?.let { ext.put("dewPointC", it) }
                    cur.optDouble("precipitation").takeIf { !it.isNaN() }?.let { ext.put("precipitationMm", it) }
                    cur.optDouble("wind_speed_10m").takeIf { !it.isNaN() }?.let { ext.put("windSpeedKmh", it) }
                    val pNow = press
                    val pHourly = root.optJSONObject("hourly")?.optJSONArray("surface_pressure")
                    val pPrev = if (pHourly != null && pHourly.length() > 0 && !pHourly.isNull(0)) pHourly.optDouble(0).takeIf { !it.isNaN() } else null
                    if (pNow != null && pPrev != null) {
                        ext.put("pressureDelta24hHpa", round((pNow - pPrev) * 10.0) / 10.0)
                    }
                }

                val hi = lastDouble(daily?.optJSONArray("temperature_2m_max"))
                val lo = lastDouble(daily?.optJSONArray("temperature_2m_min"))
                if (hi != null && lo != null) {
                    delta = round((hi - lo) * 10.0) / 10.0
                    if (temp == null) temp = round(((hi + lo) / 2.0) * 10.0) / 10.0
                }
                if (hum == null) hum = lastDouble(daily?.optJSONArray("relative_humidity_2m_mean"))
                if (code == null) {
                    val wcArr = daily?.optJSONArray("weather_code")
                    if (wcArr != null && wcArr.length() > 0 && !wcArr.isNull(wcArr.length() - 1)) {
                        code = wcArr.optInt(wcArr.length() - 1).toString()
                    }
                }
                lastDouble(daily?.optJSONArray("uv_index_max"))?.let { ext.put("uvIndex", it) }
                if (isHistorical) {
                    val pArr = daily?.optJSONArray("surface_pressure_mean")
                    if (pArr != null && pArr.length() > 0) {
                        val pLast = lastDouble(pArr)
                        if (pLast != null) {
                            press = pLast
                            if (pArr.length() >= 2 && !pArr.isNull(pArr.length() - 2)) {
                                val pPrev = pArr.optDouble(pArr.length() - 2).takeIf { !it.isNaN() }
                                if (pPrev != null) ext.put("pressureDelta24hHpa", round((pLast - pPrev) * 10.0) / 10.0)
                            }
                        }
                    }
                    lastDouble(daily?.optJSONArray("apparent_temperature_mean"))?.let { ext.put("apparentTempC", it) }
                    lastDouble(daily?.optJSONArray("dew_point_2m_mean"))?.let { ext.put("dewPointC", it) }
                    lastDouble(daily?.optJSONArray("precipitation_sum"))?.let { ext.put("precipitationMm", it) }
                    lastDouble(daily?.optJSONArray("wind_speed_10m_max"))?.let { ext.put("windSpeedKmh", it) }
                }

                out.add(ContextSnapshot(
                    id = UUIDv7.generate(nowMs + 1),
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
                    rawPayloadJson = ext.toString(),
                    updatedAt = nowMs,
                    deviceId = deviceId,
                ))
            }
        }

        runCatching {
            val vars = "pm2_5,pm10,dust,ozone,nitrogen_dioxide,uv_index,us_aqi"
            val url = if (!isHistorical) {
                "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${city.latitude}&longitude=${city.longitude}&current=$vars&timezone=auto"
            } else {
                "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${city.latitude}&longitude=${city.longitude}&start_date=$dateKey&end_date=$dateKey&hourly=$vars&timezone=auto"
            }
            val resp = HttpLite.request(url)
            if (resp.status == 200) {
                val root = JSONObject(resp.body)
                var pm25: Double? = null
                var aqi: Int? = null
                val ext = JSONObject().put("endpoint", "air-quality")
                fun avgArr(hourly: JSONObject?, key: String): Double? {
                    val arr = hourly?.optJSONArray(key) ?: return null
                    val vals = (0 until arr.length()).mapNotNull { i ->
                        if (!arr.isNull(i)) arr.optDouble(i).takeIf { !it.isNaN() } else null
                    }
                    return if (vals.isNotEmpty()) round(vals.average() * 10.0) / 10.0 else null
                }
                val cur = root.optJSONObject("current")
                if (cur != null) {
                    pm25 = cur.optDouble("pm2_5").takeIf { !it.isNaN() }
                    aqi = cur.optDouble("us_aqi").takeIf { !it.isNaN() }?.let { round(it).toInt() }
                    cur.optDouble("pm10").takeIf { !it.isNaN() }?.let { ext.put("pm10", it) }
                    cur.optDouble("dust").takeIf { !it.isNaN() }?.let { ext.put("dust", it) }
                    cur.optDouble("ozone").takeIf { !it.isNaN() }?.let { ext.put("ozone", it) }
                    cur.optDouble("nitrogen_dioxide").takeIf { !it.isNaN() }?.let { ext.put("no2", it) }
                    cur.optDouble("uv_index").takeIf { !it.isNaN() }?.let { ext.put("uvIndex", it) }
                } else {
                    val hourly = root.optJSONObject("hourly")
                    pm25 = avgArr(hourly, "pm2_5")
                    aqi = avgArr(hourly, "us_aqi")?.let { round(it).toInt() }
                    avgArr(hourly, "pm10")?.let { ext.put("pm10", it) }
                    avgArr(hourly, "dust")?.let { ext.put("dust", it) }
                    avgArr(hourly, "ozone")?.let { ext.put("ozone", it) }
                    avgArr(hourly, "nitrogen_dioxide")?.let { ext.put("no2", it) }
                    avgArr(hourly, "uv_index")?.let { ext.put("uvIndex", it) }
                }
                if (pm25 != null || aqi != null || ext.has("pm10") || ext.has("dust")) {
                    out.add(ContextSnapshot(
                        id = UUIDv7.generate(nowMs + 2),
                        entryId = entryId,
                        providerKey = "open_meteo_aqi",
                        sourceMode = mode,
                        capturedAt = nowMs,
                        latitude = city.latitude,
                        longitude = city.longitude,
                        locationLabel = city.label,
                        aqi = aqi,
                        pm25 = pm25,
                        rawPayloadJson = ext.toString(),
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
        if (resp.status == 429) throw IllegalStateException("接口请求过于频繁或额度不足，请稍后再试")
        if (resp.status !in 200..299) {
            val detail = runCatching {
                JSONObject(resp.body).optJSONObject("error")?.optString("message")
            }.getOrNull()?.takeIf { it.isNotBlank() }?.let { "：$it" } ?: ""
            throw IllegalStateException("接口请求失败（状态码 ${resp.status}）$detail")
        }
        return JSONObject(resp.body)
    }

    fun testConnection(config: AiClientConfig) {
        val body = JSONObject().apply {
            put("model", config.model.trim())
            put("max_tokens", 16)
            put("temperature", 0)
            put("stream", false)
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

    fun generateInsight(config: AiClientConfig, digestJson: String, userPromptOverride: String? = null): String {
        val sys = config.resolvedSystemPrompt()
        val userPrompt = userPromptOverride
            ?: "以下是本周期的脱敏统计摘要与备注样本 JSON，请据此生成规律总结：\n\n$digestJson"
        val body = JSONObject().apply {
            put("model", config.model.trim())
            put("temperature", 0.3)
            put("stream", false)
            put("messages", JSONArray().apply {
                put(JSONObject().put("role", "system").put("content", sys))
                put(JSONObject().put("role", "user").put("content", userPrompt))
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

    fun generateInsightStream(
        config: AiClientConfig,
        digestJson: String,
        userPromptOverride: String? = null,
        onProgress: (partialText: String, isThinking: Boolean) -> Unit,
    ): String {
        if (!config.streamEnabled) {
            val text = generateInsight(config, digestJson, userPromptOverride)
            onProgress(text, false)
            return text
        }
        val base = config.baseUrl.trim().trimEnd('/')
        val model = config.model.trim()
        val key = config.apiKey.trim()
        val timeoutSec = config.timeoutSec.coerceIn(10, 600)
        require(base.isNotEmpty()) { "请先填写模型接口地址" }
        require(model.isNotEmpty()) { "请先填写模型名称" }
        require(key.isNotEmpty() || isLocal(base)) { "请先在设置中填写 API 密钥" }

        val endpoint = if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
        val sys = config.resolvedSystemPrompt()
        val userPrompt = userPromptOverride
            ?: "以下是本周期的脱敏统计摘要与备注样本 JSON，请据此生成规律总结：\n\n$digestJson"
        val body = JSONObject().apply {
            put("model", model)
            put("temperature", 0.3)
            put("stream", true)
            put("messages", JSONArray().apply {
                put(JSONObject().put("role", "system").put("content", sys))
                put(JSONObject().put("role", "user").put("content", userPrompt))
            })
        }

        val conn = (java.net.URL(endpoint).openConnection() as java.net.HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = timeoutSec * 1000
            doInput = true
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "text/event-stream, application/json")
            setRequestProperty("Authorization", "Bearer ${key.ifEmpty { "local-ollama" }}")
        }

        try {
            conn.outputStream.use { it.write(body.toString().toByteArray(StandardCharsets.UTF_8)) }
            val status = conn.responseCode
            if (status == 401 || status == 403) throw IllegalStateException("API 密钥无效或无权限")
            if (status == 429) throw IllegalStateException("接口请求过于频繁或额度不足，请稍后再试")
            if (status !in 200..299) throw IllegalStateException("接口请求失败（状态码 $status）")

            val contentType = (conn.contentType ?: "").lowercase()
            if (contentType.contains("application/json")) {
                val raw = conn.inputStream.bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
                val root = JSONObject(raw)
                val text = root.optJSONArray("choices")
                    ?.optJSONObject(0)
                    ?.optJSONObject("message")
                    ?.optString("content")
                    ?.trim()
                if (text.isNullOrEmpty()) throw IllegalStateException("模型未返回有效文本内容")
                onProgress(text, false)
                return text
            }

            val acc = StringBuilder()
            var notifiedThinking = false
            conn.inputStream.bufferedReader(StandardCharsets.UTF_8).use { reader ->
                while (true) {
                    val rawLine = reader.readLine() ?: break
                    val line = rawLine.trim()
                    if (!line.startsWith("data:")) continue
                    val dataStr = line.removePrefix("data:").trim()
                    if (dataStr.isEmpty() || dataStr == "[DONE]") continue
                    runCatching {
                        val obj = JSONObject(dataStr)
                        val first = obj.optJSONArray("choices")?.optJSONObject(0) ?: return@runCatching
                        val delta = first.optJSONObject("delta")
                        val msg = first.optJSONObject("message")
                        val thinking = delta?.optString("reasoning_content", "") ?: ""
                        if (thinking.isNotEmpty() && acc.isEmpty() && !notifiedThinking) {
                            notifiedThinking = true
                            onProgress("", true)
                        }
                        val piece = delta?.takeIf { it.has("content") && !it.isNull("content") }?.optString("content", "")
                            ?.takeIf { it.isNotEmpty() }
                            ?: msg?.takeIf { it.has("content") && !it.isNull("content") }?.optString("content", "")
                            ?: ""
                        if (piece.isNotEmpty()) {
                            acc.append(piece)
                            onProgress(acc.toString(), false)
                        }
                    }
                }
            }
            val finalText = acc.toString().trim()
            if (finalText.isEmpty()) throw IllegalStateException("模型未返回有效文本内容")
            return finalText
        } catch (e: java.net.SocketTimeoutException) {
            throw IllegalStateException("请求超时（超过 $timeoutSec 秒），可在 AI 设置中调大超时时长", e)
        } finally {
            conn.disconnect()
        }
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
