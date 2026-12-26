package app.ji.core

import java.security.SecureRandom

/** RFC 9562 UUIDv7 generator with 12-bit sub-millisecond monotonic sequence (Section 6.2). */
object UUIDv7 {
    private val rng = SecureRandom()
    private val liveLock = Any()
    private var liveLastTs = 0L
    private var liveLastSeq = 0
    private val explicitThreadState = object : ThreadLocal<LongArray>() {
        override fun initialValue(): LongArray = longArrayOf(Long.MAX_VALUE, 0L, 0L)
    }

    fun generate(nowMs: Long? = null): String {
        val bytes = ByteArray(16)
        rng.nextBytes(bytes)
        val seedSeq = ((bytes[6].toInt() and 0x03) shl 8) or (bytes[7].toInt() and 0xFF)

        val ts: Long
        val seq: Int
        if (nowMs == null) {
            val now = System.currentTimeMillis().coerceAtLeast(0L)
            synchronized(liveLock) {
                if (now <= liveLastTs && liveLastTs != 0L) {
                    liveLastSeq = (liveLastSeq + 1) and 0x0FFF
                    if (liveLastSeq == 0) {
                        liveLastTs += 1L
                    }
                } else {
                    liveLastTs = now
                    liveLastSeq = seedSeq
                }
                ts = liveLastTs
                seq = liveLastSeq
            }
        } else {
            val req = nowMs.coerceAtLeast(0L)
            val slot = explicitThreadState.get()!!
            val minTs = slot[0]
            var effTs = slot[1]
            var curSeq = slot[2].toInt()
            if (req in minTs..effTs) {
                curSeq = (curSeq + 1) and 0x0FFF
                if (curSeq == 0) {
                    effTs += 1L
                }
                slot[0] = req
                slot[1] = effTs
                slot[2] = curSeq.toLong()
                ts = effTs
                seq = curSeq
            } else {
                slot[0] = req
                slot[1] = req
                slot[2] = seedSeq.toLong()
                ts = req
                seq = seedSeq
            }
        }

        bytes[0] = ((ts ushr 40) and 0xFF).toByte()
        bytes[1] = ((ts ushr 32) and 0xFF).toByte()
        bytes[2] = ((ts ushr 24) and 0xFF).toByte()
        bytes[3] = ((ts ushr 16) and 0xFF).toByte()
        bytes[4] = ((ts ushr 8) and 0xFF).toByte()
        bytes[5] = (ts and 0xFF).toByte()

        bytes[6] = (0x70 or ((seq ushr 8) and 0x0F)).toByte()
        bytes[7] = (seq and 0xFF).toByte()
        bytes[8] = ((bytes[8].toInt() and 0x3F) or 0x80).toByte()

        val hex = "0123456789abcdef"
        val out = CharArray(36)
        var pos = 0
        for (i in 0 until 16) {
            if (i == 4 || i == 6 || i == 8 || i == 10) out[pos++] = '-'
            val v = bytes[i].toInt() and 0xFF
            out[pos++] = hex[v ushr 4]
            out[pos++] = hex[v and 0x0F]
        }
        return String(out)
    }
}
