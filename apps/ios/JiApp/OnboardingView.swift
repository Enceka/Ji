import JiCore
import SwiftUI

struct OnboardingView: View {
    @Environment(\.jiStyle) private var palette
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
                        .foregroundStyle(palette.onAccent)
                        .frame(width: 52, height: 52)
                        .background(palette.accent)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    Text("想记点什么？")
                        .font(.title.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    Text("选一件常做的事，给它起个名字。")
                    Text("记录时可附上天气，月底再回看规律。")
                }
                .font(.footnote)
                .foregroundStyle(palette.textSecondary)
                .padding(.top, 24)

                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("事件名称")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                        TextField("例如，散步", text: $name)
                            .padding(10)
                            .background(palette.bgSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("图标")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(iconChoices, id: \.self) { em in
                                    Button(em) {
                                        icon = em
                                    }
                                    .font(.body)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 6)
                                    .background(icon == em ? palette.accentSoft : palette.bgSubtle)
                                    .clipShape(palette.controlShape)
                                    .overlay(
                                        palette.controlShape.stroke(icon == em ? palette.accent : .clear, lineWidth: 1)
                                    )
                                }
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("记录方式")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                        Picker("记录方式", selection: $quantified) {
                            Text("仅记次数").tag(false)
                            Text("1–5 级程度").tag(true)
                        }
                        .pickerStyle(.segmented)
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("常用标签（选填）")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                        TextField("用空格或逗号分隔", text: $tagsText)
                            .padding(10)
                            .background(palette.bgSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    HStack(spacing: 10) {
                        Button {
                            state.completeOnboarding()
                        } label: {
                            Text("先逛逛")
                                .font(.subheadline)
                                .foregroundStyle(palette.textSecondary)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 11)
                                .background(palette.bgSubtle)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        }

                        Button {
                            createAndStart()
                        } label: {
                            Text("创建并开始")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(palette.onAccent)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 11)
                                .background(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? palette.textTertiary.opacity(0.4) : palette.accent)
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
        .background(palette.bgApp.ignoresSafeArea())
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
