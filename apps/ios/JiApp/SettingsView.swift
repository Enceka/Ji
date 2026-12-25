import JiCore
import SwiftUI
import UniformTypeIdentifiers

struct SettingsView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState

    private var reminderSummary: String {
        guard let r = state.reminderRule, r.enabled else { return "已关闭" }
        return r.strategy == .sameDayEvening ? "每晚 \(r.triggerTimeHhmm)" : "次日 \(r.triggerTimeHhmm)"
    }

    private var syncSummary: String {
        if state.webdavConfig.endpointUrl.isEmpty { return "未配置" }
        return state.lastSyncAt != nil ? "已同步" : "已配置"
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("外观", selection: Binding(
                        get: { state.themePreference },
                        set: { state.setTheme($0) }
                    )) {
                        ForEach(ThemePreference.allCases, id: \.self) { pref in
                            Text(pref.label).tag(pref)
                        }
                    }
                    .pickerStyle(.segmented)
                    Picker("界面风格", selection: Binding(
                        get: { state.interfaceStyle.id },
                        set: { state.setInterfaceStyle($0) }
                    )) {
                        ForEach(InterfaceStyle.tokens.styles) { style in
                            Text(style.label).tag(style.id)
                        }
                    }
                }
                .jiFormSection()

                Section {
                    NavigationLink {
                        RecordReminderSettingsView()
                    } label: {
                        HStack {
                            Text("记录与提醒")
                            Spacer()
                            Text("\(state.topics.count) 项 · \(reminderSummary)")
                                .font(.caption)
                                .foregroundStyle(palette.textTertiary)
                        }
                    }

                    NavigationLink {
                        WeatherLocationSettingsView()
                    } label: {
                        HStack {
                            Text("天气与定位")
                            Spacer()
                            Text(state.autoWeatherEnabled ? state.defaultCity.label : "已关闭")
                                .font(.caption)
                                .foregroundStyle(palette.textTertiary)
                        }
                    }

                    NavigationLink {
                        HealthSettingsView()
                    } label: {
                        HStack {
                            Text("健康数据")
                            Spacer()
                            Text(state.healthSyncEnabled ? "已开启" : "未开启")
                                .font(.caption)
                                .foregroundStyle(palette.textTertiary)
                        }
                    }

                    NavigationLink {
                        AiSettingsView()
                    } label: {
                        HStack {
                            Text("AI 分析")
                            Spacer()
                            Text(state.aiConfig.model.isEmpty ? "未配置" : state.aiConfig.model)
                                .font(.caption)
                                .foregroundStyle(palette.textTertiary)
                        }
                    }

                    NavigationLink {
                        SyncSettingsView()
                    } label: {
                        HStack {
                            Text("数据与同步")
                            Spacer()
                            Text(syncSummary)
                                .font(.caption)
                                .foregroundStyle(palette.textTertiary)
                        }
                    }
                }
                .jiFormSection()
            }
            .scrollContentBackground(.hidden)
            .jiPageBackground()
            .navigationTitle("设置")
        }
    }
}

private enum ReminderModeOption: String, CaseIterable {
    case off
    case nextDayMorning
    case sameDayEvening

    var label: String {
        switch self {
        case .off: return "已关闭"
        case .nextDayMorning: return "次日补记"
        case .sameDayEvening: return "当晚提醒"
        }
    }
}

private struct RecordReminderSettingsView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @State private var manageTopicsPresented = false
    @State private var mode: ReminderModeOption = .nextDayMorning
    @State private var triggerDate: Date = Self.dateFromHhmm("09:30")
    @State private var notice: String? = nil

    private static func dateFromHhmm(_ hhmm: String) -> Date {
        let parts = hhmm.split(separator: ":").compactMap { Int($0) }
        var dc = Calendar.current.dateComponents([.year, .month, .day], from: Date())
        dc.hour = parts.first ?? 9
        dc.minute = parts.count > 1 ? parts[1] : 30
        return Calendar.current.date(from: dc) ?? Date()
    }

    private static func hhmmFromDate(_ date: Date) -> String {
        let dc = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", dc.hour ?? 9, dc.minute ?? 30)
    }

    private func syncFromState() {
        guard let r = state.reminderRule else {
            mode = .off
            triggerDate = Self.dateFromHhmm("09:30")
            return
        }
        if !r.enabled {
            mode = .off
        } else if r.strategy == .sameDayEvening {
            mode = .sameDayEvening
        } else {
            mode = .nextDayMorning
        }
        triggerDate = Self.dateFromHhmm(r.triggerTimeHhmm)
    }

    private func applyChange(newMode: ReminderModeOption, newDate: Date) {
        let hhmm = Self.hhmmFromDate(newDate)
        switch newMode {
        case .off:
            state.updateReminderRule(enabled: false, strategy: .nextDayMorning, triggerTimeHhmm: hhmm)
            notice = "已关闭补记提醒"
        case .nextDayMorning:
            state.updateReminderRule(enabled: true, strategy: .nextDayMorning, triggerTimeHhmm: hhmm)
            notice = "已设为次日 \(hhmm) 提醒"
        case .sameDayEvening:
            state.updateReminderRule(enabled: true, strategy: .sameDayEvening, triggerTimeHhmm: hhmm)
            notice = "已设为每晚 \(hhmm) 提醒"
        }
    }

    var body: some View {
        Form {
            Group {
                if let notice {
                Section {
                    Text(notice)
                        .font(.caption)
                        .foregroundStyle(palette.accentText)
                }
            }

            Section("常用事件") {
                Button("管理常用事件") {
                    manageTopicsPresented = true
                }
            }

            Section("补记提醒") {
                Picker("提醒方式", selection: $mode) {
                    ForEach(ReminderModeOption.allCases, id: \.self) { opt in
                        Text(opt.label).tag(opt)
                    }
                }
                .onChange(of: mode) { _, nextMode in
                    let curHhmm = Self.hhmmFromDate(triggerDate)
                    if nextMode == .sameDayEvening && curHhmm == "09:30" {
                        triggerDate = Self.dateFromHhmm("21:00")
                    } else if nextMode == .nextDayMorning && curHhmm == "21:00" {
                        triggerDate = Self.dateFromHhmm("09:30")
                    }
                    applyChange(newMode: nextMode, newDate: triggerDate)
                }

                if mode != .off {
                    DatePicker("提醒时间", selection: $triggerDate, displayedComponents: .hourAndMinute)
                        .onChange(of: triggerDate) { _, nextDate in
                            applyChange(newMode: mode, newDate: nextDate)
                        }
                }
            }
        }
            .jiFormSection()
        }
        .scrollContentBackground(.hidden)
        .jiPageBackground()
        .navigationTitle("记录与提醒")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { syncFromState() }
        .sheet(isPresented: $manageTopicsPresented) {
            TopicManageSheet()
                .environmentObject(state)
        }
    }
}

private struct WeatherLocationSettingsView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @State private var cityPickerPresented = false
    @State private var locating = false
    @State private var geoProvider: GeocodingProvider = .nominatim
    @State private var geoCustomUrl = ""
    @State private var qwHost = ""
    @State private var qwKey = ""
    @State private var qwBusy = false
    @State private var notice: String? = nil

    var body: some View {
        Form {
            Group {
                if let notice {
                Section {
                    Text(notice)
                        .font(.caption)
                        .foregroundStyle(palette.accentText)
                }
            }

            Section("天气与城市") {
                Toggle("自动记录天气", isOn: Binding(
                    get: { state.autoWeatherEnabled },
                    set: { state.setAutoWeather($0) }
                ))

                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("当前城市：\(state.defaultCity.label)")
                        if let region = state.defaultCity.region {
                            Text(region)
                                .font(.caption2)
                                .foregroundStyle(palette.textTertiary)
                        }
                    }
                    Spacer()
                    Button(locating ? "定位中…" : "自动定位") {
                        locating = true
                        notice = nil
                        Task {
                            defer { locating = false }
                            do {
                                let loc = try await state.detectCurrentLocation()
                                notice = "已定位到：\(loc.label)"
                            } catch {
                                notice = error.localizedDescription
                            }
                        }
                    }
                    .font(.caption)
                    .disabled(locating)
                }

                Button("搜索或切换城市") {
                    cityPickerPresented = true
                }
            }

            Section("城市搜索源") {
                Picker("搜索源", selection: $geoProvider) {
                    ForEach(GeocodingProvider.allCases, id: \.self) { p in
                        Text(p.label).tag(p)
                    }
                }
                .onChange(of: geoProvider) { _, newVal in
                    if newVal != .custom {
                        state.saveGeocodingConfig(GeocodingConfig(provider: newVal, customUrl: geoCustomUrl))
                        notice = "搜索源已切换为：\(newVal.label)"
                    }
                }

                Text(geoProvider.desc)
                    .font(.caption)
                    .foregroundStyle(palette.textTertiary)

                if geoProvider == .custom {
                    TextField("自定义地址（用 {query} 代表关键词）", text: $geoCustomUrl)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("保存自定义源") {
                        state.saveGeocodingConfig(GeocodingConfig(provider: .custom, customUrl: geoCustomUrl))
                        notice = "已保存自定义搜索源"
                    }
                    .fontWeight(.semibold)
                }
            }

            Section("和风天气（选填）") {
                Text("填个人免费 Key 后实时记录优先用国内实测并补充过敏指数，补记自动回退历史气象")
                    .font(.caption)
                    .foregroundStyle(palette.textTertiary)
                TextField("接口域名（如 https://xxxx.re.qweatherapi.com）", text: $qwHost)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                SecureField("API 密钥（留空则默认 Open-Meteo）", text: $qwKey)
                HStack {
                    Button(qwBusy ? "测试中…" : "测试连接") {
                        let cfg = QWeatherConfig(apiHost: qwHost, apiKey: qwKey)
                        qwBusy = true
                        notice = nil
                        Task {
                            defer { qwBusy = false }
                            do {
                                try await state.testQWeatherConnection(cfg)
                                notice = "和风天气连接正常"
                            } catch {
                                notice = error.localizedDescription
                            }
                        }
                    }
                    .disabled(qwBusy)
                    Spacer()
                    Button("保存") {
                        state.saveQWeatherConfig(QWeatherConfig(apiHost: qwHost, apiKey: qwKey))
                        notice = qwHost.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "已清除和风天气配置" : "已保存和风天气配置"
                    }
                    .fontWeight(.semibold)
                }
            }
        }
            .jiFormSection()
        }
        .scrollContentBackground(.hidden)
        .jiPageBackground()
        .navigationTitle("天气与定位")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            geoProvider = state.geocodingConfig.provider
            geoCustomUrl = state.geocodingConfig.customUrl
            qwHost = state.qweatherConfig.apiHost
            qwKey = state.qweatherConfig.apiKey
        }
        .sheet(isPresented: $cityPickerPresented) {
            CityPickerSheet(onSelect: { city in
                state.setDefaultCity(city)
                notice = "已切换为：\(city.label)"
            })
            .environmentObject(state)
        }
    }
}

private struct HealthSettingsView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @State private var busy = false
    @State private var importingJson = false
    @State private var scanningQr = false
    @State private var notice: String? = nil
    @State private var latestPreview: String? = nil

    var body: some View {
        Form {
            Group {
                if let notice {
                Section {
                    Text(notice)
                        .font(.caption)
                        .foregroundStyle(palette.accentText)
                }
            }

            Section("系统健康（Apple 健康）") {
                Toggle("记录时自动附带健康数据", isOn: Binding(
                    get: { state.healthSyncEnabled },
                    set: { enabled in
                        if enabled {
                            busy = true
                            notice = nil
                            Task {
                                defer { busy = false }
                                do {
                                    let metrics = try await state.requestHealthAuthorizationAndTest()
                                    latestPreview = metrics.summaryText
                                    notice = "已开启健康数据记录"
                                } catch {
                                    state.setHealthSyncEnabled(false)
                                    notice = error.localizedDescription
                                }
                            }
                        } else {
                            state.setHealthSyncEnabled(false)
                            notice = "已关闭健康数据记录"
                        }
                    }
                ))
                .disabled(busy || !state.isHealthDataAvailable)

                Text("仅在您主动授权后读取当日睡眠时长、步数与静息心率，用于关联分析。")
                    .font(.caption)
                    .foregroundStyle(palette.textTertiary)

                if !state.isHealthDataAvailable {
                    Text("当前设备不支持系统健康数据")
                        .font(.caption)
                        .foregroundStyle(JiTheme.danger)
                }
            }

            Section("授权与测试") {
                Button(busy ? "读取中…" : "授权并测试读取今日数据") {
                    busy = true
                    notice = nil
                    Task {
                        defer { busy = false }
                        do {
                            let metrics = try await state.requestHealthAuthorizationAndTest()
                            latestPreview = metrics.summaryText
                            notice = "读取完成"
                        } catch {
                            notice = error.localizedDescription
                        }
                    }
                }
                .disabled(busy || !state.isHealthDataAvailable)

                if let latestPreview {
                    Text(latestPreview)
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }

                Text("如需撤销权限，可在系统「健康 → 共享 → App → 记」中随时关闭。")
                    .font(.caption2)
                    .foregroundStyle(palette.textTertiary)
            }
        }
            .jiFormSection()
        }
        .scrollContentBackground(.hidden)
        .jiPageBackground()
        .navigationTitle("健康数据")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct AiSettingsView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @State private var baseUrl = ""
    @State private var model = ""
    @State private var apiKey = ""
    @State private var timeoutSecRaw = "120"
    @State private var streamEnabled = true
    @State private var customPref = ""
    @State private var systemPrompt = AiClientConfig.defaultSystemPrompt
    @State private var promptExpanded = false
    @State private var busy = false
    @State private var testFeedback: (ok: Bool, text: String)? = nil
    @State private var notice: String? = nil

    var body: some View {
        Form {
            Group {
                if let notice {
                Section {
                    Text(notice)
                        .font(.caption)
                        .foregroundStyle(palette.accentText)
                }
            }

            Section("服务商预设") {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(AiProviderPreset.all) { p in
                            Button(p.label) {
                                baseUrl = p.baseUrl
                                model = p.model
                            }
                            .font(.caption)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(baseUrl == p.baseUrl ? palette.accentSoft : palette.bgSubtle)
                            .foregroundStyle(baseUrl == p.baseUrl ? palette.accentText : palette.textSecondary)
                            .clipShape(palette.controlShape)
                        }
                    }
                }
            }

            Section("接口配置") {
                TextField("接口地址", text: $baseUrl)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                TextField("模型名称", text: $model)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                SecureField("API 密钥（本地模型可留空）", text: $apiKey)
                HStack {
                    Text("超时时长（秒）")
                    Spacer()
                    TextField("120", text: $timeoutSecRaw)
                        .keyboardType(.numberPad)
                        .multilineTextAlignment(.trailing)
                        .frame(width: 80)
                }

                Toggle(isOn: $streamEnabled) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("流式输出")
                        Text("开启后实时显示生成内容，关闭则等待完整返回")
                            .font(.caption2)
                            .foregroundStyle(palette.textTertiary)
                    }
                }

                HStack {
                    Button(busy ? "测试中…" : "测试连接") {
                        let t = Int(timeoutSecRaw.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 120
                        let cfg = buildConfig(timeout: t)
                        busy = true
                        testFeedback = nil
                        let t0 = Date()
                        Task {
                            defer { busy = false }
                            do {
                                try await state.testAiConnection(cfg)
                                let ms = Int(Date().timeIntervalSince(t0) * 1000)
                                let msg = "模型连接正常（\(ms) ms）"
                                testFeedback = (true, msg)
                                notice = msg
                            } catch {
                                let msg = error.localizedDescription
                                testFeedback = (false, msg)
                                notice = msg
                            }
                        }
                    }
                    .disabled(busy)
                    Spacer()
                    Button("保存") {
                        let t = Int(timeoutSecRaw.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 120
                        state.saveAiConfig(buildConfig(timeout: t))
                        timeoutSecRaw = String(min(600, max(10, t)))
                        notice = "已保存模型配置"
                    }
                    .fontWeight(.semibold)
                }

                if let fb = testFeedback {
                    Text((fb.ok ? "✓ " : "✕ ") + fb.text)
                        .font(.caption)
                        .foregroundStyle(fb.ok ? palette.accentText : JiTheme.danger)
                }
            }

            Section("提示词与偏好") {
                TextField("补充偏好（如更简短、关注作息饮食…）", text: $customPref)

                HStack {
                    Text("系统提示词")
                    Spacer()
                    Button(promptExpanded ? "收起" : "编辑全文") {
                        promptExpanded.toggle()
                    }
                    .font(.caption)
                    Button("恢复默认") {
                        systemPrompt = AiClientConfig.defaultSystemPrompt
                        notice = "已恢复默认提示词，点击保存生效"
                    }
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                }

                if promptExpanded {
                    TextEditor(text: $systemPrompt)
                        .font(.caption)
                        .frame(minHeight: 180)
                }

                Button("保存提示词与配置") {
                    let t = Int(timeoutSecRaw.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 120
                    state.saveAiConfig(buildConfig(timeout: t))
                    notice = "已保存提示词与模型配置"
                }
                .fontWeight(.semibold)
            }
        }
            .jiFormSection()
        }
        .scrollContentBackground(.hidden)
        .jiPageBackground()
        .navigationTitle("AI 分析")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            baseUrl = state.aiConfig.baseUrl
            model = state.aiConfig.model
            apiKey = state.aiConfig.apiKey
            timeoutSecRaw = String(state.aiConfig.timeoutSec)
            streamEnabled = state.aiConfig.streamEnabled
            customPref = state.aiConfig.customPreference
            systemPrompt = state.aiConfig.systemPrompt.isEmpty ? AiClientConfig.defaultSystemPrompt : state.aiConfig.systemPrompt
        }
    }

    private func buildConfig(timeout: Int) -> AiClientConfig {
        let trimmedPrompt = systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        let storedPrompt = trimmedPrompt == AiClientConfig.defaultSystemPrompt.trimmingCharacters(in: .whitespacesAndNewlines) ? "" : trimmedPrompt
        return AiClientConfig(
            baseUrl: baseUrl,
            model: model,
            apiKey: apiKey,
            timeoutSec: timeout,
            streamEnabled: streamEnabled,
            customPreference: customPref,
            systemPrompt: storedPrompt
        )
    }
}

private struct SyncSettingsView: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @State private var davUrl = ""
    @State private var davUser = ""
    @State private var davPass = ""
    @State private var davPhrase = ""
    @State private var peerUrl = ""
    @State private var peerCode = ""
    @State private var peerPhrase = ""
    @State private var busy = false
    @State private var importingJson = false
    @State private var scanningQr = false
    @State private var notice: String? = nil

    var body: some View {
        Form {
            Group {
                if let notice {
                Section {
                    Text(notice)
                        .font(.caption)
                        .foregroundStyle(palette.accentText)
                }
            }

            Section("本地备份") {
                ShareLink(item: state.exportJsonBackupText()) {
                    Text("导出 JSON 备份")
                }
                ShareLink(item: state.exportCsvText()) {
                    Text("导出 CSV 表格")
                }
                Button("导入 JSON 备份") {
                    importingJson = true
                }
                Text("导入会与本地记录合并，不会覆盖未改动的记录。")
                    .font(.caption2)
                    .foregroundStyle(palette.textTertiary)
            }

            Section("局域网点对点同步") {
                Text("同一局域网内两台设备直接互传，任意端均可作为服务端或客户端。")
                    .font(.caption)
                    .foregroundStyle(palette.textTertiary)

                if let url = state.peerServerUrl, let code = state.peerServerCode {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("本机服务运行中（另一台设备扫码或手填即可同步）")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accentText)
                        if let qrUri = state.peerServerQrUri, let qrImg = QrCodeGenerator.generate(from: qrUri) {
                            HStack {
                                Spacer()
                                Image(uiImage: qrImg)
                                    .interpolation(.none)
                                    .resizable()
                                    .scaledToFit()
                                    .frame(width: 150, height: 150)
                                    .padding(8)
                                    .background(Color.white)
                                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                Spacer()
                            }
                        }
                        Text("连接地址：\(url)")
                            .font(.footnote)
                            .textSelection(.enabled)
                        Text("6 位配对码：\(code)")
                            .font(.subheadline.weight(.bold))
                            .textSelection(.enabled)
                    }
                    HStack {
                        Button("刷新配对码") {
                            do {
                                try state.startPeerServer(passphrase: peerPhrase)
                                notice = "已刷新配对码"
                            } catch {
                                notice = error.localizedDescription
                            }
                        }
                        Spacer()
                        Button("停止服务", role: .destructive) {
                            state.stopPeerServer()
                            notice = "已停止本机局域网服务"
                        }
                    }
                } else {
                    Button("开启本机服务（生成同步二维码）") {
                        do {
                            try state.startPeerServer(passphrase: peerPhrase)
                            notice = "已开启本机局域网同步服务"
                        } catch {
                            notice = error.localizedDescription
                        }
                    }
                }

                Button {
                    scanningQr = true
                } label: {
                    Label("扫码一键同步", systemImage: "qrcode.viewfinder")
                        .fontWeight(.semibold)
                }
                .disabled(busy || state.peerSyncing)

                if !state.discoveredPeers.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("局域网发现的附近设备（点击填入地址）")
                            .font(.caption2)
                            .foregroundStyle(palette.textTertiary)
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(state.discoveredPeers) { peer in
                                    Button("📡 \(peer.name)\(peer.encrypted ? " 🔒" : "")") {
                                        peerUrl = peer.url
                                        notice = "已选择设备：\(peer.name)，填入 6 位配对码或扫码同步"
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
                }

                TextField("对方设备地址（如 http://192.168.1.8:17820）", text: $peerUrl)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                TextField("对方 6 位配对码", text: $peerCode)
                    .keyboardType(.numberPad)
                SecureField("加密口令（选填，两端保持一致）", text: $peerPhrase)

                HStack {
                    Button("测试连接") {
                        busy = true
                        Task {
                            defer { busy = false }
                            do {
                                try await state.testPeerConnection(url: peerUrl, pairCode: peerCode)
                                notice = "局域网设备连接正常，配对码有效"
                            } catch {
                                notice = error.localizedDescription
                            }
                        }
                    }
                    .disabled(busy || state.peerSyncing)
                    Spacer()
                    Button(state.peerSyncing ? "同步中…" : "立即双向同步") {
                        Task {
                            do {
                                let merged = try await state.syncWithPeer(url: peerUrl, pairCode: peerCode, passphrase: peerPhrase)
                                notice = "双向同步完成：合入 \(merged.entriesMerged) 条记录、\(merged.topicsMerged) 个事件"
                            } catch {
                                notice = error.localizedDescription
                            }
                        }
                    }
                    .fontWeight(.semibold)
                    .disabled(busy || state.peerSyncing)
                }
            }

            Section("WebDAV 云同步") {
                TextField("同步地址", text: $davUrl)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                TextField("账号", text: $davUser)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                SecureField("应用密码", text: $davPass)
                SecureField("加密口令（选填）", text: $davPhrase)

                HStack {
                    Button("测试连接") {
                        let cfg = WebDavConfig(endpointUrl: davUrl, username: davUser, password: davPass, passphrase: davPhrase)
                        busy = true
                        Task {
                            defer { busy = false }
                            do {
                                try await state.testWebDavConnection(cfg)
                                notice = "同步地址连接正常"
                            } catch {
                                notice = error.localizedDescription
                            }
                        }
                    }
                    .disabled(busy || state.syncing)
                    Spacer()
                    Button(state.syncing ? "同步中…" : "立即同步") {
                        let cfg = WebDavConfig(endpointUrl: davUrl, username: davUser, password: davPass, passphrase: davPhrase)
                        state.saveWebDavConfig(cfg)
                        Task {
                            do {
                                let res = try await state.syncNow(cfg)
                                notice = "同步完成：合入 \(res.merged.entriesMerged) 条记录"
                            } catch {
                                notice = error.localizedDescription
                            }
                        }
                    }
                    .fontWeight(.semibold)
                    .disabled(busy || state.syncing)
                }
            }
        }
            .jiFormSection()
        }
        .scrollContentBackground(.hidden)
        .jiPageBackground()
        .navigationTitle("数据与同步")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            davUrl = state.webdavConfig.endpointUrl
            davUser = state.webdavConfig.username
            davPass = state.webdavConfig.password
            davPhrase = state.webdavConfig.passphrase
            peerUrl = state.savedPeerUrl
            state.startPeerDiscovery()
        }
        .onDisappear {
            state.stopPeerServer()
            state.stopPeerDiscovery()
        }
        .sheet(isPresented: $scanningQr) {
            QrScannerSheet { scannedUrl, scannedCode in
                peerUrl = scannedUrl
                peerCode = scannedCode
                Task {
                    do {
                        let merged = try await state.syncWithPeer(url: scannedUrl, pairCode: scannedCode, passphrase: peerPhrase)
                        notice = "扫码双向同步完成：合入 \(merged.entriesMerged) 条记录、\(merged.topicsMerged) 个事件"
                    } catch {
                        notice = error.localizedDescription
                    }
                }
            }
        }
        .fileImporter(
            isPresented: $importingJson,
            allowedContentTypes: [.json, .plainText],
            allowsMultipleSelection: false
        ) { result in
            switch result {
            case .success(let urls):
                guard let url = urls.first else { return }
                let accessed = url.startAccessingSecurityScopedResource()
                defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                do {
                    let data = try Data(contentsOf: url)
                    let merged = try state.importJsonBackup(data)
                    notice = "导入完成：合入 \(merged.entriesMerged) 条记录、\(merged.topicsMerged) 个事件"
                } catch {
                    notice = "导入失败：文件格式无效或无法读取"
                }
            case .failure(let error):
                notice = "无法打开文件：\(error.localizedDescription)"
            }
        }
    }
}

struct CityPickerSheet: View {
    @Environment(\.jiStyle) private var palette
    @EnvironmentObject private var state: JiAppState
    @Environment(\.dismiss) private var dismiss

    let onSelect: (PresetCity) -> Void

    @State private var query = ""
    @State private var results: [PresetCity] = []
    @State private var searching = false
    @State private var locating = false
    @State private var errorMsg: String? = nil

    var body: some View {
        NavigationStack {
            List {
                if let errorMsg {
                    Section {
                        Text(errorMsg)
                            .font(.caption)
                            .foregroundStyle(JiTheme.danger)
                    }
                }

                Section {
                    Button {
                        locating = true
                        errorMsg = nil
                        Task {
                            defer { locating = false }
                            do {
                                let loc = try await state.detectCurrentLocation()
                                onSelect(loc)
                                dismiss()
                            } catch {
                                errorMsg = error.localizedDescription
                            }
                        }
                    } label: {
                        HStack {
                            Image(systemName: "location.fill")
                            Text(locating ? "正在定位…" : "使用当前定位")
                        }
                    }
                    .disabled(locating)
                }

                Section("搜索城市或区县（\(state.geocodingConfig.provider.label)）") {
                    HStack {
                        TextField("输入城市或区县名称", text: $query)
                            .onSubmit { runSearch() }
                        Button(searching ? "搜索中…" : "搜索") {
                            runSearch()
                        }
                        .disabled(searching || query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }

                    ForEach(results) { city in
                        Button {
                            onSelect(city)
                            dismiss()
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(city.label).foregroundStyle(palette.textPrimary)
                                    if let region = city.region {
                                        Text(region).font(.caption2).foregroundStyle(palette.textTertiary)
                                    }
                                }
                                Spacer()
                                if state.defaultCity.key == city.key {
                                    Image(systemName: "checkmark").foregroundStyle(palette.accent)
                                }
                            }
                        }
                    }
                }

                Section("常用城市") {
                    ForEach(PresetCity.all) { city in
                        Button {
                            onSelect(city)
                            dismiss()
                        } label: {
                            HStack {
                                Text(city.label).foregroundStyle(palette.textPrimary)
                                Spacer()
                                if state.defaultCity.key == city.key {
                                    Image(systemName: "checkmark").foregroundStyle(palette.accent)
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle("选择常用城市")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
    }

    private func runSearch() {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        searching = true
        errorMsg = nil
        Task {
            let hits = await state.searchCities(query: q)
            results = hits
            if hits.isEmpty { errorMsg = "未找到匹配地名，可尝试包含省市名称或切换搜索源" }
            searching = false
        }
    }
}
