import JiCore
import PhotosUI
import SwiftUI

struct RecordView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState

    @State private var quickTopic: EventTopic? = nil
    @State private var quickPreset: QuickTimePreset = .now
    @State private var editingItem: EntryWithContext? = nil
    @State private var manageTopicsPresented = false

    private var headerDate: String {
        let now = Date()
        let cal = Calendar(identifier: .gregorian)
        let m = cal.component(.month, from: now)
        let d = cal.component(.day, from: now)
        let wd = cal.component(.weekday, from: now)
        let names = ["", "周日", "周一", "周二", "周三", "周四", "周五", "周六"]
        return "\(m)月\(d)日 · \(names[max(0, min(7, wd))])"
    }

    private var glassHeader: some View {
        let now = Date()
        return HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text(now, format: .dateTime.month().day().locale(Locale(identifier: "zh_CN"))).font(.system(size: 34, weight: .light))
                Text(now, format: .dateTime.weekday(.wide).locale(Locale(identifier: "zh_CN"))).font(.subheadline).foregroundStyle(palette.textSecondary)
            }
            Spacer()
            Menu {
                ForEach(state.topics) { topic in
                    Button(topic.name) {
                        quickPreset = .now
                        quickTopic = topic
                    }
                }
                Button("管理事件") { manageTopicsPresented = true }
            } label: {
                Image(systemName: "plus")
                    .font(.title2)
                    .modifier(GlassCircle())
            }
            .accessibilityLabel("记一笔")
        }
    }

    var body: some View {
        let raisedBar = palette.id == "material1"
        let isM2 = palette.id == "material2"
        let isM3 = palette.id == "material3"
        let tiles = palette.id == "metro"
        ZStack(alignment: .bottomTrailing) {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if palette.id == "glass" {
                        glassHeader
                    } else {
                        HStack(alignment: .center) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(headerDate)
                                    .font(.caption)
                                    .foregroundStyle(raisedBar ? palette.onAccent.opacity(0.84) : palette.textTertiary)
                                Text("记录")
                                    .font(.system(
                                        size: tiles ? 36 : (raisedBar ? 22 : (isM3 ? 32 : 28)),
                                        weight: tiles ? .light : (raisedBar || isM3 ? .medium : .bold),
                                        design: palette.id == "paper" ? .serif : .default
                                    ))
                                    .foregroundStyle(raisedBar ? palette.onAccent : palette.textPrimary)
                            }
                            Spacer()
                            if !raisedBar, let first = state.topics.first {
                                Button {
                                    quickPreset = .now
                                    quickTopic = first
                                } label: {
                                    if isM2 {
                                        Text("＋ 记一笔")
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(palette.accent)
                                            .padding(.horizontal, 18)
                                            .padding(.vertical, 9)
                                            .background(palette.bgSurface, in: Capsule())
                                            .overlay(Capsule().stroke(palette.borderSubtle, lineWidth: 1))
                                            .shadow(color: .black.opacity(0.14), radius: 4, y: 2)
                                    } else if isM3 {
                                        let sq = RoundedRectangle(cornerRadius: 16, style: .continuous)
                                        Text("＋ 记一笔")
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(palette.onFab)
                                            .padding(.horizontal, 18)
                                            .padding(.vertical, 11)
                                            .background(palette.fab, in: sq)
                                            .shadow(color: .black.opacity(0.12), radius: 4, y: 2)
                                    } else {
                                        Text("＋ 记一笔")
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(palette.onAccent)
                                            .padding(.horizontal, 16)
                                            .padding(.vertical, 8)
                                            .background(palette.accent)
                                            .clipShape(palette.controlShape)
                                    }
                                }
                            }
                        }
                        .padding(raisedBar ? 16 : (isM3 ? 20 : 0))
                        .background {
                            if raisedBar {
                                RoundedRectangle(cornerRadius: 2, style: .continuous)
                                    .fill(palette.accent)
                                    .shadow(color: .black.opacity(0.22), radius: 3, y: 2)
                            } else if isM3 {
                                RoundedRectangle(cornerRadius: 28, style: .continuous)
                                    .fill(palette.bgSurface)
                            }
                        }
                    }

                if let prompt = state.yesterdayPrompt {
                    HStack(spacing: 10) {
                        Text("昨天未记「\(prompt.topic.name)」")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(JiTheme.warmText)
                            .lineLimit(2)
                        Spacer()
                        Button("补记昨天") {
                            quickPreset = .yesterday
                            quickTopic = prompt.topic
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.onAccent)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 6)
                        .background(JiTheme.warmText)
                        .clipShape(palette.controlShape)

                        Button("无事") {
                            state.dismissYesterdayPrompt()
                        }
                        .font(.caption)
                        .foregroundStyle(JiTheme.warmText)
                    }
                    .padding(13)
                    .background(JiTheme.warmBg)
                    .clipShape(RoundedRectangle(cornerRadius: palette.cardRadius, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: palette.cardRadius, style: .continuous)
                            .stroke(JiTheme.warmBorder, lineWidth: 1)
                    )
                }

                HStack {
                    Text("常用事件").font(.subheadline.weight(.semibold))
                    Spacer()
                    Button("管理") {
                        manageTopicsPresented = true
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.accentText)
                }

                if state.topics.isEmpty {
                    VStack(spacing: 10) {
                        Text("还没有常用事件")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                        Button {
                            manageTopicsPresented = true
                        } label: {
                            Text("＋ 新建第一个事件")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(palette.onAccent)
                                .padding(.horizontal, 18)
                                .padding(.vertical, 9)
                                .background(palette.accent)
                                .clipShape(palette.controlShape)
                        }
                        .padding(.top, 2)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .jiCard()
                } else {
                    TopicActions(topics: state.topics, counts: state.monthCounts) { topic in
                        quickPreset = .now
                        quickTopic = topic
                    }
                }

                if !state.allEntries.isEmpty {
                    HStack {
                        Text("最近记录").font(.subheadline.weight(.semibold))
                        Spacer()
                        Text("\(min(state.allEntries.count, 80)) 条")
                            .font(.caption)
                            .foregroundStyle(palette.textTertiary)
                    }
                    .padding(.top, 8)
                    ForEach(state.allEntries.prefix(80)) { item in
                        EntryCardRow(
                            item: item,
                            severityLabels: state.topicSeverityLabels[item.entry.topicId],
                            isEnriching: state.enrichingEntryIds.contains(item.entry.id),
                            onTap: { editingItem = item },
                            onRetryWeather: { state.triggerEnrichment(entryId: item.entry.id) }
                        )
                    }
                }
            }
                .padding(16)
                .padding(.bottom, raisedBar ? 68 : 0)
            }
            if raisedBar, let first = state.topics.first {
                Button {
                    quickPreset = .now
                    quickTopic = first
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(palette.onFab)
                        .frame(width: 56, height: 56)
                        .background(palette.fab, in: Circle())
                        .shadow(color: .black.opacity(0.26), radius: 5, y: 3)
                }
                .accessibilityLabel("记一笔")
                .padding(.trailing, 20)
                .padding(.bottom, 18)
            }
        }
        .jiPageBackground()
        .sheet(item: $quickTopic) { topic in
            QuickRecordSheet(topic: topic, initialPreset: quickPreset)
                .environmentObject(state)
        }
        .sheet(item: $editingItem) { item in
            EntryDetailSheet(item: item)
                .environmentObject(state)
        }
        .sheet(isPresented: $manageTopicsPresented) {
            TopicManageSheet()
                .environmentObject(state)
        }
    }
}

private struct TopicActions: View {
    @Environment(\.jiStyle) private var palette
    let topics: [EventTopic]
    let counts: [String: Int]
    let open: (EventTopic) -> Void

    var body: some View {
        switch palette.topicLayout {
        case "list":
            VStack(spacing: 0) {
                ForEach(topics.indices, id: \.self) { index in
                    if index > 0 { Divider().padding(.leading, 66) }
                    action(index)
                }
            }
            .background(palette.bgSurface, in: RoundedRectangle(cornerRadius: 2, style: .continuous))
            .shadow(color: .black.opacity(0.18), radius: 3, y: 2)
        case "carousel":
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(spacing: 12) {
                    ForEach(topics.indices, id: \.self) { index in
                        action(index).frame(width: 160)
                    }
                }
                .scrollTargetLayout()
                .padding(2)
            }
            .scrollTargetBehavior(.viewAligned)
        case "wrap":
            TopicFlow {
                ForEach(topics.indices, id: \.self) { action($0) }
            }
        case "deck":
            LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: min(3, topics.count)), spacing: 18) {
                ForEach(topics.indices, id: \.self) { action($0) }
            }
            .padding(.vertical, 8)
        case "mosaic":
            VStack(spacing: 5) {
                ForEach(Array(stride(from: 0, to: topics.count, by: 3)), id: \.self) { start in
                    action(start)
                    if start + 1 < topics.count {
                        HStack(spacing: 5) {
                            action(start + 1)
                            if start + 2 < topics.count { action(start + 2) }
                        }
                    }
                }
            }
        default:
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 2), spacing: 10) {
                ForEach(topics.indices, id: \.self) { action($0) }
            }
        }
    }

    private func action(_ index: Int) -> some View {
        let topic = topics[index]
        let name = Text(topic.name).font(.subheadline.weight(.semibold)).lineLimit(1)
        let count = Text("本月 \(counts[topic.id] ?? 0) 次").font(.caption).monospacedDigit().lineLimit(1)
        let plus = Image(systemName: "plus").foregroundStyle(palette.accent)
        let icon = TopicIconView(icon: topic.icon, size: 24)
        return Button { open(topic) } label: {
            switch palette.topicLayout {
            case "list":
                HStack(spacing: 12) {
                    icon.frame(width: 40, height: 40).background(palette.accentSoft, in: Circle())
                    name
                    Spacer(minLength: 0)
                    count.foregroundStyle(palette.textSecondary)
                    plus
                }
                .padding(12)
                .contentShape(Rectangle())
            case "carousel":
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        icon
                        Spacer()
                        plus
                            .font(.footnote.weight(.bold))
                            .frame(width: 28, height: 28)
                            .background(palette.accentSoft, in: Circle())
                    }
                    .padding(.bottom, 18)
                    name
                    count.foregroundStyle(palette.textSecondary)
                }
                .jiCard(topicIndex: index)
            case "wrap":
                HStack(spacing: 7) {
                    icon
                    name
                    count.layoutPriority(1)
                }
                .foregroundStyle(palette.accentText)
                .padding(.horizontal, 14)
                .frame(minHeight: 48)
                .background(palette.accentSoft, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            case "deck":
                VStack(spacing: 5) {
                    TopicIconView(icon: topic.icon, size: 30)
                        .modifier(GlassCircle())
                    name
                    count.foregroundStyle(palette.textSecondary)
                }
                .frame(maxWidth: .infinity)
                .contentShape(Rectangle())
            case "mosaic":
                let wide = index % 3 == 0 || index == topics.count - 1 && index % 3 == 1
                VStack(alignment: .leading, spacing: wide ? 14 : 32) {
                    HStack {
                        TopicIconView(icon: topic.icon, size: wide ? 38 : 28)
                        Spacer()
                        count
                    }
                    Text(topic.name).font(.system(size: wide ? 26 : 18, weight: .light)).lineLimit(1)
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity, alignment: .leading)
                .jiCard(topicIndex: index)
            default:
                HStack(spacing: 7) {
                    icon
                    VStack(alignment: .leading, spacing: 3) {
                        name
                        count.foregroundStyle(palette.textTertiary)
                    }
                    Spacer(minLength: 0)
                    plus.font(.caption)
                }
                .jiCard(topicIndex: index)
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(palette.textPrimary)
    }
}

private struct TopicFlow: Layout {
    private func arrange(_ subviews: Subviews, width: CGFloat, origin: CGPoint? = nil) -> CGSize {
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        for view in subviews {
            let itemWidth = min(width, view.sizeThatFits(.unspecified).width)
            let size = view.sizeThatFits(ProposedViewSize(width: itemWidth, height: nil))
            if x > 0 && x + size.width > width {
                x = 0
                y += rowHeight + 8
                rowHeight = 0
            }
            if let origin {
                view.place(at: CGPoint(x: origin.x + x, y: origin.y + y), proposal: ProposedViewSize(size))
            }
            x += size.width + 8
            rowHeight = max(rowHeight, size.height)
        }
        return CGSize(width: width, height: y + rowHeight)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let idealWidth = subviews.reduce(CGFloat.zero) { $0 + $1.sizeThatFits(.unspecified).width + 8 }
        return arrange(subviews, width: min(idealWidth, proposal.width ?? idealWidth))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        _ = arrange(subviews, width: bounds.width, origin: bounds.origin)
    }
}

private struct EntryCardRow: View {
    @Environment(\.jiStyle) private var palette
    let item: EntryWithContext
    let severityLabels: [String]?
    let isEnriching: Bool
    let onTap: () -> Void
    let onRetryWeather: () -> Void

    private var timeText: String {
        let d = Date(timeIntervalSince1970: Double(item.entry.occurredAt) / 1000.0)
        let cal = Calendar(identifier: .gregorian)
        let tf = DateFormatter()
        tf.dateFormat = "HH:mm"
        let hm = tf.string(from: d)
        if cal.isDateInToday(d) { return "今天 \(hm)" }
        if cal.isDateInYesterday(d) { return "昨天 \(hm)" }
        let m = cal.component(.month, from: d)
        let day = cal.component(.day, from: d)
        return "\(m)月\(day)日 \(hm)"
    }

    var body: some View {
        let weather = MergedWeatherView.merge(item.contexts)
        let sev = min(5, max(1, item.entry.severity))

        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                if (item.topic?.severityScale ?? 5) > 1 {
                    Circle()
                        .fill(JiTheme.severityColor(sev))
                        .frame(width: 8, height: 8)
                }
                TopicIconView(icon: item.topic?.icon ?? "✦", size: 16)
                Text(item.topic?.name ?? "事件")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                if (item.topic?.severityScale ?? 5) > 1 {
                    let scale = item.topic?.severityScale ?? 5
                    Text("\(sev)级·\(JiTheme.severityLabel(sev, scale: scale, customLabels: severityLabels))")
                        .font(.caption2)
                        .foregroundStyle(palette.textSecondary)
                }
                if item.entry.isBackfill {
                    Text("补记")
                        .font(.caption2)
                        .foregroundStyle(JiTheme.warmText)
                }
                Spacer()
                Text(timeText)
                    .font(.caption)
                    .foregroundStyle(palette.textTertiary)
            }

            if !item.entry.tags.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(item.entry.tags, id: \.self) { tag in
                            Text(tag)
                                .font(.caption2)
                                .foregroundStyle(palette.textSecondary)
                        }
                    }
                }
            }

            if !item.entry.note.isEmpty {
                Text(item.entry.note)
                    .font(.footnote)
                    .foregroundStyle(palette.textSecondary)
            }

            HStack {
                if let w = weather {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            if let loc = w.locationLabel { contextText(loc) }
                            if let wt = w.weatherText { contextText(wt) }
                            if let t = w.temperatureC { contextText("\(String(format: "%.1f", t))°C") }
                            if let h = w.humidityPct { contextText("湿度 \(Int(h.rounded()))%") }
                            if let d = w.tempDelta24hC { contextText("温差 \(String(format: "%.1f", d))°C") }
                            if let p = w.pm25 { contextText("PM2.5 \(Int(p.rounded()))") }
                            if let pd = w.pressureDelta24hHpa, abs(pd) >= 4 {
                                contextText("气压 \(pd > 0 ? "+" : "")\(String(format: "%.1f", pd))hPa")
                            }
                            if let ac = w.allergyCategory { contextText("过敏 \(ac)") }
                            if let p10 = w.pm10, p10 > 80 { contextText("PM10 \(Int(p10.rounded()))") }
                            if let dust = w.dust, dust >= 50 { contextText("扬沙 \(Int(dust.rounded()))") }
                            if let uv = w.uvIndex, uv >= 5 { contextText("紫外线 \(String(format: "%.1f", uv))") }
                            if let sl = w.sleepHours { contextText(String(format: "睡眠 %.1fh", sl)) }
                            if let st = w.steps { contextText("步数 \(st)") }
                            if let hr = w.restingHr { contextText("心率 \(hr)") }
                        }
                    }
                } else {
                    if isEnriching {
                        Text("正在获取天气…").font(.caption).foregroundStyle(palette.textSecondary)
                    } else {
                        Button("补充天气") {
                            onRetryWeather()
                        }
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(palette.accentText)
                    }
                }
            }
        }
        .padding(.top, 14)
        .overlay(alignment: .top) { Divider().overlay(palette.borderSubtle) }
        .contentShape(Rectangle())
        .onTapGesture(perform: onTap)
    }

    private func contextText(_ text: String) -> some View {
        Text(text)
            .font(.caption2)
            .foregroundStyle(palette.textSecondary)
    }
}

enum QuickTimePreset: String, CaseIterable {
    case now = "刚刚"
    case morning = "今早"
    case yesterday = "昨天"
    case custom = "指定日期"
}

struct QuickRecordSheet: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @Environment(\.dismiss) private var dismiss

    let topic: EventTopic
    let initialPreset: QuickTimePreset
    var initialDate: Date = Date()

    @State private var preset: QuickTimePreset = .now
    @State private var customDate: Date = Date()
    @State private var severity: Int = 3
    @State private var selectedTags: Set<String> = []
    @State private var customTagInput: String = ""
    @State private var note: String = ""
    @State private var overrideCity: PresetCity? = nil
    @State private var cityPickerPresented = false

    var body: some View {
        let customLabels = state.topicSeverityLabels[topic.id]
        let allTags = Array(NSOrderedSet(array: topic.quickTags + Array(selectedTags))).compactMap { $0 as? String }
        NavigationStack {
            Form {
                Section("时间") {
                    Picker("时间", selection: $preset) {
                        ForEach(QuickTimePreset.allCases, id: \.self) { p in
                            Text(p.rawValue).tag(p)
                        }
                    }
                    .pickerStyle(.segmented)

                    if preset == .custom {
                        DatePicker("发生时间", selection: $customDate, displayedComponents: [.date, .hourAndMinute])
                    }
                }

                if topic.severityScale > 1 {
                    Section("程度") {
                        Picker("程度", selection: $severity) {
                            ForEach(1...topic.severityScale, id: \.self) { lv in
                                Text("\(lv)·\(JiTheme.severityLabel(lv, scale: topic.severityScale, customLabels: customLabels))").tag(lv)
                            }
                        }
                        .pickerStyle(.segmented)
                    }
                }

                Section("标签") {
                    if !allTags.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(allTags, id: \.self) { tag in
                                    let active = selectedTags.contains(tag)
                                    Button(tag) {
                                        if active { selectedTags.remove(tag) } else { selectedTags.insert(tag) }
                                    }
                                    .font(.caption)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 6)
                                    .background(active ? palette.accentSoft : palette.bgSubtle)
                                    .foregroundStyle(active ? palette.accentText : palette.textSecondary)
                                    .clipShape(palette.controlShape)
                                }
                            }
                        }
                    }
                    HStack {
                        TextField("补充临时标签（如睡姿、环境细节）", text: $customTagInput)
                        Button("添加") {
                            let t = customTagInput.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !t.isEmpty {
                                selectedTags.insert(t)
                                customTagInput = ""
                            }
                        }
                        .disabled(customTagInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }

                Section("备注（可参与 AI 规律分析）") {
                    TextField("选填，一句话记录当时状态或诱因", text: $note)
                    Button {
                        cityPickerPresented = true
                    } label: {
                        HStack {
                            Text("记录城市").foregroundStyle(palette.textPrimary)
                            Spacer()
                            Text("\((overrideCity ?? state.defaultCity).label) ▾")
                                .foregroundStyle(palette.accentText)
                        }
                    }
                }
            }
            .navigationTitle(topic.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        let cal = Calendar(identifier: .gregorian)
                        let now = Date()
                        let date: Date
                        switch preset {
                        case .now:
                            date = now
                        case .morning:
                            date = cal.date(bySettingHour: 8, minute: 30, second: 0, of: now) ?? now
                        case .yesterday:
                            let y = cal.date(byAdding: .day, value: -1, to: now) ?? now
                            date = cal.date(bySettingHour: 9, minute: 0, second: 0, of: y) ?? y
                        case .custom:
                            date = customDate
                        }
                        state.recordEvent(
                            topicId: topic.id,
                            occurredAt: EpochMs((date.timeIntervalSince1970 * 1000.0).rounded()),
                            isBackfill: preset == .yesterday || preset == .custom,
                            severity: topic.severityScale <= 1 ? 1 : severity,
                            tags: Array(selectedTags),
                            note: note,
                            overrideCity: overrideCity
                        )
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .sheet(isPresented: $cityPickerPresented) {
                CityPickerSheet(onSelect: { city in
                    overrideCity = city
                })
                .environmentObject(state)
            }
            .onAppear {
                preset = initialPreset
                customDate = initialDate
                severity = min(3, max(1, topic.severityScale))
            }
        }
    }
}

struct EntryDetailSheet: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @Environment(\.dismiss) private var dismiss

    let item: EntryWithContext
    @State private var occurredDate: Date = Date()
    @State private var severity: Int = 3
    @State private var selectedTags: Set<String> = []
    @State private var note: String = ""
    @State private var confirmDelete = false

    var body: some View {
        NavigationStack {
            Form {
                Section("记录详情") {
                    DatePicker("时间", selection: $occurredDate)
                    let scale = max(1, item.topic?.severityScale ?? 5)
                    if scale > 1 {
                        Picker("程度", selection: $severity) {
                            ForEach(1...scale, id: \.self) { lv in
                                Text("\(lv)级").tag(lv)
                            }
                        }
                        .pickerStyle(.segmented)
                    }
                    TextField("备注", text: $note)
                }

                let allTags = Array(Set((item.topic?.quickTags ?? []) + item.entry.tags)).sorted()
                if !allTags.isEmpty {
                    Section("标签") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(allTags, id: \.self) { tag in
                                    let active = selectedTags.contains(tag)
                                    Button(tag) {
                                        if active { selectedTags.remove(tag) } else { selectedTags.insert(tag) }
                                    }
                                    .font(.caption)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(active ? palette.accentSoft : palette.bgSubtle)
                                    .foregroundStyle(active ? palette.accentText : palette.textSecondary)
                                    .clipShape(palette.controlShape)
                                }
                            }
                        }
                    }
                }

                Section {
                    Button("重拉天气") {
                        state.triggerEnrichment(entryId: item.entry.id)
                    }
                    Button(confirmDelete ? "确认删除" : "删除记录", role: .destructive) {
                        if !confirmDelete {
                            confirmDelete = true
                        } else {
                            state.deleteEntry(item.entry.id)
                            dismiss()
                        }
                    }
                }
            }
            .navigationTitle("编辑记录")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        let ms = EpochMs((occurredDate.timeIntervalSince1970 * 1000.0).rounded())
                        let dateChanged = DateKeyFormatter.formatLocalDateKey(ms: ms) != DateKeyFormatter.formatLocalDateKey(ms: item.entry.occurredAt)
                        state.updateEntry(
                            entryId: item.entry.id,
                            occurredAt: ms,
                            severity: severity,
                            tags: Array(selectedTags),
                            note: note,
                            refetchWeather: dateChanged
                        )
                        dismiss()
                    }
                }
            }
            .onAppear {
                occurredDate = Date(timeIntervalSince1970: Double(item.entry.occurredAt) / 1000.0)
                severity = item.entry.severity
                selectedTags = Set(item.entry.tags)
                note = item.entry.note
            }
        }
    }
}

struct TopicManageSheet: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @Environment(\.dismiss) private var dismiss

    @State private var editingTopic: EventTopic? = nil
    @State private var addingNew = false
    @State private var confirmDeleteId: String? = nil

    var body: some View {
        NavigationStack {
            List {
                Section("常用事件") {
                    ForEach(state.topics) { t in
                        HStack(spacing: 10) {
                            TopicIconView(icon: t.icon, size: 22)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t.name).font(.subheadline.weight(.medium))
                                Text("\(t.severityScale <= 1 ? "不量化" : "\(t.severityScale) 级") · \(t.quickTags.count) 个标签")
                                    .font(.caption2)
                                    .foregroundStyle(palette.textTertiary)
                            }
                            Spacer()
                            Button("编辑") { editingTopic = t }
                                .font(.caption)
                                .buttonStyle(.borderless)
                            if state.topics.count > 1 {
                                Button("归档") { state.updateTopic(t, isArchived: true) }
                                    .font(.caption)
                                    .foregroundStyle(palette.textSecondary)
                                    .buttonStyle(.borderless)
                                Button(confirmDeleteId == t.id ? "确认删" : "删除") {
                                    if confirmDeleteId != t.id {
                                        confirmDeleteId = t.id
                                    } else {
                                        state.deleteTopic(t.id)
                                        confirmDeleteId = nil
                                    }
                                }
                                .font(.caption)
                                .foregroundStyle(JiTheme.danger)
                                .buttonStyle(.borderless)
                            }
                        }
                    }
                }

                let archived = state.allTopics.filter(\.isArchived)
                if !archived.isEmpty {
                    Section("已归档") {
                        ForEach(archived) { t in
                            HStack(spacing: 10) {
                                TopicIconView(icon: t.icon, size: 20)
                                Text(t.name).foregroundStyle(palette.textTertiary)
                                Spacer()
                                Button("恢复") { state.updateTopic(t, isArchived: false) }
                                    .font(.caption)
                                    .buttonStyle(.borderless)
                                Button(confirmDeleteId == t.id ? "确认删" : "删除") {
                                    if confirmDeleteId != t.id {
                                        confirmDeleteId = t.id
                                    } else {
                                        state.deleteTopic(t.id)
                                        confirmDeleteId = nil
                                    }
                                }
                                .font(.caption)
                                .foregroundStyle(JiTheme.danger)
                                .buttonStyle(.borderless)
                            }
                        }
                    }
                }

                Section {
                    Button {
                        addingNew = true
                    } label: {
                        Label("新增事件", systemImage: "plus.circle.fill")
                            .fontWeight(.semibold)
                    }
                }
            }
            .navigationTitle("管理事件")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
            .sheet(item: $editingTopic) { topic in
                TopicEditorSheet(existing: topic)
                    .environmentObject(state)
            }
            .sheet(isPresented: $addingNew) {
                TopicEditorSheet(existing: nil)
                    .environmentObject(state)
            }
        }
    }
}

private struct TopicEditorSheet: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @Environment(\.dismiss) private var dismiss

    let existing: EventTopic?

    @State private var name = ""
    @State private var icon = "🌿"
    @State private var customIconText = ""
    @State private var pickedPhoto: PhotosPickerItem? = nil
    @State private var quantified = false
    @State private var scale = 3
    @State private var levelLabels: [String] = ["轻微", "中度", "严重"]
    @State private var tags: [String] = []
    @State private var newTagText = ""

    private let icons = ["🌬️", "☁️", "☕", "🌙", "😴", "🏃", "💊", "🌿", "🌧️", "✦"]

    var body: some View {
        NavigationStack {
            Form {
                Section("基本信息") {
                    TextField("事件名称（如噩梦、偏头痛…）", text: $name)
                }

                Section("图标（Emoji 或相册图片）") {
                    HStack(spacing: 12) {
                        TopicIconView(icon: icon, size: 32)
                            .frame(width: 40, height: 40)
                            .background(palette.bgSubtle)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        TextField("输入任意 Emoji 或 1 个字", text: $customIconText)
                            .onChange(of: customIconText) { _, val in
                                let trimmed = val.trimmingCharacters(in: .whitespacesAndNewlines)
                                if !trimmed.isEmpty {
                                    icon = String(trimmed.prefix(2))
                                }
                            }
                        PhotosPicker(selection: $pickedPhoto, matching: .images) {
                            Text("选图片")
                                .font(.caption.weight(.semibold))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(palette.accentSoft)
                                .foregroundStyle(palette.accentText)
                                .clipShape(palette.controlShape)
                        }
                        .onChange(of: pickedPhoto) { _, item in
                            guard let item else { return }
                            Task {
                                if let data = try? await item.loadTransferable(type: Data.self),
                                   let uri = JiTheme.compressImageDataToDataUri(data) {
                                    icon = uri
                                    customIconText = ""
                                }
                            }
                        }
                    }

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(icons, id: \.self) { ch in
                                Button(ch) {
                                    icon = ch
                                    customIconText = ch
                                }
                                .padding(6)
                                .background(icon == ch ? palette.accentSoft : palette.bgSubtle)
                                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                            }
                        }
                    }
                }

                Section("程度记录方式") {
                    Toggle("量化记录程度", isOn: $quantified)
                    if quantified {
                        Picker("档位数", selection: $scale) {
                            Text("2 级").tag(2)
                            Text("3 级").tag(3)
                            Text("4 级").tag(4)
                            Text("5 级").tag(5)
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: scale) { _, next in
                            levelLabels = JiTheme.defaultSeverityLabels(scale: next)
                        }

                        ForEach(0..<scale, id: \.self) { idx in
                            HStack {
                                Text("\(idx + 1) 级")
                                    .font(.caption)
                                    .foregroundStyle(palette.textTertiary)
                                    .frame(width: 36, alignment: .leading)
                                TextField("\(idx + 1) 级名称", text: Binding(
                                    get: { idx < levelLabels.count ? levelLabels[idx] : "\(idx + 1)级" },
                                    set: { val in
                                        while levelLabels.count <= idx { levelLabels.append("") }
                                        levelLabels[idx] = val
                                    }
                                ))
                            }
                        }
                    } else {
                        Text("仅记录发生时间、标签与备注，不打分")
                            .font(.caption)
                            .foregroundStyle(palette.textTertiary)
                    }
                }

                Section("常用标签（点击删除）") {
                    if !tags.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(tags, id: \.self) { tag in
                                    Button("\(tag) ✕") {
                                        tags.removeAll { $0 == tag }
                                    }
                                    .font(.caption)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 5)
                                    .background(palette.accentSoft)
                                    .foregroundStyle(palette.accentText)
                                    .clipShape(palette.controlShape)
                                }
                            }
                        }
                    }
                    HStack {
                        TextField("输入新标签", text: $newTagText)
                        Button("添加") {
                            let parts = newTagText
                                .components(separatedBy: CharacterSet(charactersIn: ",，、"))
                                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                                .filter { !$0.isEmpty }
                            for p in parts where !tags.contains(p) { tags.append(p) }
                            newTagText = ""
                        }
                        .disabled(newTagText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            }
            .navigationTitle(existing == nil ? "新增事件" : "编辑事件")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
                        guard !trimmed.isEmpty else { return }
                        let finalScale = quantified ? scale : 1
                        let finalLabels = quantified ? Array(levelLabels.prefix(scale)) : []
                        if let existing {
                            state.updateTopic(
                                existing,
                                name: trimmed,
                                icon: icon,
                                severityScale: finalScale,
                                quickTags: tags,
                                severityLabels: finalLabels
                            )
                        } else {
                            state.createTopic(
                                name: trimmed,
                                icon: icon,
                                severityScale: finalScale,
                                quickTags: tags,
                                severityLabels: finalLabels
                            )
                        }
                        dismiss()
                    }
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .fontWeight(.semibold)
                }
            }
            .onAppear {
                if let existing {
                    name = existing.name
                    icon = existing.icon
                    customIconText = existing.icon.hasPrefix("data:image/") ? "" : existing.icon
                    quantified = existing.severityScale > 1
                    scale = quantified ? existing.severityScale : 3
                    let saved = state.topicSeverityLabels[existing.id]
                    let defs = JiTheme.defaultSeverityLabels(scale: scale)
                    levelLabels = (0..<scale).map { i in
                        if let saved, i < saved.count, !saved[i].isEmpty { return saved[i] }
                        return i < defs.count ? defs[i] : "\(i + 1)级"
                    }
                    tags = existing.quickTags
                } else {
                    quantified = false
                    scale = 3
                    levelLabels = JiTheme.defaultSeverityLabels(scale: 3)
                }
            }
        }
    }
}
