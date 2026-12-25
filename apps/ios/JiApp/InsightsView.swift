import JiCore
import SwiftUI

private enum InsightCompareMode: String, CaseIterable {
    case none
    case mom
    case yoy
}

struct InsightsView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState

    @State private var selectedTopicId: String? = nil
    @State private var periodType: ReportPeriodType = .year
    @State private var compareMode: InsightCompareMode = .none
    @State private var includeNotes = true
    @State private var showDigest = false
    @State private var selectedReportId: String? = nil
    @State private var generating = false
    @State private var streamingText = ""
    @State private var isThinking = false
    @State private var notice: String? = nil

    private var activeTopic: EventTopic? {
        state.topics.first(where: { $0.id == selectedTopicId }) ?? state.topics.first
    }

    private var effectiveCompareMode: InsightCompareMode {
        periodType == .year && compareMode == .mom ? .yoy : compareMode
    }

    private var periodData: (
        periodKey: String,
        entries: [EntryWithContext],
        prevKey: String?,
        compareLabel: String?,
        prevEntries: [EntryWithContext]
    ) {
        let cal = Calendar(identifier: .gregorian)
        let now = Date()
        let y = cal.component(.year, from: now)
        let m = cal.component(.month, from: now)
        let q = ((m - 1) / 3) + 1

        func rangeEntries(start: Date, end: Date) -> [EntryWithContext] {
            let sMs = EpochMs((start.timeIntervalSince1970 * 1000.0).rounded())
            let eMs = EpochMs((end.timeIntervalSince1970 * 1000.0).rounded())
            return activeTopic.map { topic in
                state.allEntries.filter {
                    $0.entry.topicId == topic.id && $0.entry.occurredAt >= sMs && $0.entry.occurredAt <= eMs
                }
            } ?? []
        }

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
        let curEntries = rangeEntries(start: startDate, end: endDate)

        guard effectiveCompareMode != .none else {
            return (key, curEntries, nil, nil, [])
        }

        let prevStart: Date
        let prevEnd: Date
        let prevKey: String
        let label: String
        switch periodType {
        case .month:
            if effectiveCompareMode == .mom {
                prevStart = cal.date(byAdding: .month, value: -1, to: startDate)!
                prevEnd = startDate.addingTimeInterval(-0.001)
                let py = cal.component(.year, from: prevStart)
                let pm = cal.component(.month, from: prevStart)
                prevKey = String(format: "%04d-%02d", py, pm)
                label = "环比（\(key) vs \(prevKey)）"
            } else {
                prevStart = cal.date(from: DateComponents(year: y - 1, month: m, day: 1))!
                prevEnd = cal.date(byAdding: .month, value: 1, to: prevStart)!.addingTimeInterval(-0.001)
                prevKey = String(format: "%04d-%02d", y - 1, m)
                label = "同比（\(key) vs \(prevKey)）"
            }
        case .quarter:
            if effectiveCompareMode == .mom {
                let py = q == 1 ? y - 1 : y
                let pq = q == 1 ? 4 : q - 1
                let psm = (pq - 1) * 3 + 1
                prevStart = cal.date(from: DateComponents(year: py, month: psm, day: 1))!
                prevEnd = cal.date(byAdding: .month, value: 3, to: prevStart)!.addingTimeInterval(-0.001)
                prevKey = "\(py)-Q\(pq)"
                label = "环比（\(key) vs \(prevKey)）"
            } else {
                let sm = (q - 1) * 3 + 1
                prevStart = cal.date(from: DateComponents(year: y - 1, month: sm, day: 1))!
                prevEnd = cal.date(byAdding: .month, value: 3, to: prevStart)!.addingTimeInterval(-0.001)
                prevKey = "\(y - 1)-Q\(q)"
                label = "同比（\(key) vs \(prevKey)）"
            }
        case .year:
            prevStart = cal.date(from: DateComponents(year: y - 1, month: 1, day: 1))!
            prevEnd = startDate.addingTimeInterval(-0.001)
            prevKey = "\(y - 1)"
            label = "同比（\(key) vs \(prevKey)）"
        }
        return (key, curEntries, prevKey, label, rangeEntries(start: prevStart, end: prevEnd))
    }

    var body: some View {
        let pd = periodData
        let corr = JiAnalytics.analyzeLocalCorrelations(entries: pd.entries, baselines: state.weatherBaselines)
        let crossLinks = activeTopic.map {
            JiAnalytics.analyzeCrossTopicLinks(targetTopicId: $0.id, topics: state.topics, allEntries: state.allEntries)
        } ?? []
        let topicReports = activeTopic.map { t in state.reports.filter { $0.topicId == t.id } } ?? []
        let activeReport = topicReports.first(where: { $0.id == selectedReportId }) ?? topicReports.first
        let comparison: (summary: JiAnalytics.PeriodComparisonSummary, json: String)? = {
            guard let topic = activeTopic, let prevKey = pd.prevKey, let label = pd.compareLabel else { return nil }
            return JiAnalytics.buildComparisonDigest(
                topicName: topic.name,
                periodType: periodType,
                comparisonLabel: label,
                currentPeriodKey: pd.periodKey,
                currentEntries: pd.entries,
                previousPeriodKey: prevKey,
                previousEntries: pd.prevEntries,
                baselines: state.weatherBaselines,
                crossTopicLinks: crossLinks,
                includeNotes: includeNotes,
                quantified: topic.severityScale > 1
            )
        }()

        let raisedBar = palette.id == "material1"
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("规律")
                    .font(.system(size: raisedBar ? 22 : 26, weight: raisedBar ? .medium : .bold))
                    .foregroundStyle(raisedBar ? palette.onAccent : palette.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(raisedBar ? 16 : 0)
                    .background {
                        if raisedBar {
                            RoundedRectangle(cornerRadius: 2, style: .continuous)
                                .fill(palette.accent)
                                .shadow(color: .black.opacity(0.22), radius: 3, y: 2)
                        }
                    }

                if let notice {
                    Text(notice)
                        .font(.caption)
                        .foregroundStyle(palette.accentText)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.accentSoft)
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
                                .foregroundStyle(active ? palette.accentText : palette.textSecondary)
                                .jiPillSurface(active: active)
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

                HStack(spacing: 8) {
                    let modes: [(InsightCompareMode, String)] = periodType == .year
                        ? [(.none, "单周期"), (.yoy, "对比去年")]
                        : [(.none, "单周期"), (.mom, "环比对比"), (.yoy, "同比对比")]
                    ForEach(modes, id: \.0) { mode, title in
                        let active = effectiveCompareMode == mode
                        Button(title) {
                            compareMode = mode
                        }
                        .font(.caption.weight(active ? .semibold : .regular))
                        .padding(.horizontal, 11)
                        .padding(.vertical, 5)
                        .foregroundStyle(active ? palette.accentText : palette.textSecondary)
                        .jiPillSurface(active: active)
                    }
                    Spacer()
                }

                if let cmp = comparison {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("双周期对比").font(.subheadline.weight(.semibold))
                            Spacer()
                            Text(cmp.summary.comparisonLabel)
                                .font(.caption2)
                                .foregroundStyle(palette.accentText)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(palette.accentSoft)
                                .clipShape(palette.controlShape)
                        }
                        HStack(spacing: 8) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("本期次数").font(.caption2).foregroundStyle(palette.textTertiary)
                                Text("\(cmp.summary.currentCount)").font(.headline)
                                Text(cmp.summary.currentPeriodKey).font(.caption2).foregroundStyle(palette.textTertiary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .background(palette.bgSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

                            VStack(alignment: .leading, spacing: 2) {
                                Text("对比期").font(.caption2).foregroundStyle(palette.textTertiary)
                                Text("\(cmp.summary.previousCount)").font(.headline)
                                Text(cmp.summary.previousPeriodKey).font(.caption2).foregroundStyle(palette.textTertiary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .background(palette.bgSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))

                            VStack(alignment: .leading, spacing: 2) {
                                Text("变化").font(.caption2).foregroundStyle(palette.textTertiary)
                                Text(cmp.summary.entriesDiff >= 0 ? "+\(cmp.summary.entriesDiff)" : "\(cmp.summary.entriesDiff)")
                                    .font(.headline)
                                Text(cmp.summary.entriesPct.map { $0 >= 0 ? "+\($0)%" : "\($0)%" } ?? "上期无记录")
                                    .font(.caption2)
                                    .foregroundStyle(palette.accentText)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .background(palette.bgSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                        if let curAvg = cmp.summary.currentAvgSeverity,
                           let prevAvg = cmp.summary.previousAvgSeverity,
                           let diff = cmp.summary.avgSeverityDiff {
                            Text("平均程度：\(String(format: "%.1f", curAvg)) 级 vs \(String(format: "%.1f", prevAvg)) 级（\(diff >= 0 ? "+" : "")\(String(format: "%.1f", diff))）")
                                .font(.caption)
                                .foregroundStyle(palette.textSecondary)
                        }
                        ForEach(Array(cmp.summary.factorChanges.prefix(3).enumerated()), id: \.offset) { _, fc in
                            HStack {
                                Text(fc.label).font(.caption).foregroundStyle(palette.textSecondary)
                                Spacer()
                                Text("\(Int((fc.currentShare * 100).rounded()))% vs \(Int((fc.previousShare * 100).rounded()))%（\(fc.diffPctPoints >= 0 ? "+" : "")\(fc.diffPctPoints)%）")
                                    .font(.caption2)
                                    .foregroundStyle(palette.textTertiary)
                            }
                        }
                    }
                    .jiCard()
                }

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
                        .foregroundStyle(palette.accentText)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(palette.accentSoft)
                        .clipShape(palette.controlShape)
                        .disabled(state.baselineSyncing)
                    }

                    Text("样本 \(corr.sampleCount) 条（含天气 \(corr.weatherCoveredCount) 条 · 基线 \(corr.baselineDaysCount) 天）")
                        .font(.caption)
                        .foregroundStyle(palette.textTertiary)

                    ForEach(corr.riskLifts) { lift in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(lift.label).font(.footnote.weight(.semibold))
                                Text("发生率 \(Int((lift.exposedRate * 100).rounded()))% vs 平时 \(Int((lift.controlRate * 100).rounded()))%")
                                    .font(.caption2)
                                    .foregroundStyle(palette.textTertiary)
                            }
                            Spacer()
                            Text(lift.relativeRisk.map { "\(String(format: "%.2g", $0))×" } ?? "—")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 9)
                                .padding(.vertical, 4)
                                .background(lift.highlight ? JiTheme.warmBg : palette.bgSubtle)
                                .foregroundStyle(lift.highlight ? JiTheme.warmText : palette.textSecondary)
                                .clipShape(palette.controlShape)
                        }
                    }

                    ForEach(corr.factors) { f in
                        HStack(spacing: 8) {
                            Text(f.label).font(.caption).foregroundStyle(palette.textSecondary).frame(width: 80, alignment: .leading)
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    palette.controlShape.fill(palette.bgSubtle)
                                    palette.controlShape.fill(f.highlight ? JiTheme.severityColor(4) : palette.accent)
                                        .frame(width: geo.size.width * CGFloat(f.share))
                                }
                            }
                            .frame(height: 8)
                            Text("\(Int((f.share * 100).rounded()))%")
                                .font(.caption)
                                .foregroundStyle(palette.textSecondary)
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
                                        .background(palette.bgSubtle)
                                        .clipShape(palette.controlShape)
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
                                        .foregroundStyle(palette.textTertiary)
                                }
                                Spacer()
                                Text(link.relativeRisk.map { "\(String(format: "%.2g", $0))×" } ?? "\(Int((link.exposedRate * 100).rounded()))%")
                                    .font(.caption.weight(.semibold))
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 4)
                                    .background(link.highlight ? JiTheme.warmBg : palette.bgSubtle)
                                    .foregroundStyle(link.highlight ? JiTheme.warmText : palette.textSecondary)
                                    .clipShape(palette.controlShape)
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
                        Button(generating ? (isThinking ? "思考中…" : "生成中…") : (comparison != nil ? "生成对比总结" : "生成总结")) {
                            guard let topic = activeTopic, !generating else { return }
                            generating = true
                            streamingText = ""
                            isThinking = false
                            notice = nil
                            let cmpVal = comparison
                            Task {
                                defer {
                                    generating = false
                                    isThinking = false
                                    streamingText = ""
                                }
                                do {
                                    let rep = try await state.generateAiReport(
                                        topic: topic,
                                        periodType: periodType,
                                        periodKey: pd.periodKey,
                                        entries: pd.entries,
                                        crossTopicLinks: crossLinks,
                                        includeNotes: includeNotes,
                                        comparisonJson: cmpVal?.json,
                                        comparisonLabel: cmpVal?.summary.comparisonLabel,
                                        comparisonPeriodKey: cmpVal.map { "\($0.summary.currentPeriodKey) vs \($0.summary.previousPeriodKey)" }
                                    ) { partial, thinking in
                                        isThinking = thinking
                                        if !partial.isEmpty { streamingText = partial }
                                    }
                                    selectedReportId = rep.id
                                    notice = cmpVal != nil ? "已生成并保存双周期对比总结" : "已生成并保存分析总结"
                                } catch {
                                    notice = error.localizedDescription
                                }
                            }
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.onAccent)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(palette.accent)
                        .clipShape(palette.controlShape)
                        .disabled(generating || activeTopic == nil)
                    }

                    Text(corr.isSufficientSample
                         ? "当前 \(corr.sampleCount) 条，已达建议样本量"
                         : "建议累计 \(JiAnalytics.minSampleForInsights) 条以上规律更稳健（当前 \(corr.sampleCount) 条，可先试跑）")
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)

                    Toggle("包含备注参与分析（\(notedCount) 条）", isOn: $includeNotes)
                        .font(.caption)

                    if showDigest, let topic = activeTopic {
                        Text(comparison?.json ?? JiAnalytics.buildAnalysisDigestJson(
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
                        .foregroundStyle(palette.textSecondary)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.bgApp)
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
                                    .background(activeReport?.id == rep.id ? palette.accentSoft : palette.bgSubtle)
                                    .foregroundStyle(activeReport?.id == rep.id ? palette.accentText : palette.textSecondary)
                                    .clipShape(palette.controlShape)
                                }
                            }
                        }
                    }

                    if generating {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(isThinking ? "模型正在思考…" : (state.aiConfig.streamEnabled ? "正在实时接收分析内容…" : "正在等待模型返回…"))
                                .font(.caption2)
                                .foregroundStyle(palette.textTertiary)
                            Text(streamingText.isEmpty ? "等待模型输出…" : streamingText)
                                .font(.footnote)
                                .foregroundStyle(palette.textPrimary)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.bgSubtle)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    } else if let rep = activeReport {
                        let mdExport = "# \(activeTopic?.name ?? "事件") · \(rep.periodKey) 总结\n\n- 模型：\(rep.modelName ?? "AI")\n\n\(rep.markdownContent)\n"
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text("\(rep.periodKey) · \(rep.modelName ?? "AI")")
                                    .font(.caption2)
                                    .foregroundStyle(palette.textTertiary)
                                Spacer()
                                ShareLink(item: mdExport) {
                                    Text("导出 Markdown")
                                        .font(.caption2)
                                }
                            }
                            Text(rep.markdownContent)
                                .font(.footnote)
                                .foregroundStyle(palette.textPrimary)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.bgSubtle)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    } else {
                        Text("点击「生成总结」获取当前周期的 AI 规律解读")
                            .font(.footnote)
                            .foregroundStyle(palette.textTertiary)
                    }
                }
                .jiCard()
            }
            .padding(16)
        }
        .jiPageBackground()
    }
}
