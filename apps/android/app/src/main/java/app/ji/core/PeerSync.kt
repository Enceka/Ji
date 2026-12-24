package app.ji.core

import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import java.util.concurrent.atomic.AtomicBoolean

object PeerSyncDefaults {
    const val DEFAULT_PORT = 17820
    const val MAX_BODY_BYTES = 32 * 1024 * 1024
    private val rng = SecureRandom()

    fun generatePairCode(): String = (100_000 + rng.nextInt(900_000)).toString()

    fun detectLanIp(): String {
        return runCatching {
            var fallback: String? = null
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return "127.0.0.1"
            while (ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (addr.isSiteLocalAddress) return ip
                        if (fallback == null) fallback = ip
                    }
                }
            }
            fallback ?: "127.0.0.1"
        }.getOrDefault("127.0.0.1")
    }

    internal fun isEncryptedJson(raw: String): Boolean = runCatching {
        JSONObject(raw).optString("format") == CryptoEnvelope.FORMAT
    }.getOrDefault(false)

    internal fun constantTimeEq(a: String, b: String): Boolean {
        val ab = a.toByteArray(StandardCharsets.UTF_8)
        val bb = b.toByteArray(StandardCharsets.UTF_8)
        if (ab.size != bb.size) return false
        var diff = 0
        for (i in ab.indices) diff = diff or (ab[i].toInt() xor bb[i].toInt())
        return diff == 0
    }
}

class PeerSyncServer(
    preferredPort: Int = PeerSyncDefaults.DEFAULT_PORT,
    val pairCode: String = PeerSyncDefaults.generatePairCode(),
    passphrase: String = "",
    private val exportEnvelope: () -> SyncEnvelope,
    private val mergeEnvelope: (SyncEnvelope) -> MergeResult,
    private val onMerged: ((MergeResult) -> Unit)? = null,
) {
    private val expectedCode = pairCode.trim()
    private val pass = passphrase.trim()
    private val running = AtomicBoolean(true)
    private val serverSocket: ServerSocket
    val port: Int
    val lanUrl: String

    init {
        serverSocket = try {
            if (preferredPort != 0) ServerSocket(preferredPort) else ServerSocket(0)
        } catch (_: Exception) {
            ServerSocket(0)
        }
        serverSocket.soTimeout = 400
        port = serverSocket.localPort
        lanUrl = "http://${PeerSyncDefaults.detectLanIp()}:$port"

        Thread({
            while (running.get() && !serverSocket.isClosed) {
                val client = try {
                    serverSocket.accept()
                } catch (_: SocketTimeoutException) {
                    continue
                } catch (_: Exception) {
                    break
                }
                Thread({
                    client.use { sock ->
                        sock.soTimeout = 30_000
                        handleConnection(sock)
                    }
                }, "ji-peer-conn").start()
            }
        }, "ji-peer-accept").start()
    }

    fun stop() {
        running.set(false)
        runCatching { serverSocket.close() }
    }

    private fun writeResponse(sock: Socket, statusLine: String, body: String) {
        val bytes = body.toByteArray(StandardCharsets.UTF_8)
        val header = buildString {
            append("HTTP/1.1 ").append(statusLine).append("\r\n")
            append("Content-Type: application/json; charset=utf-8\r\n")
            append("Content-Length: ").append(bytes.size).append("\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n")
            append("Access-Control-Allow-Headers: Content-Type, X-Ji-Pair-Code\r\n")
            append("Connection: close\r\n\r\n")
        }
        val out = sock.getOutputStream()
        out.write(header.toByteArray(StandardCharsets.UTF_8))
        out.write(bytes)
        out.flush()
    }

    private fun handleConnection(sock: Socket) {
        val input = BufferedInputStream(sock.getInputStream())
        val headerBuf = ByteArrayOutputStream()
        var matched = 0
        while (headerBuf.size() < 64 * 1024) {
            val b = input.read()
            if (b == -1) return
            headerBuf.write(b)
            matched = when {
                (matched == 0 || matched == 2) && b == '\r'.code -> matched + 1
                (matched == 1 || matched == 3) && b == '\n'.code -> matched + 1
                b == '\r'.code -> 1
                else -> 0
            }
            if (matched == 4) break
        }
        if (matched != 4) {
            writeResponse(sock, "400 Bad Request", """{"error":"无效请求"}""")
            return
        }

        val headStr = String(headerBuf.toByteArray(), StandardCharsets.UTF_8).removeSuffix("\r\n\r\n")
        val lines = headStr.split("\r\n")
        val reqParts = (lines.firstOrNull() ?: "").split(" ")
        if (reqParts.size < 2) {
            writeResponse(sock, "400 Bad Request", """{"error":"无效请求"}""")
            return
        }
        val method = reqParts[0].uppercase()
        val path = reqParts[1].substringBefore("?")

        val headers = mutableMapOf<String, String>()
        var contentLength = 0
        for (line in lines.drop(1)) {
            val idx = line.indexOf(':')
            if (idx > 0) {
                val k = line.substring(0, idx).trim().lowercase()
                val v = line.substring(idx + 1).trim()
                headers[k] = v
                if (k == "content-length") contentLength = v.toIntOrNull() ?: 0
            }
        }
        if (contentLength > PeerSyncDefaults.MAX_BODY_BYTES) {
            writeResponse(sock, "413 Payload Too Large", """{"error":"数据包过大"}""")
            return
        }

        val bodyBytes = ByteArray(contentLength)
        var readTotal = 0
        while (readTotal < contentLength) {
            val n = input.read(bodyBytes, readTotal, contentLength - readTotal)
            if (n == -1) break
            readTotal += n
        }

        if (method == "OPTIONS") {
            writeResponse(sock, "204 No Content", "")
            return
        }

        val gotCode = headers["x-ji-pair-code"] ?: ""
        if (!PeerSyncDefaults.constantTimeEq(gotCode, expectedCode)) {
            writeResponse(sock, "401 Unauthorized", """{"error":"配对码不正确"}""")
            return
        }

        if (method == "GET" && path == "/ji-peer-ping") {
            writeResponse(
                sock,
                "200 OK",
                """{"ok":true,"app":"ji","protocol":"ji-peer-sync-v1","encrypted":${pass.isNotEmpty()}}""",
            )
            return
        }

        if (method == "POST" && path == "/ji-peer-sync") {
            val bodyStr = String(bodyBytes, 0, readTotal, StandardCharsets.UTF_8)
            val incoming = try {
                if (PeerSyncDefaults.isEncryptedJson(bodyStr)) {
                    if (pass.isEmpty()) {
                        writeResponse(sock, "400 Bad Request", """{"error":"对方启用了端到端加密，请在本机填入一致的加密口令"}""")
                        return
                    }
                    CryptoEnvelope.decrypt(JsonCodec.decodeEncryptedPackage(bodyStr), pass)
                } else {
                    if (pass.isNotEmpty()) {
                        writeResponse(sock, "400 Bad Request", """{"error":"本机已启用加密口令，请对方填入一致口令后再同步"}""")
                        return
                    }
                    JsonCodec.decodeEnvelope(bodyStr)
                }
            } catch (_: Exception) {
                writeResponse(sock, "400 Bad Request", """{"error":"解密或解析失败，请核对数据格式与加密口令"}""")
                return
            }

            try {
                val merged = mergeEnvelope(incoming)
                onMerged?.invoke(merged)
                val outbound = exportEnvelope()
                val respBody = if (pass.isNotEmpty()) {
                    JsonCodec.encodeEncryptedPackage(CryptoEnvelope.encrypt(outbound, pass))
                } else {
                    JsonCodec.encodeEnvelope(outbound)
                }
                writeResponse(sock, "200 OK", respBody)
            } catch (_: Exception) {
                writeResponse(sock, "500 Internal Server Error", """{"error":"合并或导出同步数据失败"}""")
            }
            return
        }

        writeResponse(sock, "404 Not Found", """{"error":"接口不存在"}""")
    }
}

object PeerSyncClient {
    private fun normalizeBase(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        require(trimmed.isNotEmpty()) { "请填写对方设备地址（如 http://192.168.1.8:17820）" }
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "http://$trimmed"
    }

    fun ping(baseUrl: String, pairCode: String) {
        val base = normalizeBase(baseUrl)
        val code = pairCode.trim()
        require(code.isNotEmpty()) { "请填写 6 位配对码" }
        val resp = try {
            HttpLite.request(
                urlStr = "$base/ji-peer-ping",
                method = "GET",
                headers = mapOf("X-Ji-Pair-Code" to code),
                readTimeoutMs = 10_000,
            )
        } catch (e: Exception) {
            throw IllegalStateException("连接失败，请确认两台设备在同一局域网且对方已开启服务", e)
        }
        if (resp.status == 401) throw IllegalStateException("配对码不正确，请核对对方屏幕上的 6 位配对码")
        if (resp.status !in 200..299) throw IllegalStateException("连接失败（状态码 ${resp.status}）")
    }

    fun syncWithPeer(
        baseUrl: String,
        pairCode: String,
        passphrase: String = "",
        exportEnvelope: () -> SyncEnvelope,
        mergeEnvelope: (SyncEnvelope) -> MergeResult,
    ): MergeResult {
        val base = normalizeBase(baseUrl)
        val code = pairCode.trim()
        val pass = passphrase.trim()
        require(code.isNotEmpty()) { "请填写 6 位配对码" }

        val localEnv = exportEnvelope()
        val reqBody = if (pass.isNotEmpty()) {
            JsonCodec.encodeEncryptedPackage(CryptoEnvelope.encrypt(localEnv, pass))
        } else {
            JsonCodec.encodeEnvelope(localEnv)
        }

        val resp = try {
            HttpLite.request(
                urlStr = "$base/ji-peer-sync",
                method = "POST",
                headers = mapOf(
                    "Content-Type" to "application/json",
                    "X-Ji-Pair-Code" to code,
                ),
                body = reqBody,
                readTimeoutMs = 30_000,
            )
        } catch (e: Exception) {
            throw IllegalStateException("连接失败，请确认两台设备在同一局域网且对方已开启服务", e)
        }

        if (resp.status == 401) throw IllegalStateException("配对码不正确，请核对对方屏幕上的 6 位配对码")
        if (resp.status !in 200..299) {
            val detail = runCatching { JSONObject(resp.body).optString("error") }.getOrNull()
            if (!detail.isNullOrBlank()) throw IllegalStateException(detail)
            throw IllegalStateException("同步失败（状态码 ${resp.status}）")
        }

        val remoteEnv = if (PeerSyncDefaults.isEncryptedJson(resp.body)) {
            require(pass.isNotEmpty()) { "对方返回了加密数据，请填写一致的加密口令" }
            CryptoEnvelope.decrypt(JsonCodec.decodeEncryptedPackage(resp.body), pass)
        } else {
            JsonCodec.decodeEnvelope(resp.body)
        }
        return mergeEnvelope(remoteEnv)
    }
}
