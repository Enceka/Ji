use crate::models::{EpochMs, now_ms};
use rand::RngCore;
use std::cell::Cell;
use std::sync::Mutex;

static LIVE_STATE: Mutex<(u64, u16)> = Mutex::new((0, 0));

thread_local! {
    static EXPLICIT_STATE: Cell<(u64, u64, u16)> = const { Cell::new((u64::MAX, 0, 0)) };
}

/// RFC 9562 UUIDv7 generator with 12-bit sub-millisecond monotonic sequence matching Web, iOS, and Android.
pub fn generate_uuidv7(timestamp_ms: Option<EpochMs>) -> String {
    let mut bytes = [0u8; 16];
    let mut rng = rand::thread_rng();
    rng.fill_bytes(&mut bytes[6..16]);
    let seed_seq = (((bytes[6] & 0x03) as u16) << 8) | (bytes[7] as u16);

    let (ts, seq) = match timestamp_ms {
        None => {
            let now = now_ms().max(0) as u64;
            let mut guard = LIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
            if now <= guard.0 && guard.0 != 0 {
                guard.1 = (guard.1 + 1) & 0x0fff;
                if guard.1 == 0 {
                    guard.0 += 1;
                }
            } else {
                guard.0 = now;
                guard.1 = seed_seq;
            }
            (guard.0, guard.1)
        }
        Some(explicit_ms) => {
            let req = explicit_ms.max(0) as u64;
            EXPLICIT_STATE.with(|cell| {
                let (min_ts, mut eff_ts, mut seq) = cell.get();
                if req >= min_ts && req <= eff_ts {
                    seq = (seq + 1) & 0x0fff;
                    if seq == 0 {
                        eff_ts += 1;
                    }
                    cell.set((req, eff_ts, seq));
                    (eff_ts, seq)
                } else {
                    cell.set((req, req, seed_seq));
                    (req, seed_seq)
                }
            })
        }
    };

    bytes[0] = ((ts >> 40) & 0xff) as u8;
    bytes[1] = ((ts >> 32) & 0xff) as u8;
    bytes[2] = ((ts >> 24) & 0xff) as u8;
    bytes[3] = ((ts >> 16) & 0xff) as u8;
    bytes[4] = ((ts >> 8) & 0xff) as u8;
    bytes[5] = (ts & 0xff) as u8;

    // Version 7 (0111) + 12-bit monotonic sequence
    bytes[6] = 0x70 | (((seq >> 8) & 0x0f) as u8);
    bytes[7] = (seq & 0xff) as u8;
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
