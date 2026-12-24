import Foundation

public struct AiClientConfig: Equatable, Sendable {
    public static let defaultSystemPrompt = """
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
    """

    public var baseUrl: String
    public var model: String
    public var apiKey: String
    public var timeoutSec: Int
    public var streamEnabled: Bool
    public var customPreference: String
    public var systemPrompt: String

    public init(
        baseUrl: String = "https://api.deepseek.com/v1",
        model: String = "deepseek-chat",
        apiKey: String = "",
        timeoutSec: Int = 120,
        streamEnabled: Bool = true,
        customPreference: String = "",
        systemPrompt: String = ""
    ) {
        self.baseUrl = baseUrl
        self.model = model
        self.apiKey = apiKey
        self.timeoutSec = min(600, max(10, timeoutSec))
        self.streamEnabled = streamEnabled
        self.customPreference = customPreference
        self.systemPrompt = systemPrompt
    }

    public func resolvedSystemPrompt() -> String {
        let trimmedBase = systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        let base = trimmedBase.isEmpty ? Self.defaultSystemPrompt : trimmedBase
        let pref = customPreference.trimmingCharacters(in: .whitespacesAndNewlines)
        return pref.isEmpty ? base : "\(base)\n\n用户补充偏好：\n\(pref)"
    }
}

public struct WebDavConfig: Equatable, Sendable {
    public var endpointUrl: String
    public var username: String
    public var password: String
    public var passphrase: String

    public init(
        endpointUrl: String = "",
        username: String = "",
        password: String = "",
        passphrase: String = ""
    ) {
        self.endpointUrl = endpointUrl
        self.username = username
        self.password = password
        self.passphrase = passphrase
    }
}

public enum RemoteServiceError: Error, LocalizedError {
    case message(String)
    case conflict412

    public var errorDescription: String? {
        switch self {
        case .message(let m): return m
        case .conflict412: return "远端数据已更新，请重试同步"
        }
    }
}

public final class AiAnalysisClient: @unchecked Sendable {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    private func isLocalEndpoint(_ baseUrl: String) -> Bool {
        let lower = baseUrl.lowercased()
        if lower.hasPrefix("http://localhost") || lower.hasPrefix("http://127.0.0.1") || lower.hasPrefix("https://localhost") {
            return true
        }
        guard let host = URL(string: lower)?.host else { return false }
        if host == "localhost" || host == "127.0.0.1" || host == "::1" || host.hasSuffix(".local") { return true }
        if host.hasPrefix("192.168.") || host.hasPrefix("10.") { return true }
        if host.hasPrefix("172.") {
            let parts = host.split(separator: ".")
            if parts.count >= 2, let second = Int(parts[1]), (16...31).contains(second) { return true }
        }
        return false
    }

    private func makeRequest(config: AiClientConfig, body: [String: Any], timeout: TimeInterval = 30) throws -> URLRequest {
        let base = config.baseUrl.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let model = config.model.trimmingCharacters(in: .whitespacesAndNewlines)
        let key = config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !base.isEmpty else { throw RemoteServiceError.message("请先填写模型接口地址") }
        guard !model.isEmpty else { throw RemoteServiceError.message("请先填写模型名称") }
        if key.isEmpty && !isLocalEndpoint(base) {
            throw RemoteServiceError.message("请先在设置中填写 API 密钥")
        }
        let endpoint = base.hasSuffix("/chat/completions") ? base : "\(base)/chat/completions"
        guard let url = URL(string: endpoint) else {
            throw RemoteServiceError.message("模型接口地址格式有误")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = timeout
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(key.isEmpty ? "local-ollama" : key)", forHTTPHeaderField: "Authorization")
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        return req
    }

    public func testConnection(config: AiClientConfig) async throws {
        let timeoutSec = min(600, max(10, config.timeoutSec))
        let req = try makeRequest(config: config, body: [
            "model": config.model.trimmingCharacters(in: .whitespacesAndNewlines),
            "max_tokens": 16,
            "temperature": 0,
            "stream": false,
            "messages": [["role": "user", "content": "ok"]],
        ], timeout: TimeInterval(timeoutSec))
        let data: Data
        let resp: URLResponse
        do {
            (data, resp) = try await session.data(for: req)
        } catch let err as URLError where err.code == .timedOut {
            throw RemoteServiceError.message("请求超时（超过 \(timeoutSec) 秒），可在 AI 设置中调大超时时长")
        } catch {
            throw RemoteServiceError.message("网络连接失败，请检查接口地址或网络状态")
        }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 {
            throw RemoteServiceError.message("API 密钥无效或无权限")
        }
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        if !(200..<300).contains(code) {
            let errMsg = (json?["error"] as? [String: Any])?["message"] as? String
            let detail = errMsg.map { "：\($0)" } ?? ""
            throw RemoteServiceError.message("接口请求失败（状态码 \(code)）\(detail)")
        }
        guard let choices = json?["choices"] as? [[String: Any]],
              let msg = choices.first?["message"] as? [String: Any],
              (msg["content"] is String || msg["reasoning_content"] is String)
        else {
            throw RemoteServiceError.message("连接已到达，但响应格式不兼容 OpenAI 协议")
        }
    }

    public func generateInsight(config: AiClientConfig, digestJson: String, userPromptOverride: String? = nil) async throws -> String {
        let timeoutSec = min(600, max(10, config.timeoutSec))
        let systemPrompt = config.resolvedSystemPrompt()
        let userPrompt = userPromptOverride
            ?? "以下是本周期的脱敏统计摘要与备注样本 JSON，请据此生成规律总结：\n\n\(digestJson)"

        let req = try makeRequest(config: config, body: [
            "model": config.model.trimmingCharacters(in: .whitespacesAndNewlines),
            "temperature": 0.3,
            "stream": false,
            "messages": [
                ["role": "system", "content": systemPrompt],
                ["role": "user", "content": userPrompt],
            ],
        ], timeout: TimeInterval(timeoutSec))
        let data: Data
        let resp: URLResponse
        do {
            (data, resp) = try await session.data(for: req)
        } catch let err as URLError where err.code == .timedOut {
            throw RemoteServiceError.message("请求超时（超过 \(timeoutSec) 秒），可在 AI 设置中调大超时时长")
        } catch {
            throw RemoteServiceError.message("网络连接失败，请检查接口地址或网络状态")
        }
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 {
            throw RemoteServiceError.message("API 密钥无效或无权限")
        }
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        if !(200..<300).contains(code) {
            let errMsg = (json?["error"] as? [String: Any])?["message"] as? String
            let detail = errMsg.map { "：\($0)" } ?? ""
            throw RemoteServiceError.message("接口请求失败（状态码 \(code)）\(detail)")
        }
        guard let choices = json?["choices"] as? [[String: Any]],
              let content = (choices.first?["message"] as? [String: Any])?["content"] as? String,
              !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            throw RemoteServiceError.message("模型未返回有效文本内容")
        }
        return content.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public func generateInsightStreaming(
        config: AiClientConfig,
        digestJson: String,
        userPromptOverride: String? = nil,
        onProgress: @escaping @Sendable (String, Bool) -> Void
    ) async throws -> String {
        if !config.streamEnabled {
            let text = try await generateInsight(
                config: config,
                digestJson: digestJson,
                userPromptOverride: userPromptOverride
            )
            onProgress(text, false)
            return text
        }
        let timeoutSec = min(600, max(10, config.timeoutSec))
        let systemPrompt = config.resolvedSystemPrompt()
        let userPrompt = userPromptOverride
            ?? "以下是本周期的脱敏统计摘要与备注样本 JSON，请据此生成规律总结：\n\n\(digestJson)"

        var req = try makeRequest(config: config, body: [
            "model": config.model.trimmingCharacters(in: .whitespacesAndNewlines),
            "temperature": 0.3,
            "stream": true,
            "messages": [
                ["role": "system", "content": systemPrompt],
                ["role": "user", "content": userPrompt],
            ],
        ], timeout: TimeInterval(timeoutSec))
        req.setValue("text/event-stream, application/json", forHTTPHeaderField: "Accept")

        let bytes: URLSession.AsyncBytes
        let resp: URLResponse
        do {
            (bytes, resp) = try await session.bytes(for: req)
        } catch let err as URLError where err.code == .timedOut {
            throw RemoteServiceError.message("请求超时（超过 \(timeoutSec) 秒），可在 AI 设置中调大超时时长")
        } catch {
            throw RemoteServiceError.message("网络连接失败，请检查接口地址或网络状态")
        }

        let httpResp = resp as? HTTPURLResponse
        let code = httpResp?.statusCode ?? 0
        if code == 401 || code == 403 {
            throw RemoteServiceError.message("API 密钥无效或无权限")
        }
        if code == 429 {
            throw RemoteServiceError.message("接口请求过于频繁或额度不足，请稍后再试")
        }
        guard (200..<300).contains(code) else {
            throw RemoteServiceError.message("接口请求失败（状态码 \(code)）")
        }

        let contentType = (httpResp?.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
        if contentType.contains("application/json") {
            var rawData = Data()
            for try await b in bytes { rawData.append(b) }
            if let json = try? JSONSerialization.jsonObject(with: rawData) as? [String: Any],
               let choices = json["choices"] as? [[String: Any]],
               let content = (choices.first?["message"] as? [String: Any])?["content"] as? String,
               !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
                onProgress(trimmed, false)
                return trimmed
            }
            throw RemoteServiceError.message("模型未返回有效文本内容")
        }

        var accumulated = ""
        var notifiedThinking = false
        do {
            for try await rawLine in bytes.lines {
                let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
                guard line.hasPrefix("data:") else { continue }
                let dataStr = line.dropFirst(5).trimmingCharacters(in: .whitespacesAndNewlines)
                if dataStr.isEmpty || dataStr == "[DONE]" { continue }
                guard let data = dataStr.data(using: .utf8),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let choices = obj["choices"] as? [[String: Any]],
                      let first = choices.first
                else { continue }
                let delta = first["delta"] as? [String: Any]
                let msg = first["message"] as? [String: Any]
                if let thinking = delta?["reasoning_content"] as? String, !thinking.isEmpty, accumulated.isEmpty, !notifiedThinking {
                    notifiedThinking = true
                    onProgress("", true)
                }
                if let piece = (delta?["content"] as? String) ?? (msg?["content"] as? String), !piece.isEmpty {
                    accumulated += piece
                    onProgress(accumulated, false)
                }
            }
        } catch let err as URLError where err.code == .timedOut {
            throw RemoteServiceError.message("请求超时（超过 \(timeoutSec) 秒），可在 AI 设置中调大超时时长")
        }

        let finalText = accumulated.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !finalText.isEmpty else {
            throw RemoteServiceError.message("模型未返回有效文本内容")
        }
        return finalText
    }
}

public struct SyncRunSummary: Equatable, Sendable {
    public var hadRemoteData: Bool
    public var merged: MergeResult
    public var retries: Int
    public var syncedAt: EpochMs
}

public final class WebDavSyncClient: @unchecked Sendable {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    private func authHeader(config: WebDavConfig) -> String? {
        guard !config.username.isEmpty || !config.password.isEmpty else { return nil }
        let raw = "\(config.username):\(config.password)"
        return "Basic " + Data(raw.utf8).base64EncodedString()
    }

    private func makeRequest(config: WebDavConfig, method: String) throws -> URLRequest {
        let trimmed = config.endpointUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed), trimmed.hasPrefix("http") else {
            throw RemoteServiceError.message("请先填写有效的 WebDAV 同步地址")
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        if let auth = authHeader(config: config) {
            req.setValue(auth, forHTTPHeaderField: "Authorization")
        }
        return req
    }

    public func testConnection(config: WebDavConfig) async throws {
        let req = try makeRequest(config: config, method: "HEAD")
        let (_, resp) = try await session.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code == 401 || code == 403 {
            throw RemoteServiceError.message("账号或应用密码不正确")
        }
        guard (200..<300).contains(code) || code == 404 || code == 405 else {
            throw RemoteServiceError.message("连接失败（状态码 \(code)）")
        }
    }

    public func sync(store: SQLiteStore, config: WebDavConfig, maxRetries: Int = 2) async throws -> SyncRunSummary {
        let nowMs = DateKeyFormatter.nowMs()
        var retries = 0

        while true {
            let getReq = try makeRequest(config: config, method: "GET")
            let (data, getResp) = try await session.data(for: getReq)
            let http = getResp as? HTTPURLResponse
            let status = http?.statusCode ?? 0
            if status == 401 || status == 403 {
                throw RemoteServiceError.message("账号或应用密码不正确")
            }

            var remoteEnvelope: SyncEnvelope? = nil
            let etag = http?.value(forHTTPHeaderField: "ETag")

            if status == 200 && !data.isEmpty {
                if CryptoEnvelope.isEncryptedPayload(data) {
                    let pkg = try JSONDecoder().decode(EncryptedSyncPackage.self, from: data)
                    remoteEnvelope = try CryptoEnvelope.decrypt(package: pkg, passphrase: config.passphrase)
                } else {
                    remoteEnvelope = try JSONDecoder().decode(SyncEnvelope.self, from: data)
                }
            } else if status != 404 && !(200..<300).contains(status) {
                throw RemoteServiceError.message("拉取远端数据失败（状态码 \(status)）")
            }

            let merged = try remoteEnvelope.map { try store.mergeSyncEnvelope($0) } ?? MergeResult()
            let outgoing = try store.exportSyncEnvelope(nowMs: nowMs)

            let payloadData: Data
            let trimmedPass = config.passphrase.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmedPass.isEmpty {
                let encrypted = try CryptoEnvelope.encrypt(envelope: outgoing, passphrase: trimmedPass)
                payloadData = try JSONEncoder().encode(encrypted)
            } else {
                payloadData = try JSONEncoder().encode(outgoing)
            }

            var putReq = try makeRequest(config: config, method: "PUT")
            putReq.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
            if let etag { putReq.setValue(etag, forHTTPHeaderField: "If-Match") }
            putReq.httpBody = payloadData

            let (_, putResp) = try await session.data(for: putReq)
            let putStatus = (putResp as? HTTPURLResponse)?.statusCode ?? 0
            if putStatus == 412 && retries < maxRetries {
                retries += 1
                continue
            }
            guard (200..<300).contains(putStatus) else {
                throw RemoteServiceError.message("上传同步数据失败（状态码 \(putStatus)）")
            }

            try store.setMeta("last_sync_at", value: String(nowMs), nowMs: nowMs)
            return SyncRunSummary(
                hadRemoteData: remoteEnvelope != nil,
                merged: merged,
                retries: retries,
                syncedAt: nowMs
            )
        }
    }
}
