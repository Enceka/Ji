use crate::models::{EpochMs, now_ms};
use rand::RngCore;

/// RFC 9562 UUIDv7 generator matching Web, iOS, and Android.
pub fn generate_uuidv7(timestamp_ms: Option<EpochMs>) -> String {
    let ts = timestamp_ms.unwrap_or_else(now_ms).max(0) as u64;
    let mut bytes = [0u8; 16];
    bytes[0] = ((ts >> 40) & 0xff) as u8;
    bytes[1] = ((ts >> 32) & 0xff) as u8;
    bytes[2] = ((ts >> 24) & 0xff) as u8;
    bytes[3] = ((ts >> 16) & 0xff) as u8;
    bytes[4] = ((ts >> 8) & 0xff) as u8;
    bytes[5] = (ts & 0xff) as u8;

    let mut rng = rand::thread_rng();
    rng.fill_bytes(&mut bytes[6..16]);

    // Version 7 (0111xxxx)
    bytes[6] = (bytes[6] & 0x0f) | 0x70;
    // RFC 4122 variant (10xxxxxx)
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15]
    )
}
