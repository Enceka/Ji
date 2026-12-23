package app.ji.core

import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** Cross-platform ji-e2ee-v1 PBKDF2-SHA256 + AES-256-GCM wire-compatible codec. */
object CryptoEnvelope {
    const val FORMAT = "ji-e2ee-v1"
    const val DEFAULT_ITERATIONS = 120_000
    private val rng = SecureRandom()

    private fun deriveKey(passphrase: String, salt: ByteArray, iterations: Int): SecretKeySpec {
        require(passphrase.isNotBlank()) { "请填写有效的加密口令" }
        require(iterations >= 10_000) { "加密参数无效" }
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val spec = PBEKeySpec(passphrase.toCharArray(), salt, iterations, 256)
        val keyBytes = factory.generateSecret(spec).encoded
        return SecretKeySpec(keyBytes, "AES")
    }

    fun encrypt(
        envelope: SyncEnvelope,
        passphrase: String,
        saltOverride: ByteArray? = null,
        ivOverride: ByteArray? = null,
        iterations: Int = DEFAULT_ITERATIONS,
    ): EncryptedSyncPackage {
        val trimmed = passphrase.trim()
        require(trimmed.isNotEmpty()) { "请填写有效的加密口令" }

        val salt = saltOverride ?: ByteArray(16).also { rng.nextBytes(it) }
        val iv = ivOverride ?: ByteArray(12).also { rng.nextBytes(it) }
        val key = deriveKey(trimmed, salt, iterations)

        val plaintext = JsonCodec.encodeEnvelope(envelope).toByteArray(StandardCharsets.UTF_8)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        val cipherAndTag = cipher.doFinal(plaintext)

        val b64 = Base64.getEncoder()
        return EncryptedSyncPackage(
            format = FORMAT,
            kdf = "PBKDF2-SHA256",
            iterations = iterations,
            cipher = "AES-256-GCM",
            saltB64 = b64.encodeToString(salt),
            ivB64 = b64.encodeToString(iv),
            ciphertextB64 = b64.encodeToString(cipherAndTag),
        )
    }

    fun decrypt(pkg: EncryptedSyncPackage, passphrase: String): SyncEnvelope {
        val trimmed = passphrase.trim()
        require(trimmed.isNotEmpty()) { "请填写加密口令" }
        require(pkg.format == FORMAT && pkg.kdf == "PBKDF2-SHA256" && pkg.cipher == "AES-256-GCM") {
            "加密数据包格式不受支持"
        }

        val b64 = Base64.getDecoder()
        val salt = b64.decode(pkg.saltB64)
        val iv = b64.decode(pkg.ivB64)
        val cipherAndTag = b64.decode(pkg.ciphertextB64)
        val key = deriveKey(trimmed, salt, pkg.iterations)

        val plaintext = try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            cipher.doFinal(cipherAndTag)
        } catch (e: Exception) {
            throw IllegalArgumentException("解密失败，请核对加密口令是否一致", e)
        }
        return JsonCodec.decodeEnvelope(String(plaintext, StandardCharsets.UTF_8))
    }
}
