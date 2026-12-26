import Darwin
import Foundation
import Network

public struct DiscoveredPeer: Equatable, Identifiable, Sendable {
    public var id: String { url }
    public var name: String
    public var url: String
    public var encrypted: Bool

    public init(name: String, url: String, encrypted: Bool) {
        self.name = name
        self.url = url
        self.encrypted = encrypted
    }
}

public enum PeerSyncDefaults {
    public static let defaultPort: UInt16 = 17820
    public static let discoveryPort: UInt16 = 17821
    public static let maxBodyBytes: Int = 32 * 1024 * 1024

    public static func generatePairCode() -> String {
        let n = Int.random(in: 100_000...999_999)
        return String(format: "%06d", n)
    }

    public static func buildPeerQrUri(url: String, pairCode: String) -> String {
        var comps = URLComponents()
        comps.scheme = "ji-sync"
        comps.host = "peer"
        comps.queryItems = [
            URLQueryItem(name: "url", value: url.trimmingCharacters(in: .whitespacesAndNewlines)),
            URLQueryItem(name: "code", value: pairCode.trimmingCharacters(in: .whitespacesAndNewlines)),
        ]
        return comps.string ?? "ji-sync://peer?url=\(url)&code=\(pairCode)"
    }

    public static func parsePeerQrUri(_ raw: String) -> (url: String, code: String)? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let comps = URLComponents(string: trimmed),
              comps.scheme == "ji-sync",
              comps.host == "peer",
              let items = comps.queryItems
        else { return nil }
        let url = items.first(where: { $0.name == "url" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let code = items.first(where: { $0.name == "code" })?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !url.isEmpty, !code.isEmpty else { return nil }
        return (url, code)
    }

    public static func localDeviceName() -> String {
        let host = ProcessInfo.processInfo.hostName
            .replacingOccurrences(of: ".local", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return host.isEmpty ? "iPhone" : host
    }

    public static func detectLanIP() -> String {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr else {
            return "127.0.0.1"
        }
        defer { freeifaddrs(ifaddr) }

        var fallback: String?
        var ptr: UnsafeMutablePointer<ifaddrs>? = firstAddr
        while let current = ptr {
            let flags = Int32(current.pointee.ifa_flags)
            let isUp = (flags & IFF_UP) != 0
            let isLoopback = (flags & IFF_LOOPBACK) != 0
            if isUp && !isLoopback, let sa = current.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) {
                var hostname = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                if getnameinfo(sa, socklen_t(sa.pointee.sa_len), &hostname, socklen_t(hostname.count), nil, 0, NI_NUMERICHOST) == 0 {
                    let ip = String(cString: hostname)
                    let name = String(cString: current.pointee.ifa_name)
                    if name == "en0" || name == "en1" {
                        return ip
                    }
                    if fallback == nil {
                        fallback = ip
                    }
                }
            }
            ptr = current.pointee.ifa_next
        }
        return fallback ?? "127.0.0.1"
    }
}

public final class PeerDiscoveryScanner: @unchecked Sendable {
    private let lock = NSLock()
    private var running = true
    private var excludedUrl: String?
    private var peers: [String: (peer: DiscoveredPeer, lastSeen: Date)] = [:]
    private let onUpdate: @Sendable ([DiscoveredPeer]) -> Void

    public init(
        discoveryPort: UInt16 = PeerSyncDefaults.discoveryPort,
        excludeUrl: String? = nil,
        onUpdate: @escaping @Sendable ([DiscoveredPeer]) -> Void
    ) {
        self.excludedUrl = excludeUrl
        self.onUpdate = onUpdate
        DispatchQueue.global(qos: .utility).async { [weak self] in
            self?.runLoop(port: discoveryPort)
        }
    }

    public func setExcludedUrl(_ url: String?) {
        lock.lock()
        excludedUrl = url
        lock.unlock()
    }

    public func stop() {
        lock.lock()
        running = false
        lock.unlock()
    }

    public func snapshot(excludeUrl: String? = nil) -> [DiscoveredPeer] {
        lock.lock()
        defer { lock.unlock() }
        let now = Date()
        let ignored = excludeUrl ?? excludedUrl
        peers = peers.filter { now.timeIntervalSince($0.value.lastSeen) <= 8.0 }
        return peers.values
            .map(\.peer)
            .filter { ignored == nil || $0.url != ignored }
            .sorted { $0.url < $1.url }
    }

    private func isRunning() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return running
    }

    private func runLoop(port: UInt16) {
        let fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard fd >= 0 else { return }
        defer { close(fd) }

        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(fd, SOL_SOCKET, SO_REUSEPORT, &yes, socklen_t(MemoryLayout<Int32>.size))
        var tv = timeval(tv_sec: 0, tv_usec: 350_000)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr = in_addr(s_addr: INADDR_ANY.bigEndian)

        let bindOk = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindOk == 0 else { return }

        var buf = [UInt8](repeating: 0, count: 2048)
        var lastSnapshot: [DiscoveredPeer] = []
        while isRunning() {
            let n = recv(fd, &buf, buf.count, 0)
            if n > 0 {
                let data = Data(buf[0..<n])
                if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   (obj["app"] as? String) == "ji",
                   let url = (obj["url"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                   !url.isEmpty {
                    let name = ((obj["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 } ?? "附近设备"
                    let enc = (obj["encrypted"] as? Bool) ?? false
                    let peer = DiscoveredPeer(name: name, url: url, encrypted: enc)
                    lock.lock()
                    peers[url] = (peer, Date())
                    lock.unlock()
                }
            }
            let cur = snapshot()
            if cur != lastSnapshot {
                lastSnapshot = cur
                onUpdate(cur)
            }
        }
    }

    deinit {
        stop()
    }
}

public final class PeerSyncServer: @unchecked Sendable {
    public private(set) var port: UInt16 = 0
    public private(set) var lanUrl: String = ""
    public private(set) var qrUri: String = ""
    public let pairCode: String

    private let listener: NWListener
    private let queue = DispatchQueue(label: "app.ji.peer-sync-server", qos: .userInitiated)
    private let store: SQLiteStore
    private let expectedCode: String
    private let passphrase: String
    private let onMerged: (@Sendable (MergeResult) -> Void)?
    private let beaconLock = NSLock()
    private var beaconActive = true

    public init(
        store: SQLiteStore,
        preferredPort: UInt16 = PeerSyncDefaults.defaultPort,
        pairCode: String = PeerSyncDefaults.generatePairCode(),
        passphrase: String = "",
        beaconPort: UInt16? = PeerSyncDefaults.discoveryPort,
        onMerged: (@Sendable (MergeResult) -> Void)? = nil
    ) throws {
        self.store = store
        self.pairCode = pairCode.trimmingCharacters(in: .whitespacesAndNewlines)
        self.expectedCode = self.pairCode
        self.passphrase = passphrase.trimmingCharacters(in: .whitespacesAndNewlines)
        self.onMerged = onMerged

        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true

        let created: NWListener
        if preferredPort != 0, let nwPort = NWEndpoint.Port(rawValue: preferredPort) {
            if let l = try? NWListener(using: params, on: nwPort) {
                created = l
            } else {
                created = try NWListener(using: params)
            }
        } else {
            created = try NWListener(using: params)
        }
        self.listener = created

        let readySem = DispatchSemaphore(value: 0)
        var startError: Error?
        var resolvedPort: UInt16 = 0

        created.stateUpdateHandler = { state in
            switch state {
            case .ready:
                resolvedPort = created.port?.rawValue ?? preferredPort
                readySem.signal()
            case .failed(let err):
                startError = err
                readySem.signal()
            default:
                break
            }
        }

        created.newConnectionHandler = { [weak self] conn in
            self?.handleConnection(conn)
        }

        created.start(queue: queue)
        let waitRes = readySem.wait(timeout: .now() + 3.0)
        created.stateUpdateHandler = nil

        if let err = startError {
            created.cancel()
            throw RemoteServiceError.message("启动局域网服务失败：\(err.localizedDescription)")
        }
        if waitRes == .timedOut || resolvedPort == 0 {
            created.cancel()
            throw RemoteServiceError.message("启动局域网服务超时，请检查局域网权限")
        }

        self.port = resolvedPort
        let ip = PeerSyncDefaults.detectLanIP()
        self.lanUrl = "http://\(ip):\(resolvedPort)"
        self.qrUri = PeerSyncDefaults.buildPeerQrUri(url: self.lanUrl, pairCode: self.pairCode)

        if let bPort = beaconPort {
            let payloadDict: [String: Any] = [
                "app": "ji",
                "v": 1,
                "name": PeerSyncDefaults.localDeviceName(),
                "url": self.lanUrl,
                "encrypted": !self.passphrase.isEmpty,
            ]
            if let payload = try? JSONSerialization.data(withJSONObject: payloadDict) {
                DispatchQueue.global(qos: .utility).async { [weak self] in
                    self?.broadcastBeacon(port: bPort, payload: payload)
                }
            }
        }
    }

    private func isBeaconActive() -> Bool {
        beaconLock.lock()
        defer { beaconLock.unlock() }
        return beaconActive
    }

    private func broadcastBeacon(port: UInt16, payload: Data) {
        let fd = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard fd >= 0 else { return }
        defer { close(fd) }
        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &yes, socklen_t(MemoryLayout<Int32>.size))

        func sendTo(ipStr: String) {
            var dst = sockaddr_in()
            dst.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            dst.sin_family = sa_family_t(AF_INET)
            dst.sin_port = port.bigEndian
            inet_pton(AF_INET, ipStr, &dst.sin_addr)
            payload.withUnsafeBytes { rawBuf in
                guard let base = rawBuf.baseAddress else { return }
                withUnsafePointer(to: &dst) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                        _ = sendto(fd, base, payload.count, 0, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
                    }
                }
            }
        }

        while isBeaconActive() {
            sendTo(ipStr: "255.255.255.255")
            sendTo(ipStr: "127.0.0.1")
            for _ in 0..<15 {
                if !isBeaconActive() { break }
                usleep(100_000)
            }
        }
    }

    public func stop() {
        beaconLock.lock()
        beaconActive = false
        beaconLock.unlock()
        listener.cancel()
    }

    deinit {
        stop()
    }

    private final class ReceiveState: @unchecked Sendable {
        var headerBuf = Data()
        var method = ""
        var path = ""
        var headers: [String: String] = [:]
        var contentLength = 0
        var headersParsed = false
        var bodyBuf = Data()
    }

    private func handleConnection(_ conn: NWConnection) {
        conn.start(queue: queue)
        receiveLoop(conn: conn, state: ReceiveState())
    }

    private func receiveLoop(conn: NWConnection, state: ReceiveState) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self else {
                conn.cancel()
                return
            }
            if error != nil {
                conn.cancel()
                return
            }
            if let data, !data.isEmpty {
                if state.headersParsed {
                    state.bodyBuf.append(data)
                    if state.bodyBuf.count > PeerSyncDefaults.maxBodyBytes {
                        self.sendResponse(conn: conn, status: "413 Payload Too Large", body: "{\"error\":\"数据包过大\"}")
                        return
                    }
                } else {
                    state.headerBuf.append(data)
                    if state.headerBuf.count > PeerSyncDefaults.maxBodyBytes + 65536 {
                        self.sendResponse(conn: conn, status: "413 Payload Too Large", body: "{\"error\":\"数据包过大\"}")
                        return
                    }
                    let sep = Data("\r\n\r\n".utf8)
                    if let range = state.headerBuf.range(of: sep) {
                        let headerData = state.headerBuf[..<range.lowerBound]
                        let bodyStart = range.upperBound
                        guard let headerText = String(data: headerData, encoding: .utf8) else {
                            self.sendResponse(conn: conn, status: "400 Bad Request", body: "{\"error\":\"无效请求\"}")
                            return
                        }
                        let lines = headerText.components(separatedBy: "\r\n")
                        let reqParts = (lines.first ?? "").split(separator: " ")
                        guard reqParts.count >= 2 else {
                            self.sendResponse(conn: conn, status: "400 Bad Request", body: "{\"error\":\"无效请求\"}")
                            return
                        }
                        state.method = String(reqParts[0]).uppercased()
                        let rawPath = String(reqParts[1])
                        state.path = rawPath.components(separatedBy: "?").first ?? "/"

                        for line in lines.dropFirst() {
                            if let idx = line.firstIndex(of: ":") {
                                let k = line[..<idx].trimmingCharacters(in: .whitespaces).lowercased()
                                let v = line[line.index(after: idx)...].trimmingCharacters(in: .whitespaces)
                                state.headers[k] = v
                                if k == "content-length", let len = Int(v) {
                                    state.contentLength = len
                                }
                            }
                        }
                        if state.contentLength > PeerSyncDefaults.maxBodyBytes {
                            self.sendResponse(conn: conn, status: "413 Payload Too Large", body: "{\"error\":\"数据包过大\"}")
                            return
                        }
                        state.headersParsed = true
                        state.bodyBuf.reserveCapacity(max(0, state.contentLength))
                        if bodyStart < state.headerBuf.endIndex {
                            state.bodyBuf.append(state.headerBuf[bodyStart...])
                        }
                        state.headerBuf.removeAll(keepingCapacity: false)
                    } else if state.headerBuf.count > 65536 {
                        self.sendResponse(conn: conn, status: "400 Bad Request", body: "{\"error\":\"无效请求\"}")
                        return
                    }
                }
            }

            if state.headersParsed && (state.bodyBuf.count >= state.contentLength || isComplete) {
                let finalBody = state.bodyBuf.count > state.contentLength
                    ? Data(state.bodyBuf.prefix(state.contentLength))
                    : state.bodyBuf
                self.dispatchRequest(
                    conn: conn,
                    method: state.method,
                    path: state.path,
                    headers: state.headers,
                    body: finalBody
                )
                return
            }

            if isComplete {
                conn.cancel()
            } else {
                self.receiveLoop(conn: conn, state: state)
            }
        }
    }

    private func constantTimeEq(_ a: String, _ b: String) -> Bool {
        let ab = Array(a.utf8)
        let bb = Array(b.utf8)
        guard ab.count == bb.count else { return false }
        var diff: UInt8 = 0
        for i in 0..<ab.count { diff |= ab[i] ^ bb[i] }
        return diff == 0
    }

    private func dispatchRequest(
        conn: NWConnection,
        method: String,
        path: String,
        headers: [String: String],
        body: Data
    ) {
        if method == "OPTIONS" {
            sendResponse(conn: conn, status: "204 No Content", body: "")
            return
        }

        let gotCode = headers["x-ji-pair-code"] ?? ""
        if !constantTimeEq(gotCode, expectedCode) {
            sendResponse(conn: conn, status: "401 Unauthorized", body: "{\"error\":\"配对码不正确\"}")
            return
        }

        if method == "GET" && path == "/ji-peer-ping" {
            let enc = passphrase.isEmpty ? "false" : "true"
            sendResponse(conn: conn, status: "200 OK", body: "{\"ok\":true,\"app\":\"ji\",\"protocol\":\"ji-peer-sync-v1\",\"encrypted\":\(enc)}")
            return
        }

        if method == "POST" && path == "/ji-peer-sync" {
            do {
                let incoming: SyncEnvelope
                if CryptoEnvelope.isEncryptedPayload(body) {
                    guard !passphrase.isEmpty else {
                        sendResponse(conn: conn, status: "400 Bad Request", body: "{\"error\":\"对方启用了端到端加密，请在本机填入一致的加密口令\"}")
                        return
                    }
                    let pkg = try JSONDecoder().decode(EncryptedSyncPackage.self, from: body)
                    incoming = try CryptoEnvelope.decrypt(package: pkg, passphrase: passphrase)
                } else {
                    guard passphrase.isEmpty else {
                        sendResponse(conn: conn, status: "400 Bad Request", body: "{\"error\":\"本机已启用加密口令，请对方填入一致口令后再同步\"}")
                        return
                    }
                    incoming = try JSONDecoder().decode(SyncEnvelope.self, from: body)
                }

                let merged = try store.mergeSyncEnvelope(incoming)
                onMerged?(merged)
                let outbound = try store.exportSyncEnvelope()
                let respData: Data
                if !passphrase.isEmpty {
                    let pkg = try CryptoEnvelope.encrypt(envelope: outbound, passphrase: passphrase)
                    respData = try JSONEncoder().encode(pkg)
                } else {
                    respData = try JSONEncoder().encode(outbound)
                }
                sendResponse(conn: conn, status: "200 OK", bodyData: respData)
            } catch {
                sendResponse(conn: conn, status: "400 Bad Request", body: "{\"error\":\"解密或合并失败，请核对数据格式与加密口令\"}")
            }
            return
        }

        sendResponse(conn: conn, status: "404 Not Found", body: "{\"error\":\"接口不存在\"}")
    }

    private func sendResponse(conn: NWConnection, status: String, body: String) {
        sendResponse(conn: conn, status: status, bodyData: Data(body.utf8))
    }

    private func sendResponse(conn: NWConnection, status: String, bodyData: Data) {
        let header = "HTTP/1.1 \(status)\r\n" +
            "Content-Type: application/json; charset=utf-8\r\n" +
            "Content-Length: \(bodyData.count)\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type, X-Ji-Pair-Code\r\n" +
            "Connection: close\r\n\r\n"
        var full = Data(header.utf8)
        full.append(bodyData)
        conn.send(content: full, completion: .contentProcessed { _ in
            conn.cancel()
        })
    }
}

public final class PeerSyncClient: @unchecked Sendable {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    private func normalizeBase(_ raw: String) throws -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !trimmed.isEmpty else {
            throw RemoteServiceError.message("请填写对方设备地址（如 http://192.168.1.8:17820）")
        }
        if trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") {
            return trimmed
        }
        return "http://\(trimmed)"
    }

    public func ping(baseUrl: String, pairCode: String) async throws {
        let base = try normalizeBase(baseUrl)
        let code = pairCode.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else { throw RemoteServiceError.message("请填写 6 位配对码") }
        guard let url = URL(string: "\(base)/ji-peer-ping") else {
            throw RemoteServiceError.message("设备地址格式有误")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.timeoutInterval = 10
        req.setValue(code, forHTTPHeaderField: "X-Ji-Pair-Code")

        let (_, resp): (Data, URLResponse)
        do {
            (_, resp) = try await session.data(for: req)
        } catch {
            throw RemoteServiceError.message("连接失败，请确认两台设备在同一局域网且对方已开启服务")
        }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 {
            throw RemoteServiceError.message("配对码不正确，请核对对方屏幕上的 6 位配对码")
        }
        guard (200..<300).contains(status) else {
            throw RemoteServiceError.message("连接失败（状态码 \(status)）")
        }
    }

    public func syncWithPeer(
        store: SQLiteStore,
        baseUrl: String,
        pairCode: String,
        passphrase: String = ""
    ) async throws -> MergeResult {
        let base = try normalizeBase(baseUrl)
        let code = pairCode.trimmingCharacters(in: .whitespacesAndNewlines)
        let pass = passphrase.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else { throw RemoteServiceError.message("请填写 6 位配对码") }
        guard let url = URL(string: "\(base)/ji-peer-sync") else {
            throw RemoteServiceError.message("设备地址格式有误")
        }

        let localEnv = try store.exportSyncEnvelope()
        let bodyData: Data
        if !pass.isEmpty {
            let pkg = try CryptoEnvelope.encrypt(envelope: localEnv, passphrase: pass)
            bodyData = try JSONEncoder().encode(pkg)
        } else {
            bodyData = try JSONEncoder().encode(localEnv)
        }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 60
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(code, forHTTPHeaderField: "X-Ji-Pair-Code")
        req.httpBody = bodyData

        let (data, resp): (Data, URLResponse)
        do {
            (data, resp) = try await session.data(for: req)
        } catch {
            throw RemoteServiceError.message("连接失败，请确认两台设备在同一局域网且对方已开启服务")
        }
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 {
            throw RemoteServiceError.message("配对码不正确，请核对对方屏幕上的 6 位配对码")
        }
        guard (200..<300).contains(status) else {
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let msg = obj["error"] as? String, !msg.isEmpty {
                throw RemoteServiceError.message(msg)
            }
            throw RemoteServiceError.message("同步失败（状态码 \(status)）")
        }

        let remoteEnv: SyncEnvelope
        if CryptoEnvelope.isEncryptedPayload(data) {
            guard !pass.isEmpty else {
                throw RemoteServiceError.message("对方返回了加密数据，请填写一致的加密口令")
            }
            let pkg = try JSONDecoder().decode(EncryptedSyncPackage.self, from: data)
            remoteEnv = try CryptoEnvelope.decrypt(package: pkg, passphrase: pass)
        } else {
            remoteEnv = try JSONDecoder().decode(SyncEnvelope.self, from: data)
        }

        return try store.mergeSyncEnvelope(remoteEnv)
    }
}
