import SwiftUI
import UIKit

public enum JiTheme {
    fileprivate static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            let r = CGFloat((hex >> 16) & 0xFF) / 255.0
            let g = CGFloat((hex >> 8) & 0xFF) / 255.0
            let b = CGFloat(hex & 0xFF) / 255.0
            return UIColor(red: r, green: g, blue: b, alpha: 1.0)
        })
    }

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

struct InterfaceStyle: Decodable, Identifiable {
    let id: String
    let label: String
    let topicLayout: String
    let cardRadius: CGFloat
    let controlRadius: CGFloat
    let elevation: CGFloat
    let light: [String: String]
    let dark: [String: String]

    struct Tokens: Decodable {
        let styles: [InterfaceStyle]
        let tileColors: [String]
        let themes: [String: Paper]

        struct Paper: Decodable {
            let bgApp, bgSurface, bgSubtle, borderSubtle: String
            let textPrimary, textSecondary, textTertiary: String
            let accent, accentSoft, accentText, onAccent: String
        }
    }

    static let tokens: Tokens = {
        guard let url = Bundle.main.url(forResource: "design-tokens", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let tokens = try? JSONDecoder().decode(Tokens.self, from: data),
              !tokens.styles.isEmpty else {
            preconditionFailure("Missing interface styles")
        }
        return tokens
    }()

    static func resolve(_ id: String) -> InterfaceStyle {
        tokens.styles.first { $0.id == id } ?? tokens.styles[0]
    }

    private func color(_ name: String, _ fallback: KeyPath<Tokens.Paper, String>) -> Color {
        let day = light[name] ?? Self.tokens.themes["light"]![keyPath: fallback]
        let night = dark[name] ?? Self.tokens.themes["dark"]![keyPath: fallback]
        return JiTheme.dynamic(
            light: UInt32(day.dropFirst(), radix: 16)!,
            dark: UInt32(night.dropFirst(), radix: 16)!
        )
    }

    var bgApp: Color { color("bgApp", \.bgApp) }
    var bgSurface: Color { color("bgSurface", \.bgSurface) }
    var bgSubtle: Color { color("bgSubtle", \.bgSubtle) }
    var borderSubtle: Color { color("borderSubtle", \.borderSubtle) }
    var textPrimary: Color { color("textPrimary", \.textPrimary) }
    var textSecondary: Color { color("textSecondary", \.textSecondary) }
    var textTertiary: Color { color("textSecondary", \.textTertiary) }
    var accent: Color { color("accent", \.accent) }
    var accentSoft: Color { color("accentSoft", \.accentSoft) }
    var accentText: Color { color("accentText", \.accentText) }
    var onAccent: Color { color("onAccent", \.onAccent) }
    var fab: Color { light["fab"] != nil ? color("fab", \.accent) : accent }
    var onFab: Color { light["onFab"] != nil ? color("onFab", \.onAccent) : onAccent }
    var skyTone: Color { color("sky", \.bgApp) }
    var lagoonTone: Color { color("lagoon", \.bgApp) }
    var twilightTone: Color { color("twilight", \.bgApp) }
    var controlShape: RoundedRectangle { RoundedRectangle(cornerRadius: controlRadius) }

    var pageBackground: AnyShapeStyle {
        guard topicLayout == "deck" else { return AnyShapeStyle(bgApp) }
        return AnyShapeStyle(LinearGradient(
            colors: [skyTone, lagoonTone, bgApp, twilightTone],
            startPoint: .topTrailing, endPoint: .bottomLeading
        ))
    }

    func tileColor(_ index: Int) -> Color {
        let colors = Self.tokens.tileColors
        let value = UInt32(colors[index % colors.count].dropFirst(), radix: 16)!
        return JiTheme.dynamic(light: value, dark: value)
    }
}

private struct InterfaceStyleKey: EnvironmentKey {
    static let defaultValue = InterfaceStyle.resolve("paper")
}

extension EnvironmentValues {
    var jiStyle: InterfaceStyle {
        get { self[InterfaceStyleKey.self] }
        set { self[InterfaceStyleKey.self] = newValue }
    }
}

struct GlassPageBackdrop: View {
    @Environment(\.jiStyle) private var palette

    var body: some View {
        if palette.topicLayout == "deck" {
            GeometryReader { proxy in
                let span = max(proxy.size.width, proxy.size.height)
                let skyGlow = RadialGradient(
                    colors: [palette.skyTone, palette.skyTone.opacity(0)],
                    center: UnitPoint(x: 0.84, y: 0.14),
                    startRadius: 0,
                    endRadius: span * 0.62
                )
                let lagoonGlow = RadialGradient(
                    colors: [palette.lagoonTone, palette.lagoonTone.opacity(0)],
                    center: UnitPoint(x: 0.06, y: 0.38),
                    startRadius: 0,
                    endRadius: span * 0.58
                )
                let twilightGlow = RadialGradient(
                    colors: [palette.twilightTone, palette.twilightTone.opacity(0)],
                    center: UnitPoint(x: 0.92, y: 0.84),
                    startRadius: 0,
                    endRadius: span * 0.66
                )
                let midGlow = RadialGradient(
                    colors: [palette.skyTone.opacity(0.5), palette.skyTone.opacity(0)],
                    center: UnitPoint(x: 0.44, y: 0.70),
                    startRadius: 0,
                    endRadius: span * 0.48
                )
                ZStack {
                    palette.bgApp
                    skyGlow
                    lagoonGlow
                    twilightGlow
                    midGlow
                }
            }
            .ignoresSafeArea()
        } else {
            palette.bgApp.ignoresSafeArea()
        }
    }
}

struct GlassCircle: ViewModifier {
    @Environment(\.jiStyle) private var palette
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    @ViewBuilder
    func body(content: Content) -> some View {
        let circle = content.frame(width: 58, height: 58)
        if reduceTransparency {
            circle.background(palette.bgSurface, in: Circle())
                .overlay(Circle().stroke(palette.borderSubtle, lineWidth: 1))
        } else {
            let dark = colorScheme == .dark
            #if compiler(>=6.2)
            if #available(iOS 26.0, *) {
                circle
                    .glassEffect(.regular.interactive(), in: Circle())
                    .shadow(color: .black.opacity(dark ? 0.28 : 0.10), radius: 9, y: 4)
            } else {
                fallbackDroplet(circle, dark: dark)
            }
            #else
            fallbackDroplet(circle, dark: dark)
            #endif
        }
    }

    private func fallbackDroplet<V: View>(_ circle: V, dark: Bool) -> some View {
        let crescent = RadialGradient(
            colors: [.white.opacity(dark ? 0.42 : 0.82), .clear],
            center: UnitPoint(x: 0.30, y: 0.15),
            startRadius: 0,
            endRadius: 34
        )
        let caustic = RadialGradient(
            colors: [(dark ? palette.accent : .white).opacity(dark ? 0.24 : 0.46), .clear],
            center: UnitPoint(x: 0.72, y: 0.84),
            startRadius: 0,
            endRadius: 28
        )
        let rim = LinearGradient(
            colors: [
                .white.opacity(dark ? 0.58 : 0.96),
                .white.opacity(dark ? 0.12 : 0.24),
                .white.opacity(dark ? 0.32 : 0.68)
            ],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        return circle
            .background(.ultraThinMaterial, in: Circle())
            .background(palette.bgSurface.opacity(dark ? 0.24 : 0.28), in: Circle())
            .overlay(Circle().fill(crescent))
            .overlay(Circle().fill(caustic))
            .overlay(Circle().strokeBorder(rim, lineWidth: 1.1))
            .shadow(color: .black.opacity(dark ? 0.32 : 0.11), radius: 10, y: 5)
    }
}

private struct JiCardModifier: ViewModifier {
    @Environment(\.jiStyle) private var palette
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    var topicIndex: Int?

    @ViewBuilder
    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: palette.cardRadius, style: .continuous)
        if let topicIndex, palette.id == "metro" {
            content.background(palette.tileColor(topicIndex))
        } else if palette.id == "glass" {
            if reduceTransparency {
                content
                    .background(palette.bgSurface, in: shape)
                    .overlay(shape.stroke(palette.borderSubtle, lineWidth: 0.75))
            } else {
                let dark = colorScheme == .dark
                let sheen = LinearGradient(
                    colors: [
                        palette.bgSurface.opacity(dark ? 0.46 : 0.52),
                        palette.bgSurface.opacity(dark ? 0.22 : 0.24)
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                let rim = LinearGradient(
                    colors: [
                        .white.opacity(dark ? 0.38 : 0.90),
                        .white.opacity(dark ? 0.08 : 0.22),
                        .white.opacity(dark ? 0.20 : 0.56)
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                content
                    .background(.ultraThinMaterial, in: shape)
                    .background(sheen, in: shape)
                    .overlay(shape.strokeBorder(rim, lineWidth: 1))
                    .shadow(color: .black.opacity(dark ? 0.30 : 0.08), radius: 14, y: 6)
            }
        } else if palette.id == "material1" {
            content
                .background(palette.bgSurface, in: shape)
                .shadow(color: .black.opacity(0.18), radius: 3, y: 2)
        } else if palette.id == "material3" {
            content
                .background(palette.bgSurface, in: shape)
        } else {
            content
                .background(palette.bgSurface, in: shape)
                .overlay(shape.stroke(palette.borderSubtle, lineWidth: 0.85))
                .shadow(color: .black.opacity(palette.elevation > 0 ? 0.15 : 0),
                        radius: palette.elevation, y: palette.elevation)
        }
    }
}

private struct JiPillSurfaceModifier: ViewModifier {
    @Environment(\.jiStyle) private var palette
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    let active: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        let shape = palette.controlShape
        if palette.id == "glass" && !reduceTransparency {
            let dark = colorScheme == .dark
            let fill = active
                ? palette.accentSoft.opacity(dark ? 0.68 : 0.74)
                : palette.bgSurface.opacity(dark ? 0.30 : 0.38)
            let rim = LinearGradient(
                colors: active
                    ? [.white.opacity(dark ? 0.55 : 0.94), palette.accent.opacity(0.65)]
                    : [.white.opacity(dark ? 0.34 : 0.84), .white.opacity(dark ? 0.10 : 0.32)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            content
                .background(.ultraThinMaterial, in: shape)
                .background(fill, in: shape)
                .overlay(shape.strokeBorder(rim, lineWidth: 1))
        } else if palette.id == "material1" {
            let md1Shape = RoundedRectangle(cornerRadius: 2, style: .continuous)
            content
                .background(active ? palette.accentSoft : palette.bgSurface, in: md1Shape)
                .overlay(alignment: .bottom) {
                    if active {
                        Rectangle().fill(palette.fab).frame(height: 2.5)
                    }
                }
                .clipShape(md1Shape)
                .shadow(color: .black.opacity(active ? 0.16 : 0.10), radius: active ? 2.5 : 1.5, y: 1)
        } else if palette.id == "material2" {
            content
                .background(active ? palette.accentSoft : palette.bgSurface, in: shape)
                .overlay(shape.stroke(active ? .clear : palette.borderSubtle, lineWidth: 1))
        } else if palette.id == "material3" {
            let m3Chip = RoundedRectangle(cornerRadius: 8, style: .continuous)
            content
                .background(active ? palette.accentSoft : .clear, in: m3Chip)
                .overlay(m3Chip.stroke(active ? .clear : palette.borderSubtle, lineWidth: 1))
        } else {
            content
                .background(active ? palette.accentSoft : palette.bgSurface, in: shape)
                .overlay(shape.stroke(active ? palette.accent : palette.borderSubtle, lineWidth: 1))
        }
    }
}

private struct JiFormRowBackground: View {
    @Environment(\.jiStyle) private var palette
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    var body: some View {
        if palette.id == "glass" && !reduceTransparency {
            let dark = colorScheme == .dark
            ZStack {
                Rectangle().fill(.ultraThinMaterial)
                Rectangle().fill(palette.bgSurface.opacity(dark ? 0.30 : 0.36))
            }
        } else {
            palette.bgSurface
        }
    }
}

extension View {
    func jiCard(topicIndex: Int? = nil) -> some View {
        padding(topicIndex == nil ? 16 : 14).modifier(JiCardModifier(topicIndex: topicIndex))
    }

    func jiCompactCard() -> some View {
        padding(12).modifier(JiCardModifier(topicIndex: nil))
    }

    func jiPillSurface(active: Bool) -> some View {
        modifier(JiPillSurfaceModifier(active: active))
    }

    func jiPageBackground() -> some View {
        background { GlassPageBackdrop() }
    }

    func jiFormSection() -> some View {
        listRowBackground(JiFormRowBackground())
    }
}
