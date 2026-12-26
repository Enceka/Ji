import Foundation

public typealias EpochMs = Int64

public enum EnrichmentStatus: String, Codable, Sendable {
    case pending
    case done
    case failed
}

public enum ContextSourceMode: String, Codable, Sendable {
    case live
    case historical
    case manual
}

public enum ReminderStrategy: String, Codable, Sendable {
    case nextDayMorning = "next_day_morning"
    case sameDayEvening = "same_day_evening"
}

public enum ReportPeriodType: String, Codable, Sendable {
    case month
    case quarter
    case year
}

public protocol SyncMetadataBearing: Sendable {
    var id: String { get }
    var updatedAt: EpochMs { get }
    var deletedAt: EpochMs? { get }
    var deviceId: String { get }
    var syncVersion: Int { get }
}

public struct EventTopic: Codable, Equatable, Identifiable, SyncMetadataBearing {
    public var id: String
    public var name: String
    public var icon: String
    public var colorToken: String
    public var severityScale: Int
    public var quickTags: [String]
    public var enabledProviders: [String]
    public var isArchived: Bool
    public var createdAt: EpochMs
    public var updatedAt: EpochMs
    public var deletedAt: EpochMs?
    public var deviceId: String
    public var syncVersion: Int

    public init(
        id: String,
        name: String,
        icon: String,
        colorToken: String = "accent",
        severityScale: Int = 5,
        quickTags: [String] = [],
        enabledProviders: [String] = ["open_meteo_weather", "open_meteo_aqi"],
        isArchived: Bool = false,
        createdAt: EpochMs,
        updatedAt: EpochMs,
        deletedAt: EpochMs? = nil,
        deviceId: String,
        syncVersion: Int = 1
    ) {
        self.id = id
        self.name = name
        self.icon = icon
        self.colorToken = colorToken
        self.severityScale = severityScale
        self.quickTags = quickTags
        self.enabledProviders = enabledProviders
        self.isArchived = isArchived
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.deviceId = deviceId
        self.syncVersion = syncVersion
    }
}

public struct EventEntry: Codable, Equatable, Identifiable, SyncMetadataBearing {
    public var id: String
    public var topicId: String
    public var occurredAt: EpochMs
    public var recordedAt: EpochMs
    public var isBackfill: Bool
    public var severity: Int
    public var tags: [String]
    public var note: String
    public var enrichmentStatus: EnrichmentStatus
    public var updatedAt: EpochMs
    public var deletedAt: EpochMs?
    public var deviceId: String
    public var syncVersion: Int

    public init(
        id: String,
        topicId: String,
        occurredAt: EpochMs,
        recordedAt: EpochMs,
        isBackfill: Bool,
        severity: Int,
        tags: [String],
        note: String,
        enrichmentStatus: EnrichmentStatus = .pending,
        updatedAt: EpochMs,
        deletedAt: EpochMs? = nil,
        deviceId: String,
        syncVersion: Int = 1
    ) {
        self.id = id
        self.topicId = topicId
        self.occurredAt = occurredAt
        self.recordedAt = recordedAt
        self.isBackfill = isBackfill
        self.severity = severity
        self.tags = tags
        self.note = note
        self.enrichmentStatus = enrichmentStatus
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.deviceId = deviceId
        self.syncVersion = syncVersion
    }
}

public struct ContextSnapshot: Codable, Equatable, Identifiable, SyncMetadataBearing {
    public var id: String
    public var entryId: String
    public var providerKey: String
    public var sourceMode: ContextSourceMode
    public var capturedAt: EpochMs
    public var latitude: Double?
    public var longitude: Double?
    public var locationLabel: String?
    public var temperatureC: Double?
    public var humidityPct: Double?
    public var pressureHpa: Double?
    public var tempDelta24hC: Double?
    public var aqi: Int?
    public var pm25: Double?
    public var weatherCode: String?
    public var rawPayloadJson: String?
    public var updatedAt: EpochMs
    public var deletedAt: EpochMs?
    public var deviceId: String
    public var syncVersion: Int

    public init(
        id: String,
        entryId: String,
        providerKey: String,
        sourceMode: ContextSourceMode,
        capturedAt: EpochMs,
        latitude: Double? = nil,
        longitude: Double? = nil,
        locationLabel: String? = nil,
        temperatureC: Double? = nil,
        humidityPct: Double? = nil,
        pressureHpa: Double? = nil,
        tempDelta24hC: Double? = nil,
        aqi: Int? = nil,
        pm25: Double? = nil,
        weatherCode: String? = nil,
        rawPayloadJson: String? = nil,
        updatedAt: EpochMs,
        deletedAt: EpochMs? = nil,
        deviceId: String,
        syncVersion: Int = 1
    ) {
        self.id = id
        self.entryId = entryId
        self.providerKey = providerKey
        self.sourceMode = sourceMode
        self.capturedAt = capturedAt
        self.latitude = latitude
        self.longitude = longitude
        self.locationLabel = locationLabel
        self.temperatureC = temperatureC
        self.humidityPct = humidityPct
        self.pressureHpa = pressureHpa
        self.tempDelta24hC = tempDelta24hC
        self.aqi = aqi
        self.pm25 = pm25
        self.weatherCode = weatherCode
        self.rawPayloadJson = rawPayloadJson
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.deviceId = deviceId
        self.syncVersion = syncVersion
    }
}

public struct ReminderRule: Codable, Equatable, Identifiable, SyncMetadataBearing {
    public var id: String
    public var topicId: String
    public var enabled: Bool
    public var strategy: ReminderStrategy
    public var triggerTimeHhmm: String
    public var lookbackHours: Int
    public var updatedAt: EpochMs
    public var deletedAt: EpochMs?
    public var deviceId: String
    public var syncVersion: Int

    public init(
        id: String,
        topicId: String,
        enabled: Bool = true,
        strategy: ReminderStrategy = .nextDayMorning,
        triggerTimeHhmm: String = "09:30",
        lookbackHours: Int = 24,
        updatedAt: EpochMs,
        deletedAt: EpochMs? = nil,
        deviceId: String,
        syncVersion: Int = 1
    ) {
        self.id = id
        self.topicId = topicId
        self.enabled = enabled
        self.strategy = strategy
        self.triggerTimeHhmm = triggerTimeHhmm
        self.lookbackHours = lookbackHours
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.deviceId = deviceId
        self.syncVersion = syncVersion
    }
}

public struct AnalysisReport: Codable, Equatable, Identifiable, SyncMetadataBearing {
    public var id: String
    public var topicId: String
    public var periodType: ReportPeriodType
    public var periodKey: String
    public var engineType: String
    public var modelName: String?
    public var summaryJson: String
    public var markdownContent: String
    public var createdAt: EpochMs
    public var updatedAt: EpochMs
    public var deletedAt: EpochMs?
    public var deviceId: String
    public var syncVersion: Int

    public init(
        id: String,
        topicId: String,
        periodType: ReportPeriodType,
        periodKey: String,
        engineType: String = "ai",
        modelName: String?,
        summaryJson: String,
        markdownContent: String,
        createdAt: EpochMs,
        updatedAt: EpochMs,
        deletedAt: EpochMs? = nil,
        deviceId: String,
        syncVersion: Int = 1
    ) {
        self.id = id
        self.topicId = topicId
        self.periodType = periodType
        self.periodKey = periodKey
        self.engineType = engineType
        self.modelName = modelName
        self.summaryJson = summaryJson
        self.markdownContent = markdownContent
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.deviceId = deviceId
        self.syncVersion = syncVersion
    }
}

public struct DailyWeatherBaseline: Codable, Equatable, Identifiable, SyncMetadataBearing {
    public var id: String
    public var cityKey: String
    public var dateKey: String
    public var tempMinC: Double?
    public var tempMaxC: Double?
    public var tempDeltaC: Double?
    public var humidityMeanPct: Double?
    public var pm25Mean: Double?
    public var updatedAt: EpochMs
    public var deletedAt: EpochMs?
    public var deviceId: String
    public var syncVersion: Int

    public init(
        id: String,
        cityKey: String,
        dateKey: String,
        tempMinC: Double? = nil,
        tempMaxC: Double? = nil,
        tempDeltaC: Double? = nil,
        humidityMeanPct: Double? = nil,
        pm25Mean: Double? = nil,
        updatedAt: EpochMs,
        deletedAt: EpochMs? = nil,
        deviceId: String,
        syncVersion: Int = 1
    ) {
        self.id = id
        self.cityKey = cityKey
        self.dateKey = dateKey
        self.tempMinC = tempMinC
        self.tempMaxC = tempMaxC
        self.tempDeltaC = tempDeltaC
        self.humidityMeanPct = humidityMeanPct
        self.pm25Mean = pm25Mean
        self.updatedAt = updatedAt
        self.deletedAt = deletedAt
        self.deviceId = deviceId
        self.syncVersion = syncVersion
    }
}

public struct EntryWithContext: Equatable, Identifiable, Sendable {
    public var id: String { entry.id }
    public var entry: EventEntry
    public var topic: EventTopic?
    public var contexts: [ContextSnapshot]

    public init(entry: EventEntry, topic: EventTopic?, contexts: [ContextSnapshot]) {
        self.entry = entry
        self.topic = topic
        self.contexts = contexts
    }
}

public struct SyncEnvelopeRecords: Codable, Equatable, Sendable {
    public var topics: [EventTopic]
    public var entries: [EventEntry]
    public var contexts: [ContextSnapshot]
    public var reminders: [ReminderRule]
    public var reports: [AnalysisReport]

    public init(
        topics: [EventTopic] = [],
        entries: [EventEntry] = [],
        contexts: [ContextSnapshot] = [],
        reminders: [ReminderRule] = [],
        reports: [AnalysisReport] = []
    ) {
        self.topics = topics
        self.entries = entries
        self.contexts = contexts
        self.reminders = reminders
        self.reports = reports
    }
}

public struct SyncEnvelope: Codable, Equatable, Sendable {
    public var schemaVersion: Int
    public var exportedAt: EpochMs
    public var deviceId: String
    public var records: SyncEnvelopeRecords

    public init(
        schemaVersion: Int = 1,
        exportedAt: EpochMs,
        deviceId: String,
        records: SyncEnvelopeRecords
    ) {
        self.schemaVersion = schemaVersion
        self.exportedAt = exportedAt
        self.deviceId = deviceId
        self.records = records
    }
}

public struct MergeResult: Equatable, Sendable {
    public var topicsMerged: Int = 0
    public var entriesMerged: Int = 0
    public var contextsMerged: Int = 0
    public var remindersMerged: Int = 0
    public var reportsMerged: Int = 0

    public init(
        topicsMerged: Int = 0,
        entriesMerged: Int = 0,
        contextsMerged: Int = 0,
        remindersMerged: Int = 0,
        reportsMerged: Int = 0
    ) {
        self.topicsMerged = topicsMerged
        self.entriesMerged = entriesMerged
        self.contextsMerged = contextsMerged
        self.remindersMerged = remindersMerged
        self.reportsMerged = reportsMerged
    }
}

public struct PresetCity: Codable, Equatable, Identifiable, Sendable {
    public var id: String { key }
    public let key: String
    public let label: String
    public let latitude: Double
    public let longitude: Double
    public let region: String?

    public init(key: String, label: String, latitude: Double, longitude: Double, region: String? = nil) {
        self.key = key
        self.label = label
        self.latitude = latitude
        self.longitude = longitude
        self.region = region
    }

    public static let defaultKey = "beijing"

    public static let all: [PresetCity] = [
        PresetCity(key: "beijing", label: "北京", latitude: 39.9042, longitude: 116.4074),
        PresetCity(key: "shanghai", label: "上海", latitude: 31.2304, longitude: 121.4737),
        PresetCity(key: "guangzhou", label: "广州", latitude: 23.1291, longitude: 113.2644),
        PresetCity(key: "shenzhen", label: "深圳", latitude: 22.5431, longitude: 114.0579),
        PresetCity(key: "hangzhou", label: "杭州", latitude: 30.2741, longitude: 120.1551),
        PresetCity(key: "chengdu", label: "成都", latitude: 30.5728, longitude: 104.0668),
        PresetCity(key: "nanjing", label: "南京", latitude: 32.0603, longitude: 118.7969),
        PresetCity(key: "wuhan", label: "武汉", latitude: 30.5928, longitude: 114.3055),
        PresetCity(key: "xian", label: "西安", latitude: 34.3416, longitude: 108.9398),
        PresetCity(key: "chongqing", label: "重庆", latitude: 29.5630, longitude: 106.5516),
        PresetCity(key: "suzhou", label: "苏州", latitude: 31.2990, longitude: 120.5853),
        PresetCity(key: "tianjin", label: "天津", latitude: 39.3434, longitude: 117.3616),
        PresetCity(key: "changsha", label: "长沙", latitude: 28.2282, longitude: 112.9388),
        PresetCity(key: "xiamen", label: "厦门", latitude: 24.4798, longitude: 118.0894),
        PresetCity(key: "qingdao", label: "青岛", latitude: 36.0671, longitude: 120.3826),
        PresetCity(key: "hefei", label: "合肥", latitude: 31.8206, longitude: 117.2272),
        PresetCity(key: "zhengzhou", label: "郑州", latitude: 34.7466, longitude: 113.6253),
        PresetCity(key: "fuzhou", label: "福州", latitude: 26.0745, longitude: 119.2965),
        PresetCity(key: "kunming", label: "昆明", latitude: 25.0389, longitude: 102.7183),
        PresetCity(key: "shenyang", label: "沈阳", latitude: 41.8057, longitude: 123.4315),
    ]

    public static func lookup(_ key: String?) -> PresetCity {
        guard let key, let hit = all.first(where: { $0.key == key }) else {
            return all[0]
        }
        return hit
    }

    public static func customKey(latitude: Double, longitude: Double, prefix: String = "custom") -> String {
        String(format: "%@_%.2f_%.2f", prefix, latitude, longitude)
    }

    public func encodeJson() -> String? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    public static func parseStored(json: String?, fallbackKey: String?) -> PresetCity {
        if let json, let data = json.data(using: .utf8),
           let decoded = try? JSONDecoder().decode(PresetCity.self, from: data),
           !decoded.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return decoded
        }
        return lookup(fallbackKey)
    }
}

public struct AiProviderPreset: Equatable, Identifiable, Sendable {
    public var id: String { key }
    public let key: String
    public let label: String
    public let baseUrl: String
    public let model: String
    public let requiresApiKey: Bool

    public static let all: [AiProviderPreset] = [
        AiProviderPreset(key: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", requiresApiKey: true),
        AiProviderPreset(key: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", requiresApiKey: true),
        AiProviderPreset(key: "gemini", label: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash", requiresApiKey: true),
        AiProviderPreset(key: "ollama", label: "Ollama", baseUrl: "http://localhost:11434/v1", model: "qwen2.5", requiresApiKey: false),
    ]
}

public enum DateKeyFormatter {
    public static func formatLocalDateKey(ms: EpochMs, timeZone: TimeZone = .current) -> String {
        let date = Date(timeIntervalSince1970: Double(ms) / 1000.0)
        let offsetMs = Int64(timeZone.secondsFromGMT(for: date)) * 1000
        let localMs = ms + offsetMs
        let dayMs: Int64 = 86_400_000
        let days = localMs >= 0 ? (localMs / dayMs) : ((localMs - dayMs + 1) / dayMs)
        let z = days + 719_468
        let era = (z >= 0 ? z : z - 146_096) / 146_097
        let doe = z - era * 146_097
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365
        let y = yoe + era * 400
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        let mp = (5 * doy + 2) / 153
        let d = Int(doy - (153 * mp + 2) / 5 + 1)
        let m = Int(mp + (mp < 10 ? 3 : -9))
        let year = Int(y + (m <= 2 ? 1 : 0))
        return String(format: "%04d-%02d-%02d", year, m, d)
    }

    public static func parseLocalDateKey(_ dateKey: String, hour: Int = 12, minute: Int = 0, timeZone: TimeZone = .current) -> EpochMs? {
        let parts = dateKey.split(separator: "-")
        guard parts.count == 3,
              let y = Int(parts[0]),
              let m = Int(parts[1]),
              let d = Int(parts[2])
        else { return nil }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        let comps = DateComponents(year: y, month: m, day: d, hour: hour, minute: minute, second: 0)
        guard let date = cal.date(from: comps) else { return nil }
        return EpochMs((date.timeIntervalSince1970 * 1000.0).rounded())
    }

    public static func nowMs() -> EpochMs {
        EpochMs((Date().timeIntervalSince1970 * 1000.0).rounded())
    }
}
