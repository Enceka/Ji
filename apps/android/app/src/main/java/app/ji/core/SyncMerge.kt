package app.ji.core

/** Deterministic (updatedAt, deviceId) LWW comparator matching spec/conformance-vectors/sync-lww-merge.json. */
object SyncMerge {
    fun shouldIncomingWin(
        localUpdatedAt: Long,
        localDeviceId: String,
        incomingUpdatedAt: Long,
        incomingDeviceId: String,
    ): Boolean {
        if (incomingUpdatedAt != localUpdatedAt) {
            return incomingUpdatedAt > localUpdatedAt
        }
        return incomingDeviceId > localDeviceId
    }
}
