import CommonCrypto
import CryptoKit
import Foundation

public struct EncryptedSyncPackage: Codable, Equatable, Sendable {
    public var format: String
    public var kdf: String
    public var iterations: Int
    public var cipher: String
    public var saltB64: String
    public var ivB64: String
    public var ciphertextB64: String

    public init(
        format: String = "ji-e2ee-v1",
        kdf: String = "PBKDF2-SHA256",
        iterations: Int = 120_000,
        cipher: String = "AES-256-GCM",
        saltB64: String,
        ivB64: String,
        ciphertextB64: String
    ) {
        self.format = format
        self.kdf = kdf
        self.iterations = iterations
        self.cipher = cipher
        self.saltB64 = saltB64
        self.ivB64 = ivB64
        self.ciphertextB64 = ciphertextB64
    }
}

public enum CryptoEnvelopeError: Error, LocalizedError, Equatable {
    case invalidPassphrase
    case invalidPackageFormat
    case keyDerivationFailed
    case encryptionFailed
    case decryptionFailed

    public var errorDescription: String? {
        switch self {
        case .invalidPassphrase:
            return "请填写有效的加密口令"
        case .invalidPackageFormat:
            return "加密数据包格式不受支持"
        case .keyDerivationFailed:
            return "密钥派生失败"
        case .encryptionFailed:
            return "加密失败"
        case .decryptionFailed:
            return "解密失败，请核对加密口令是否一致"
        }
    }
}

/// Cross-platform ji-e2ee-v1 wire-compatible PBKDF2-SHA256 + AES-256-GCM envelope codec.
public enum CryptoEnvelope {
    public static let formatVersion = "ji-e2ee-v1"
    public static let defaultIterations = 120_000

    public static func deriveKey(passphrase: String, salt: Data, iterations: Int) throws -> SymmetricKey {
        guard !passphrase.isEmpty else { throw CryptoEnvelopeError.invalidPassphrase }
        guard iterations >= 10_000 else { throw CryptoEnvelopeError.invalidPackageFormat }

        let passData = Data(passphrase.utf8)
        var derivedBytes = [UInt8](repeating: 0, count: 32)
        let status = passData.withUnsafeBytes { passPtr in
            salt.withUnsafeBytes { saltPtr in
                CCKeyDerivationPBKDF(
                    CCPBKDFAlgorithm(kCCPBKDF2),
                    passPtr.bindMemory(to: Int8.self).baseAddress,
                    passData.count,
                    saltPtr.bindMemory(to: UInt8.self).baseAddress,
                    salt.count,
                    CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                    UInt32(iterations),
                    &derivedBytes,
                    derivedBytes.count
                )
            }
        }
        guard status == kCCSuccess else {
            throw CryptoEnvelopeError.keyDerivationFailed
        }
        return SymmetricKey(data: derivedBytes)
    }

    public static func encrypt(
        envelope: SyncEnvelope,
        passphrase: String,
        saltOverride: Data? = nil,
        ivOverride: Data? = nil,
        iterations: Int = defaultIterations
    ) throws -> EncryptedSyncPackage {
        let trimmed = passphrase.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw CryptoEnvelopeError.invalidPassphrase }

        let salt = saltOverride ?? randomBytes(count: 16)
        let iv = ivOverride ?? randomBytes(count: 12)
        let key = try deriveKey(passphrase: trimmed, salt: salt, iterations: iterations)

        let encoder = JSONEncoder()
        let plaintext = try encoder.encode(envelope)
        let nonce = try AES.GCM.Nonce(data: iv)
        let sealed = try AES.GCM.seal(plaintext, using: key, nonce: nonce)

        // WebCrypto AES-GCM appends the 16-byte authentication tag right after ciphertext.
        var combinedCipherAndTag = Data()
        combinedCipherAndTag.append(sealed.ciphertext)
        combinedCipherAndTag.append(sealed.tag)

        return EncryptedSyncPackage(
            format: formatVersion,
            kdf: "PBKDF2-SHA256",
            iterations: iterations,
            cipher: "AES-256-GCM",
            saltB64: salt.base64EncodedString(),
            ivB64: iv.base64EncodedString(),
            ciphertextB64: combinedCipherAndTag.base64EncodedString()
        )
    }

    public static func decrypt(package: EncryptedSyncPackage, passphrase: String) throws -> SyncEnvelope {
        let trimmed = passphrase.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw CryptoEnvelopeError.invalidPassphrase }
        guard package.format == formatVersion,
              package.kdf == "PBKDF2-SHA256",
              package.cipher == "AES-256-GCM",
              let salt = Data(base64Encoded: package.saltB64),
              let iv = Data(base64Encoded: package.ivB64),
              let cipherAndTag = Data(base64Encoded: package.ciphertextB64),
              cipherAndTag.count >= 16
        else {
            throw CryptoEnvelopeError.invalidPackageFormat
        }

        let key = try deriveKey(passphrase: trimmed, salt: salt, iterations: package.iterations)
        let ciphertext = cipherAndTag.prefix(cipherAndTag.count - 16)
        let tag = cipherAndTag.suffix(16)

        do {
            let nonce = try AES.GCM.Nonce(data: iv)
            let sealedBox = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
            let plaintext = try AES.GCM.open(sealedBox, using: key)
            return try JSONDecoder().decode(SyncEnvelope.self, from: plaintext)
        } catch {
            throw CryptoEnvelopeError.decryptionFailed
        }
    }

    public static func isEncryptedPayload(_ data: Data) -> Bool {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let format = obj["format"] as? String
        else { return false }
        return format == formatVersion
    }

    private static func randomBytes(count: Int) -> Data {
        var rng = SystemRandomNumberGenerator()
        let bytes = (0..<count).map { _ in UInt8.random(in: 0...255, using: &rng) }
        return Data(bytes)
    }
}
