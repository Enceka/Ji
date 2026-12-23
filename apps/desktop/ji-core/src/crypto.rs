use crate::models::SyncEnvelope;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use hmac::Hmac;
use pbkdf2::pbkdf2;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use thiserror::Error;

pub const FORMAT_VERSION: &str = "ji-e2ee-v1";
pub const DEFAULT_ITERATIONS: u32 = 120_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedSyncPackage {
    pub format: String,
    pub kdf: String,
    pub iterations: u32,
    pub cipher: String,
    pub salt_b64: String,
    pub iv_b64: String,
    pub ciphertext_b64: String,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CryptoEnvelopeError {
    #[error("请填写有效的加密口令")]
    InvalidPassphrase,
    #[error("加密数据包格式不受支持")]
    InvalidPackageFormat,
    #[error("加密失败")]
    EncryptionFailed,
    #[error("解密失败，请核对加密口令是否一致")]
    DecryptionFailed,
}

fn derive_key(passphrase: &str, salt: &[u8], iterations: u32) -> Result<[u8; 32], CryptoEnvelopeError> {
    if passphrase.is_empty() {
        return Err(CryptoEnvelopeError::InvalidPassphrase);
    }
    if iterations < 10_000 {
        return Err(CryptoEnvelopeError::InvalidPackageFormat);
    }
    let mut key = [0u8; 32];
    pbkdf2::<Hmac<Sha256>>(passphrase.as_bytes(), salt, iterations, &mut key)
        .map_err(|_| CryptoEnvelopeError::EncryptionFailed)?;
    Ok(key)
}

pub fn encrypt_envelope(
    envelope: &SyncEnvelope,
    passphrase: &str,
    salt_override: Option<&[u8]>,
    iv_override: Option<&[u8]>,
    iterations: Option<u32>,
) -> Result<EncryptedSyncPackage, CryptoEnvelopeError> {
    let trimmed = passphrase.trim();
    if trimmed.is_empty() {
        return Err(CryptoEnvelopeError::InvalidPassphrase);
    }
    let iters = iterations.unwrap_or(DEFAULT_ITERATIONS);

    let mut salt_buf = [0u8; 16];
    let salt: &[u8] = if let Some(s) = salt_override {
        s
    } else {
        rand::thread_rng().fill_bytes(&mut salt_buf);
        &salt_buf
    };

    let mut iv_buf = [0u8; 12];
    let iv: &[u8] = if let Some(v) = iv_override {
        v
    } else {
        rand::thread_rng().fill_bytes(&mut iv_buf);
        &iv_buf
    };

    if iv.len() != 12 {
        return Err(CryptoEnvelopeError::InvalidPackageFormat);
    }

    let key = derive_key(trimmed, salt, iters)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| CryptoEnvelopeError::EncryptionFailed)?;
    let plaintext = serde_json::to_vec(envelope).map_err(|_| CryptoEnvelopeError::EncryptionFailed)?;
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(iv), plaintext.as_ref())
        .map_err(|_| CryptoEnvelopeError::EncryptionFailed)?;

    Ok(EncryptedSyncPackage {
        format: FORMAT_VERSION.to_string(),
        kdf: "PBKDF2-SHA256".to_string(),
        iterations: iters,
        cipher: "AES-256-GCM".to_string(),
        salt_b64: BASE64.encode(salt),
        iv_b64: BASE64.encode(iv),
        ciphertext_b64: BASE64.encode(&ciphertext),
    })
}

pub fn decrypt_envelope(
    package: &EncryptedSyncPackage,
    passphrase: &str,
) -> Result<SyncEnvelope, CryptoEnvelopeError> {
    let trimmed = passphrase.trim();
    if trimmed.is_empty() {
        return Err(CryptoEnvelopeError::InvalidPassphrase);
    }
    if package.format != FORMAT_VERSION
        || package.kdf != "PBKDF2-SHA256"
        || package.cipher != "AES-256-GCM"
    {
        return Err(CryptoEnvelopeError::InvalidPackageFormat);
    }

    let salt = BASE64
        .decode(&package.salt_b64)
        .map_err(|_| CryptoEnvelopeError::InvalidPackageFormat)?;
    let iv = BASE64
        .decode(&package.iv_b64)
        .map_err(|_| CryptoEnvelopeError::InvalidPackageFormat)?;
    let ciphertext = BASE64
        .decode(&package.ciphertext_b64)
        .map_err(|_| CryptoEnvelopeError::InvalidPackageFormat)?;

    if iv.len() != 12 || ciphertext.len() < 16 {
        return Err(CryptoEnvelopeError::InvalidPackageFormat);
    }

    let key = derive_key(trimmed, &salt, package.iterations)?;
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|_| CryptoEnvelopeError::DecryptionFailed)?;
    let plaintext = cipher
        .decrypt(Nonce::from_slice(&iv), ciphertext.as_ref())
        .map_err(|_| CryptoEnvelopeError::DecryptionFailed)?;

    serde_json::from_slice::<SyncEnvelope>(&plaintext).map_err(|_| CryptoEnvelopeError::DecryptionFailed)
}

pub fn is_encrypted_payload(bytes: &[u8]) -> bool {
    if let Ok(val) = serde_json::from_slice::<serde_json::Value>(bytes) {
        return val.get("format").and_then(|v| v.as_str()) == Some(FORMAT_VERSION);
    }
    false
}
