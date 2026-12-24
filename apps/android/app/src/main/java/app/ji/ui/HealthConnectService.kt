package app.ji.ui

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import org.json.JSONObject
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlin.math.round

data class HealthSnapshotMetrics(
    val sleepHours: Double? = null,
    val steps: Int? = null,
    val restingHr: Int? = null,
) {
    val hasAnyMetric: Boolean
        get() = sleepHours != null || steps != null || restingHr != null

    fun summaryText(): String {
        val parts = mutableListOf<String>()
        sleepHours?.let { parts.add(String.format(Locale.US, "睡眠 %.1f 小时", it)) }
        steps?.let { parts.add("步数 $it") }
        restingHr?.let { parts.add("静息心率 $it 次/分") }
        return if (parts.isEmpty()) "今日暂无可读取的睡眠、步数或心率数据" else parts.joinToString(" · ")
    }

    fun toRawPayloadJson(): String? {
        if (!hasAnyMetric) return null
        return JSONObject().apply {
            put("endpoint", "device_health")
            sleepHours?.let { put("sleepHours", it) }
            steps?.let { put("steps", it) }
            restingHr?.let { put("restingHr", it) }
        }.toString()
    }
}

object HealthConnectService {
    private const val PROVIDER_PACKAGE = "com.google.android.apps.healthdata"

    val PERMISSIONS: Set<String> = setOf(
        HealthPermission.getReadPermission(SleepSessionRecord::class),
        HealthPermission.getReadPermission(StepsRecord::class),
        HealthPermission.getReadPermission(RestingHeartRateRecord::class),
    )

    fun availabilityStatus(context: Context): Int =
        runCatching { HealthConnectClient.getSdkStatus(context, PROVIDER_PACKAGE) }
            .getOrDefault(HealthConnectClient.SDK_UNAVAILABLE)

    fun isAvailable(context: Context): Boolean =
        availabilityStatus(context) == HealthConnectClient.SDK_AVAILABLE

    fun statusDescription(context: Context): String = when (availabilityStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> "系统健康连接已就绪"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED ->
            "当前手机需先安装或更新「健康连接（Health Connect）」服务"
        else -> "当前系统暂不支持健康连接（需要 Android 9 及以上并支持系统健康连接）"
    }

    suspend fun grantedPermissions(context: Context): Set<String> {
        if (!isAvailable(context)) return emptySet()
        return runCatching {
            HealthConnectClient.getOrCreate(context).permissionController.getGrantedPermissions()
        }.getOrDefault(emptySet())
    }

    suspend fun fetchMetrics(context: Context, occurredAtMs: Long): HealthSnapshotMetrics {
        if (!isAvailable(context)) return HealthSnapshotMetrics()
        val client = runCatching { HealthConnectClient.getOrCreate(context) }.getOrNull()
            ?: return HealthSnapshotMetrics()
        val granted = runCatching { client.permissionController.getGrantedPermissions() }
            .getOrDefault(emptySet())
        if (granted.none { it in PERMISSIONS }) return HealthSnapshotMetrics()

        val zone = ZoneId.systemDefault()
        val localDate = Instant.ofEpochMilli(occurredAtMs).atZone(zone).toLocalDate()
        val dayStart = localDate.atStartOfDay(zone).toInstant()
        val dayEnd = localDate.plusDays(1).atStartOfDay(zone).toInstant()
        // Sleep preceding the target day: 18:00 previous day through 14:00 target day
        val sleepStart = dayStart.minusSeconds(6 * 3600L)
        val sleepEnd = dayStart.plusSeconds(14 * 3600L)

        val sleepPerm = HealthPermission.getReadPermission(SleepSessionRecord::class)
        val stepsPerm = HealthPermission.getReadPermission(StepsRecord::class)
        val hrPerm = HealthPermission.getReadPermission(RestingHeartRateRecord::class)

        val sleepHours = if (sleepPerm in granted) {
            runCatching {
                val res = client.readRecords(
                    ReadRecordsRequest(
                        recordType = SleepSessionRecord::class,
                        timeRangeFilter = TimeRangeFilter.between(sleepStart, sleepEnd),
                    )
                )
                val nonAsleep = setOf(
                    SleepSessionRecord.STAGE_TYPE_AWAKE,
                    SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
                    SleepSessionRecord.STAGE_TYPE_OUT_OF_BED,
                )
                val intervals = mutableListOf<Pair<Instant, Instant>>()
                for (session in res.records) {
                    if (session.stages.isNotEmpty()) {
                        for (st in session.stages) {
                            if (st.stage !in nonAsleep) {
                                val lo = maxOf(st.startTime, sleepStart)
                                val hi = minOf(st.endTime, sleepEnd)
                                if (hi.isAfter(lo)) intervals.add(lo to hi)
                            }
                        }
                    } else {
                        val lo = maxOf(session.startTime, sleepStart)
                        val hi = minOf(session.endTime, sleepEnd)
                        if (hi.isAfter(lo)) intervals.add(lo to hi)
                    }
                }
                if (intervals.isEmpty()) {
                    null
                } else {
                    intervals.sortBy { it.first }
                    val merged = mutableListOf(intervals.first())
                    for (i in 1 until intervals.size) {
                        val cur = intervals[i]
                        val last = merged.last()
                        if (!cur.first.isAfter(last.second)) {
                            merged[merged.lastIndex] = last.first to maxOf(last.second, cur.second)
                        } else {
                            merged.add(cur)
                        }
                    }
                    val totalSec = merged.sumOf { Duration.between(it.first, it.second).seconds }
                    val hrs = round((totalSec / 3600.0) * 10.0) / 10.0
                    hrs.takeIf { it > 0.0 }
                }
            }.getOrNull()
        } else null

        val steps = if (stepsPerm in granted) {
            runCatching {
                val agg = client.aggregate(
                    AggregateRequest(
                        metrics = setOf(StepsRecord.COUNT_TOTAL),
                        timeRangeFilter = TimeRangeFilter.between(dayStart, dayEnd),
                    )
                )
                agg[StepsRecord.COUNT_TOTAL]?.toInt()?.takeIf { it > 0 }
            }.getOrNull()
        } else null

        val restingHr = if (hrPerm in granted) {
            runCatching {
                val res = client.readRecords(
                    ReadRecordsRequest(
                        recordType = RestingHeartRateRecord::class,
                        timeRangeFilter = TimeRangeFilter.between(dayStart, dayEnd),
                    )
                )
                res.records.maxByOrNull { it.time }?.beatsPerMinute?.toInt()?.takeIf { it > 0 }
            }.getOrNull()
        } else null

        return HealthSnapshotMetrics(sleepHours = sleepHours, steps = steps, restingHr = restingHr)
    }
}
