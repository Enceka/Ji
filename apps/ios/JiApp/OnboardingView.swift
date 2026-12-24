import JiCore
import SwiftUI

struct OnboardingView: View {
    @EnvironmentObject private var state: JiAppState

    @State private var name: String = ""
    @State private var icon: String = "📝"
    @State private var quantified: Bool = false
    @State private var tagsText: String = ""

    private let iconChoices: [String] = ["📝", "✦", "☀️", "🌙", "☕", "🌿", "🏃", "⭐"]

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                VStack(spacing: 8) {
                    Text("记")
                        .font(.system(size: 24, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 52, height: 52)
                        .background(JiTheme.accent)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    Text("欢迎使用「记」")
                        .font(.title2.weight(.bold))
                        .foregroundStyle(JiTheme.textPrimary)
                    Text("随手记下生活里的点滴，慢慢看见规律")
                        .font(.footnote)
                        .foregroundStyle(JiTheme.textTertiary)
                }
                .padding(.top, 24)

                VStack(alignment: .leading, spacing: 10) {
                    guideRow(symbol: "✦", title: "自由定义事件", desc: "记录任何你想追踪的事")
                    guideRow(symbol: "☁", title: "自动补充气象", desc: "记录时附带温湿度与空气质量")
                    guideRow(symbol: "◈", title: "按期复盘规律", desc: "支持月度、季度、年度与对比")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .jiCard()

                VStack(alignment: .leading, spacing: 12) {
                    Text("创建第一个事件")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(JiTheme.textPrimary)

                    VStack(alignment: .leading, spacing: 4) {
                        Text("事件名称")
                            .font(.caption)
                            .foregroundStyle(JiTheme.textSecondary)
                        TextField("输入事件名称", text: $name)
                            .padding(10)
                            .background(JiTheme.bgSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("图标")
                            .font(.caption)
                            .foregroundStyle(JiTheme.textSecondary)
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(iconChoices, id: \.self) { em in
                                    Button(em) {
                                        icon = em
                                    }
                                    .font(.body)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 6)
                                    .background(icon == em ? JiTheme.accentSoft : JiTheme.bgSubtle)
                                    .clipShape(Capsule())
                                    .overlay(
                                        Capsule().stroke(icon == em ? JiTheme.accent : .clear, lineWidth: 1)
                                    )
                                }
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("记录方式")
                            .font(.caption)
                            .foregroundStyle(JiTheme.textSecondary)
                        Picker("记录方式", selection: $quantified) {
                            Text("仅记次数").tag(false)
                            Text("1–5 级程度").tag(true)
                        }
                        .pickerStyle(.segmented)
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("常用标签（选填，空格或逗号分隔）")
                            .font(.caption)
                            .foregroundStyle(JiTheme.textSecondary)
                        TextField("输入常用标签，用空格分隔", text: $tagsText)
                            .padding(10)
                            .background(JiTheme.bgSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    HStack(spacing: 10) {
                        Button {
                            state.completeOnboarding()
                        } label: {
                            Text("先逛逛")
                                .font(.subheadline)
                                .foregroundStyle(JiTheme.textSecondary)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 11)
                                .background(JiTheme.bgSubtle)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }

                        Button {
                            createAndStart()
                        } label: {
                            Text("创建并开始")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.white)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 11)
                                .background(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? JiTheme.textTertiary.opacity(0.4) : JiTheme.accent)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }
                        .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                    .padding(.top, 4)
                }
                .jiCard()
            }
            .padding(18)
        }
        .background(JiTheme.bgApp.ignoresSafeArea())
    }

    private func guideRow(symbol: String, title: String, desc: String) -> some View {
        HStack(spacing: 10) {
            Text(symbol)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(JiTheme.accent)
                .frame(width: 20)
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(JiTheme.textPrimary)
            Text("· \(desc)")
                .font(.caption)
                .foregroundStyle(JiTheme.textSecondary)
                .lineLimit(1)
        }
    }

    private func createAndStart() {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let seps = CharacterSet(charactersIn: ",，、 \t\n")
        let tags = tagsText
            .components(separatedBy: seps)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        state.createTopic(
            name: trimmed,
            icon: icon,
            severityScale: quantified ? 5 : 1,
            quickTags: Array(tags.prefix(8))
        )
        state.completeOnboarding()
    }
}
