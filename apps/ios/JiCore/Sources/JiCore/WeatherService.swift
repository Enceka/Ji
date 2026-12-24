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

public struct QWeatherConfig: Equatable, Sendable {
    public var apiHost: String
    public var apiKey: String

    public init(apiHost: String = "", apiKey: String = "") {
        self.apiHost = apiHost
        self.apiKey = apiKey
    }

    public var isConfigured: Bool {
        !normalizedHost.isEmpty && !apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    public var normalizedHost: String {
        let trimmed = apiHost.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if trimmed.isEmpty { return "" }
        if trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") { return trimmed }
        return "https://\(trimmed)"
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
        qweatherConfig: QWeatherConfig = QWeatherConfig(),
        nowMs: EpochMs = DateKeyFormatter.nowMs()
    ) async -> Bool {
        guard var entry = try? store.getEntryById(entryId) else { return false }
        let devId = (try? store.getDeviceId()) ?? "dev-ios"
        let ageMs = nowMs - entry.occurredAt
        let isHistorical = ageMs > 6 * 3600 * 1000
        let mode: ContextSourceMode = isHistorical ? .historical : .live

        var anySuccess = false

        if !isHistorical && qweatherConfig.isConfigured,
           let qwSnap = await fetchQWeatherLive(
               entryId: entry.id,
               location: location,
               config: qweatherConfig,
               deviceId: devId,
               nowMs: nowMs
           ) {
            try? store.upsertContextSnapshot(qwSnap)
            anySuccess = true
        }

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

    public func testQWeatherConnection(config: QWeatherConfig) async throws {
        let host = config.normalizedHost
        let key = config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !host.isEmpty else { throw RemoteServiceError.message("请先填写和风天气接口域名（API Host）") }
        guard !key.isEmpty else { throw RemoteServiceError.message("请先填写和风天气 API 密钥") }
        guard let url = URL(string: "\(host)/weather/v1/current/39.90/116.41?lang=zh") else {
            throw RemoteServiceError.message("接口域名格式有误")
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        req.setValue(key, forHTTPHeaderField: "X-QW-Api-Key")
        let (data, resp) = try await session.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 {
            throw RemoteServiceError.message("和风天气密钥无效或 API Host 未授权，请核对控制台配置")
        }
        guard (200..<300).contains(code),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let tempObj = json["temperature"] as? [String: Any],
              tempObj["value"] != nil
        else {
            throw RemoteServiceError.message("和风天气连接失败（状态码 \(code)）")
        }
    }

    private func fetchQWeatherLive(
        entryId: String,
        location: ResolvedLocation,
        config: QWeatherConfig,
        deviceId: String,
        nowMs: EpochMs
    ) async -> ContextSnapshot? {
        let host = config.normalizedHost
        let key = config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !host.isEmpty, !key.isEmpty else { return nil }
        let latStr = String(format: "%.2f", location.latitude)
        let lonStr = String(format: "%.2f", location.longitude)

        let sessionRef = self.session
        let getJson: @Sendable (String) async -> [String: Any]? = { path in
            guard let url = URL(string: "\(host)\(path)") else { return nil }
            var req = URLRequest(url: url)
            req.timeoutInterval = 12
            req.setValue(key, forHTTPHeaderField: "X-QW-Api-Key")
            guard let (data, resp) = try? await sessionRef.data(for: req),
                  (resp as? HTTPURLResponse)?.statusCode == 200,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            else { return nil }
            return obj
        }

        async let wTask = getJson("/weather/v1/current/\(latStr)/\(lonStr)?lang=zh")
        async let aTask = getJson("/airquality/v1/current/\(latStr)/\(lonStr)?lang=zh")
        async let iTask = getJson("/v7/indices/1d?type=7,9&location=\(lonStr),\(latStr)&lang=zh")
        let (wJson, aJson, iJson) = await (wTask, aTask, iTask)

        var tempC: Double?
        var humPct: Double?
        var pressHpa: Double?
        var aqi: Int?
        var pm25: Double?
        var ext: [String: Any] = ["endpoint": "qweather"]

        func asDouble(_ val: Any?) -> Double? {
            if let d = val as? Double { return d }
            if let i = val as? Int { return Double(i) }
            return nil
        }

        if let w = wJson {
            if let v = asDouble((w["temperature"] as? [String: Any])?["value"]) {
                tempC = (v * 10.0).rounded() / 10.0
            }
            if let v = asDouble((w["feelsLike"] as? [String: Any])?["value"]) {
                ext["apparentTempC"] = (v * 10.0).rounded() / 10.0
            }
            if let h = asDouble(w["humidity"]) {
                humPct = h <= 1.0 ? (h * 100.0).rounded() : h.rounded()
            }
            if let v = asDouble((w["pressure"] as? [String: Any])?["value"]) {
                pressHpa = (v * 10.0).rounded() / 10.0
            }
            if let v = asDouble((w["dewPoint"] as? [String: Any])?["value"]) {
                ext["dewPointC"] = (v * 10.0).rounded() / 10.0
            }
            if let wind = w["wind"] as? [String: Any],
               let spd = wind["speed"] as? [String: Any],
               let v = asDouble(spd["value"]) {
                let unit = (spd["unit"] as? String) ?? ""
                let kmh = unit == "m/s" ? v * 3.6 : v
                ext["windSpeedKmh"] = (kmh * 10.0).rounded() / 10.0
            }
            if let precip = w["precipitation"] as? [String: Any],
               let amt = precip["amount"] as? [String: Any],
               let v = asDouble(amt["value"]) {
                ext["precipitationMm"] = v
            }
            if let uv = asDouble(w["uvIndex"]) {
                ext["uvIndex"] = uv
            }
            if let cond = w["condition"] as? [String: Any],
               let t = cond["text"] as? String, !t.isEmpty {
                ext["weatherText"] = t
            }
        }

        if let a = aJson {
            if let indexes = a["indexes"] as? [[String: Any]], !indexes.isEmpty {
                let cn = indexes.first(where: { ($0["code"] as? String) == "cn-mee" }) ?? indexes[0]
                if let v = asDouble(cn["aqi"]) { aqi = Int(v.rounded()) }
            }
            if let pollutants = a["pollutants"] as? [[String: Any]] {
                for pol in pollutants {
                    guard let code = pol["code"] as? String,
                          let conc = pol["concentration"] as? [String: Any],
                          let v = asDouble(conc["value"])
                    else { continue }
                    let r = (v * 10.0).rounded() / 10.0
                    switch code {
                    case "pm2p5": pm25 = r
                    case "pm10": ext["pm10"] = r
                    case "o3": ext["ozone"] = r
                    case "no2": ext["no2"] = r
                    default: break
                    }
                }
            }
        }

        if (iJson?["code"] as? String) == "200", let daily = iJson?["daily"] as? [[String: Any]] {
            for item in daily {
                let t = item["type"] as? String
                if t == "7" {
                    if let s = item["level"] as? String, let v = Int(s) { ext["allergyLevel"] = v }
                    if let c = item["category"] as? String, !c.isEmpty { ext["allergyCategory"] = c }
                } else if t == "9" {
                    if let s = item["level"] as? String, let v = Int(s) { ext["fluLevel"] = v }
                    if let c = item["category"] as? String, !c.isEmpty { ext["fluCategory"] = c }
                }
            }
        }

        guard tempC != nil || humPct != nil || aqi != nil || pm25 != nil || ext["allergyLevel"] != nil else {
            return nil
        }

        let rawJson = (try? JSONSerialization.data(withJSONObject: ext)).flatMap { String(data: $0, encoding: .utf8) }
        return ContextSnapshot(
            id: UUIDv7.generate(nowMs: nowMs),
            entryId: entryId,
            providerKey: "qweather_live",
            sourceMode: .live,
            capturedAt: nowMs,
            latitude: location.latitude,
            longitude: location.longitude,
            locationLabel: location.label,
            temperatureC: tempC,
            humidityPct: humPct,
            pressureHpa: pressHpa,
            tempDelta24hC: nil,
            aqi: aqi,
            pm25: pm25,
            weatherCode: nil,
            rawPayloadJson: rawJson,
            updatedAt: nowMs,
            deletedAt: nil,
            deviceId: deviceId,
            syncVersion: 1
        )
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
        let prevDateKey = DateKeyFormatter.formatLocalDateKey(ms: occurredAt - 86_400_000)
        let urlStr: String
        if mode == .live {
            urlStr = "https://api.open-meteo.com/v1/forecast?latitude=\(location.latitude)&longitude=\(location.longitude)&current=temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,surface_pressure,precipitation,wind_speed_10m,weather_code&hourly=surface_pressure&daily=temperature_2m_max,temperature_2m_min,uv_index_max&timezone=auto&past_days=1&forecast_days=1"
        } else {
            urlStr = "https://archive-api.open-meteo.com/v1/archive?latitude=\(location.latitude)&longitude=\(location.longitude)&start_date=\(prevDateKey)&end_date=\(dateKey)&daily=temperature_2m_max,temperature_2m_min,apparent_temperature_mean,relative_humidity_2m_mean,dew_point_2m_mean,surface_pressure_mean,precipitation_sum,wind_speed_10m_max,weather_code&timezone=auto"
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
        var ext: [String: Any] = ["endpoint": mode == .live ? "forecast" : "archive"]

        if mode == .live, let current = root["current"] as? [String: Any] {
            tempC = current["temperature_2m"] as? Double
            humidity = current["relative_humidity_2m"] as? Double
            pressure = current["surface_pressure"] as? Double
            if let v = current["apparent_temperature"] as? Double { ext["apparentTempC"] = v }
            if let v = current["dew_point_2m"] as? Double { ext["dewPointC"] = v }
            if let v = current["precipitation"] as? Double { ext["precipitationMm"] = v }
            if let v = current["wind_speed_10m"] as? Double { ext["windSpeedKmh"] = v }
            if let wc = current["weather_code"] as? Int { weatherCode = String(wc) }
            if let pNow = pressure,
               let hourly = root["hourly"] as? [String: Any],
               let pArr = (hourly["surface_pressure"] as? [Any])?.compactMap({ $0 as? Double }),
               let pPrev = pArr.first {
                ext["pressureDelta24hHpa"] = ((pNow - pPrev) * 10.0).rounded() / 10.0
            }
        }

        if let daily = root["daily"] as? [String: Any] {
            let maxArr = (daily["temperature_2m_max"] as? [Any])?.compactMap { $0 as? Double } ?? []
            let minArr = (daily["temperature_2m_min"] as? [Any])?.compactMap { $0 as? Double } ?? []
            if let hi = maxArr.last, let lo = minArr.last {
                tempDelta = ((hi - lo) * 10.0).rounded() / 10.0
                if tempC == nil {
                    tempC = (((hi + lo) / 2.0) * 10.0).rounded() / 10.0
                }
            }
            if humidity == nil, let hArr = (daily["relative_humidity_2m_mean"] as? [Any])?.compactMap({ $0 as? Double }), let h = hArr.last {
                humidity = h
            }
            if weatherCode == nil, let wArr = (daily["weather_code"] as? [Any])?.compactMap({ $0 as? Int }), let w = wArr.last {
                weatherCode = String(w)
            }
            if let uvArr = (daily["uv_index_max"] as? [Any])?.compactMap({ $0 as? Double }), let uv = uvArr.last {
                ext["uvIndex"] = uv
            }
            if mode == .historical {
                if let pArr = (daily["surface_pressure_mean"] as? [Any])?.compactMap({ $0 as? Double }), let pLast = pArr.last {
                    pressure = pLast
                    if pArr.count >= 2 {
                        ext["pressureDelta24hHpa"] = ((pLast - pArr[pArr.count - 2]) * 10.0).rounded() / 10.0
                    }
                }
                if let arr = (daily["apparent_temperature_mean"] as? [Any])?.compactMap({ $0 as? Double }), let v = arr.last {
                    ext["apparentTempC"] = v
                }
                if let arr = (daily["dew_point_2m_mean"] as? [Any])?.compactMap({ $0 as? Double }), let v = arr.last {
                    ext["dewPointC"] = v
                }
                if let arr = (daily["precipitation_sum"] as? [Any])?.compactMap({ $0 as? Double }), let v = arr.last {
                    ext["precipitationMm"] = v
                }
                if let arr = (daily["wind_speed_10m_max"] as? [Any])?.compactMap({ $0 as? Double }), let v = arr.last {
                    ext["windSpeedKmh"] = v
                }
            }
        }

        let rawJson = (try? JSONSerialization.data(withJSONObject: ext)).flatMap { String(data: $0, encoding: .utf8) }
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
            rawPayloadJson: rawJson,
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
        let vars = "pm2_5,pm10,dust,ozone,nitrogen_dioxide,uv_index,us_aqi"
        let urlStr = mode == .live
            ? "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=\(location.latitude)&longitude=\(location.longitude)&current=\(vars)&timezone=auto"
            : "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=\(location.latitude)&longitude=\(location.longitude)&start_date=\(dateKey)&end_date=\(dateKey)&hourly=\(vars)&timezone=auto"

        guard let url = URL(string: urlStr),
              let (data, resp) = try? await session.data(from: url),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return nil }

        var pm25: Double?
        var aqi: Int?
        var ext: [String: Any] = ["endpoint": "air-quality"]

        func avg(_ key: String, in dict: [String: Any]) -> Double? {
            let vals = (dict[key] as? [Any])?.compactMap { ($0 as? Double) ?? ($0 as? Int).map(Double.init) } ?? []
            guard !vals.isEmpty else { return nil }
            return ((vals.reduce(0, +) / Double(vals.count)) * 10.0).rounded() / 10.0
        }

        if mode == .live, let current = root["current"] as? [String: Any] {
            pm25 = current["pm2_5"] as? Double
            if let a = current["us_aqi"] as? Double { aqi = Int(a.rounded()) }
            else if let a = current["us_aqi"] as? Int { aqi = a }
            if let v = current["pm10"] as? Double { ext["pm10"] = v }
            if let v = current["dust"] as? Double { ext["dust"] = v }
            if let v = current["ozone"] as? Double { ext["ozone"] = v }
            if let v = current["nitrogen_dioxide"] as? Double { ext["no2"] = v }
            if let v = current["uv_index"] as? Double { ext["uvIndex"] = v }
        } else if let hourly = root["hourly"] as? [String: Any] {
            pm25 = avg("pm2_5", in: hourly)
            if let a = avg("us_aqi", in: hourly) { aqi = Int(a.rounded()) }
            if let v = avg("pm10", in: hourly) { ext["pm10"] = v }
            if let v = avg("dust", in: hourly) { ext["dust"] = v }
            if let v = avg("ozone", in: hourly) { ext["ozone"] = v }
            if let v = avg("nitrogen_dioxide", in: hourly) { ext["no2"] = v }
            if let v = avg("uv_index", in: hourly) { ext["uvIndex"] = v }
        }

        guard pm25 != nil || aqi != nil || ext["pm10"] != nil || ext["dust"] != nil else { return nil }

        let rawJson = (try? JSONSerialization.data(withJSONObject: ext)).flatMap { String(data: $0, encoding: .utf8) }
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
            rawPayloadJson: rawJson,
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
