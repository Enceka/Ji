import Foundation

/// RFC 9562 UUIDv7 generator (48-bit Unix epoch ms + 4-bit version 7 + 12-bit monotonic sequence + 62-bit random).
public enum UUIDv7 {
    private struct ExplicitSlot {
        var minTs: UInt64
        var effTs: UInt64
        var seq: UInt16
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var liveLastTs: UInt64 = 0
    nonisolated(unsafe) private static var liveLastSeq: UInt16 = 0
    nonisolated(unsafe) private static var threadSlots: [ObjectIdentifier: ExplicitSlot] = [:]

    public static func generate(nowMs: EpochMs? = nil) -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        var rng = SystemRandomNumberGenerator()
        for i in 6..<16 {
            bytes[i] = UInt8.random(in: 0...255, using: &rng)
        }
        let seedSeq = (UInt16(bytes[6] & 0x03) << 8) | UInt16(bytes[7])
        let threadKey = ObjectIdentifier(Thread.current)

        let (ts, seq): (UInt64, UInt16) = lock.withLock {
            if let explicitMs = nowMs {
                let req = UInt64(max(0, explicitMs))
                if var slot = threadSlots[threadKey], req >= slot.minTs && req <= slot.effTs {
                    slot.minTs = req
                    slot.seq = (slot.seq + 1) & 0x0FFF
                    if slot.seq == 0 {
                        slot.effTs &+= 1
                    }
                    threadSlots[threadKey] = slot
                    return (slot.effTs, slot.seq)
                } else {
                    if threadSlots.count > 64 {
                        threadSlots.removeAll(keepingCapacity: true)
                    }
                    threadSlots[threadKey] = ExplicitSlot(minTs: req, effTs: req, seq: seedSeq)
                    return (req, seedSeq)
                }
            } else {
                let now = UInt64(max(0, DateKeyFormatter.nowMs()))
                if now <= liveLastTs && liveLastTs != 0 {
                    liveLastSeq = (liveLastSeq + 1) & 0x0FFF
                    if liveLastSeq == 0 {
                        liveLastTs &+= 1
                    }
                } else {
                    liveLastTs = now
                    liveLastSeq = seedSeq
                }
                return (liveLastTs, liveLastSeq)
            }
        }

        bytes[0] = UInt8((ts >> 40) & 0xFF)
        bytes[1] = UInt8((ts >> 32) & 0xFF)
        bytes[2] = UInt8((ts >> 24) & 0xFF)
        bytes[3] = UInt8((ts >> 16) & 0xFF)
        bytes[4] = UInt8((ts >> 8) & 0xFF)
        bytes[5] = UInt8(ts & 0xFF)

        // Version 7 (0111) + 12-bit monotonic sequence
        bytes[6] = 0x70 | UInt8((seq >> 8) & 0x0F)
        bytes[7] = UInt8(seq & 0xFF)
        // Variant RFC 4122/9562 (10xxxxxx)
        bytes[8] = (bytes[8] & 0x3F) | 0x80

        let hexDigits: [UInt8] = Array("0123456789abcdef".utf8)
        var chars = [UInt8](repeating: 0, count: 36)
        var pos = 0
        for i in 0..<16 {
            if i == 4 || i == 6 || i == 8 || i == 10 {
                chars[pos] = 45 // '-'
                pos += 1
            }
            let b = Int(bytes[i])
            chars[pos] = hexDigits[b >> 4]
            chars[pos + 1] = hexDigits[b & 0x0F]
            pos += 2
        }
        return String(decoding: chars, as: UTF8.self)
    }
}
