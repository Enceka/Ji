import Foundation

/// Deterministic LWW comparator matching spec/conformance-vectors/sync-lww-merge.json.
public enum SyncMerge {
    public static func shouldIncomingWin(
        localUpdatedAt: EpochMs,
        localDeviceId: String,
        incomingUpdatedAt: EpochMs,
        incomingDeviceId: String
    ) -> Bool {
        if incomingUpdatedAt != localUpdatedAt {
            return incomingUpdatedAt > localUpdatedAt
        }
        return incomingDeviceId > localDeviceId
    }

    public static func shouldIncomingWin<T: SyncMetadataBearing>(local: T?, incoming: T) -> Bool {
        guard let local else { return true }
        return shouldIncomingWin(
            localUpdatedAt: local.updatedAt,
            localDeviceId: local.deviceId,
            incomingUpdatedAt: incoming.updatedAt,
            incomingDeviceId: incoming.deviceId
        )
    }
}
