import Foundation
import HealthKit
import JiCore

public struct HealthSnapshotMetrics: Equatable, Sendable {
    public var sleepHours: Double?
    public var steps: Int?
    public var restingHr: Int?

    public init(sleepHours: Double? = nil, steps: Int? = nil, restingHr: Int? = nil) {
        self.sleepHours = sleepHours
        self.steps = steps
        self.restingHr = restingHr
    }

    public var hasAnyMetric: Bool {
        sleepHours != nil || steps != nil || restingHr != nil
    }

    public var summaryText: String {
        var parts: [String] = []
        if let sleepHours { parts.append(String(format: "睡眠 %.1f 小时", sleepHours)) }
        if let steps { parts.append("步数 \(steps)") }
        if let restingHr { parts.append("静息心率 \(restingHr) 次/分") }
        return parts.isEmpty ? "今日暂无可读取的睡眠、步数或心率数据" : parts.joined(separator: " · ")
    }

    public func toRawPayloadJson() -> String? {
        guard hasAnyMetric else { return nil }
        var obj: [String: Any] = ["endpoint": "device_health"]
        if let sleepHours { obj["sleepHours"] = sleepHours }
        if let steps { obj["steps"] = steps }
        if let restingHr { obj["restingHr"] = restingHr }
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let str = String(data: data, encoding: .utf8)
        else { return nil }
        return str
    }
}

public final class HealthKitService: @unchecked Sendable {
    private let store = HKHealthStore()

    public init() {}

    public var isAvailable: Bool {
        HKHealthStore.isHealthDataAvailable()
    }

    private var readTypes: Set<HKObjectType> {
        var set: Set<HKObjectType> = []
        if let sleep = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) {
            set.insert(sleep)
        }
        if let steps = HKObjectType.quantityType(forIdentifier: .stepCount) {
            set.insert(steps)
        }
        if let hr = HKObjectType.quantityType(forIdentifier: .restingHeartRate) {
            set.insert(hr)
        }
        return set
    }

    public func requestAuthorization() async throws {
        guard isAvailable else {
            throw RemoteServiceError.message("当前设备不支持系统健康数据")
        }
        let types = readTypes
        do {
            try await store.requestAuthorization(toShare: [], read: types)
        } catch {
            let desc = error.localizedDescription
            if desc.localizedCaseInsensitiveContains("entitlement") {
                throw RemoteServiceError.message("无法连接系统健康，请确认安装包已开启健康权限后重试")
            }
            throw RemoteServiceError.message("健康授权失败：\(desc)")
        }
    }

    public func fetchMetrics(for occurredAtMs: EpochMs) async -> HealthSnapshotMetrics {
        guard isAvailable else { return HealthSnapshotMetrics() }
        let targetDate = Date(timeIntervalSince1970: Double(occurredAtMs) / 1000.0)
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .current
        let dayStart = cal.startOfDay(for: targetDate)
        let dayEnd = cal.date(byAdding: .day, value: 1, to: dayStart) ?? dayStart.addingTimeInterval(86_400)
        // Sleep preceding the target day: 18:00 previous day through 14:00 target day
        let sleepStart = dayStart.addingTimeInterval(-6 * 3600)
        let sleepEnd = dayStart.addingTimeInterval(14 * 3600)

        async let sleep = querySleepHours(from: sleepStart, to: sleepEnd)
        async let steps = querySteps(from: dayStart, to: dayEnd)
        async let hr = queryRestingHeartRate(from: dayStart, to: dayEnd)

        return await HealthSnapshotMetrics(sleepHours: sleep, steps: steps, restingHr: hr)
    }

    private func querySleepHours(from start: Date, to end: Date) async -> Double? {
        guard let sleepType = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)

        return await withCheckedContinuation { cont in
            let query = HKSampleQuery(
                sampleType: sleepType,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [sort]
            ) { _, samples, _ in
                guard let catSamples = samples as? [HKCategorySample], !catSamples.isEmpty else {
                    cont.resume(returning: nil)
                    return
                }
                let asleepValues: Set<Int> = [
                    HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue,
                    HKCategoryValueSleepAnalysis.asleepCore.rawValue,
                    HKCategoryValueSleepAnalysis.asleepDeep.rawValue,
                    HKCategoryValueSleepAnalysis.asleepREM.rawValue,
                ]
                var intervals: [(Date, Date)] = catSamples
                    .filter { asleepValues.contains($0.value) }
                    .compactMap { s in
                        let lo = max(s.startDate, start)
                        let hi = min(s.endDate, end)
                        return hi > lo ? (lo, hi) : nil
                    }
                    .sorted { $0.0 < $1.0 }

                guard !intervals.isEmpty else {
                    cont.resume(returning: nil)
                    return
                }
                // Merge overlapping intervals from multiple sources (Apple Watch + iPhone)
                var merged: [(Date, Date)] = [intervals.removeFirst()]
                for cur in intervals {
                    if let last = merged.last, cur.0 <= last.1 {
                        merged[merged.count - 1].1 = max(last.1, cur.1)
                    } else {
                        merged.append(cur)
                    }
                }
                let totalSec = merged.reduce(0.0) { $0 + $1.1.timeIntervalSince($1.0) }
                let hours = ((totalSec / 3600.0) * 10.0).rounded() / 10.0
                cont.resume(returning: hours > 0 ? hours : nil)
            }
            self.store.execute(query)
        }
    }

    private func querySteps(from start: Date, to end: Date) async -> Int? {
        guard let stepType = HKQuantityType.quantityType(forIdentifier: .stepCount) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)

        return await withCheckedContinuation { cont in
            let query = HKStatisticsQuery(
                quantityType: stepType,
                quantitySamplePredicate: predicate,
                options: .cumulativeSum
            ) { _, stats, _ in
                guard let sum = stats?.sumQuantity() else {
                    cont.resume(returning: nil)
                    return
                }
                let count = Int(sum.doubleValue(for: .count()).rounded())
                cont.resume(returning: count > 0 ? count : nil)
            }
            self.store.execute(query)
        }
    }

    private func queryRestingHeartRate(from start: Date, to end: Date) async -> Int? {
        guard let hrType = HKQuantityType.quantityType(forIdentifier: .restingHeartRate) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)

        return await withCheckedContinuation { cont in
            let query = HKSampleQuery(
                sampleType: hrType,
                predicate: predicate,
                limit: 1,
                sortDescriptors: [sort]
            ) { _, samples, _ in
                guard let sample = (samples as? [HKQuantitySample])?.first else {
                    cont.resume(returning: nil)
                    return
                }
                let unit = HKUnit.count().unitDivided(by: .minute())
                let bpm = Int(sample.quantity.doubleValue(for: unit).rounded())
                cont.resume(returning: bpm > 0 ? bpm : nil)
            }
            self.store.execute(query)
        }
    }
}
