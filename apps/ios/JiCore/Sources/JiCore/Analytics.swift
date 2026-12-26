import Foundation

public struct MergedWeatherView: Equatable, Sendable {
    public var locationLabel: String?
    public var weatherCode: String?
    public var weatherText: String?
    public var temperatureC: Double?
    public var humidityPct: Double?
    public var pressureHpa: Double?
    public var tempDelta24hC: Double?
    public var aqi: Int?
    public var pm25: Double?
    public var apparentTempC: Double?
    public var dewPointC: Double?
    public var pressureDelta24hHpa: Double?
    public var windSpeedKmh: Double?
    public var precipitationMm: Double?
    public var pm10: Double?
    public var dust: Double?
    public var ozone: Double?
    public var no2: Double?
    public var uvIndex: Double?
    public var allergyLevel: Int?
    public var allergyCategory: String?
    public var fluLevel: Int?
    public var fluCategory: String?
    public var sleepHours: Double?
    public var steps: Int?
    public var restingHr: Int?

    public static func merge(_ contexts: [ContextSnapshot]) -> MergedWeatherView? {
        guard !contexts.isEmpty else { return nil }
        func rank(_ key: String) -> Int {
            switch key {
            case "qweather_live": return 0
            case "device_health": return 2
            default: return 1
            }
        }
        let ordered = contexts.sorted { rank($0.providerKey) < rank($1.providerKey) }
        var out = MergedWeatherView()
        for ctx in ordered {
            if out.locationLabel == nil { out.locationLabel = ctx.locationLabel }
            if out.weatherCode == nil { out.weatherCode = ctx.weatherCode }
            if out.temperatureC == nil { out.temperatureC = ctx.temperatureC }
            if out.humidityPct == nil { out.humidityPct = ctx.humidityPct }
            if out.pressureHpa == nil { out.pressureHpa = ctx.pressureHpa }
            if out.tempDelta24hC == nil { out.tempDelta24hC = ctx.tempDelta24hC }
            if out.aqi == nil { out.aqi = ctx.aqi }
            if out.pm25 == nil { out.pm25 = ctx.pm25 }

            if let raw = ctx.rawPayloadJson,
               let data = raw.data(using: .utf8),
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                func num(_ k: String) -> Double? {
                    if let d = obj[k] as? Double { return d }
                    if let i = obj[k] as? Int { return Double(i) }
                    return nil
                }
                if out.weatherText == nil, let wt = obj["weatherText"] as? String, !wt.isEmpty { out.weatherText = wt }
                if out.apparentTempC == nil { out.apparentTempC = num("apparentTempC") }
                if out.dewPointC == nil { out.dewPointC = num("dewPointC") }
                if out.pressureDelta24hHpa == nil { out.pressureDelta24hHpa = num("pressureDelta24hHpa") }
                if out.windSpeedKmh == nil { out.windSpeedKmh = num("windSpeedKmh") }
                if out.precipitationMm == nil { out.precipitationMm = num("precipitationMm") }
                if out.pm10 == nil { out.pm10 = num("pm10") }
                if out.dust == nil { out.dust = num("dust") }
                if out.ozone == nil { out.ozone = num("ozone") }
                if out.no2 == nil { out.no2 = num("no2") }
                if out.uvIndex == nil { out.uvIndex = num("uvIndex") }
                if out.allergyLevel == nil, let v = num("allergyLevel") { out.allergyLevel = Int(v.rounded()) }
                if out.allergyCategory == nil, let s = obj["allergyCategory"] as? String, !s.isEmpty { out.allergyCategory = s }
                if out.fluLevel == nil, let v = num("fluLevel") { out.fluLevel = Int(v.rounded()) }
                if out.fluCategory == nil, let s = obj["fluCategory"] as? String, !s.isEmpty { out.fluCategory = s }
                if out.sleepHours == nil { out.sleepHours = num("sleepHours") }
                if out.steps == nil, let v = num("steps") { out.steps = Int(v.rounded()) }
                if out.restingHr == nil, let v = num("restingHr") { out.restingHr = Int(v.rounded()) }
            }
        }
        if out.weatherText == nil, let code = out.weatherCode {
            out.weatherText = WeatherCodeMapper.describe(code)
        }
        return out
    }
}

public enum WeatherCodeMapper {
    public static func describe(_ code: String?) -> String? {
        guard let code, let n = Int(code) else { return nil }
        switch n {
        case 0: return "晴"
        case 1, 2: return "少云"
        case 3: return "阴"
        case 45, 48: return "雾"
        case 51, 53, 55, 56, 57: return "毛毛雨"
        case 61, 63, 65, 66, 67, 80, 81, 82: return "雨"
        case 71, 73, 75, 77, 85, 86: return "雪"
        case 95, 96, 99: return "雷阵雨"
        default: return "多云"
        }
    }
}

public struct MonthSummary: Equatable, Sendable {
    public var year: Int
    public var month: Int // 1..12
    public var totalCount: Int
    public var prevMonthCount: Int
    public var deltaFromPrev: Int
    public var avgSeverity: Double?
    public var longestClearStreakDays: Int
    public var dailyMaxSeverity: [Int: Int]
    public var dailyCounts: [Int: Int]
}

public struct PeriodBucket: Equatable, Identifiable, Sendable {
    public var id: String { label }
    public var label: String
    public var count: Int
    public var share: Double
}

public struct QuarterMonthStat: Equatable, Identifiable, Sendable {
    public var id: Int { month }
    public var month: Int
    public var label: String
    public var count: Int
    public var avgSeverity: Double?
}

public struct QuarterSummary: Equatable, Sendable {
    public var year: Int
    public var quarter: Int // 1..4
    public var totalCount: Int
    public var prevQuarterCount: Int
    public var deltaPct: Int?
    public var avgSeverity: Double?
    public var avgHumidityPct: Double?
    public var months: [QuarterMonthStat]
    public var timeOfDayBuckets: [PeriodBucket]
    public var peakTimeLabel: String?
}

public struct YearHeatmapCell: Equatable, Identifiable, Sendable {
    public var id: String { dateKey }
    public var dateKey: String
    public var label: String
    public var maxSeverity: Int
    public var count: Int
    public var humidityPct: Double?
    public var temperatureC: Double?
}

public struct YearSummary: Equatable, Sendable {
    public var year: Int
    public var totalCount: Int
    public var activeDaysCount: Int
    public var avgSeverity: Double?
    public var longestClearStreakDays: Int
    public var peakMonth: (month: Int, count: Int)?
    public var monthlyCounts: [QuarterMonthStat]
    public var heatmapDays: [YearHeatmapCell]

    public static func == (lhs: YearSummary, rhs: YearSummary) -> Bool {
        lhs.year == rhs.year
            && lhs.totalCount == rhs.totalCount
            && lhs.activeDaysCount == rhs.activeDaysCount
            && lhs.avgSeverity == rhs.avgSeverity
            && lhs.longestClearStreakDays == rhs.longestClearStreakDays
            && lhs.peakMonth?.month == rhs.peakMonth?.month
            && lhs.peakMonth?.count == rhs.peakMonth?.count
            && lhs.monthlyCounts == rhs.monthlyCounts
            && lhs.heatmapDays == rhs.heatmapDays
    }
}

public struct EnvironmentFactorStat: Equatable, Identifiable, Sendable {
    public var id: String { key }
    public var key: String
    public var label: String
    public var matchedCount: Int
    public var eligibleCount: Int
    public var share: Double
    public var avgSeverity: Double?
    public var highlight: Bool
}

public struct RiskLiftStat: Equatable, Identifiable, Sendable {
    public var id: String { key }
    public var key: String
    public var label: String
    public var exposedDays: Int
    public var exposedEventDays: Int
    public var exposedRate: Double
    public var controlDays: Int
    public var controlEventDays: Int
    public var controlRate: Double
    public var relativeRisk: Double?
    public var highlight: Bool
}

public struct TagFrequencyStat: Equatable, Identifiable, Sendable {
    public var id: String { tag }
    public var tag: String
    public var count: Int
    public var share: Double
}

public struct LocalCorrelationReport: Equatable, Sendable {
    public var sampleCount: Int
    public var weatherCoveredCount: Int
    public var baselineDaysCount: Int
    public var isSufficientSample: Bool
    public var factors: [EnvironmentFactorStat]
    public var riskLifts: [RiskLiftStat]
    public var topTags: [TagFrequencyStat]
}

public struct CrossTopicLink: Equatable, Identifiable, Sendable {
    public var id: String { "\(sourceTopicId)-\(lagDays)" }
    public var sourceTopicId: String
    public var sourceTopicName: String
    public var targetTopicId: String
    public var targetTopicName: String
    public var lagDays: Int
    public var lagLabel: String
    public var exposedDays: Int
    public var coOccurrenceDays: Int
    public var exposedRate: Double
    public var controlRate: Double
    public var relativeRisk: Double?
    public var highlight: Bool
}

public enum JiAnalytics {
    public static let minSampleForInsights = 15
    public static let minBaselineDaysForLift = 14

    private static func round1(_ v: Double) -> Double {
        (v * 10.0).rounded() / 10.0
    }

    private static func round2(_ v: Double) -> Double {
        (v * 100.0).rounded() / 100.0
    }

    private static func average(_ vals: [Double]) -> Double? {
        guard !vals.isEmpty else { return nil }
        return round1(vals.reduce(0, +) / Double(vals.count))
    }

    public static func computeLongestClearStreak(
        recordedDateKeys: Set<String>,
        startDate: Date,
        endDate: Date,
        timeZone: TimeZone = .current
    ) -> Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        var cursor = cal.startOfDay(for: startDate)
        let end = cal.startOfDay(for: endDate)
        var maxStreak = 0
        var current = 0

        while cursor <= end {
            let ms = EpochMs((cursor.timeIntervalSince1970 * 1000.0).rounded())
            let key = DateKeyFormatter.formatLocalDateKey(ms: ms, timeZone: timeZone)
            if recordedDateKeys.contains(key) {
                current = 0
            } else {
                current += 1
                if current > maxStreak { maxStreak = current }
            }
            guard let next = cal.date(byAdding: .day, value: 1, to: cursor) else { break }
            cursor = next
        }
        return maxStreak
    }

    public static func buildMonthSummary(
        entries: [EntryWithContext],
        year: Int,
        month: Int,
        nowMs: EpochMs = DateKeyFormatter.nowMs(),
        timeZone: TimeZone = .current
    ) -> MonthSummary {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let monthStart = cal.date(from: DateComponents(year: year, month: month, day: 1))!
        let nextMonthStart = cal.date(byAdding: .month, value: 1, to: monthStart)!
        let monthEnd = nextMonthStart.addingTimeInterval(-0.001)
        let prevMonthStart = cal.date(byAdding: .month, value: -1, to: monthStart)!
        let prevMonthEnd = monthStart.addingTimeInterval(-0.001)

        let startMs = EpochMs((monthStart.timeIntervalSince1970 * 1000.0).rounded())
        let endMs = EpochMs((monthEnd.timeIntervalSince1970 * 1000.0).rounded())
        let prevStartMs = EpochMs((prevMonthStart.timeIntervalSince1970 * 1000.0).rounded())
        let prevEndMs = EpochMs((prevMonthEnd.timeIntervalSince1970 * 1000.0).rounded())

        let currentList = entries.filter { $0.entry.occurredAt >= startMs && $0.entry.occurredAt <= endMs }
        let prevList = entries.filter { $0.entry.occurredAt >= prevStartMs && $0.entry.occurredAt <= prevEndMs }

        var dailyMax: [Int: Int] = [:]
        var dailyCounts: [Int: Int] = [:]
        var recordedKeys = Set<String>()

        for item in currentList {
            let date = Date(timeIntervalSince1970: Double(item.entry.occurredAt) / 1000.0)
            let day = cal.component(.day, from: date)
            dailyCounts[day, default: 0] += 1
            dailyMax[day] = max(dailyMax[day, default: 0], item.entry.severity)
            recordedKeys.insert(DateKeyFormatter.formatLocalDateKey(ms: item.entry.occurredAt, timeZone: timeZone))
        }

        let nowDate = Date(timeIntervalSince1970: Double(nowMs) / 1000.0)
        let nowComps = cal.dateComponents([.year, .month], from: nowDate)
        let streakEnd = (nowComps.year == year && nowComps.month == month) ? nowDate : monthEnd

        return MonthSummary(
            year: year,
            month: month,
            totalCount: currentList.count,
            prevMonthCount: prevList.count,
            deltaFromPrev: currentList.count - prevList.count,
            avgSeverity: average(currentList.map { Double($0.entry.severity) }),
            longestClearStreakDays: computeLongestClearStreak(
                recordedDateKeys: recordedKeys,
                startDate: monthStart,
                endDate: streakEnd,
                timeZone: timeZone
            ),
            dailyMaxSeverity: dailyMax,
            dailyCounts: dailyCounts
        )
    }

    public static func buildQuarterSummary(
        entries: [EntryWithContext],
        year: Int,
        quarter: Int,
        timeZone: TimeZone = .current
    ) -> QuarterSummary {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let startMonth = (quarter - 1) * 3 + 1
        let qStart = cal.date(from: DateComponents(year: year, month: startMonth, day: 1))!
        let nextQStart = cal.date(byAdding: .month, value: 3, to: qStart)!
        let qEnd = nextQStart.addingTimeInterval(-0.001)
        let prevQStart = cal.date(byAdding: .month, value: -3, to: qStart)!
        let prevQEnd = qStart.addingTimeInterval(-0.001)

        let qStartMs = EpochMs((qStart.timeIntervalSince1970 * 1000.0).rounded())
        let qEndMs = EpochMs((qEnd.timeIntervalSince1970 * 1000.0).rounded())
        let prevStartMs = EpochMs((prevQStart.timeIntervalSince1970 * 1000.0).rounded())
        let prevEndMs = EpochMs((prevQEnd.timeIntervalSince1970 * 1000.0).rounded())

        let qEntries = entries.filter { $0.entry.occurredAt >= qStartMs && $0.entry.occurredAt <= qEndMs }
        let prevEntries = entries.filter { $0.entry.occurredAt >= prevStartMs && $0.entry.occurredAt <= prevEndMs }

        let months: [QuarterMonthStat] = (0..<3).map { offset in
            let m = startMonth + offset
            let mStart = cal.date(from: DateComponents(year: year, month: m, day: 1))!
            let mEnd = cal.date(byAdding: .month, value: 1, to: mStart)!.addingTimeInterval(-0.001)
            let sMs = EpochMs((mStart.timeIntervalSince1970 * 1000.0).rounded())
            let eMs = EpochMs((mEnd.timeIntervalSince1970 * 1000.0).rounded())
            let list = qEntries.filter { $0.entry.occurredAt >= sMs && $0.entry.occurredAt <= eMs }
            return QuarterMonthStat(
                month: m,
                label: "\(m) 月",
                count: list.count,
                avgSeverity: average(list.map { Double($0.entry.severity) })
            )
        }

        let bucketDefs: [(String, (Int) -> Bool)] = [
            ("晨起 06-10", { $0 >= 6 && $0 < 10 }),
            ("午间 10-16", { $0 >= 10 && $0 < 16 }),
            ("傍晚 16-22", { $0 >= 16 && $0 < 22 }),
            ("深夜 22-06", { $0 >= 22 || $0 < 6 }),
        ]

        let total = qEntries.count
        let buckets: [PeriodBucket] = bucketDefs.map { label, pred in
            let count = qEntries.filter {
                let hr = cal.component(.hour, from: Date(timeIntervalSince1970: Double($0.entry.occurredAt) / 1000.0))
                return pred(hr)
            }.count
            let share = total > 0 ? round2(Double(count) / Double(total)) : 0
            return PeriodBucket(label: label, count: count, share: share)
        }

        let peak = buckets.max(by: { $0.count < $1.count })
        let humidities = qEntries.compactMap { MergedWeatherView.merge($0.contexts)?.humidityPct }
        let deltaPct: Int? = prevEntries.isEmpty
            ? nil
            : Int(((Double(total - prevEntries.count) / Double(prevEntries.count)) * 100.0).rounded())

        return QuarterSummary(
            year: year,
            quarter: quarter,
            totalCount: total,
            prevQuarterCount: prevEntries.count,
            deltaPct: deltaPct,
            avgSeverity: average(qEntries.map { Double($0.entry.severity) }),
            avgHumidityPct: average(humidities),
            months: months,
            timeOfDayBuckets: buckets,
            peakTimeLabel: (peak?.count ?? 0) > 0 ? peak?.label.components(separatedBy: " ").first : nil
        )
    }

    public static func buildYearSummary(
        entries: [EntryWithContext],
        year: Int,
        nowMs: EpochMs = DateKeyFormatter.nowMs(),
        timeZone: TimeZone = .current
    ) -> YearSummary {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let yStart = cal.date(from: DateComponents(year: year, month: 1, day: 1))!
        let nextYStart = cal.date(from: DateComponents(year: year + 1, month: 1, day: 1))!
        let yEnd = nextYStart.addingTimeInterval(-0.001)

        let yStartMs = EpochMs((yStart.timeIntervalSince1970 * 1000.0).rounded())
        let yEndMs = EpochMs((yEnd.timeIntervalSince1970 * 1000.0).rounded())
        let yearEntries = entries.filter { $0.entry.occurredAt >= yStartMs && $0.entry.occurredAt <= yEndMs }

        var byDate: [String: [EntryWithContext]] = [:]
        var byMonth = Array(repeating: [EntryWithContext](), count: 12)

        for item in yearEntries {
            let key = DateKeyFormatter.formatLocalDateKey(ms: item.entry.occurredAt, timeZone: timeZone)
            byDate[key, default: []].append(item)
            let mIdx = cal.component(.month, from: Date(timeIntervalSince1970: Double(item.entry.occurredAt) / 1000.0)) - 1
            if mIdx >= 0 && mIdx < 12 {
                byMonth[mIdx].append(item)
            }
        }

        let monthlyCounts = byMonth.enumerated().map { idx, list in
            QuarterMonthStat(
                month: idx + 1,
                label: "\(idx + 1) 月",
                count: list.count,
                avgSeverity: average(list.map { Double($0.entry.severity) })
            )
        }

        let peak = monthlyCounts.max(by: { $0.count < $1.count })
        let peakMonth: (Int, Int)? = (peak?.count ?? 0) > 0 ? (peak!.month, peak!.count) : nil

        var heatmapDays: [YearHeatmapCell] = []
        var cursor = yStart
        while cal.component(.year, from: cursor) == year {
            let ms = EpochMs((cursor.timeIntervalSince1970 * 1000.0).rounded())
            let key = DateKeyFormatter.formatLocalDateKey(ms: ms, timeZone: timeZone)
            let list = byDate[key] ?? []
            let maxSev = list.map(\.entry.severity).max() ?? 0
            let ctx = list.first.flatMap { MergedWeatherView.merge($0.contexts) }
            let m = cal.component(.month, from: cursor)
            let d = cal.component(.day, from: cursor)
            heatmapDays.append(YearHeatmapCell(
                dateKey: key,
                label: "\(m)月\(d)日",
                maxSeverity: maxSev,
                count: list.count,
                humidityPct: ctx?.humidityPct,
                temperatureC: ctx?.temperatureC
            ))
            guard let next = cal.date(byAdding: .day, value: 1, to: cursor) else { break }
            cursor = next
        }

        let nowDate = Date(timeIntervalSince1970: Double(nowMs) / 1000.0)
        let streakEnd = cal.component(.year, from: nowDate) == year ? nowDate : yEnd

        return YearSummary(
            year: year,
            totalCount: yearEntries.count,
            activeDaysCount: byDate.count,
            avgSeverity: average(yearEntries.map { Double($0.entry.severity) }),
            longestClearStreakDays: computeLongestClearStreak(
                recordedDateKeys: Set(byDate.keys),
                startDate: yStart,
                endDate: streakEnd,
                timeZone: timeZone
            ),
            peakMonth: peakMonth,
            monthlyCounts: monthlyCounts,
            heatmapDays: heatmapDays
        )
    }

    /// Control-group relative risk Lift +发作日环境占比 (matches spec/conformance-vectors/analytics-lift.json).
    public static func analyzeLocalCorrelations(
        entries: [EntryWithContext],
        baselines: [DailyWeatherBaseline] = [],
        timeZone: TimeZone = .current
    ) -> LocalCorrelationReport {
        let enriched = entries.map { ($0, MergedWeatherView.merge($0.contexts)) }

        let withHumidity = enriched.filter { $0.1?.humidityPct != nil }
        let withDelta = enriched.filter { $0.1?.tempDelta24hC != nil }
        let withPm25 = enriched.filter { $0.1?.pm25 != nil }
        let withTemp = enriched.filter { $0.1?.temperatureC != nil }
        let withPressureDelta = enriched.filter { $0.1?.pressureDelta24hHpa != nil }
        let withPm10 = enriched.filter { $0.1?.pm10 != nil }
        let withAllergy = enriched.filter { $0.1?.allergyLevel != nil }
        let withSleep = enriched.filter { $0.1?.sleepHours != nil }

        let weatherCovered = enriched.filter { row in
            guard let c = row.1 else { return false }
            return c.humidityPct != nil || c.temperatureC != nil || c.tempDelta24hC != nil || c.pm25 != nil
        }.count

        func makeFactor(
            key: String,
            label: String,
            pool: [(EntryWithContext, MergedWeatherView?)],
            predicate: (MergedWeatherView) -> Bool
        ) -> EnvironmentFactorStat {
            let matched = pool.filter { row in row.1.map(predicate) ?? false }
            let share = pool.isEmpty ? 0 : round2(Double(matched.count) / Double(pool.count))
            return EnvironmentFactorStat(
                key: key,
                label: label,
                matchedCount: matched.count,
                eligibleCount: pool.count,
                share: share,
                avgSeverity: average(matched.map { Double($0.0.entry.severity) }),
                highlight: share >= 0.45 && matched.count >= 3
            )
        }

        var factors = [
            makeFactor(key: "humidity_lt_35", label: "湿度 < 35%", pool: withHumidity) { ($0.humidityPct ?? 100) < 35 },
            makeFactor(key: "temp_delta_gt_10", label: "温差 > 10°C", pool: withDelta) { ($0.tempDelta24hC ?? 0) > 10 },
            makeFactor(key: "pm25_gt_75", label: "PM2.5 > 75", pool: withPm25) { ($0.pm25 ?? 0) > 75 },
            makeFactor(key: "temp_lt_5", label: "气温 < 5°C", pool: withTemp) { ($0.temperatureC ?? 99) < 5 },
            makeFactor(key: "humidity_gt_60", label: "湿度 > 60%", pool: withHumidity) { ($0.humidityPct ?? 0) > 60 },
        ]
        if !withPressureDelta.isEmpty {
            factors.append(makeFactor(key: "pressure_drop_5", label: "气压骤降 > 5hPa", pool: withPressureDelta) { ($0.pressureDelta24hHpa ?? 0) <= -5 })
        }
        if !withPm10.isEmpty {
            factors.append(makeFactor(key: "pm10_gt_100", label: "PM10 > 100", pool: withPm10) { ($0.pm10 ?? 0) > 100 })
        }
        if !withAllergy.isEmpty {
            factors.append(makeFactor(key: "allergy_high", label: "过敏易发 ≥ 3 级", pool: withAllergy) { ($0.allergyLevel ?? 0) >= 3 })
        }
        if !withSleep.isEmpty {
            factors.append(makeFactor(key: "sleep_lt_6", label: "睡眠不足 < 6h", pool: withSleep) { ($0.sleepHours ?? 24) < 6 })
        }

        var tagCounts: [String: Int] = [:]
        for item in entries {
            for tag in item.entry.tags {
                tagCounts[tag, default: 0] += 1
            }
        }
        let topTags = tagCounts
            .sorted { $0.value > $1.value }
            .prefix(6)
            .map { tag, count in
                TagFrequencyStat(
                    tag: tag,
                    count: count,
                    share: entries.isEmpty ? 0 : round2(Double(count) / Double(entries.count))
                )
            }

        let riskLifts = computeRiskLifts(entries: entries, baselines: baselines, timeZone: timeZone)

        return LocalCorrelationReport(
            sampleCount: entries.count,
            weatherCoveredCount: weatherCovered,
            baselineDaysCount: baselines.count,
            isSufficientSample: entries.count >= minSampleForInsights,
            factors: factors,
            riskLifts: riskLifts,
            topTags: topTags
        )
    }

    private static func computeRiskLifts(
        entries: [EntryWithContext],
        baselines: [DailyWeatherBaseline],
        timeZone: TimeZone
    ) -> [RiskLiftStat] {
        guard baselines.count >= minBaselineDaysForLift, !entries.isEmpty else { return [] }
        let eventDates = Set(entries.map { DateKeyFormatter.formatLocalDateKey(ms: $0.entry.occurredAt, timeZone: timeZone) })

        let defs: [(String, String, (DailyWeatherBaseline) -> Bool, (DailyWeatherBaseline) -> Bool)] = [
            ("humidity_lt_35", "湿度 < 35%", { $0.humidityMeanPct != nil }, { ($0.humidityMeanPct ?? 100) < 35 }),
            ("temp_delta_gt_10", "日温差 > 10°C", { $0.tempDeltaC != nil }, { ($0.tempDeltaC ?? 0) > 10 }),
            ("pm25_gt_75", "PM2.5 > 75", { $0.pm25Mean != nil }, { ($0.pm25Mean ?? 0) > 75 }),
            ("temp_min_lt_5", "最低温 < 5°C", { $0.tempMinC != nil }, { ($0.tempMinC ?? 99) < 5 }),
        ]

        var lifts: [RiskLiftStat] = []
        for (key, label, hasMetric, isExposed) in defs {
            let eligible = baselines.filter(hasMetric)
            guard eligible.count >= minBaselineDaysForLift else { continue }

            var exposedDays = 0
            var exposedEventDays = 0
            var controlDays = 0
            var controlEventDays = 0

            for day in eligible {
                let happened = eventDates.contains(day.dateKey)
                if isExposed(day) {
                    exposedDays += 1
                    if happened { exposedEventDays += 1 }
                } else {
                    controlDays += 1
                    if happened { controlEventDays += 1 }
                }
            }

            guard exposedDays >= 3, controlDays >= 3 else { continue }
            let exposedRate = Double(exposedEventDays) / Double(exposedDays)
            let controlRate = Double(controlEventDays) / Double(controlDays)
            let rr = controlRate > 0 ? round2(exposedRate / controlRate) : nil

            lifts.append(RiskLiftStat(
                key: key,
                label: label,
                exposedDays: exposedDays,
                exposedEventDays: exposedEventDays,
                exposedRate: round2(exposedRate),
                controlDays: controlDays,
                controlEventDays: controlEventDays,
                controlRate: round2(controlRate),
                relativeRisk: rr,
                highlight: (rr ?? 0) >= 1.5 && exposedEventDays >= 3
            ))
        }

        return lifts.sorted { ($0.relativeRisk ?? 0) > ($1.relativeRisk ?? 0) }
    }

    /// Cross-topic Lag-0 (同日) / Lag-1 (次日) correlation analysis.
    public static func analyzeCrossTopicLinks(
        targetTopicId: String,
        topics: [EventTopic],
        allEntries: [EntryWithContext],
        minExposedDays: Int = 3,
        minCoOccurrences: Int = 2,
        timeZone: TimeZone = .current
    ) -> [CrossTopicLink] {
        guard let targetTopic = topics.first(where: { $0.id == targetTopicId }) else { return [] }

        var datesByTopic: [String: Set<String>] = [:]
        var minKey: String? = nil
        var maxKey: String? = nil
        for item in allEntries {
            let key = DateKeyFormatter.formatLocalDateKey(ms: item.entry.occurredAt, timeZone: timeZone)
            if minKey == nil || key < minKey! { minKey = key }
            if maxKey == nil || key > maxKey! { maxKey = key }
            datesByTopic[item.entry.topicId, default: []].insert(key)
        }

        guard let targetDates = datesByTopic[targetTopicId], targetDates.count >= minCoOccurrences else {
            return []
        }

        guard let firstKey = minKey,
              let lastKey = maxKey,
              let firstMs = DateKeyFormatter.parseLocalDateKey(firstKey, hour: 12, timeZone: timeZone),
              let lastMs = DateKeyFormatter.parseLocalDateKey(lastKey, hour: 12, timeZone: timeZone)
        else { return [] }

        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        var span: [String] = []
        var cursor = Date(timeIntervalSince1970: Double(firstMs) / 1000.0)
        let end = Date(timeIntervalSince1970: Double(lastMs) / 1000.0)
        while cursor <= end {
            let ms = EpochMs((cursor.timeIntervalSince1970 * 1000.0).rounded())
            span.append(DateKeyFormatter.formatLocalDateKey(ms: ms, timeZone: timeZone))
            guard let next = cal.date(byAdding: .day, value: 1, to: cursor) else { break }
            cursor = next
        }
        guard span.count >= 7 else { return [] }

        var bestBySource: [String: CrossTopicLink] = [:]
        for source in topics where source.id != targetTopicId && !source.isArchived {
            guard let sourceDates = datesByTopic[source.id], sourceDates.count >= minExposedDays else { continue }

            for lag in [0, 1] {
                var exposedSet = Set<String>()
                for d in sourceDates {
                    if lag == 0 {
                        exposedSet.insert(d)
                    } else if let ms = DateKeyFormatter.parseLocalDateKey(d, hour: 12, timeZone: timeZone) {
                        let nextMs = ms + 86_400_000
                        exposedSet.insert(DateKeyFormatter.formatLocalDateKey(ms: nextMs, timeZone: timeZone))
                    }
                }

                var exposedDays = 0
                var coHits = 0
                var controlDays = 0
                var controlHits = 0
                for dayKey in span {
                    let hit = targetDates.contains(dayKey)
                    if exposedSet.contains(dayKey) {
                        exposedDays += 1
                        if hit { coHits += 1 }
                    } else {
                        controlDays += 1
                        if hit { controlHits += 1 }
                    }
                }

                guard exposedDays >= minExposedDays, coHits >= minCoOccurrences, controlDays >= 3 else { continue }
                let exposedRate = Double(coHits) / Double(exposedDays)
                let controlRate = Double(controlHits) / Double(controlDays)
                let rr = controlRate > 0 ? round2(exposedRate / controlRate) : nil

                let link = CrossTopicLink(
                    sourceTopicId: source.id,
                    sourceTopicName: source.name,
                    targetTopicId: targetTopic.id,
                    targetTopicName: targetTopic.name,
                    lagDays: lag,
                    lagLabel: lag == 0 ? "同日" : "次日",
                    exposedDays: exposedDays,
                    coOccurrenceDays: coHits,
                    exposedRate: round2(exposedRate),
                    controlRate: round2(controlRate),
                    relativeRisk: rr,
                    highlight: (rr ?? 0) >= 1.5
                )

                let existing = bestBySource[source.id]
                if existing == nil || (link.relativeRisk ?? link.exposedRate) > (existing!.relativeRisk ?? existing!.exposedRate) {
                    bestBySource[source.id] = link
                }
            }
        }

        return bestBySource.values.sorted { ($0.relativeRisk ?? $0.exposedRate) > ($1.relativeRisk ?? $1.exposedRate) }
    }

    public static func buildAnalysisDigestJson(
        topicName: String,
        periodType: ReportPeriodType,
        periodKey: String,
        entries: [EntryWithContext],
        baselines: [DailyWeatherBaseline] = [],
        crossTopicLinks: [CrossTopicLink] = [],
        includeNotes: Bool = true,
        quantified: Bool = true
    ) -> String {
        let corr = analyzeLocalCorrelations(entries: entries, baselines: baselines)
        let notedEntries = entries.filter { !$0.entry.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

        let notedAsc = notedEntries.sorted { $0.entry.occurredAt < $1.entry.occurredAt }
        var notedPool: [EntryWithContext] = []
        if includeNotes {
            if notedAsc.count <= 12 {
                notedPool = notedAsc
            } else {
                let limit = 12
                for i in 0..<limit {
                    let idx = Int((Double(i * (notedAsc.count - 1)) / Double(limit - 1)).rounded())
                    notedPool.append(notedAsc[idx])
                }
            }
        }
        let chosenIds = Set(notedPool.map(\.entry.id))
        let fallbackPool: [EntryWithContext] = notedPool.count >= 6
            ? []
            : Array(
                entries
                    .filter { !chosenIds.contains($0.entry.id) }
                    .sorted {
                        if $0.entry.severity != $1.entry.severity { return $0.entry.severity > $1.entry.severity }
                        return $0.entry.occurredAt > $1.entry.occurredAt
                    }
                    .prefix(6 - notedPool.count)
            )

        let notableSamples: [[String: Any]] = (notedPool + fallbackPool).map { item in
            let w = MergedWeatherView.merge(item.contexts)
            var wParts: [String] = []
            if let t = w?.temperatureC { wParts.append("\(Int(t.rounded()))°C") }
            if let h = w?.humidityPct { wParts.append("湿\(Int(h.rounded()))%") }
            if let d = w?.tempDelta24hC { wParts.append("差\(Int(d.rounded()))°C") }
            if let p = w?.pm25 { wParts.append("PM\(Int(p.rounded()))") }
            if let pd = w?.pressureDelta24hHpa, abs(pd) >= 4 {
                wParts.append("压\(pd > 0 ? "+" : "")\(Int(pd.rounded()))")
            }
            if let ac = w?.allergyCategory { wParts.append("过敏:\(ac)") }
            if let dust = w?.dust, dust >= 50 { wParts.append("沙\(Int(dust.rounded()))") }
            if let sl = w?.sleepHours { wParts.append(String(format: "睡%.1fh", sl)) }
            if let hr = w?.restingHr { wParts.append("心率\(hr)") }
            if let st = w?.steps { wParts.append("步\(st)") }
            let rawNote = item.entry.note.trimmingCharacters(in: .whitespacesAndNewlines)
            let clippedNote = rawNote.count > 48 ? String(rawNote.prefix(47)) + "…" : rawNote

            var obj: [String: Any] = [
                "date": DateKeyFormatter.formatLocalDateKey(ms: item.entry.occurredAt),
                "tags": Array(item.entry.tags.prefix(3)),
                "note": includeNotes ? clippedNote : "",
            ]
            if quantified { obj["severity"] = item.entry.severity }
            if !wParts.isEmpty { obj["weather"] = wParts.joined(separator: " ") }
            return obj
        }

        let dict: [String: Any] = [
            "topicName": topicName,
            "periodType": periodType.rawValue,
            "periodKey": periodKey,
            "quantified": quantified,
            "recommendedMinSamples": minSampleForInsights,
            "isSufficientSample": corr.isSufficientSample,
            "includeNotes": includeNotes,
            "sampleCount": corr.sampleCount,
            "notedEntriesCount": notedEntries.count,
            "weatherCoveredCount": corr.weatherCoveredCount,
            "baselineDaysCount": corr.baselineDaysCount,
            "riskLifts": corr.riskLifts.map {
                [
                    "label": $0.label,
                    "exposedRate": $0.exposedRate,
                    "controlRate": $0.controlRate,
                    "relativeRisk": $0.relativeRisk as Any,
                ]
            },
            "factors": corr.factors.map {
                [
                    "label": $0.label,
                    "share": $0.share,
                    "matchedCount": $0.matchedCount,
                ]
            },
            "topTags": corr.topTags.map { ["tag": $0.tag, "count": $0.count] },
            "crossTopicLinks": crossTopicLinks.map {
                [
                    "source": $0.sourceTopicName,
                    "lag": $0.lagLabel,
                    "coOccurrenceDays": $0.coOccurrenceDays,
                    "exposedDays": $0.exposedDays,
                    "relativeRisk": $0.relativeRisk as Any,
                ]
            },
            "notableSamples": notableSamples,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: dict, options: [.prettyPrinted, .sortedKeys]),
              let str = String(data: data, encoding: .utf8)
        else { return "{}" }
        return str
    }

    public struct PeriodComparisonSummary: Equatable, Sendable {
        public var comparisonLabel: String
        public var currentPeriodKey: String
        public var previousPeriodKey: String
        public var currentCount: Int
        public var previousCount: Int
        public var entriesDiff: Int
        public var entriesPct: Int?
        public var currentAvgSeverity: Double?
        public var previousAvgSeverity: Double?
        public var avgSeverityDiff: Double?
        public var factorChanges: [(label: String, currentShare: Double, previousShare: Double, diffPctPoints: Int)]

        public static func == (lhs: PeriodComparisonSummary, rhs: PeriodComparisonSummary) -> Bool {
            lhs.comparisonLabel == rhs.comparisonLabel
                && lhs.currentPeriodKey == rhs.currentPeriodKey
                && lhs.previousPeriodKey == rhs.previousPeriodKey
                && lhs.currentCount == rhs.currentCount
                && lhs.previousCount == rhs.previousCount
                && lhs.entriesDiff == rhs.entriesDiff
                && lhs.entriesPct == rhs.entriesPct
                && lhs.currentAvgSeverity == rhs.currentAvgSeverity
                && lhs.previousAvgSeverity == rhs.previousAvgSeverity
                && lhs.avgSeverityDiff == rhs.avgSeverityDiff
        }
    }

    public static func buildComparisonDigest(
        topicName: String,
        periodType: ReportPeriodType,
        comparisonLabel: String,
        currentPeriodKey: String,
        currentEntries: [EntryWithContext],
        previousPeriodKey: String,
        previousEntries: [EntryWithContext],
        baselines: [DailyWeatherBaseline] = [],
        crossTopicLinks: [CrossTopicLink] = [],
        includeNotes: Bool = true,
        quantified: Bool = true
    ) -> (summary: PeriodComparisonSummary, json: String) {
        let curJson = buildAnalysisDigestJson(
            topicName: topicName,
            periodType: periodType,
            periodKey: currentPeriodKey,
            entries: currentEntries,
            baselines: baselines,
            crossTopicLinks: crossTopicLinks,
            includeNotes: includeNotes,
            quantified: quantified
        )
        let prevJson = buildAnalysisDigestJson(
            topicName: topicName,
            periodType: periodType,
            periodKey: previousPeriodKey,
            entries: previousEntries,
            baselines: baselines,
            crossTopicLinks: [],
            includeNotes: includeNotes,
            quantified: quantified
        )
        let curCorr = analyzeLocalCorrelations(entries: currentEntries, baselines: baselines)
        let prevCorr = analyzeLocalCorrelations(entries: previousEntries, baselines: baselines)

        let diff = currentEntries.count - previousEntries.count
        let pct: Int? = previousEntries.isEmpty
            ? nil
            : Int(((Double(diff) / Double(previousEntries.count)) * 100.0).rounded())
        let curAvg = quantified ? average(currentEntries.map { Double($0.entry.severity) }) : nil
        let prevAvg = quantified ? average(previousEntries.map { Double($0.entry.severity) }) : nil
        let sevDiff: Double? = (curAvg != nil && prevAvg != nil) ? round1(curAvg! - prevAvg!) : nil

        let prevMap = Dictionary(uniqueKeysWithValues: prevCorr.factors.filter { $0.eligibleCount > 0 }.map { ($0.label, $0.share) })
        let factorChanges = curCorr.factors
            .filter { $0.eligibleCount > 0 && prevMap[$0.label] != nil }
            .map { f -> (label: String, currentShare: Double, previousShare: Double, diffPctPoints: Int) in
                let pShare = prevMap[f.label] ?? 0
                return (f.label, f.share, pShare, Int(((f.share - pShare) * 100.0).rounded()))
            }
            .sorted { abs($0.diffPctPoints) > abs($1.diffPctPoints) }
            .prefix(5)
            .map { $0 }

        let summary = PeriodComparisonSummary(
            comparisonLabel: comparisonLabel,
            currentPeriodKey: currentPeriodKey,
            previousPeriodKey: previousPeriodKey,
            currentCount: currentEntries.count,
            previousCount: previousEntries.count,
            entriesDiff: diff,
            entriesPct: pct,
            currentAvgSeverity: curAvg,
            previousAvgSeverity: prevAvg,
            avgSeverityDiff: sevDiff,
            factorChanges: Array(factorChanges)
        )

        let curObj = (try? JSONSerialization.jsonObject(with: Data(curJson.utf8))) ?? [:]
        let prevObj = (try? JSONSerialization.jsonObject(with: Data(prevJson.utf8))) ?? [:]
        var deltaObj: [String: Any] = ["entriesDiff": diff]
        if let pct { deltaObj["entriesPct"] = pct }
        if let sevDiff { deltaObj["avgSeverityDiff"] = sevDiff }

        let factorChangesJson: [[String: Any]] = factorChanges.map { fc in
            [
                "factor": fc.label,
                "currentShare": fc.currentShare,
                "previousShare": fc.previousShare,
                "diffPctPoints": fc.diffPctPoints,
            ]
        }

        let dict: [String: Any] = [
            "mode": "period_comparison",
            "topic": topicName,
            "periodType": periodType.rawValue,
            "comparisonLabel": comparisonLabel,
            "current": curObj,
            "previous": prevObj,
            "delta": deltaObj,
            "factorChanges": factorChangesJson,
        ]
        let outJson: String
        if let data = try? JSONSerialization.data(withJSONObject: dict, options: [.prettyPrinted, .sortedKeys]),
           let str = String(data: data, encoding: .utf8) {
            outJson = str
        } else {
            outJson = "{}"
        }
        return (summary, outJson)
    }

    public static func exportEntriesToCsv(_ entries: [EntryWithContext]) -> String {
        var lines = ["日期,时间,事件,程度,补记,标签,备注,地点,天气,气温C,湿度%,24h温差C,PM2.5,睡眠(h),步数,静息心率"]
        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd"
        let tf = DateFormatter()
        tf.dateFormat = "HH:mm"

        func esc(_ s: String) -> String {
            if s.contains(",") || s.contains("\"") || s.contains("\n") {
                return "\"\(s.replacingOccurrences(of: "\"", with: "\"\""))\""
            }
            return s
        }

        for item in entries {
            let date = Date(timeIntervalSince1970: Double(item.entry.occurredAt) / 1000.0)
            let w = MergedWeatherView.merge(item.contexts)
            let tempStr: String = w?.temperatureC.map { String($0) } ?? ""
            let humStr: String = w?.humidityPct.map { String(Int($0.rounded())) } ?? ""
            let deltaStr: String = w?.tempDelta24hC.map { String($0) } ?? ""
            let pm25Str: String = w?.pm25.map { String(Int($0.rounded())) } ?? ""
            let sleepStr: String = w?.sleepHours.map { String(format: "%.1f", $0) } ?? ""
            let stepsStr: String = w?.steps.map { String($0) } ?? ""
            let hrStr: String = w?.restingHr.map { String($0) } ?? ""
            let rawCols: [String] = [
                df.string(from: date),
                tf.string(from: date),
                item.topic?.name ?? "",
                String(item.entry.severity),
                item.entry.isBackfill ? "是" : "否",
                item.entry.tags.joined(separator: "、"),
                item.entry.note,
                w?.locationLabel ?? "",
                w?.weatherText ?? "",
                tempStr,
                humStr,
                deltaStr,
                pm25Str,
                sleepStr,
                stepsStr,
                hrStr,
            ]
            let cols: [String] = rawCols.map(esc)
            lines.append(cols.joined(separator: ","))
        }
        return "\u{FEFF}" + lines.joined(separator: "\n")
    }
}
