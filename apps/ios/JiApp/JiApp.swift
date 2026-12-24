import SwiftUI

@main
struct JiApp: App {
    @StateObject private var state = JiAppState()

    var body: some Scene {
        WindowGroup {
            Group {
                if state.needsOnboarding {
                    OnboardingView()
                } else {
                    RootTabView()
                }
            }
            .environmentObject(state)
            .preferredColorScheme(state.themePreference.colorScheme)
            .environment(\.jiStyle, state.interfaceStyle)
            .tint(state.interfaceStyle.accent)
        }
    }
}

struct RootTabView: View {
    @Environment(\.jiStyle) private var palette
    var body: some View {
        TabView {
            RecordView()
                .tabItem {
                    Label("记录", systemImage: "square.and.pencil")
                }
            ReviewView()
                .tabItem {
                    Label("回顾", systemImage: "calendar")
                }
            InsightsView()
                .tabItem {
                    Label("规律", systemImage: "chart.bar.xaxis")
                }
            SettingsView()
                .tabItem {
                    Label("设置", systemImage: "gearshape")
                }
        }
        .background(palette.bgApp)
    }
}
