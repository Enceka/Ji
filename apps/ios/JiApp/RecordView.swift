import JiCore
import SwiftUI

struct RecordView: View {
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

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .bottom) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(headerDate)
                            .font(.caption)
                            .foregroundStyle(JiTheme.textTertiary)
                        Text("记录")
                            .font(.system(size: 26, weight: .bold))
                            .foregroundStyle(JiTheme.textPrimary)
                    }
                    Spacer()
                    if let first = state.topics.first {
                        Button {
                            quickPreset = .now
                            quickTopic = first
                        } label: {
                            Text("＋ 记一笔")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 16)
                                .padding(.vertical, 8)
                                .background(JiTheme.accent)
                                .clipShape(Capsule())
                        }
                    }
                }

                if let prompt = state.yesterdayPrompt {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("昨天没有记录「\(prompt.topic.name)」")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(JiTheme.warmText)
                            Text("有发生可顺手补记，没有直接点无事")
                                .font(.caption2)
                                .foregroundStyle(JiTheme.warmText.opacity(0.85))
                        }
                        Spacer()
                        Button("补记昨天") {
                            quickPreset = .yesterday
                            quickTopic = prompt.topic
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 6)
                        .background(JiTheme.warmText)
                        .clipShape(Capsule())

                        Button("无事") {
                            state.dismissYesterdayPrompt()
                        }
                        .font(.caption)
                        .foregroundStyle(JiTheme.warmText)
                    }
                    .padding(13)
                    .background(JiTheme.warmBg)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .stroke(JiTheme.warmBorder, lineWidth: 1)
                    )
                }

                HStack {
                    Text("常用事件")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(JiTheme.textTertiary)
                    Spacer()
                    Button("管理") {
                        manageTopicsPresented = true
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(JiTheme.accentText)
                }

                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    ForEach(Array(state.topics.enumerated()), id: \.element.id) { idx, topic in
                        Button {
                            quickPreset = .now
                            quickTopic = topic
                        } label: {
                            VStack(alignment: .leading, spacing: 8) {
                                HStack {
                                    Text(topic.icon)
                                        .font(.callout)
                                        .frame(width: 28, height: 28)
                                        .background(JiTheme.bgSubtle)
                                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    Spacer()
                                    Text("＋")
                                        .font(.caption.weight(.bold))
                                        .foregroundStyle(JiTheme.accentText)
                                        .frame(width: 22, height: 22)
                                        .background(JiTheme.accentSoft)
                                        .clipShape(Circle())
                                }
                                Text(topic.name)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(JiTheme.textPrimary)
                                Text("本月 \(state.monthCounts[topic.id] ?? 0) 次")
                                    .font(.caption2)
                                    .foregroundStyle(JiTheme.textTertiary)
                            }
                            .padding(13)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(JiTheme.bgSurface)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 16, style: .continuous)
                                    .stroke(idx == 0 ? JiTheme.accent : JiTheme.borderSubtle, lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }

                HStack {
                    Text("最近记录")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(JiTheme.textTertiary)
                    Spacer()
                    Text("\(min(state.allEntries.count, 80)) 条")
                        .font(.caption)
                        .foregroundStyle(JiTheme.textTertiary)
                }

                if state.allEntries.isEmpty {
                    Text("还没有记录，点上方常用事件记一笔")
                        .font(.subheadline)
                        .foregroundStyle(JiTheme.textTertiary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 28)
                        .jiCard()
                } else {
                    ForEach(state.allEntries.prefix(80)) { item in
                        EntryCardRow(
                            item: item,
                            isEnriching: state.enrichingEntryIds.contains(item.entry.id),
                            onTap: { editingItem = item },
                            onRetryWeather: { state.triggerEnrichment(entryId: item.entry.id) }
                        )
                    }
                }
            }
            .padding(16)
        }
        .background(JiTheme.bgApp.ignoresSafeArea())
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

private struct EntryCardRow: View {
    let item: EntryWithContext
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
                Circle()
                    .fill(JiTheme.severityColor(sev))
                    .frame(width: 8, height: 8)
                Text("\(item.topic?.icon ?? "✦") \(item.topic?.name ?? "事件")")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(JiTheme.textPrimary)
                if (item.topic?.severityScale ?? 5) > 1 {
                    Text("\(sev)级·\(JiTheme.severityLabel(sev))")
                        .font(.caption2)
                        .foregroundStyle(JiTheme.textSecondary)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(JiTheme.bgSubtle)
                        .clipShape(Capsule())
                }
                if item.entry.isBackfill {
                    Text("补记")
                        .font(.caption2)
                        .foregroundStyle(JiTheme.warmText)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(JiTheme.warmBg)
                        .clipShape(Capsule())
                }
                Spacer()
                Text(timeText)
                    .font(.caption)
                    .foregroundStyle(JiTheme.textTertiary)
            }

            if !item.entry.tags.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(item.entry.tags, id: \.self) { tag in
                            Text(tag)
                                .font(.caption2)
                                .foregroundStyle(JiTheme.textSecondary)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(JiTheme.bgSubtle)
                                .clipShape(Capsule())
                        }
                    }
                }
            }

            if !item.entry.note.isEmpty {
                Text(item.entry.note)
                    .font(.footnote)
                    .foregroundStyle(JiTheme.textSecondary)
            }

            Divider().overlay(JiTheme.borderSubtle)

            HStack {
                if let w = weather {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            if let loc = w.locationLabel { ctxPill(loc) }
                            if let wt = w.weatherText { ctxPill(wt) }
                            if let t = w.temperatureC { ctxPill("\(String(format: "%.1f", t))°C") }
                            if let h = w.humidityPct { ctxPill("湿度 \(Int(h.rounded()))%") }
                            if let d = w.tempDelta24hC { ctxPill("温差 \(String(format: "%.1f", d))°C") }
                            if let p = w.pm25 { ctxPill("PM2.5 \(Int(p.rounded()))") }
                        }
                    }
                } else {
                    Text(isEnriching ? "正在获取天气…" : "暂未获取天气")
                        .font(.caption2)
                        .foregroundStyle(JiTheme.textTertiary)
                    Spacer()
                    if !isEnriching {
                        Button("补充天气") {
                            onRetryWeather()
                        }
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(JiTheme.accentText)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(JiTheme.accentSoft)
                        .clipShape(Capsule())
                    }
                }
            }
        }
        .jiCard()
        .contentShape(Rectangle())
        .onTapGesture(perform: onTap)
    }

    private func ctxPill(_ text: String) -> some View {
        Text(text)
            .font(.caption2)
            .foregroundStyle(JiTheme.textSecondary)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(JiTheme.bgSubtle)
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}

enum QuickTimePreset: String, CaseIterable {
    case now = "刚刚"
    case morning = "今早"
    case yesterday = "昨天"
    case custom = "指定日期"
}

struct QuickRecordSheet: View {
    @EnvironmentObject private var state: JiAppState
    @Environment(\.dismiss) private var dismiss

    let topic: EventTopic
    let initialPreset: QuickTimePreset
    var initialDate: Date = Date()

    @State private var preset: QuickTimePreset = .now
    @State private var customDate: Date = Date()
    @State private var severity: Int = 3
    @State private var selectedTags: Set<String> = []
    @State private var note: String = ""
    @State private var overrideCity: PresetCity? = nil
    @State private var cityPickerPresented = false

    var body: some View {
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
                                Text("\(lv) · \(JiTheme.severityLabel(lv))").tag(lv)
                            }
                        }
                        .pickerStyle(.segmented)
                    }
                }

                if !topic.quickTags.isEmpty {
                    Section("标签") {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(topic.quickTags, id: \.self) { tag in
                                    let active = selectedTags.contains(tag)
                                    Button(tag) {
                                        if active { selectedTags.remove(tag) } else { selectedTags.insert(tag) }
                                    }
                                    .font(.caption)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 6)
                                    .background(active ? JiTheme.accentSoft : JiTheme.bgSubtle)
                                    .foregroundStyle(active ? JiTheme.accentText : JiTheme.textSecondary)
                                    .clipShape(Capsule())
                                }
                            }
                        }
                    }
                }

                Section("备注与城市") {
                    TextField("选填，一句话记录当时情况", text: $note)
                    Button {
                        cityPickerPresented = true
                    } label: {
                        HStack {
                            Text("记录城市").foregroundStyle(JiTheme.textPrimary)
                            Spacer()
                            Text("\((overrideCity ?? state.defaultCity).label) ▾")
                                .foregroundStyle(JiTheme.accentText)
                        }
                    }
                }
            }
            .navigationTitle("\(topic.icon) \(topic.name)")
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
                                    .background(active ? JiTheme.accentSoft : JiTheme.bgSubtle)
                                    .foregroundStyle(active ? JiTheme.accentText : JiTheme.textSecondary)
                                    .clipShape(Capsule())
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
    @EnvironmentObject private var state: JiAppState
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var icon = "🌿"
    @State private var scale = 5
    @State private var tagsRaw = ""

    private let icons = ["🌬️", "☁️", "☕", "🌙", "🏃", "💊", "🌿", "✦"]

    var body: some View {
        NavigationStack {
            List {
                Section("常用事件") {
                    ForEach(state.topics) { t in
                        HStack {
                            Text("\(t.icon) \(t.name)")
                            Spacer()
                            Text(t.severityScale <= 1 ? "仅计次" : "\(t.severityScale) 级")
                                .font(.caption)
                                .foregroundStyle(JiTheme.textTertiary)
                            if state.topics.count > 1 {
                                Button("归档") {
                                    state.updateTopic(t, isArchived: true)
                                }
                                .font(.caption)
                            }
                        }
                    }
                }

                let archived = state.allTopics.filter(\.isArchived)
                if !archived.isEmpty {
                    Section("已归档") {
                        ForEach(archived) { t in
                            HStack {
                                Text("\(t.icon) \(t.name)")
                                    .foregroundStyle(JiTheme.textTertiary)
                                Spacer()
                                Button("恢复") {
                                    state.updateTopic(t, isArchived: false)
                                }
                                .font(.caption)
                            }
                        }
                    }
                }

                Section("新增事件") {
                    TextField("事件名称", text: $name)
                    Picker("图标", selection: $icon) {
                        ForEach(icons, id: \.self) { Text($0).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    Picker("程度档位", selection: $scale) {
                        Text("仅计次").tag(1)
                        Text("3 级").tag(3)
                        Text("5 级").tag(5)
                    }
                    .pickerStyle(.segmented)
                    TextField("常用标签（顿号或逗号分隔）", text: $tagsRaw)
                    Button("添加事件") {
                        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
                        let tags = tagsRaw
                            .components(separatedBy: CharacterSet(charactersIn: ",，、 "))
                            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                            .filter { !$0.isEmpty }
                        state.createTopic(name: name, icon: icon, severityScale: scale, quickTags: tags)
                        name = ""
                        tagsRaw = ""
                    }
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .navigationTitle("管理事件")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
        }
    }
}
