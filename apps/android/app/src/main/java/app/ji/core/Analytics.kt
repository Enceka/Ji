package app.ji.core

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.round

data class MergedWeatherView(
    val locationLabel: String? = null,
    val weatherCode: String? = null,
    val weatherText: String? = null,
    val temperatureC: Double? = null,
    val humidityPct: Double? = null,
    val pressureHpa: Double? = null,
    val tempDelta24hC: Double? = null,
    val aqi: Int? = null,
    val pm25: Double? = null,
    val apparentTempC: Double? = null,
    val dewPointC: Double? = null,
    val pressureDelta24hHpa: Double? = null,
    val windSpeedKmh: Double? = null,
    val precipitationMm: Double? = null,
    val pm10: Double? = null,
    val dust: Double? = null,
    val ozone: Double? = null,
    val no2: Double? = null,
    val uvIndex: Double? = null,
    val allergyLevel: Int? = null,
    val allergyCategory: String? = null,
    val fluLevel: Int? = null,
    val fluCategory: String? = null,
    val sleepHours: Double? = null,
    val steps: Int? = null,
    val restingHr: Int? = null,
) {
    companion object {
        fun merge(contexts: List<ContextSnapshot>): MergedWeatherView? {
            if (contexts.isEmpty()) return null
            val ordered = contexts.sortedBy {
                when (it.providerKey) {
                    "qweather_live" -> 0
                    "device_health" -> 2
                    else -> 1
                }
            }
            var loc: String? = null
            var code: String? = null
            var text: String? = null
            var temp: Double? = null
            var hum: Double? = null
            var press: Double? = null
            var delta: Double? = null
            var aqi: Int? = null
            var pm25: Double? = null
            var apparent: Double? = null
            var dew: Double? = null
            var pressDelta: Double? = null
            var wind: Double? = null
            var precip: Double? = null
            var pm10: Double? = null
            var dust: Double? = null
            var ozone: Double? = null
            var no2: Double? = null
            var uv: Double? = null
            var allergyLevel: Int? = null
            var allergyCategory: String? = null
            var fluLevel: Int? = null
            var fluCategory: String? = null
            var sleepHours: Double? = null
            var steps: Int? = null
            var restingHr: Int? = null

            for (c in ordered) {
                if (loc == null) loc = c.locationLabel
                if (code == null && c.weatherCode != null) code = c.weatherCode
                if (temp == null) temp = c.temperatureC
                if (hum == null) hum = c.humidityPct
                if (press == null) press = c.pressureHpa
                if (delta == null) delta = c.tempDelta24hC
                if (aqi == null) aqi = c.aqi
                if (pm25 == null) pm25 = c.pm25

                c.rawPayloadJson?.let { raw ->
                    runCatching {
                        val obj = JSONObject(raw)
                        fun num(k: String): Double? = if (obj.has(k) && !obj.isNull(k)) obj.optDouble(k).takeIf { !it.isNaN() } else null
                        fun str(k: String): String? = obj.optString(k, "").trim().takeIf { it.isNotEmpty() }
                        if (text == null) text = str("weatherText")
                        if (apparent == null) apparent = num("apparentTempC")
                        if (dew == null) dew = num("dewPointC")
                        if (pressDelta == null) pressDelta = num("pressureDelta24hHpa")
                        if (wind == null) wind = num("windSpeedKmh")
                        if (precip == null) precip = num("precipitationMm")
                        if (pm10 == null) pm10 = num("pm10")
                        if (dust == null) dust = num("dust")
                        if (ozone == null) ozone = num("ozone")
                        if (no2 == null) no2 = num("no2")
                        if (uv == null) uv = num("uvIndex")
                        if (allergyLevel == null) allergyLevel = num("allergyLevel")?.let { round(it).toInt() }
                        if (allergyCategory == null) allergyCategory = str("allergyCategory")
                        if (fluLevel == null) fluLevel = num("fluLevel")?.let { round(it).toInt() }
                        if (fluCategory == null) fluCategory = str("fluCategory")
                        if (sleepHours == null) sleepHours = num("sleepHours")
                        if (steps == null) steps = num("steps")?.let { round(it).toInt() }
                        if (restingHr == null) restingHr = num("restingHr")?.let { round(it).toInt() }
                    }
                }
            }
            if (text == null && code != null) text = WeatherCodeMapper.describe(code)
            return MergedWeatherView(
                loc, code, text, temp, hum, press, delta, aqi, pm25,
                apparent, dew, pressDelta, wind, precip, pm10, dust, ozone, no2, uv,
                allergyLevel, allergyCategory, fluLevel, fluCategory,
                sleepHours, steps, restingHr,
            )
        }
    }
}

object WeatherCodeMapper {
    fun describe(code: String?): String? = when (code?.toIntOrNull()) {
        null -> null
        0 -> "晴"
        1, 2 -> "少云"
        3 -> "阴"
        45, 48 -> "雾"
        51, 53, 55, 56, 57 -> "毛毛雨"
        61, 63, 65, 66, 67, 80, 81, 82 -> "雨"
        71, 73, 75, 77, 85, 86 -> "雪"
        95, 96, 99 -> "雷阵雨"
        else -> "多云"
    }
}

data class MonthSummary(
    val year: Int,
    val month: Int,
    val totalCount: Int,
    val prevMonthCount: Int,
    val deltaFromPrev: Int,
    val avgSeverity: Double?,
    val longestClearStreakDays: Int,
    val dailyMaxSeverity: Map<Int, Int>,
)

data class PeriodBucket(val label: String, val count: Int, val share: Double)
data class MonthCountStat(val month: Int, val label: String, val count: Int)

data class QuarterSummary(
    val year: Int,
    val quarter: Int,
    val totalCount: Int,
    val deltaPct: Int?,
    val avgSeverity: Double?,
    val avgHumidityPct: Double?,
    val months: List<MonthCountStat>,
    val timeOfDayBuckets: List<PeriodBucket>,
    val peakTimeLabel: String?,
)

data class YearHeatmapCell(
    val dateKey: String,
    val label: String,
    val maxSeverity: Int,
    val count: Int,
)

data class YearSummary(
    val year: Int,
    val totalCount: Int,
    val activeDaysCount: Int,
    val longestClearStreakDays: Int,
    val peakMonth: Pair<Int, Int>?,
    val monthlyCounts: List<MonthCountStat>,
    val heatmapDays: List<YearHeatmapCell>,
)

data class EnvironmentFactorStat(
    val key: String,
    val label: String,
    val matchedCount: Int,
    val eligibleCount: Int,
    val share: Double,
    val highlight: Boolean,
)

data class RiskLiftStat(
    val key: String,
    val label: String,
    val exposedDays: Int,
    val exposedEventDays: Int,
    val exposedRate: Double,
    val controlDays: Int,
    val controlEventDays: Int,
    val controlRate: Double,
    val relativeRisk: Double?,
    val highlight: Boolean,
)

data class TagFrequencyStat(val tag: String, val count: Int, val share: Double)

data class LocalCorrelationReport(
    val sampleCount: Int,
    val weatherCoveredCount: Int,
    val baselineDaysCount: Int,
    val isSufficientSample: Boolean,
    val factors: List<EnvironmentFactorStat>,
    val riskLifts: List<RiskLiftStat>,
    val topTags: List<TagFrequencyStat>,
)

data class CrossTopicLink(
    val sourceTopicId: String,
    val sourceTopicName: String,
    val targetTopicId: String,
    val targetTopicName: String,
    val lagDays: Int,
    val lagLabel: String,
    val exposedDays: Int,
    val coOccurrenceDays: Int,
    val exposedRate: Double,
    val controlRate: Double,
    val relativeRisk: Double?,
    val highlight: Boolean,
)

object JiAnalytics {
    const val MIN_SAMPLE_FOR_INSIGHTS = 15
    const val MIN_BASELINE_DAYS_FOR_LIFT = 14

    private fun round1(v: Double): Double = round(v * 10.0) / 10.0
    private fun round2(v: Double): Double = round(v * 100.0) / 100.0
    private fun avg(vals: List<Double>): Double? = if (vals.isEmpty()) null else round1(vals.average())

    fun computeLongestClearStreak(recordedKeys: Set<String>, start: LocalDate, end: LocalDate): Int {
        var cursor = start
        var maxStreak = 0
        var cur = 0
        while (!cursor.isAfter(end)) {
            if (recordedKeys.contains(cursor.toString())) {
                cur = 0
            } else {
                cur += 1
                if (cur > maxStreak) maxStreak = cur
            }
            cursor = cursor.plusDays(1)
        }
        return maxStreak
    }

    fun buildMonthSummary(entries: List<EntryWithContext>, year: Int, month: Int, zone: ZoneId = ZoneId.systemDefault()): MonthSummary {
        val ym = YearMonth.of(year, month)
        val prevYm = ym.minusMonths(1)
        val startMs = ym.atDay(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val endMs = ym.plusMonths(1).atDay(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1
        val prevStartMs = prevYm.atDay(1).atStartOfDay(zone).toInstant().toEpochMilli()
        val prevEndMs = startMs - 1

        val current = entries.filter { it.entry.occurredAt in startMs..endMs }
        val prev = entries.filter { it.entry.occurredAt in prevStartMs..prevEndMs }

        val dailyMax = mutableMapOf<Int, Int>()
        val keys = mutableSetOf<String>()
        for (item in current) {
            val d = Instant.ofEpochMilli(item.entry.occurredAt).atZone(zone).toLocalDate()
            dailyMax[d.dayOfMonth] = maxOf(dailyMax[d.dayOfMonth] ?: 0, item.entry.severity)
            keys.add(d.toString())
        }
        val today = LocalDate.now(zone)
        val streakEnd = if (today.year == year && today.monthValue == month) today else ym.atEndOfMonth()

        return MonthSummary(
            year = year,
            month = month,
            totalCount = current.size,
            prevMonthCount = prev.size,
            deltaFromPrev = current.size - prev.size,
            avgSeverity = avg(current.map { it.entry.severity.toDouble() }),
            longestClearStreakDays = computeLongestClearStreak(keys, ym.atDay(1), streakEnd),
            dailyMaxSeverity = dailyMax,
        )
    }

    fun buildQuarterSummary(entries: List<EntryWithContext>, year: Int, quarter: Int, zone: ZoneId = ZoneId.systemDefault()): QuarterSummary {
        val startMonth = (quarter - 1) * 3 + 1
        val start = LocalDate.of(year, startMonth, 1)
        val startMs = start.atStartOfDay(zone).toInstant().toEpochMilli()
        val endMs = start.plusMonths(3).atStartOfDay(zone).toInstant().toEpochMilli() - 1
        val prevStartMs = start.minusMonths(3).atStartOfDay(zone).toInstant().toEpochMilli()
        val prevEndMs = startMs - 1

        val qEntries = entries.filter { it.entry.occurredAt in startMs..endMs }
        val prevEntries = entries.filter { it.entry.occurredAt in prevStartMs..prevEndMs }

        val months = (0..2).map { offset ->
            val m = startMonth + offset
            val ym = YearMonth.of(year, m)
            val ms1 = ym.atDay(1).atStartOfDay(zone).toInstant().toEpochMilli()
            val ms2 = ym.plusMonths(1).atDay(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1
            MonthCountStat(m, "${m} 月", qEntries.count { it.entry.occurredAt in ms1..ms2 })
        }

        val defs: List<Pair<String, (Int) -> Boolean>> = listOf(
            "晨起 06-10" to { it in 6..9 },
            "午间 10-16" to { it in 10..15 },
            "傍晚 16-22" to { it in 16..21 },
            "深夜 22-06" to { it >= 22 || it < 6 },
        )
        val total = qEntries.size
        val buckets = defs.map { (label, pred) ->
            val c = qEntries.count {
                pred(Instant.ofEpochMilli(it.entry.occurredAt).atZone(zone).hour)
            }
            PeriodBucket(label, c, if (total > 0) round2(c.toDouble() / total) else 0.0)
        }
        val peak = buckets.maxByOrNull { it.count }
        val humidities = qEntries.mapNotNull { MergedWeatherView.merge(it.contexts)?.humidityPct }
        val deltaPct = if (prevEntries.isEmpty()) null else round(((total - prevEntries.size).toDouble() / prevEntries.size) * 100.0).toInt()

        return QuarterSummary(
            year = year,
            quarter = quarter,
            totalCount = total,
            deltaPct = deltaPct,
            avgSeverity = avg(qEntries.map { it.entry.severity.toDouble() }),
            avgHumidityPct = avg(humidities),
            months = months,
            timeOfDayBuckets = buckets,
            peakTimeLabel = if ((peak?.count ?: 0) > 0) peak?.label?.substringBefore(" ") else null,
        )
    }

    fun buildYearSummary(entries: List<EntryWithContext>, year: Int, zone: ZoneId = ZoneId.systemDefault()): YearSummary {
        val start = LocalDate.of(year, 1, 1)
        val end = LocalDate.of(year, 12, 31)
        val startMs = start.atStartOfDay(zone).toInstant().toEpochMilli()
        val endMs = start.plusYears(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1

        val yearEntries = entries.filter { it.entry.occurredAt in startMs..endMs }
        val byDate = yearEntries.groupBy { DateKeyUtils.formatLocalDateKey(it.entry.occurredAt, zone) }
        val byMonth = Array(12) { 0 }
        for (item in yearEntries) {
            val m = Instant.ofEpochMilli(item.entry.occurredAt).atZone(zone).monthValue - 1
            byMonth[m] += 1
        }
        val monthly = byMonth.mapIndexed { idx, c -> MonthCountStat(idx + 1, "${idx + 1} 月", c) }
        val peak = monthly.maxByOrNull { it.count }?.takeIf { it.count > 0 }?.let { it.month to it.count }

        val cells = mutableListOf<YearHeatmapCell>()
        var cursor = start
        while (!cursor.isAfter(end)) {
            val k = cursor.toString()
            val list = byDate[k].orEmpty()
            cells.add(YearHeatmapCell(k, "${cursor.monthValue}月${cursor.dayOfMonth}日", list.maxOfOrNull { it.entry.severity } ?: 0, list.size))
            cursor = cursor.plusDays(1)
        }
        val today = LocalDate.now(zone)
        val streakEnd = if (today.year == year) today else end

        return YearSummary(
            year = year,
            totalCount = yearEntries.size,
            activeDaysCount = byDate.size,
            longestClearStreakDays = computeLongestClearStreak(byDate.keys, start, streakEnd),
            peakMonth = peak,
            monthlyCounts = monthly,
            heatmapDays = cells,
        )
    }

    /** Matches spec/conformance-vectors/analytics-lift.json. */
    fun analyzeLocalCorrelations(
        entries: List<EntryWithContext>,
        baselines: List<DailyWeatherBaseline> = emptyList(),
        zone: ZoneId = ZoneId.systemDefault(),
    ): LocalCorrelationReport {
        val enriched = entries.map { it to MergedWeatherView.merge(it.contexts) }
        val withHumidity = enriched.filter { it.second?.humidityPct != null }
        val withDelta = enriched.filter { it.second?.tempDelta24hC != null }
        val withPm25 = enriched.filter { it.second?.pm25 != null }
        val withTemp = enriched.filter { it.second?.temperatureC != null }
        val withPressureDelta = enriched.filter { it.second?.pressureDelta24hHpa != null }
        val withPm10 = enriched.filter { it.second?.pm10 != null }
        val withAllergy = enriched.filter { it.second?.allergyLevel != null }
        val withSleep = enriched.filter { it.second?.sleepHours != null }

        val weatherCovered = enriched.count { (_, c) ->
            c != null && (c.humidityPct != null || c.temperatureC != null || c.tempDelta24hC != null || c.pm25 != null)
        }

        fun makeFactor(
            key: String,
            label: String,
            pool: List<Pair<EntryWithContext, MergedWeatherView?>>,
            pred: (MergedWeatherView) -> Boolean,
        ): EnvironmentFactorStat {
            val matched = pool.count { (_, c) -> c != null && pred(c) }
            val share = if (pool.isNotEmpty()) round2(matched.toDouble() / pool.size) else 0.0
            return EnvironmentFactorStat(key, label, matched, pool.size, share, share >= 0.45 && matched >= 3)
        }

        val factors = mutableListOf(
            makeFactor("humidity_lt_35", "湿度 < 35%", withHumidity) { (it.humidityPct ?: 100.0) < 35.0 },
            makeFactor("temp_delta_gt_10", "温差 > 10°C", withDelta) { (it.tempDelta24hC ?: 0.0) > 10.0 },
            makeFactor("pm25_gt_75", "PM2.5 > 75", withPm25) { (it.pm25 ?: 0.0) > 75.0 },
            makeFactor("temp_lt_5", "气温 < 5°C", withTemp) { (it.temperatureC ?: 99.0) < 5.0 },
            makeFactor("humidity_gt_60", "湿度 > 60%", withHumidity) { (it.humidityPct ?: 0.0) > 60.0 },
        )
        if (withPressureDelta.isNotEmpty()) {
            factors.add(makeFactor("pressure_drop_5", "气压骤降 > 5hPa", withPressureDelta) { (it.pressureDelta24hHpa ?: 0.0) <= -5.0 })
        }
        if (withPm10.isNotEmpty()) {
            factors.add(makeFactor("pm10_gt_100", "PM10 > 100", withPm10) { (it.pm10 ?: 0.0) > 100.0 })
        }
        if (withAllergy.isNotEmpty()) {
            factors.add(makeFactor("allergy_high", "过敏易发 ≥ 3 级", withAllergy) { (it.allergyLevel ?: 0) >= 3 })
        }
        if (withSleep.isNotEmpty()) {
            factors.add(makeFactor("sleep_lt_6", "睡眠不足 < 6h", withSleep) { (it.sleepHours ?: 24.0) < 6.0 })
        }

        val tagCounts = mutableMapOf<String, Int>()
        for (item in entries) {
            for (tag in item.entry.tags) {
                tagCounts[tag] = (tagCounts[tag] ?: 0) + 1
            }
        }
        val topTags = tagCounts.entries.sortedByDescending { it.value }.take(6).map { (tag, count) ->
            TagFrequencyStat(tag, count, if (entries.isNotEmpty()) round2(count.toDouble() / entries.size) else 0.0)
        }

        return LocalCorrelationReport(
            sampleCount = entries.size,
            weatherCoveredCount = weatherCovered,
            baselineDaysCount = baselines.size,
            isSufficientSample = entries.size >= MIN_SAMPLE_FOR_INSIGHTS,
            factors = factors,
            riskLifts = computeRiskLifts(entries, baselines, zone),
            topTags = topTags,
        )
    }

    private fun computeRiskLifts(
        entries: List<EntryWithContext>,
        baselines: List<DailyWeatherBaseline>,
        zone: ZoneId,
    ): List<RiskLiftStat> {
        if (baselines.size < MIN_BASELINE_DAYS_FOR_LIFT || entries.isEmpty()) return emptyList()
        val eventDates = entries.map { DateKeyUtils.formatLocalDateKey(it.entry.occurredAt, zone) }.toSet()

        data class Def(
            val key: String,
            val label: String,
            val hasMetric: (DailyWeatherBaseline) -> Boolean,
            val isExposed: (DailyWeatherBaseline) -> Boolean,
        )

        val defs = listOf(
            Def("humidity_lt_35", "湿度 < 35%", { it.humidityMeanPct != null }, { (it.humidityMeanPct ?: 100.0) < 35.0 }),
            Def("temp_delta_gt_10", "日温差 > 10°C", { it.tempDeltaC != null }, { (it.tempDeltaC ?: 0.0) > 10.0 }),
            Def("pm25_gt_75", "PM2.5 > 75", { it.pm25Mean != null }, { (it.pm25Mean ?: 0.0) > 75.0 }),
            Def("temp_min_lt_5", "最低温 < 5°C", { it.tempMinC != null }, { (it.tempMinC ?: 99.0) < 5.0 }),
        )

        val lifts = mutableListOf<RiskLiftStat>()
        for (def in defs) {
            val eligible = baselines.filter(def.hasMetric)
            if (eligible.size < MIN_BASELINE_DAYS_FOR_LIFT) continue
            var exposedDays = 0
            var exposedEventDays = 0
            var controlDays = 0
            var controlEventDays = 0
            for (day in eligible) {
                val happened = eventDates.contains(day.dateKey)
                if (def.isExposed(day)) {
                    exposedDays += 1
                    if (happened) exposedEventDays += 1
                } else {
                    controlDays += 1
                    if (happened) controlEventDays += 1
                }
            }
            if (exposedDays < 3 || controlDays < 3) continue
            val exposedRate = exposedEventDays.toDouble() / exposedDays
            val controlRate = controlEventDays.toDouble() / controlDays
            val rr = if (controlRate > 0) round2(exposedRate / controlRate) else null
            lifts.add(RiskLiftStat(
                key = def.key,
                label = def.label,
                exposedDays = exposedDays,
                exposedEventDays = exposedEventDays,
                exposedRate = round2(exposedRate),
                controlDays = controlDays,
                controlEventDays = controlEventDays,
                controlRate = round2(controlRate),
                relativeRisk = rr,
                highlight = (rr ?: 0.0) >= 1.5 && exposedEventDays >= 3,
            ))
        }
        return lifts.sortedByDescending { it.relativeRisk ?: 0.0 }
    }

    fun analyzeCrossTopicLinks(
        targetTopicId: String,
        topics: List<EventTopic>,
        allEntries: List<EntryWithContext>,
        minExposedDays: Int = 3,
        minCoOccurrences: Int = 2,
        zone: ZoneId = ZoneId.systemDefault(),
    ): List<CrossTopicLink> {
        val targetTopic = topics.firstOrNull { it.id == targetTopicId } ?: return emptyList()
        val datesByTopic = mutableMapOf<String, MutableSet<String>>()
        var minDate: LocalDate? = null
        var maxDate: LocalDate? = null

        for (item in allEntries) {
            val ld = Instant.ofEpochMilli(item.entry.occurredAt).atZone(zone).toLocalDate()
            if (minDate == null || ld.isBefore(minDate)) minDate = ld
            if (maxDate == null || ld.isAfter(maxDate)) maxDate = ld
            datesByTopic.getOrPut(item.entry.topicId) { mutableSetOf() }.add(ld.toString())
        }
        val targetDates = datesByTopic[targetTopicId] ?: return emptyList()
        val first = minDate ?: return emptyList()
        val last = maxDate ?: return emptyList()
        if (targetDates.size < minCoOccurrences) return emptyList()
        val span = mutableListOf<String>()
        var cursor = first
        while (!cursor.isAfter(last)) {
            span.add(cursor.toString())
            cursor = cursor.plusDays(1)
        }
        if (span.size < 7) return emptyList()

        val bestBySource = mutableMapOf<String, CrossTopicLink>()
        for (source in topics) {
            if (source.id == targetTopicId || source.isArchived) continue
            val sourceDates = datesByTopic[source.id] ?: continue
            if (sourceDates.size < minExposedDays) continue

            for (lag in listOf(0, 1)) {
                val exposedSet = sourceDates.map { d ->
                    if (lag == 0) d else LocalDate.parse(d).plusDays(1).toString()
                }.toSet()

                var exposedDays = 0
                var coHits = 0
                var controlDays = 0
                var controlHits = 0
                for (dayKey in span) {
                    val hit = targetDates.contains(dayKey)
                    if (exposedSet.contains(dayKey)) {
                        exposedDays += 1
                        if (hit) coHits += 1
                    } else {
                        controlDays += 1
                        if (hit) controlHits += 1
                    }
                }
                if (exposedDays < minExposedDays || coHits < minCoOccurrences || controlDays < 3) continue
                val exposedRate = coHits.toDouble() / exposedDays
                val controlRate = controlHits.toDouble() / controlDays
                val rr = if (controlRate > 0) round2(exposedRate / controlRate) else null
                val link = CrossTopicLink(
                    sourceTopicId = source.id,
                    sourceTopicName = source.name,
                    targetTopicId = targetTopic.id,
                    targetTopicName = targetTopic.name,
                    lagDays = lag,
                    lagLabel = if (lag == 0) "同日" else "次日",
                    exposedDays = exposedDays,
                    coOccurrenceDays = coHits,
                    exposedRate = round2(exposedRate),
                    controlRate = round2(controlRate),
                    relativeRisk = rr,
                    highlight = (rr ?: 0.0) >= 1.5,
                )
                val existing = bestBySource[source.id]
                if (existing == null || (link.relativeRisk ?: link.exposedRate) > (existing.relativeRisk ?: existing.exposedRate)) {
                    bestBySource[source.id] = link
                }
            }
        }
        return bestBySource.values.sortedByDescending { it.relativeRisk ?: it.exposedRate }
    }

    fun buildDigestJson(
        topicName: String,
        periodType: String,
        periodKey: String,
        entries: List<EntryWithContext>,
        baselines: List<DailyWeatherBaseline>,
        crossLinks: List<CrossTopicLink>,
        includeNotes: Boolean = true,
        quantified: Boolean = true,
    ): String {
        val corr = analyzeLocalCorrelations(entries, baselines)
        val notedEntries = entries.filter { it.entry.note.trim().isNotEmpty() }
        val notedAsc = notedEntries.sortedBy { it.entry.occurredAt }
        val notedPool = if (!includeNotes) {
            emptyList()
        } else if (notedAsc.size <= 12) {
            notedAsc
        } else {
            val limit = 12
            (0 until limit).map { i ->
                val idx = round(i.toDouble() * (notedAsc.size - 1) / (limit - 1)).toInt()
                notedAsc[idx]
            }
        }
        val chosenIds = notedPool.map { it.entry.id }.toSet()
        val fallbackPool = if (notedPool.size >= 6) {
            emptyList()
        } else {
            entries
                .filter { it.entry.id !in chosenIds }
                .sortedWith(compareByDescending<EntryWithContext> { it.entry.severity }.thenByDescending { it.entry.occurredAt })
                .take(6 - notedPool.size)
        }

        val notableSamples = (notedPool + fallbackPool).map { item ->
            val w = MergedWeatherView.merge(item.contexts)
            val wParts = mutableListOf<String>()
            w?.temperatureC?.let { wParts.add("${round(it).toInt()}°C") }
            w?.humidityPct?.let { wParts.add("湿${round(it).toInt()}%") }
            w?.tempDelta24hC?.let { wParts.add("差${round(it).toInt()}°C") }
            w?.pm25?.let { wParts.add("PM${round(it).toInt()}") }
            w?.pressureDelta24hHpa?.takeIf { kotlin.math.abs(it) >= 4.0 }?.let {
                wParts.add("压${if (it > 0) "+" else ""}${round(it).toInt()}")
            }
            w?.allergyCategory?.let { wParts.add("过敏:$it") }
            w?.dust?.takeIf { it >= 50.0 }?.let { wParts.add("沙${round(it).toInt()}") }
            w?.sleepHours?.let { wParts.add(String.format(java.util.Locale.US, "睡%.1fh", it)) }
            w?.restingHr?.let { wParts.add("心率$it") }
            w?.steps?.let { wParts.add("步$it") }
            val rawNote = item.entry.note.trim()
            val clipped = if (rawNote.length > 48) rawNote.take(47) + "…" else rawNote

            JSONObject().apply {
                put("date", DateKeyUtils.formatLocalDateKey(item.entry.occurredAt))
                if (quantified) put("severity", item.entry.severity)
                put("tags", JSONArray(item.entry.tags.take(3)))
                put("note", if (includeNotes) clipped else "")
                if (wParts.isNotEmpty()) put("weather", wParts.joinToString(" "))
            }
        }

        return JSONObject().apply {
            put("topicName", topicName)
            put("periodType", periodType)
            put("periodKey", periodKey)
            put("quantified", quantified)
            put("recommendedMinSamples", MIN_SAMPLE_FOR_INSIGHTS)
            put("isSufficientSample", corr.isSufficientSample)
            put("includeNotes", includeNotes)
            put("sampleCount", corr.sampleCount)
            put("notedEntriesCount", notedEntries.size)
            put("weatherCoveredCount", corr.weatherCoveredCount)
            put("baselineDaysCount", corr.baselineDaysCount)
            put("riskLifts", JSONArray(corr.riskLifts.map {
                JSONObject().apply {
                    put("label", it.label)
                    put("exposedRate", it.exposedRate)
                    put("controlRate", it.controlRate)
                    put("relativeRisk", it.relativeRisk ?: JSONObject.NULL)
                }
            }))
            put("factors", JSONArray(corr.factors.map {
                JSONObject().apply {
                    put("label", it.label)
                    put("share", it.share)
                    put("matchedCount", it.matchedCount)
                }
            }))
            put("topTags", JSONArray(corr.topTags.map {
                JSONObject().apply {
                    put("tag", it.tag)
                    put("count", it.count)
                }
            }))
            put("crossTopicLinks", JSONArray(crossLinks.map {
                JSONObject().apply {
                    put("source", it.sourceTopicName)
                    put("lag", it.lagLabel)
                    put("coOccurrenceDays", it.coOccurrenceDays)
                    put("exposedDays", it.exposedDays)
                    put("relativeRisk", it.relativeRisk ?: JSONObject.NULL)
                }
            }))
            put("notableSamples", JSONArray(notableSamples))
        }.toString(2)
    }

    data class FactorChangeStat(
        val label: String,
        val currentShare: Double,
        val previousShare: Double,
        val diffPctPoints: Int,
    )

    data class PeriodComparisonSummary(
        val comparisonLabel: String,
        val currentPeriodKey: String,
        val previousPeriodKey: String,
        val currentCount: Int,
        val previousCount: Int,
        val entriesDiff: Int,
        val entriesPct: Int?,
        val currentAvgSeverity: Double?,
        val previousAvgSeverity: Double?,
        val avgSeverityDiff: Double?,
        val factorChanges: List<FactorChangeStat>,
    )

    fun buildComparisonDigest(
        topicName: String,
        periodType: String,
        comparisonLabel: String,
        currentPeriodKey: String,
        currentEntries: List<EntryWithContext>,
        previousPeriodKey: String,
        previousEntries: List<EntryWithContext>,
        baselines: List<DailyWeatherBaseline>,
        crossLinks: List<CrossTopicLink>,
        includeNotes: Boolean = true,
        quantified: Boolean = true,
    ): Pair<PeriodComparisonSummary, String> {
        val curJson = buildDigestJson(
            topicName, periodType, currentPeriodKey, currentEntries, baselines, crossLinks, includeNotes, quantified
        )
        val prevJson = buildDigestJson(
            topicName, periodType, previousPeriodKey, previousEntries, baselines, emptyList(), includeNotes, quantified
        )
        val curCorr = analyzeLocalCorrelations(currentEntries, baselines)
        val prevCorr = analyzeLocalCorrelations(previousEntries, baselines)

        val diff = currentEntries.size - previousEntries.size
        val pct = if (previousEntries.isEmpty()) null else round((diff.toDouble() / previousEntries.size) * 100.0).toInt()
        val curAvg = if (quantified) avg(currentEntries.map { it.entry.severity.toDouble() }) else null
        val prevAvg = if (quantified) avg(previousEntries.map { it.entry.severity.toDouble() }) else null
        val sevDiff = if (curAvg != null && prevAvg != null) round1(curAvg - prevAvg) else null

        val prevMap = prevCorr.factors.filter { it.eligibleCount > 0 }.associate { it.label to it.share }
        val factorChanges = curCorr.factors
            .filter { it.eligibleCount > 0 && prevMap.containsKey(it.label) }
            .map { f ->
                val pShare = prevMap[f.label] ?: 0.0
                FactorChangeStat(f.label, f.share, pShare, round((f.share - pShare) * 100.0).toInt())
            }
            .sortedByDescending { kotlin.math.abs(it.diffPctPoints) }
            .take(5)

        val summary = PeriodComparisonSummary(
            comparisonLabel = comparisonLabel,
            currentPeriodKey = currentPeriodKey,
            previousPeriodKey = previousPeriodKey,
            currentCount = currentEntries.size,
            previousCount = previousEntries.size,
            entriesDiff = diff,
            entriesPct = pct,
            currentAvgSeverity = curAvg,
            previousAvgSeverity = prevAvg,
            avgSeverityDiff = sevDiff,
            factorChanges = factorChanges,
        )

        val outJson = JSONObject().apply {
            put("mode", "period_comparison")
            put("topic", topicName)
            put("periodType", periodType)
            put("comparisonLabel", comparisonLabel)
            put("current", JSONObject(curJson))
            put("previous", JSONObject(prevJson))
            put("delta", JSONObject().apply {
                put("entriesDiff", diff)
                if (pct != null) put("entriesPct", pct)
                if (sevDiff != null) put("avgSeverityDiff", sevDiff)
            })
            put("factorChanges", JSONArray(factorChanges.map {
                JSONObject().apply {
                    put("factor", it.label)
                    put("currentShare", it.currentShare)
                    put("previousShare", it.previousShare)
                    put("diffPctPoints", it.diffPctPoints)
                }
            }))
        }.toString(2)

        return summary to outJson
    }

    fun exportEntriesToCsv(entries: List<EntryWithContext>, zone: ZoneId = ZoneId.systemDefault()): String {
        val df = DateTimeFormatter.ofPattern("yyyy-MM-dd")
        val tf = DateTimeFormatter.ofPattern("HH:mm")
        fun esc(s: String): String =
            if (s.contains(",") || s.contains("\"") || s.contains("\n")) "\"${s.replace("\"", "\"\"")}\"" else s
        val sb = StringBuilder("\uFEFF日期,时间,事件,程度,补记,标签,备注,地点,天气,气温C,湿度%,24h温差C,PM2.5,睡眠(h),步数,静息心率\n")
        for (item in entries) {
            val zdt = Instant.ofEpochMilli(item.entry.occurredAt).atZone(zone)
            val w = MergedWeatherView.merge(item.contexts)
            val cols = listOf(
                zdt.format(df),
                zdt.format(tf),
                item.topic?.name ?: "",
                item.entry.severity.toString(),
                if (item.entry.isBackfill) "是" else "否",
                item.entry.tags.joinToString("、"),
                item.entry.note,
                w?.locationLabel ?: "",
                w?.weatherText ?: "",
                w?.temperatureC?.toString() ?: "",
                w?.humidityPct?.let { round(it).toInt().toString() } ?: "",
                w?.tempDelta24hC?.toString() ?: "",
                w?.pm25?.let { round(it).toInt().toString() } ?: "",
                w?.sleepHours?.let { String.format(java.util.Locale.US, "%.1f", it) } ?: "",
                w?.steps?.toString() ?: "",
                w?.restingHr?.toString() ?: "",
            )
            sb.append(cols.joinToString(",", transform = ::esc)).append('\n')
        }
        return sb.toString()
    }
}
