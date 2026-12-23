use crate::models::EpochMs;

/// Deterministic LWW comparator matching spec/conformance-vectors/sync-lww-merge.json.
pub fn should_incoming_win(
    local_updated_at: EpochMs,
    local_device_id: &str,
    incoming_updated_at: EpochMs,
    incoming_device_id: &str,
) -> bool {
    if incoming_updated_at != local_updated_at {
        return incoming_updated_at > local_updated_at;
    }
    incoming_device_id > local_device_id
}
