import JiCore
import SwiftUI

struct InsightsView: View {
    @EnvironmentObject private var state: JiAppState

    @State private var selectedTopicId: String? = nil
    @State private var periodType: ReportPeriodType = .year
    @State private var includeNotes = true
    @State private var showDigest = false
    @State private var selectedReportId: String? = nil
    @State private var generating = false
    @State private var notice: String? = nil

    private var activeTopic: EventTopic? {
        state.topics.first(where: { $0.id == selectedTopicId }) ?? state.topics.first
    }

    private var periodData: (periodKey: String, entries: [EntryWithContext]) {
        let cal = Calendar(identifier: .gregorian)
        let now = Date()
        let y = cal.component(.year, from: now)
        let m = cal.component(.month, from: now)
        let q = ((m - 1) / 3) + 1

        let startDate: Date
        let endDate: Date
        let key: String
        switch periodType {
        case .month:
            startDate = cal.date(from: DateComponents(year: y, month: m, day: 1))!
            endDate = cal.date(byAdding: .month, value: 1, to: startDate)!.addingTimeInterval(-0.001)
            key = String(format: "%04d-%02d", y, m)
        case .quarter:
            let sm = (q - 1) * 3 + 1
            startDate = cal.date(from: DateComponents(year: y, month: sm, day: 1))!
            endDate = cal.date(byAdding: .month, value: 3, to: startDate)!.addingTimeInterval(-0.001)
            key = "\(y)-Q\(q)"
        case .year:
            startDate = cal.date(from: DateComponents(year: y, month: 1, day: 1))!
            endDate = cal.date(from: DateComponents(year: y + 1, month: 1, day: 1))!.addingTimeInterval(-0.001)
            key = "\(y)"
        }

        let sMs = EpochMs((startDate.timeIntervalSince1970 * 1000.0).rounded())
        let eMs = EpochMs((endDate.timeIntervalSince1970 * 1000.0).rounded())
        let list = activeTopic.map { topic in
            state.allEntries.filter {
                $0.entry.topicId == topic.id && $0.entry.occurredAt >= sMs && $0.entry.occurredAt <= eMs
            }
        } ?? []
        return (key, list)
    }

    var body: some View {
        let pd = periodData
        let corr = JiAnalytics.analyzeLocalCorrelations(entries: pd.entries, baselines: state.weatherBaselines)
        let crossLinks = activeTopic.map {
            JiAnalytics.analyzeCrossTopicLinks(targetTopicId: $0.id, topics: state.topics, allEntries: state.allEntries)
        } ?? []
        let topicReports = activeTopic.map { t in state.reports.filter { $0.topicId == t.id } } ?? []
        let activeReport = topicReports.first(where: { $0.id == selectedReportId }) ?? topicReports.first

        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("规律")
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(JiTheme.textPrimary)

                if let notice {
                    Text(notice)
                        .font(.caption)
                        .foregroundStyle(JiTheme.accentText)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(JiTheme.accentSoft)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                if !state.topics.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(state.topics) { t in
                                let active = activeTopic?.id == t.id
                                Button {
                                    selectedTopicId = t.id
                                    selectedReportId = nil
                                } label: {
                                    HStack(spacing: 5) {
                                        TopicIconView(icon: t.icon, size: 15)
                                        Text(t.name)
                                    }
                                }
                                .font(.caption.weight(active ? .semibold : .regular))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(active ? JiTheme.accentSoft : JiTheme.bgSurface)
                                .foregroundStyle(active ? JiTheme.accentText : JiTheme.textSecondary)
                                .clipShape(Capsule())
                                .overlay(Capsule().stroke(active ? JiTheme.accent : JiTheme.borderSubtle, lineWidth: 1))
                            }
                        }
                    }
                }

                Picker("范围", selection: $periodType) {
                    Text("本月").tag(ReportPeriodType.month)
                    Text("本季").tag(ReportPeriodType.quarter)
                    Text("全年").tag(ReportPeriodType.year)
                }
                .pickerStyle(.segmented)

                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("环境对照").font(.subheadline.weight(.semibold))
                        Spacer()
                        Button(state.baselineSyncing ? "同步中…" : "同步环境基线") {
                            Task {
                                notice = nil
                                do {
                                    let count = try await state.syncWeatherBaseline()
                                    notice = "已同步环境基线，共缓存 \(count) 天"
                                } catch {
                                    notice = error.localizedDescription
                                }
                            }
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(JiTheme.accentText)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(JiTheme.accentSoft)
                        .clipShape(Capsule())
                        .disabled(state.baselineSyncing)
                    }

                    Text("样本 \(corr.sampleCount) 条（含天气 \(corr.weatherCoveredCount) 条 · 基线 \(corr.baselineDaysCount) 天）")
                        .font(.caption)
                        .foregroundStyle(JiTheme.textTertiary)

                    ForEach(corr.riskLifts) { lift in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(lift.label).font(.footnote.weight(.semibold))
                                Text("发生率 \(Int((lift.exposedRate * 100).rounded()))% vs 平时 \(Int((lift.controlRate * 100).rounded()))%")
                                    .font(.caption2)
                                    .foregroundStyle(JiTheme.textTertiary)
                            }
                            Spacer()
                            Text(lift.relativeRisk.map { "\(String(format: "%.2g", $0))×" } ?? "—")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 9)
                                .padding(.vertical, 4)
                                .background(lift.highlight ? JiTheme.warmBg : JiTheme.bgSubtle)
                                .foregroundStyle(lift.highlight ? JiTheme.warmText : JiTheme.textSecondary)
                                .clipShape(Capsule())
                        }
                    }

                    ForEach(corr.factors) { f in
                        HStack(spacing: 8) {
                            Text(f.label).font(.caption).foregroundStyle(JiTheme.textSecondary).frame(width: 80, alignment: .leading)
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(JiTheme.bgSubtle)
                                    Capsule().fill(f.highlight ? JiTheme.severityColor(4) : JiTheme.accent)
                                        .frame(width: geo.size.width * CGFloat(f.share))
                                }
                            }
                            .frame(height: 8)
                            Text("\(Int((f.share * 100).rounded()))%")
                                .font(.caption)
                                .foregroundStyle(JiTheme.textSecondary)
                                .frame(width: 40, alignment: .trailing)
                        }
                    }

                    if !corr.topTags.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(corr.topTags) { t in
                                    Text("\(t.tag) · \(t.count)次")
                                        .font(.caption2)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 4)
                                        .background(JiTheme.bgSubtle)
                                        .clipShape(Capsule())
                                }
                            }
                        }
                    }
                }
                .jiCard()

                if !crossLinks.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("关联事件").font(.subheadline.weight(.semibold))
                        ForEach(crossLinks) { link in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("\(link.sourceTopicName) → \(link.lagLabel)").font(.footnote.weight(.semibold))
                                    Text("共现 \(link.coOccurrenceDays)/\(link.exposedDays) 天（平时 \(Int((link.controlRate * 100).rounded()))%）")
                                        .font(.caption2)
                                        .foregroundStyle(JiTheme.textTertiary)
                                }
                                Spacer()
                                Text(link.relativeRisk.map { "\(String(format: "%.2g", $0))×" } ?? "\(Int((link.exposedRate * 100).rounded()))%")
                                    .font(.caption.weight(.semibold))
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 4)
                                    .background(link.highlight ? JiTheme.warmBg : JiTheme.bgSubtle)
                                    .foregroundStyle(link.highlight ? JiTheme.warmText : JiTheme.textSecondary)
                                    .clipShape(Capsule())
                            }
                        }
                    }
                    .jiCard()
                }

                VStack(alignment: .leading, spacing: 10) {
                    let notedCount = pd.entries.filter { !$0.entry.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.count
                    HStack {
                        Text("AI 总结").font(.subheadline.weight(.semibold))
                        Spacer()
                        Button(showDigest ? "收起摘要" : "查看摘要") {
                            showDigest.toggle()
                        }
                        .font(.caption)
                        Button(generating ? "生成中…" : "生成总结") {
                            guard let topic = activeTopic, !generating else { return }
                            generating = true
                            notice = nil
                            Task {
                                defer { generating = false }
                                do {
                                    let rep = try await state.generateAiReport(
                                        topic: topic,
                                        periodType: periodType,
                                        periodKey: pd.periodKey,
                                        entries: pd.entries,
                                        crossTopicLinks: crossLinks,
                                        includeNotes: includeNotes
                                    )
                                    selectedReportId = rep.id
                                    notice = "已生成并保存分析总结"
                                } catch {
                                    notice = error.localizedDescription
                                }
                            }
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(JiTheme.accent)
                        .clipShape(Capsule())
                        .disabled(generating || activeTopic == nil)
                    }

                    Text(corr.isSufficientSample
                         ? "当前 \(corr.sampleCount) 条，已达建议样本量"
                         : "建议累计 \(JiAnalytics.minSampleForInsights) 条以上规律更稳健（当前 \(corr.sampleCount) 条，可先试跑）")
                        .font(.caption)
                        .foregroundStyle(JiTheme.textSecondary)

                    Toggle("包含备注参与分析（\(notedCount) 条）", isOn: $includeNotes)
                        .font(.caption)

                    if showDigest, let topic = activeTopic {
                        Text(JiAnalytics.buildAnalysisDigestJson(
                            topicName: topic.name,
                            periodType: periodType,
                            periodKey: pd.periodKey,
                            entries: pd.entries,
                            baselines: state.weatherBaselines,
                            crossTopicLinks: crossLinks,
                            includeNotes: includeNotes,
                            quantified: topic.severityScale > 1
                        ))
                        .font(.system(.caption2, design: .monospaced))
                        .foregroundStyle(JiTheme.textSecondary)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(JiTheme.bgApp)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }

                    if !topicReports.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(topicReports.prefix(6)) { rep in
                                    Button(rep.periodKey) {
                                        selectedReportId = rep.id
                                    }
                                    .font(.caption2)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 4)
                                    .background(activeReport?.id == rep.id ? JiTheme.accentSoft : JiTheme.bgSubtle)
                                    .foregroundStyle(activeReport?.id == rep.id ? JiTheme.accentText : JiTheme.textSecondary)
                                    .clipShape(Capsule())
                                }
                            }
                        }
                    }

                    if let rep = activeReport {
                        let mdExport = "# \(activeTopic?.name ?? "事件") · \(rep.periodKey) 总结\n\n- 模型：\(rep.modelName ?? "AI")\n\n\(rep.markdownContent)\n"
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text("\(rep.periodKey) · \(rep.modelName ?? "AI")")
                                    .font(.caption2)
                                    .foregroundStyle(JiTheme.textTertiary)
                                Spacer()
                                ShareLink(item: mdExport) {
                                    Text("导出 Markdown")
                                        .font(.caption2)
                                }
                            }
                            Text(rep.markdownContent)
                                .font(.footnote)
                                .foregroundStyle(JiTheme.textPrimary)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(JiTheme.bgSubtle)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    } else {
                        Text("点击「生成总结」获取当前周期的 AI 规律解读")
                            .font(.footnote)
                            .foregroundStyle(JiTheme.textTertiary)
                    }
                }
                .jiCard()
            }
            .padding(16)
        }
        .background(JiTheme.bgApp.ignoresSafeArea())
    }
}
