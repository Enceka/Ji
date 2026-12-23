import Foundation

/// RFC 9562 UUIDv7 generator (48-bit Unix epoch ms + 4-bit version 7 + 2-bit variant 10 + random bits).
public enum UUIDv7 {
    public static func generate(nowMs: EpochMs = DateKeyFormatter.nowMs()) -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        let ts = UInt64(max(0, nowMs))

        bytes[0] = UInt8((ts >> 40) & 0xFF)
        bytes[1] = UInt8((ts >> 32) & 0xFF)
        bytes[2] = UInt8((ts >> 24) & 0xFF)
        bytes[3] = UInt8((ts >> 16) & 0xFF)
        bytes[4] = UInt8((ts >> 8) & 0xFF)
        bytes[5] = UInt8(ts & 0xFF)

        var rng = SystemRandomNumberGenerator()
        for i in 6..<16 {
            bytes[i] = UInt8.random(in: 0...255, using: &rng)
        }

        // Version 7 (0111xxxx)
        bytes[6] = (bytes[6] & 0x0F) | 0x70
        // Variant RFC 4122/9562 (10xxxxxx)
        bytes[8] = (bytes[8] & 0x3F) | 0x80

        let hex = bytes.map { String(format: "%02x", $0) }.joined()
        let p1 = hex.prefix(8)
        let p2 = hex.dropFirst(8).prefix(4)
        let p3 = hex.dropFirst(12).prefix(4)
        let p4 = hex.dropFirst(16).prefix(4)
        let p5 = hex.dropFirst(20).prefix(12)
        return "\(p1)-\(p2)-\(p3)-\(p4)-\(p5)"
    }
}
