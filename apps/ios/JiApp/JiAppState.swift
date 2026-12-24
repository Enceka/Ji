import CoreLocation
import Foundation
import JiCore
import Security
import SwiftUI
import UserNotifications

public enum ThemePreference: String, CaseIterable {
    case system
    case light
    case dark

    public var label: String {
        switch self {
        case .system: return "跟随"
        case .light: return "浅色"
        case .dark: return "深色"
        }
    }

    public var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

public struct YesterdayPromptState: Equatable {
    public var topic: EventTopic
    public var yesterdayKey: String
}

private enum KeychainHelper {
    private static let service = "app.ji.native.secrets"

    static func save(_ value: String, account: String) {
        let data = Data(value.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
        guard !value.isEmpty else { return }
        var attrs = query
        attrs[kSecValueData as String] = data
        SecItemAdd(attrs as CFDictionary, nil)
    }

    static func load(account: String) -> String {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var out: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess,
              let data = out as? Data,
              let str = String(data: data, encoding: .utf8)
        else { return "" }
        return str
    }
}

private final class OneShotLocationFetcher: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var continuation: CheckedContinuation<CLLocation, Error>?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    func fetch() async throws -> CLLocation {
        try await withCheckedThrowingContinuation { cont in
            self.continuation = cont
            let status = manager.authorizationStatus
            if status == .denied || status == .restricted {
                self.continuation = nil
                cont.resume(throwing: RemoteServiceError.message("未获得定位权限，请在系统设置开启或直接搜索城市"))
                return
            }
            if status == .notDetermined {
                manager.requestWhenInUseAuthorization()
            } else {
                manager.requestLocation()
            }
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard continuation != nil else { return }
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            manager.requestLocation()
        case .denied, .restricted:
            let cont = continuation
            continuation = nil
            cont?.resume(throwing: RemoteServiceError.message("未获得定位权限，请在系统设置开启或直接搜索城市"))
        default:
            break
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let cont = continuation, let loc = locations.first else { return }
        continuation = nil
        cont.resume(returning: loc)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard let cont = continuation else { return }
        continuation = nil
        cont.resume(throwing: RemoteServiceError.message("定位获取失败，请检查定位开关或直接搜索城市"))
    }
}

@MainActor
public final class JiAppState: ObservableObject {
    @Published public var needsOnboarding: Bool = false
    @Published public var topics: [EventTopic] = []
    @Published public var allTopics: [EventTopic] = []
    @Published public var topicSeverityLabels: [String: [String]] = [:]
    @Published public var monthCounts: [String: Int] = [:]
    @Published public var allEntries: [EntryWithContext] = []
    @Published public var weatherBaselines: [DailyWeatherBaseline] = []
    @Published public var reports: [AnalysisReport] = []
    @Published public var yesterdayPrompt: YesterdayPromptState? = nil
    @Published public var defaultCityKey: String = PresetCity.defaultKey
    @Published public var defaultCity: PresetCity = PresetCity.lookup(PresetCity.defaultKey)
    @Published public var geocodingConfig: GeocodingConfig = GeocodingConfig()
    @Published public var qweatherConfig: QWeatherConfig = QWeatherConfig()
    @Published public var autoWeatherEnabled: Bool = true
    @Published public var healthSyncEnabled: Bool = false
    @Published private(set) var interfaceStyle = InterfaceStyle.resolve("paper")
    @Published public var themePreference: ThemePreference = .system
    @Published public var reminderRule: ReminderRule? = nil
    @Published public var aiConfig: AiClientConfig = AiClientConfig()
    @Published public var webdavConfig: WebDavConfig = WebDavConfig()
    @Published public var lastSyncAt: EpochMs? = nil
    @Published public var enrichingEntryIds: Set<String> = []
    @Published public var baselineSyncing: Bool = false
    @Published public var syncing: Bool = false
    @Published public var peerServerUrl: String? = nil
    @Published public var peerServerCode: String? = nil
    @Published public var peerServerQrUri: String? = nil
    @Published public var discoveredPeers: [DiscoveredPeer] = []
    @Published public var peerSyncing: Bool = false
    @Published public var savedPeerUrl: String = ""

    private let store: SQLiteStore
    private let weatherService = WeatherService()
    private let healthService = HealthKitService()
    private let aiClient = AiAnalysisClient()
    private let webdavClient = WebDavSyncClient()
    private let peerClient = PeerSyncClient()
    private var peerServer: PeerSyncServer? = nil
    private var peerDiscovery: PeerDiscoveryScanner? = nil

    public var isHealthDataAvailable: Bool {
        healthService.isAvailable
    }

    public init() {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let dbPath = docs.appendingPathComponent("ji.sqlite3").path
        self.store = (try? SQLiteStore(path: dbPath)) ?? (try! SQLiteStore(path: ":memory:"))
        reload()
    }

    public func completeOnboarding() {
        try? store.setMeta("onboarding_completed", value: "1")
        needsOnboarding = false
    }

    public func reload() {
        let everyTopic = (try? store.listTopics(includeArchived: true)) ?? []
        let activeTopics = everyTopic.filter { !$0.isArchived }
        let entries = (try? store.listEntriesWithContext(limit: 5000)) ?? []
        let savedReports = (try? store.listReports()) ?? []

        let cal = Calendar(identifier: .gregorian)
        let now = Date()
        let comps = cal.dateComponents([.year, .month], from: now)
        let monthStart = cal.date(from: DateComponents(year: comps.year, month: comps.month, day: 1))!
        let monthStartMs = EpochMs((monthStart.timeIntervalSince1970 * 1000.0).rounded())

        var counts: [String: Int] = [:]
        for item in entries where item.entry.occurredAt >= monthStartMs {
            counts[item.entry.topicId, default: 0] += 1
        }
        var sevLabelsMap: [String: [String]] = [:]
        for t in everyTopic {
            if let raw = try? store.getMeta("topic_sev_labels:\(t.id)"),
               let data = raw.data(using: .utf8),
               let arr = try? JSONDecoder().decode([String].self, from: data) {
                sevLabelsMap[t.id] = arr
            }
        }

        let savedOnboarding = (try? store.getMeta("onboarding_completed")) ?? "0"
        let cityKey = (try? store.getMeta("default_city_key")) ?? PresetCity.defaultKey
        let cityJson = try? store.getMeta("default_city_json")
        let resolvedCity = PresetCity.parseStored(json: cityJson, fallbackKey: cityKey)
        let geoProviderRaw = (try? store.getMeta("geocoding_provider")) ?? "nominatim"
        let geoCustomUrl = (try? store.getMeta("geocoding_custom_url")) ?? ""
        let qwHost = (try? store.getMeta("qweather_api_host")) ?? ""
        let autoWeather = ((try? store.getMeta("auto_weather_enabled")) ?? "1") != "0"
        let healthSync = ((try? store.getMeta("health_sync_enabled")) ?? "0") == "1"
        let themeRaw = (try? store.getMeta("theme_preference")) ?? "system"
        let savedBaseUrl = (try? store.getMeta("ai_base_url")) ?? "https://api.deepseek.com/v1"
        let savedModel = (try? store.getMeta("ai_model")) ?? "deepseek-chat"
        let savedTimeoutSec = (try? store.getMeta("ai_timeout_sec")).flatMap { Int($0) } ?? 120
        let savedStreamEnabled = ((try? store.getMeta("ai_stream_enabled")) ?? "1") != "0"
        let savedCustomPref = (try? store.getMeta("ai_custom_preference")) ?? ""
        let savedSystemPrompt = (try? store.getMeta("ai_system_prompt")) ?? ""
        let savedDavUrl = (try? store.getMeta("webdav_endpoint_url")) ?? ""
        let savedDavUser = (try? store.getMeta("webdav_username")) ?? ""
        let savedLastSync = (try? store.getMeta("last_sync_at")).flatMap { Int64($0) }
        let savedPeer = (try? store.getMeta("peer_sync_url")) ?? ""

        var prompt: YesterdayPromptState? = nil
        var primaryRule: ReminderRule? = nil
        if let primary = activeTopics.first {
            let rules = (try? store.listReminderRules()) ?? []
            if let hit = rules.first(where: { $0.topicId == primary.id }) {
                primaryRule = hit
            } else {
                let nowMs = DateKeyFormatter.nowMs()
                let devId = (try? store.getDeviceId()) ?? "dev-ios"
                let created = ReminderRule(
                    id: UUIDv7.generate(nowMs: nowMs),
                    topicId: primary.id,
                    enabled: true,
                    strategy: .nextDayMorning,
                    triggerTimeHhmm: "09:30",
                    lookbackHours: 24,
                    updatedAt: nowMs,
                    deviceId: devId
                )
                try? store.upsertReminderRule(created)
                primaryRule = created
            }

            let yMs = DateKeyFormatter.nowMs() - 86_400_000
            let yKey = DateKeyFormatter.formatLocalDateKey(ms: yMs)
            let dismissed = (try? store.getMeta("dismiss_backfill_\(primary.id)_\(yKey)")) == "1"
            let loggedYesterday = entries.contains {
                $0.entry.topicId == primary.id && DateKeyFormatter.formatLocalDateKey(ms: $0.entry.occurredAt) == yKey
            }
            if (primaryRule?.enabled ?? true) && !dismissed && !loggedYesterday {
                prompt = YesterdayPromptState(topic: primary, yesterdayKey: yKey)
            }
        }

        self.allTopics = everyTopic
        self.topics = activeTopics
        self.needsOnboarding = savedOnboarding != "1" && everyTopic.isEmpty
        self.topicSeverityLabels = sevLabelsMap
        self.monthCounts = counts
        self.allEntries = entries
        self.reports = savedReports
        self.yesterdayPrompt = prompt
        self.reminderRule = primaryRule
        self.defaultCityKey = resolvedCity.key
        self.defaultCity = resolvedCity
        self.geocodingConfig = GeocodingConfig(
            provider: GeocodingProvider(rawValue: geoProviderRaw) ?? .nominatim,
            customUrl: geoCustomUrl
        )
        self.qweatherConfig = QWeatherConfig(
            apiHost: qwHost,
            apiKey: KeychainHelper.load(account: "qweather_api_key")
        )
        self.weatherBaselines = (try? store.listWeatherBaselines(cityKey: resolvedCity.key)) ?? []
        self.autoWeatherEnabled = autoWeather
        self.healthSyncEnabled = healthSync
        self.interfaceStyle = InterfaceStyle.resolve((try? store.getMeta("interface_style")) ?? "paper")
        self.themePreference = ThemePreference(rawValue: themeRaw) ?? .system
        self.aiConfig = AiClientConfig(
            baseUrl: savedBaseUrl,
            model: savedModel,
            apiKey: KeychainHelper.load(account: "ai_api_key"),
            timeoutSec: savedTimeoutSec,
            streamEnabled: savedStreamEnabled,
            customPreference: savedCustomPref,
            systemPrompt: savedSystemPrompt
        )
        self.webdavConfig = WebDavConfig(
            endpointUrl: savedDavUrl,
            username: savedDavUser,
            password: KeychainHelper.load(account: "webdav_password"),
            passphrase: KeychainHelper.load(account: "webdav_passphrase")
        )
        self.lastSyncAt = savedLastSync
        self.savedPeerUrl = savedPeer
    }

    public func recordEvent(
        topicId: String,
        occurredAt: EpochMs,
        isBackfill: Bool,
        severity: Int,
        tags: [String],
        note: String,
        overrideCityKey: String? = nil,
        overrideCity: PresetCity? = nil
    ) {
        let nowMs = DateKeyFormatter.nowMs()
        let devId = (try? store.getDeviceId()) ?? "dev-ios"
        let entry = EventEntry(
            id: UUIDv7.generate(nowMs: nowMs),
            topicId: topicId,
            occurredAt: occurredAt,
            recordedAt: nowMs,
            isBackfill: isBackfill,
            severity: severity,
            tags: tags,
            note: note.trimmingCharacters(in: .whitespacesAndNewlines),
            enrichmentStatus: autoWeatherEnabled ? .pending : .done,
            updatedAt: nowMs,
            deviceId: devId,
            syncVersion: 1
        )
        try? store.upsertEntry(entry)
        reload()

        if autoWeatherEnabled || healthSyncEnabled {
            triggerEnrichment(entryId: entry.id, overrideCityKey: overrideCityKey, overrideCity: overrideCity)
        }
    }

    public func updateEntry(
        entryId: String,
        occurredAt: EpochMs,
        severity: Int,
        tags: [String],
        note: String,
        refetchWeather: Bool,
        overrideCityKey: String? = nil
    ) {
        guard var entry = try? store.getEntryById(entryId) else { return }
        entry.occurredAt = occurredAt
        entry.severity = severity
        entry.tags = tags
        entry.note = note.trimmingCharacters(in: .whitespacesAndNewlines)
        entry.updatedAt = DateKeyFormatter.nowMs()
        entry.syncVersion += 1
        try? store.upsertEntry(entry)
        reload()

        if refetchWeather && (autoWeatherEnabled || healthSyncEnabled) {
            triggerEnrichment(entryId: entryId, overrideCityKey: overrideCityKey)
        }
    }

    public func deleteEntry(_ entryId: String) {
        try? store.softDeleteEntry(entryId)
        reload()
    }

    public func triggerEnrichment(entryId: String, overrideCityKey: String? = nil, overrideCity: PresetCity? = nil) {
        let city = overrideCity ?? (overrideCityKey != nil ? PresetCity.lookup(overrideCityKey) : defaultCity)
        let loc = ResolvedLocation.fromCity(city)
        let qw = qweatherConfig
        let fetchWeather = autoWeatherEnabled
        let fetchHealth = healthSyncEnabled && healthService.isAvailable
        let storeRef = store
        let weatherRef = weatherService
        let healthRef = healthService
        enrichingEntryIds.insert(entryId)
        Task {
            if fetchWeather {
                _ = await weatherRef.enrichEntry(store: storeRef, entryId: entryId, location: loc, qweatherConfig: qw)
            }
            if fetchHealth, let entry = try? storeRef.getEntryById(entryId) {
                let metrics = await healthRef.fetchMetrics(for: entry.occurredAt)
                if let rawJson = metrics.toRawPayloadJson() {
                    let nowMs = DateKeyFormatter.nowMs()
                    let devId = (try? storeRef.getDeviceId()) ?? "dev-ios"
                    let isHistorical = (nowMs - entry.occurredAt) > 3 * 3600 * 1000
                    let snap = ContextSnapshot(
                        id: UUIDv7.generate(nowMs: nowMs),
                        entryId: entry.id,
                        providerKey: "device_health",
                        sourceMode: isHistorical ? .historical : .live,
                        capturedAt: nowMs,
                        rawPayloadJson: rawJson,
                        updatedAt: nowMs,
                        deviceId: devId
                    )
                    try? storeRef.upsertContextSnapshot(snap)
                }
            }
            await MainActor.run {
                self.enrichingEntryIds.remove(entryId)
                self.reload()
            }
        }
    }

    public func setHealthSyncEnabled(_ enabled: Bool) {
        try? store.setMeta("health_sync_enabled", value: enabled ? "1" : "0")
        reload()
    }

    public func requestHealthAuthorizationAndTest() async throws -> HealthSnapshotMetrics {
        try await healthService.requestAuthorization()
        setHealthSyncEnabled(true)
        return await healthService.fetchMetrics(for: DateKeyFormatter.nowMs())
    }

    public func testReadTodayHealth() async -> HealthSnapshotMetrics {
        await healthService.fetchMetrics(for: DateKeyFormatter.nowMs())
    }

    public func saveQWeatherConfig(_ config: QWeatherConfig) {
        try? store.setMeta("qweather_api_host", value: config.apiHost.trimmingCharacters(in: .whitespacesAndNewlines))
        KeychainHelper.save(config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines), account: "qweather_api_key")
        reload()
    }

    public func testQWeatherConnection(_ config: QWeatherConfig) async throws {
        try await weatherService.testQWeatherConnection(config: config)
    }

    public func dismissYesterdayPrompt() {
        guard let prompt = yesterdayPrompt else { return }
        try? store.setMeta("dismiss_backfill_\(prompt.topic.id)_\(prompt.yesterdayKey)", value: "1")
        reload()
    }

    public func createTopic(name: String, icon: String, severityScale: Int, quickTags: [String], severityLabels: [String] = []) {
        let nowMs = DateKeyFormatter.nowMs()
        let devId = (try? store.getDeviceId()) ?? "dev-ios"
        let topic = EventTopic(
            id: UUIDv7.generate(nowMs: nowMs),
            name: name.trimmingCharacters(in: .whitespacesAndNewlines),
            icon: icon.isEmpty ? "✦" : icon,
            severityScale: severityScale,
            quickTags: quickTags,
            createdAt: nowMs,
            updatedAt: nowMs,
            deviceId: devId
        )
        try? store.upsertTopic(topic)
        if !severityLabels.isEmpty, let data = try? JSONEncoder().encode(severityLabels), let str = String(data: data, encoding: .utf8) {
            try? store.setMeta("topic_sev_labels:\(topic.id)", value: str)
        }
        reload()
    }

    public func updateTopic(_ topic: EventTopic, name: String? = nil, icon: String? = nil, severityScale: Int? = nil, quickTags: [String]? = nil, isArchived: Bool? = nil, severityLabels: [String]? = nil) {
        var next = topic
        if let name { next.name = name.trimmingCharacters(in: .whitespacesAndNewlines) }
        if let icon { next.icon = icon.isEmpty ? "✦" : icon }
        if let severityScale { next.severityScale = severityScale }
        if let quickTags { next.quickTags = quickTags }
        if let isArchived { next.isArchived = isArchived }
        next.updatedAt = DateKeyFormatter.nowMs()
        next.syncVersion += 1
        try? store.upsertTopic(next)
        if let severityLabels, let data = try? JSONEncoder().encode(severityLabels), let str = String(data: data, encoding: .utf8) {
            try? store.setMeta("topic_sev_labels:\(topic.id)", value: str)
        }
        reload()
    }

    public func deleteTopic(_ topicId: String) {
        try? store.softDeleteTopic(topicId)
        reload()
    }

    public func setDefaultCity(_ key: String) {
        setDefaultCity(PresetCity.lookup(key))
    }

    public func setDefaultCity(_ city: PresetCity) {
        try? store.setMeta("default_city_key", value: city.key)
        if let json = city.encodeJson() {
            try? store.setMeta("default_city_json", value: json)
        }
        reload()
    }

    public func saveGeocodingConfig(_ config: GeocodingConfig) {
        try? store.setMeta("geocoding_provider", value: config.provider.rawValue)
        try? store.setMeta("geocoding_custom_url", value: config.customUrl.trimmingCharacters(in: .whitespacesAndNewlines))
        reload()
    }

    public func searchCities(query: String, override: GeocodingConfig? = nil) async -> [PresetCity] {
        await weatherService.searchCities(query: query, config: override ?? geocodingConfig)
    }

    public func detectCurrentLocation() async throws -> PresetCity {
        let fetcher = OneShotLocationFetcher()
        let loc = try await fetcher.fetch()
        let lat = (loc.coordinate.latitude * 10000).rounded() / 10000
        let lon = (loc.coordinate.longitude * 10000).rounded() / 10000
        var label = "当前位置"
        if let placemarks = try? await CLGeocoder().reverseGeocodeLocation(loc),
           let pm = placemarks.first {
            let candidate = pm.locality ?? pm.subAdministrativeArea ?? pm.administrativeArea
            if let candidate, !candidate.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                label = candidate
            }
        }
        let city = PresetCity(
            key: PresetCity.customKey(latitude: lat, longitude: lon, prefix: "gps"),
            label: label,
            latitude: lat,
            longitude: lon
        )
        setDefaultCity(city)
        return city
    }

    public func setAutoWeather(_ enabled: Bool) {
        try? store.setMeta("auto_weather_enabled", value: enabled ? "1" : "0")
        reload()
    }

    func setInterfaceStyle(_ id: String) {
        let style = InterfaceStyle.resolve(id)
        try? store.setMeta("interface_style", value: style.id)
        interfaceStyle = style
    }

    public func setTheme(_ pref: ThemePreference) {
        try? store.setMeta("theme_preference", value: pref.rawValue)
        themePreference = pref
    }

    public func updateReminderRule(enabled: Bool, strategy: ReminderStrategy, triggerTimeHhmm: String) {
        guard var rule = reminderRule else { return }
        rule.enabled = enabled
        rule.strategy = strategy
        rule.triggerTimeHhmm = triggerTimeHhmm
        rule.updatedAt = DateKeyFormatter.nowMs()
        rule.syncVersion += 1
        try? store.upsertReminderRule(rule)
        reload()
        scheduleLocalNotificationIfAuthorized(rule: rule)
    }

    public func cycleReminderRule() {
        guard var rule = reminderRule else { return }
        if !rule.enabled {
            rule.enabled = true
            rule.strategy = .nextDayMorning
            rule.triggerTimeHhmm = "09:30"
        } else if rule.strategy == .nextDayMorning {
            rule.strategy = .sameDayEvening
            rule.triggerTimeHhmm = "21:00"
        } else {
            rule.enabled = false
        }
        rule.updatedAt = DateKeyFormatter.nowMs()
        rule.syncVersion += 1
        try? store.upsertReminderRule(rule)
        reload()
        scheduleLocalNotificationIfAuthorized(rule: rule)
    }

    private func scheduleLocalNotificationIfAuthorized(rule: ReminderRule) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ["ji-gentle-reminder"])
        guard rule.enabled else { return }
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            let parts = rule.triggerTimeHhmm.split(separator: ":").compactMap { Int($0) }
            var dc = DateComponents()
            dc.hour = parts.first ?? 9
            dc.minute = parts.count > 1 ? parts[1] : 30
            let content = UNMutableNotificationContent()
            content.title = "记"
            content.body = rule.strategy == .nextDayMorning ? "昨天有需要补记的事件吗？" : "睡前顺手记一下今天吧"
            let trigger = UNCalendarNotificationTrigger(dateMatching: dc, repeats: true)
            center.add(UNNotificationRequest(identifier: "ji-gentle-reminder", content: content, trigger: trigger))
        }
    }

    public func saveAiConfig(_ config: AiClientConfig) {
        let clamped = min(600, max(10, config.timeoutSec))
        try? store.setMeta("ai_base_url", value: config.baseUrl.trimmingCharacters(in: .whitespacesAndNewlines))
        try? store.setMeta("ai_model", value: config.model.trimmingCharacters(in: .whitespacesAndNewlines))
        try? store.setMeta("ai_timeout_sec", value: String(clamped))
        try? store.setMeta("ai_stream_enabled", value: config.streamEnabled ? "1" : "0")
        try? store.setMeta("ai_custom_preference", value: config.customPreference.trimmingCharacters(in: .whitespacesAndNewlines))
        try? store.setMeta("ai_system_prompt", value: config.systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines))
        KeychainHelper.save(config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines), account: "ai_api_key")
        reload()
    }

    public func testAiConnection(_ config: AiClientConfig) async throws {
        try await aiClient.testConnection(config: config)
    }

    public func saveWebDavConfig(_ config: WebDavConfig) {
        try? store.setMeta("webdav_endpoint_url", value: config.endpointUrl.trimmingCharacters(in: .whitespacesAndNewlines))
        try? store.setMeta("webdav_username", value: config.username.trimmingCharacters(in: .whitespacesAndNewlines))
        KeychainHelper.save(config.password, account: "webdav_password")
        KeychainHelper.save(config.passphrase.trimmingCharacters(in: .whitespacesAndNewlines), account: "webdav_passphrase")
        reload()
    }

    public func testWebDavConnection(_ config: WebDavConfig) async throws {
        try await webdavClient.testConnection(config: config)
    }

    public func syncNow(_ config: WebDavConfig) async throws -> SyncRunSummary {
        syncing = true
        defer { syncing = false }
        let res = try await webdavClient.sync(store: store, config: config)
        reload()
        return res
    }

    public func startPeerServer(passphrase: String = "") throws {
        stopPeerServer()
        let code = PeerSyncDefaults.generatePairCode()
        let server = try PeerSyncServer(
            store: store,
            preferredPort: PeerSyncDefaults.defaultPort,
            pairCode: code,
            passphrase: passphrase
        ) { [weak self] _ in
            Task { @MainActor in
                self?.reload()
            }
        }
        self.peerServer = server
        self.peerServerUrl = server.lanUrl
        self.peerServerCode = server.pairCode
        self.peerServerQrUri = server.qrUri
        self.peerDiscovery?.setExcludedUrl(server.lanUrl)
    }

    public func stopPeerServer() {
        peerServer?.stop()
        peerServer = nil
        peerServerUrl = nil
        peerServerCode = nil
        peerServerQrUri = nil
        peerDiscovery?.setExcludedUrl(nil)
    }

    public func startPeerDiscovery() {
        guard peerDiscovery == nil else { return }
        peerDiscovery = PeerDiscoveryScanner(
            discoveryPort: PeerSyncDefaults.discoveryPort,
            excludeUrl: peerServerUrl
        ) { [weak self] peers in
            Task { @MainActor in
                self?.discoveredPeers = peers
            }
        }
    }

    public func stopPeerDiscovery() {
        peerDiscovery?.stop()
        peerDiscovery = nil
        discoveredPeers = []
    }

    public func testPeerConnection(url: String, pairCode: String) async throws {
        try? store.setMeta("peer_sync_url", value: url.trimmingCharacters(in: .whitespacesAndNewlines))
        savedPeerUrl = url.trimmingCharacters(in: .whitespacesAndNewlines)
        try await peerClient.ping(baseUrl: url, pairCode: pairCode)
    }

    public func syncWithPeer(url: String, pairCode: String, passphrase: String) async throws -> MergeResult {
        peerSyncing = true
        defer { peerSyncing = false }
        let cleaned = url.trimmingCharacters(in: .whitespacesAndNewlines)
        try? store.setMeta("peer_sync_url", value: cleaned)
        savedPeerUrl = cleaned
        let res = try await peerClient.syncWithPeer(
            store: store,
            baseUrl: cleaned,
            pairCode: pairCode,
            passphrase: passphrase
        )
        reload()
        return res
    }

    public func syncWeatherBaseline(daysBack: Int = 180) async throws -> Int {
        baselineSyncing = true
        defer { baselineSyncing = false }
        let total = try await weatherService.syncWeatherBaseline(store: store, city: defaultCity, daysBack: daysBack)
        reload()
        return total
    }

    public func generateAiReport(
        topic: EventTopic,
        periodType: ReportPeriodType,
        periodKey: String,
        entries: [EntryWithContext],
        crossTopicLinks: [CrossTopicLink],
        includeNotes: Bool = true,
        comparisonJson: String? = nil,
        comparisonLabel: String? = nil,
        comparisonPeriodKey: String? = nil,
        onProgress: (@MainActor (String, Bool) -> Void)? = nil
    ) async throws -> AnalysisReport {
        let digest = comparisonJson ?? JiAnalytics.buildAnalysisDigestJson(
            topicName: topic.name,
            periodType: periodType,
            periodKey: periodKey,
            entries: entries,
            baselines: weatherBaselines,
            crossTopicLinks: crossTopicLinks,
            includeNotes: includeNotes,
            quantified: topic.severityScale > 1
        )
        let userPromptOverride: String? = comparisonLabel.map { label in
            "请对比分析我在「\(label)」关于「\(topic.name)」的两个周期变化（发生频次、程度、环境因素占比与备注线索的异同），并指出可能原因与下阶段可验证项：\n\n\(digest)"
        }
        let markdown = try await aiClient.generateInsightStreaming(
            config: aiConfig,
            digestJson: digest,
            userPromptOverride: userPromptOverride
        ) { partial, isThinking in
            if let onProgress {
                Task { @MainActor in
                    onProgress(partial, isThinking)
                }
            }
        }
        let nowMs = DateKeyFormatter.nowMs()
        let devId = (try? store.getDeviceId()) ?? "dev-ios"
        let report = AnalysisReport(
            id: UUIDv7.generate(nowMs: nowMs),
            topicId: topic.id,
            periodType: periodType,
            periodKey: comparisonPeriodKey ?? periodKey,
            engineType: "ai",
            modelName: aiConfig.model,
            summaryJson: digest,
            markdownContent: markdown,
            createdAt: nowMs,
            updatedAt: nowMs,
            deviceId: devId
        )
        try store.upsertReport(report)
        reload()
        return report
    }

    public func exportJsonBackupText() -> String {
        guard let env = try? store.exportSyncEnvelope(),
              let data = try? JSONEncoder().encode(env),
              let str = String(data: data, encoding: .utf8)
        else { return "{}" }
        return str
    }

    public func exportCsvText() -> String {
        JiAnalytics.exportEntriesToCsv(allEntries)
    }

    public func importJsonBackup(_ data: Data) throws -> MergeResult {
        let env = try JSONDecoder().decode(SyncEnvelope.self, from: data)
        let res = try store.mergeSyncEnvelope(env)
        reload()
        return res
    }
}
