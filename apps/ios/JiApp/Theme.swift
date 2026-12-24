import SwiftUI
import UIKit

public enum JiTheme {
    private static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            let r = CGFloat((hex >> 16) & 0xFF) / 255.0
            let g = CGFloat((hex >> 8) & 0xFF) / 255.0
            let b = CGFloat(hex & 0xFF) / 255.0
            return UIColor(red: r, green: g, blue: b, alpha: 1.0)
        })
    }

    public static let bgApp = dynamic(light: 0xF6F3EC, dark: 0x141412)
    public static let bgSurface = dynamic(light: 0xFFFEFB, dark: 0x1D1D1A)
    public static let bgSubtle = dynamic(light: 0xEFECE3, dark: 0x252420)
    public static let borderSubtle = dynamic(light: 0xE7E1D5, dark: 0x2E2D28)
    public static let textPrimary = dynamic(light: 0x1E1D1A, dark: 0xEFECE4)
    public static let textSecondary = dynamic(light: 0x68645B, dark: 0xA6A196)
    public static let textTertiary = dynamic(light: 0x9A958A, dark: 0x736F66)
    public static let accent = dynamic(light: 0x2D6A62, dark: 0x52A89B)
    public static let accentSoft = dynamic(light: 0xE5F0EE, dark: 0x203532)
    public static let accentText = dynamic(light: 0x1F4E48, dark: 0x8AD1C6)
    public static let warmBg = dynamic(light: 0xFBF4E8, dark: 0x2C2418)
    public static let warmBorder = dynamic(light: 0xEEDBB8, dark: 0x5A4524)
    public static let warmText = dynamic(light: 0x7A5420, dark: 0xE9BE82)
    public static let danger = dynamic(light: 0xC4533F, dark: 0xD45844)

    public static func severityColor(_ level: Int) -> Color {
        switch level {
        case 1: return dynamic(light: 0xCFE3DC, dark: 0x254640)
        case 2: return dynamic(light: 0x93C4B5, dark: 0x357065)
        case 3: return dynamic(light: 0xE6B566, dark: 0xB5863C)
        case 4: return dynamic(light: 0xDC8452, dark: 0xC46B3E)
        case 5: return dynamic(light: 0xC4533F, dark: 0xD45844)
        default: return dynamic(light: 0xECE8DF, dark: 0x262521)
        }
    }

    public static func severityLabel(_ level: Int, scale: Int = 5, customLabels: [String]? = nil) -> String {
        if let customLabels, level >= 1, level <= customLabels.count {
            let trimmed = customLabels[level - 1].trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }
        let defs = defaultSeverityLabels(scale: scale)
        if level >= 1, level <= defs.count { return defs[level - 1] }
        return "\(level)级"
    }

    public static func defaultSeverityLabels(scale: Int) -> [String] {
        switch scale {
        case ...1: return []
        case 2: return ["轻度", "明显"]
        case 3: return ["轻微", "中度", "严重"]
        case 4: return ["轻微", "中度", "较重", "严重"]
        default: return ["轻微", "偏轻", "中度", "较重", "严重"]
        }
    }

    public static func compressImageDataToDataUri(_ data: Data, maxDim: CGFloat = 96) -> String? {
        guard let image = UIImage(data: data) else { return nil }
        let side = min(image.size.width, image.size.height)
        let originX = (image.size.width - side) / 2.0
        let originY = (image.size.height - side) / 2.0
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: maxDim, height: maxDim))
        let resized = renderer.image { _ in
            let scaleRatio = maxDim / max(1, side)
            image.draw(in: CGRect(
                x: -originX * scaleRatio,
                y: -originY * scaleRatio,
                width: image.size.width * scaleRatio,
                height: image.size.height * scaleRatio
            ))
        }
        guard let jpeg = resized.jpegData(compressionQuality: 0.8) else { return nil }
        return "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
    }
}

public struct TopicIconView: View {
    public let icon: String
    public var size: CGFloat = 20

    public init(icon: String, size: CGFloat = 20) {
        self.icon = icon
        self.size = size
    }

    public var body: some View {
        if icon.hasPrefix("data:image/"),
           let commaIdx = icon.firstIndex(of: ","),
           let data = Data(base64Encoded: String(icon[icon.index(after: commaIdx)...])),
           let uiImg = UIImage(data: data) {
            Image(uiImage: uiImg)
                .resizable()
                .scaledToFill()
                .frame(width: size, height: size)
                .clipShape(RoundedRectangle(cornerRadius: max(4, size * 0.28), style: .continuous))
        } else {
            Text(icon.isEmpty ? "✦" : icon)
                .font(.system(size: size * 0.85))
        }
    }
}

public struct JiCardModifier: ViewModifier {
    public func body(content: Content) -> some View {
        content
            .padding(16)
            .background(JiTheme.bgSurface)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .stroke(JiTheme.borderSubtle, lineWidth: 0.75)
            )
            .shadow(color: Color.black.opacity(0.035), radius: 8, x: 0, y: 2)
    }
}

public extension View {
    func jiCard() -> some View {
        modifier(JiCardModifier())
    }
}
