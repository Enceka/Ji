package app.ji.core

import java.security.SecureRandom

/** RFC 9562 UUIDv7 generator. */
object UUIDv7 {
    private val rng = SecureRandom()

    fun generate(nowMs: Long = System.currentTimeMillis()): String {
        val bytes = ByteArray(16)
        rng.nextBytes(bytes)

        val ts = nowMs.coerceAtLeast(0L)
        bytes[0] = ((ts ushr 40) and 0xFF).toByte()
        bytes[1] = ((ts ushr 32) and 0xFF).toByte()
        bytes[2] = ((ts ushr 24) and 0xFF).toByte()
        bytes[3] = ((ts ushr 16) and 0xFF).toByte()
        bytes[4] = ((ts ushr 8) and 0xFF).toByte()
        bytes[5] = (ts and 0xFF).toByte()

        bytes[6] = ((bytes[6].toInt() and 0x0F) or 0x70).toByte()
        bytes[8] = ((bytes[8].toInt() and 0x3F) or 0x80).toByte()

        val sb = StringBuilder(36)
        for (i in 0 until 16) {
            if (i == 4 || i == 6 || i == 8 || i == 10) sb.append('-')
            sb.append(String.format("%02x", bytes[i].toInt() and 0xFF))
        }
        return sb.toString()
    }
}
