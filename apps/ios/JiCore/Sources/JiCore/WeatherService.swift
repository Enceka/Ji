import Foundation

public enum GeocodingProvider: String, CaseIterable, Codable, Sendable {
    case nominatim
    case openMeteo = "open_meteo"
    case custom

    public var label: String {
        switch self {
        case .nominatim: return "OpenStreetMap"
        case .openMeteo: return "Open-Meteo"
        case .custom: return "自定义"
        }
    }

    public var desc: String {
        switch self {
        case .nominatim: return "精准匹配国内省市区县与同名区分"
        case .openMeteo: return "备用全球地名源"
        case .custom: return "填写自建或第三方搜索地址"
        }
    }
}

public struct GeocodingConfig: Equatable, Sendable {
    public var provider: GeocodingProvider
    public var customUrl: String

    public init(provider: GeocodingProvider = .nominatim, customUrl: String = "") {
        self.provider = provider
        self.customUrl = customUrl
    }
}

public struct ResolvedLocation: Equatable, Sendable {
    public var latitude: Double
    public var longitude: Double
    public var label: String

    public init(latitude: Double, longitude: Double, label: String) {
        self.latitude = latitude
        self.longitude = longitude
        self.label = label
    }

    public static func fromCity(_ city: PresetCity) -> ResolvedLocation {
        ResolvedLocation(latitude: city.latitude, longitude: city.longitude, label: city.label)
    }
}

/// Open-Meteo real-time / historical weather, AQI, and daily baseline fetcher using native URLSession.
public final class WeatherService: @unchecked Sendable {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func enrichEntry(
        store: SQLiteStore,
        entryId: String,
        location: ResolvedLocation,
        nowMs: EpochMs = DateKeyFormatter.nowMs()
    ) async -> Bool {
        guard var entry = try? store.getEntryById(entryId) else { return false }
        let devId = (try? store.getDeviceId()) ?? "dev-ios"
        let ageMs = nowMs - entry.occurredAt
        let isHistorical = ageMs > 6 * 3600 * 1000
        let mode: ContextSourceMode = isHistorical ? .historical : .live

        var anySuccess = false

        if let weatherSnap = await fetchWeather(
            entryId: entry.id,
            occurredAt: entry.occurredAt,
            mode: mode,
            location: location,
            deviceId: devId,
            nowMs: nowMs
        ) {
            try? store.upsertContextSnapshot(weatherSnap)
            anySuccess = true
        }

        if let aqiSnap = await fetchAirQuality(
            entryId: entry.id,
            occurredAt: entry.occurredAt,
            mode: mode,
            location: location,
            deviceId: devId,
            nowMs: nowMs
        ) {
            try? store.upsertContextSnapshot(aqiSnap)
            anySuccess = true
        }

        entry.enrichmentStatus = anySuccess ? .done : .failed
        entry.updatedAt = DateKeyFormatter.nowMs()
        entry.syncVersion += 1
        try? store.upsertEntry(entry)
        return anySuccess
    }

    private func fetchWeather(
        entryId: String,
        occurredAt: EpochMs,
        mode: ContextSourceMode,
        location: ResolvedLocation,
        deviceId: String,
        nowMs: EpochMs
    ) async -> ContextSnapshot? {
        let dateKey = DateKeyFormatter.formatLocalDateKey(ms: occurredAt)
        let urlStr: String
        if mode == .live {
            urlStr = "https://api.open-meteo.com/v1/forecast?latitude=\(location.latitude)&longitude=\(location.longitude)&current=temperature_2m,relative_humidity_2m,surface_pressure,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1"
        } else {
            urlStr = "https://archive-api.open-meteo.com/v1/archive?latitude=\(location.latitude)&longitude=\(location.longitude)&start_date=\(dateKey)&end_date=\(dateKey)&daily=temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,weather_code&timezone=auto"
        }

        guard let url = URL(string: urlStr),
              let (data, resp) = try? await session.data(from: url),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }

        var tempC: Double?
        var humidity: Double?
        var pressure: Double?
        var tempDelta: Double?
        var weatherCode: String?

        if mode == .live, let current = root["current"] as? [String: Any] {
            tempC = current["temperature_2m"] as? Double
            humidity = current["relative_humidity_2m"] as? Double
            pressure = current["surface_pressure"] as? Double
            if let wc = current["weather_code"] as? Int { weatherCode = String(wc) }
        }

        if let daily = root["daily"] as? [String: Any] {
            let maxArr = daily["temperature_2m_max"] as? [Double?]
            let minArr = daily["temperature_2m_min"] as? [Double?]
            if let hi = maxArr?.first ?? nil, let lo = minArr?.first ?? nil {
                tempDelta = ((hi - lo) * 10.0).rounded() / 10.0
                if tempC == nil {
                    tempC = (((hi + lo) / 2.0) * 10.0).rounded() / 10.0
                }
            }
            if humidity == nil, let hArr = daily["relative_humidity_2m_mean"] as? [Double?], let h = hArr.first ?? nil {
                humidity = h
            }
            if weatherCode == nil, let wArr = daily["weather_code"] as? [Int?], let w = wArr.first ?? nil {
                weatherCode = String(w)
            }
        }

        return ContextSnapshot(
            id: UUIDv7.generate(nowMs: nowMs),
            entryId: entryId,
            providerKey: "open_meteo_weather",
            sourceMode: mode,
            capturedAt: nowMs,
            latitude: location.latitude,
            longitude: location.longitude,
            locationLabel: location.label,
            temperatureC: tempC,
            humidityPct: humidity,
            pressureHpa: pressure,
            tempDelta24hC: tempDelta,
            aqi: nil,
            pm25: nil,
            weatherCode: weatherCode,
            rawPayloadJson: nil,
            updatedAt: nowMs,
            deletedAt: nil,
            deviceId: deviceId,
            syncVersion: 1
        )
    }

    private func fetchAirQuality(
        entryId: String,
        occurredAt: EpochMs,
        mode: ContextSourceMode,
        location: ResolvedLocation,
        deviceId: String,
        nowMs: EpochMs
    ) async -> ContextSnapshot? {
        let dateKey = DateKeyFormatter.formatLocalDateKey(ms: occurredAt)
        let urlStr = mode == .live
            ? "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=\(location.latitude)&longitude=\(location.longitude)&current=pm2_5,us_aqi&timezone=auto"
            : "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=\(location.latitude)&longitude=\(location.longitude)&start_date=\(dateKey)&end_date=\(dateKey)&hourly=pm2_5,us_aqi&timezone=auto"

        guard let url = URL(string: urlStr),
              let (data, resp) = try? await session.data(from: url),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }

        var pm25: Double?
        var aqi: Int?

        if mode == .live, let current = root["current"] as? [String: Any] {
            pm25 = current["pm2_5"] as? Double
            if let a = current["us_aqi"] as? Double { aqi = Int(a.rounded()) }
            else if let a = current["us_aqi"] as? Int { aqi = a }
        } else if let hourly = root["hourly"] as? [String: Any] {
            let pmArr = (hourly["pm2_5"] as? [Any])?.compactMap { $0 as? Double } ?? []
            if !pmArr.isEmpty {
                pm25 = ((pmArr.reduce(0, +) / Double(pmArr.count)) * 10.0).rounded() / 10.0
            }
            let aqiArr = (hourly["us_aqi"] as? [Any])?.compactMap { ($0 as? Double) ?? ($0 as? Int).map(Double.init) } ?? []
            if !aqiArr.isEmpty {
                aqi = Int((aqiArr.reduce(0, +) / Double(aqiArr.count)).rounded())
            }
        }

        guard pm25 != nil || aqi != nil else { return nil }

        return ContextSnapshot(
            id: UUIDv7.generate(nowMs: nowMs),
            entryId: entryId,
            providerKey: "open_meteo_aqi",
            sourceMode: mode,
            capturedAt: nowMs,
            latitude: location.latitude,
            longitude: location.longitude,
            locationLabel: location.label,
            aqi: aqi,
            pm25: pm25,
            updatedAt: nowMs,
            deletedAt: nil,
            deviceId: deviceId,
            syncVersion: 1
        )
    }

    public func searchCities(query: String, config: GeocodingConfig = GeocodingConfig()) async -> [PresetCity] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return PresetCity.all }

        let localHits = PresetCity.all.filter {
            $0.label.localizedCaseInsensitiveContains(q) || $0.key.localizedCaseInsensitiveContains(q)
        }

        guard let encoded = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) else {
            return localHits
        }

        let urlStr: String
        switch config.provider {
        case .custom:
            let tpl = config.customUrl.trimmingCharacters(in: .whitespacesAndNewlines)
            if tpl.isEmpty {
                urlStr = "https://nominatim.openstreetmap.org/search?q=\(encoded)&format=json&addressdetails=1&accept-language=zh-CN&dedupe=1&limit=8"
            } else if tpl.contains("{query}") {
                urlStr = tpl.replacingOccurrences(of: "{query}", with: encoded)
            } else {
                urlStr = "\(tpl)\(tpl.contains("?") ? "&" : "?")q=\(encoded)"
            }
        case .openMeteo:
            urlStr = "https://geocoding-api.open-meteo.com/v1/search?name=\(encoded)&count=8&language=zh&format=json"
        case .nominatim:
            urlStr = "https://nominatim.openstreetmap.org/search?q=\(encoded)&format=json&addressdetails=1&accept-language=zh-CN&dedupe=1&limit=8"
        }

        guard let url = URL(string: urlStr) else { return localHits }
        var req = URLRequest(url: url)
        req.setValue("JiApp/2.0", forHTTPHeaderField: "User-Agent")

        guard let (data, resp) = try? await session.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let json = try? JSONSerialization.jsonObject(with: data)
        else {
            return localHits
        }

        if let arr = json as? [[String: Any]] {
            let adminOnly = arr.filter {
                let cls = ($0["class"] as? String) ?? ""
                return cls == "boundary" || cls == "place"
            }
            let pool = adminOnly.isEmpty ? arr : adminOnly
            var seen = Set<String>()
            var out: [PresetCity] = []
            for item in pool {
                guard let latStr = item["lat"] as? String, let lat = Double(latStr),
                      let lonStr = item["lon"] as? String, let lon = Double(lonStr)
                else { continue }
                let displayName = (item["display_name"] as? String) ?? ""
                let rawName = ((item["name"] as? String) ?? displayName.components(separatedBy: ",").first ?? "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                guard !rawName.isEmpty else { continue }
                let label = rawName.components(separatedBy: "/").first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? rawName
                let parts = displayName
                    .components(separatedBy: ",")
                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty && $0 != rawName && $0 != label && !($0.count >= 4 && $0.count <= 6 && $0.allSatisfy(\.isNumber)) }
                let region = parts.isEmpty ? nil : parts.prefix(3).joined(separator: " · ")
                let dedupe = "\(label)|\(region ?? "")"
                if seen.contains(dedupe) { continue }
                seen.insert(dedupe)
                out.append(PresetCity(
                    key: PresetCity.customKey(latitude: lat, longitude: lon),
                    label: label,
                    latitude: (lat * 10000).rounded() / 10000,
                    longitude: (lon * 10000).rounded() / 10000,
                    region: region
                ))
            }
            return out.isEmpty ? localHits : out
        }

        if let root = json as? [String: Any], let results = root["results"] as? [[String: Any]] {
            let remoteHits: [PresetCity] = results.compactMap { item in
                guard let name = item["name"] as? String,
                      let lat = item["latitude"] as? Double,
                      let lon = item["longitude"] as? Double
                else { return nil }
                let parts = [item["admin2"] as? String, item["admin1"] as? String, item["country"] as? String]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty && $0 != name }
                let region = parts.isEmpty ? nil : Array(NSOrderedSet(array: parts)).compactMap { $0 as? String }.joined(separator: " · ")
                return PresetCity(
                    key: PresetCity.customKey(latitude: lat, longitude: lon),
                    label: name,
                    latitude: (lat * 10000).rounded() / 10000,
                    longitude: (lon * 10000).rounded() / 10000,
                    region: region
                )
            }
            return remoteHits.isEmpty ? localHits : remoteHits
        }

        return localHits
    }

    public func syncWeatherBaseline(
        store: SQLiteStore,
        city: PresetCity,
        daysBack: Int = 180,
        nowMs: EpochMs = DateKeyFormatter.nowMs()
    ) async throws -> Int {
        let endMs = nowMs - 86_400_000
        let startMs = endMs - Int64(max(14, daysBack)) * 86_400_000
        let startDate = DateKeyFormatter.formatLocalDateKey(ms: startMs)
        let endDate = DateKeyFormatter.formatLocalDateKey(ms: endMs)

        let urlStr = "https://archive-api.open-meteo.com/v1/archive?latitude=\(city.latitude)&longitude=\(city.longitude)&start_date=\(startDate)&end_date=\(endDate)&daily=temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean&timezone=auto"
        guard let url = URL(string: urlStr) else { return 0 }
        let (data, resp) = try await session.data(from: url)
        guard (resp as? HTTPURLResponse)?.statusCode == 200,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let daily = root["daily"] as? [String: Any],
              let dates = daily["time"] as? [String]
        else { return 0 }

        let maxArr = daily["temperature_2m_max"] as? [Any] ?? []
        let minArr = daily["temperature_2m_min"] as? [Any] ?? []
        let humArr = daily["relative_humidity_2m_mean"] as? [Any] ?? []
        let devId = try store.getDeviceId()

        var rows: [DailyWeatherBaseline] = []
        for (i, dateKey) in dates.enumerated() {
            let hi = i < maxArr.count ? (maxArr[i] as? Double) : nil
            let lo = i < minArr.count ? (minArr[i] as? Double) : nil
            let hum = i < humArr.count ? (humArr[i] as? Double) : nil
            let delta = (hi != nil && lo != nil) ? (((hi! - lo!) * 10.0).rounded() / 10.0) : nil
            rows.append(DailyWeatherBaseline(
                id: UUIDv7.generate(nowMs: nowMs + Int64(i)),
                cityKey: city.key,
                dateKey: dateKey,
                tempMinC: lo,
                tempMaxC: hi,
                tempDeltaC: delta,
                humidityMeanPct: hum,
                pm25Mean: nil,
                updatedAt: nowMs,
                deletedAt: nil,
                deviceId: devId,
                syncVersion: 1
            ))
        }

        try store.upsertWeatherBaselines(rows)
        return try store.listWeatherBaselines(cityKey: city.key).count
    }
}
