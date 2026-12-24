import JiCore
import SwiftUI

struct ReviewView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState

    @State private var selectedTopicId: String? = nil
    @State private var period: ReportPeriodType = .month
    @State private var year: Int = Calendar(identifier: .gregorian).component(.year, from: Date())
    @State private var month: Int = Calendar(identifier: .gregorian).component(.month, from: Date())
    @State private var quarter: Int = ((Calendar(identifier: .gregorian).component(.month, from: Date()) - 1) / 3) + 1
    @State private var selectedDay: Int = Calendar(identifier: .gregorian).component(.day, from: Date())
    @State private var selectedHmKey: String? = nil
    @State private var backfillDate: Date? = nil

    private var activeTopic: EventTopic? {
        state.topics.first(where: { $0.id == selectedTopicId }) ?? state.topics.first
    }

    private var topicEntries: [EntryWithContext] {
        guard let activeTopic else { return [] }
        return state.allEntries.filter { $0.entry.topicId == activeTopic.id }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("回顾")
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(palette.textPrimary)

                if !state.topics.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(state.topics) { t in
                                let active = activeTopic?.id == t.id
                                Button {
                                    selectedTopicId = t.id
                                } label: {
                                    HStack(spacing: 5) {
                                        TopicIconView(icon: t.icon, size: 15)
                                        Text(t.name)
                                    }
                                }
                                .font(.caption.weight(active ? .semibold : .regular))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(active ? palette.accentSoft : palette.bgSurface)
                                .foregroundStyle(active ? palette.accentText : palette.textSecondary)
                                .clipShape(palette.controlShape)
                                .overlay(
                                    palette.controlShape.stroke(active ? palette.accent : palette.borderSubtle, lineWidth: 1)
                                )
                            }
                        }
                    }
                }

                Picker("周期", selection: $period) {
                    Text("月度").tag(ReportPeriodType.month)
                    Text("季度").tag(ReportPeriodType.quarter)
                    Text("年度").tag(ReportPeriodType.year)
                }
                .pickerStyle(.segmented)

                switch period {
                case .month:
                    monthSection
                case .quarter:
                    quarterSection
                case .year:
                    yearSection
                }
            }
            .padding(16)
        }
        .background(palette.pageBackground)
        .sheet(isPresented: Binding(get: { backfillDate != nil && activeTopic != nil }, set: { if !$0 { backfillDate = nil } })) {
            if let topic = activeTopic, let d = backfillDate {
                QuickRecordSheet(topic: topic, initialPreset: .custom, initialDate: d)
                    .environmentObject(state)
            }
        }
    }

    private var monthSection: some View {
        let summary = JiAnalytics.buildMonthSummary(entries: topicEntries, year: year, month: month)
        let cal = Calendar(identifier: .gregorian)
        let firstDate = cal.date(from: DateComponents(year: year, month: month, day: 1))!
        let daysInMonth = cal.range(of: .day, in: .month, for: firstDate)?.count ?? 30
        let leadingBlanks = (cal.component(.weekday, from: firstDate) + 5) % 7
        let dayKey = String(format: "%04d-%02d-%02d", year, month, min(selectedDay, daysInMonth))
        let dayEntries = topicEntries.filter { DateKeyFormatter.formatLocalDateKey(ms: $0.entry.occurredAt) == dayKey }

        return VStack(spacing: 12) {
            HStack {
                Button("‹ 上月") { stepMonth(-1) }
                    .font(.caption)
                Spacer()
                Text("\(year) 年 \(month) 月")
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Button("下月 ›") { stepMonth(1) }
                    .font(.caption)
            }

            HStack(spacing: 8) {
                kpiBox(title: "本月次数", value: "\(summary.totalCount)", sub: "较上月 \(summary.deltaFromPrev >= 0 ? "+\(summary.deltaFromPrev)" : "\(summary.deltaFromPrev)")")
                kpiBox(title: "平均程度", value: summary.avgSeverity.map { String($0) } ?? "—", sub: "1–\(activeTopic?.severityScale ?? 5) 级")
                kpiBox(title: "最长平稳", value: "\(summary.longestClearStreakDays) 天", sub: "连续无记录")
            }

            VStack(spacing: 6) {
                let cols = Array(repeating: GridItem(.flexible(), spacing: 6), count: 7)
                LazyVGrid(columns: cols, spacing: 6) {
                    ForEach(["一", "二", "三", "四", "五", "六", "日"], id: \.self) { w in
                        Text(w)
                            .font(.caption2)
                            .foregroundStyle(palette.textTertiary)
                    }
                    ForEach(0..<leadingBlanks, id: \.self) { _ in
                        Color.clear.frame(height: 36)
                    }
                    ForEach(1...daysInMonth, id: \.self) { d in
                        let maxSev = min(5, summary.dailyMaxSeverity[d] ?? 0)
                        Button {
                            selectedDay = d
                        } label: {
                            Text("\(d)")
                                .font(.caption)
                                .frame(maxWidth: .infinity, minHeight: 36)
                                .background(JiTheme.severityColor(maxSev))
                                .foregroundStyle(maxSev >= 4 ? .white : palette.textPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                                        .stroke(selectedDay == d ? palette.textPrimary : .clear, lineWidth: 1.5)
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .jiCard()

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("\(month)月\(min(selectedDay, daysInMonth))日（\(dayEntries.count) 条）")
                        .font(.subheadline.weight(.semibold))
                    Spacer()
                    if activeTopic != nil {
                        Button("＋ 补记当日") {
                            backfillDate = cal.date(from: DateComponents(year: year, month: month, day: min(selectedDay, daysInMonth), hour: 9))
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accentText)
                    }
                }
                if dayEntries.isEmpty {
                    Text("当天无记录")
                        .font(.footnote)
                        .foregroundStyle(palette.textTertiary)
                } else {
                    ForEach(dayEntries) { item in
                        VStack(alignment: .leading, spacing: 2) {
                            Text("程度 \(item.entry.severity) 级" + (item.entry.tags.isEmpty ? "" : " · \(item.entry.tags.joined(separator: "、"))"))
                                .font(.footnote)
                            if !item.entry.note.isEmpty {
                                Text(item.entry.note)
                                    .font(.caption)
                                    .foregroundStyle(palette.textSecondary)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
            .jiCard()
        }
    }

    private var quarterSection: some View {
        let summary = JiAnalytics.buildQuarterSummary(entries: topicEntries, year: year, quarter: quarter)
        let maxCount = max(1, summary.months.map(\.count).max() ?? 1)

        return VStack(spacing: 12) {
            HStack {
                Button("‹ \(year - 1)") { year -= 1 }.font(.caption)
                Spacer()
                Picker("季度", selection: $quarter) {
                    ForEach(1...4, id: \.self) { Text("Q\($0)").tag($0) }
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 190)
                Spacer()
                Button("\(year + 1) ›") { year += 1 }.font(.caption)
            }

            HStack(spacing: 8) {
                kpiBox(
                    title: "本季次数",
                    value: "\(summary.totalCount)",
                    sub: summary.deltaPct.map { "较上季 \($0 >= 0 ? "+\($0)%" : "\($0)%")" } ?? "暂无环比"
                )
                kpiBox(title: "高发时段", value: summary.peakTimeLabel ?? "—", sub: "平均 \(summary.avgSeverity.map { String($0) } ?? "—") 级")
                kpiBox(title: "平均湿度", value: summary.avgHumidityPct.map { "\(Int($0.rounded()))%" } ?? "—", sub: "发作日均值")
            }

            VStack(alignment: .leading, spacing: 10) {
                Text("各月分布").font(.footnote.weight(.semibold))
                HStack(alignment: .bottom, spacing: 16) {
                    ForEach(summary.months) { m in
                        let barH: CGFloat = m.count > 0 ? max(8, CGFloat(m.count) / CGFloat(maxCount) * 86) : 3
                        VStack(spacing: 4) {
                            Text(m.count > 0 ? "\(m.count)" : " ")
                                .font(.caption2)
                                .foregroundStyle(palette.textSecondary)
                                .frame(height: 14)
                            VStack {
                                Spacer(minLength: 0)
                                RoundedRectangle(cornerRadius: m.count > 0 ? 6 : 2, style: .continuous)
                                    .fill(m.count > 0 ? palette.accent : palette.bgSubtle)
                                    .frame(height: barH)
                            }
                            .frame(height: 86)
                            Text(m.label)
                                .font(.caption2)
                                .foregroundStyle(palette.textTertiary)
                                .frame(height: 14)
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
            }
            .jiCard()

            VStack(alignment: .leading, spacing: 10) {
                Text("时段分布").font(.footnote.weight(.semibold))
                ForEach(summary.timeOfDayBuckets) { b in
                    HStack(spacing: 8) {
                        Text(b.label).font(.caption).foregroundStyle(palette.textSecondary).frame(width: 78, alignment: .leading)
                        GeometryReader { geo in
                            ZStack(alignment: .leading) {
                                palette.controlShape.fill(palette.bgSubtle)
                                palette.controlShape.fill(palette.accent).frame(width: geo.size.width * CGFloat(b.share))
                            }
                        }
                        .frame(height: 8)
                        Text("\(b.count) 次").font(.caption).foregroundStyle(palette.textSecondary).frame(width: 42, alignment: .trailing)
                    }
                }
            }
            .jiCard()
        }
    }

    private var yearSection: some View {
        let summary = JiAnalytics.buildYearSummary(entries: topicEntries, year: year)
        let maxCount = max(1, summary.monthlyCounts.map(\.count).max() ?? 1)
        let selectedCell = summary.heatmapDays.first(where: { $0.dateKey == selectedHmKey })

        return VStack(spacing: 12) {
            HStack {
                Button("‹ \(year - 1) 年") { year -= 1 }.font(.caption)
                Spacer()
                Text("\(year) 年").font(.subheadline.weight(.semibold))
                Spacer()
                Button("\(year + 1) 年 ›") { year += 1 }.font(.caption)
            }

            HStack(spacing: 8) {
                kpiBox(title: "全年次数", value: "\(summary.totalCount)", sub: "覆盖 \(summary.activeDaysCount) 天")
                kpiBox(
                    title: "峰值月份",
                    value: summary.peakMonth.map { "\($0.month) 月" } ?? "—",
                    sub: summary.peakMonth.map { "\($0.count) 次" } ?? "暂无"
                )
                kpiBox(title: "最长平稳", value: "\(summary.longestClearStreakDays) 天", sub: "连续无记录")
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("全年热力图").font(.footnote.weight(.semibold))
                    Spacer()
                    Text(selectedCell.map { "\($0.label) · \($0.count)次" } ?? "点选方格查看当日")
                        .font(.caption2)
                        .foregroundStyle(palette.textTertiary)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    let rows = Array(repeating: GridItem(.fixed(11), spacing: 3), count: 7)
                    LazyHGrid(rows: rows, spacing: 3) {
                        ForEach(summary.heatmapDays) { cell in
                            RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                                .fill(JiTheme.severityColor(min(5, cell.maxSeverity)))
                                .frame(width: 11, height: 11)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 2.5, style: .continuous)
                                        .stroke(selectedHmKey == cell.dateKey ? palette.textPrimary : .clear, lineWidth: 1)
                                )
                                .onTapGesture { selectedHmKey = cell.dateKey }
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
            .jiCard()

            VStack(alignment: .leading, spacing: 10) {
                Text("12 个月趋势").font(.footnote.weight(.semibold))
                HStack(alignment: .bottom, spacing: 4) {
                    ForEach(summary.monthlyCounts) { m in
                        let barH: CGFloat = m.count > 0 ? max(8, CGFloat(m.count) / CGFloat(maxCount) * 84) : 3
                        VStack(spacing: 3) {
                            Text(m.count > 0 ? "\(m.count)" : " ")
                                .font(.system(size: 9))
                                .foregroundStyle(palette.textSecondary)
                                .lineLimit(1)
                                .minimumScaleFactor(0.75)
                                .frame(height: 13)
                            VStack {
                                Spacer(minLength: 0)
                                RoundedRectangle(cornerRadius: m.count > 0 ? 4 : 1.5, style: .continuous)
                                    .fill(m.count > 0 ? palette.accent : palette.bgSubtle)
                                    .frame(height: barH)
                            }
                            .frame(height: 84)
                            Text("\(m.month)")
                                .font(.system(size: 10))
                                .foregroundStyle(palette.textTertiary)
                                .lineLimit(1)
                                .frame(height: 14)
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
            }
            .jiCard()
        }
    }

    private func kpiBox(title: String, value: String, sub: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.caption2).foregroundStyle(palette.textTertiary)
            Text(value)
                .font(.title3.weight(.bold))
                .monospacedDigit()
                .foregroundStyle(palette.textPrimary)
            Text(sub)
                .font(.caption2)
                .monospacedDigit()
                .foregroundStyle(palette.accentText)
                .lineLimit(1)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.bgSurface)
        .clipShape(RoundedRectangle(cornerRadius: palette.cardRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: palette.cardRadius, style: .continuous)
                .stroke(palette.borderSubtle, lineWidth: 0.75)
        )
        .shadow(color: Color.black.opacity(0.03), radius: 6, x: 0, y: 2)
    }

    private func stepMonth(_ delta: Int) {
        let cal = Calendar(identifier: .gregorian)
        let cur = cal.date(from: DateComponents(year: year, month: month, day: 1))!
        let next = cal.date(byAdding: .month, value: delta, to: cur)!
        year = cal.component(.year, from: next)
        month = cal.component(.month, from: next)
        selectedDay = 1
    }
}
