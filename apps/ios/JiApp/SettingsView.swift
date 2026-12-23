import JiCore
import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var state: JiAppState

    @State private var manageTopicsPresented = false
    @State private var cityPickerPresented = false
    @State private var locating = false
    @State private var baseUrl = ""
    @State private var model = ""
    @State private var apiKey = ""
    @State private var davUrl = ""
    @State private var davUser = ""
    @State private var davPass = ""
    @State private var davPhrase = ""
    @State private var notice: String? = nil
    @State private var busy = false

    private var reminderLabel: String {
        guard let r = state.reminderRule, r.enabled else { return "已关闭" }
        return r.strategy == .sameDayEvening ? "每晚 \(r.triggerTimeHhmm)" : "次日 \(r.triggerTimeHhmm)"
    }

    var body: some View {
        NavigationStack {
            Form {
                if let notice {
                    Section {
                        Text(notice)
                            .font(.caption)
                            .foregroundStyle(JiTheme.accentText)
                    }
                }

                Section("偏好") {
                    Picker("外观", selection: Binding(
                        get: { state.themePreference },
                        set: { state.setTheme($0) }
                    )) {
                        ForEach(ThemePreference.allCases, id: \.self) { pref in
                            Text(pref.label).tag(pref)
                        }
                    }
                    .pickerStyle(.segmented)

                    Button("管理常用事件") {
                        manageTopicsPresented = true
                    }

                    HStack {
                        Text("补记提醒")
                        Spacer()
                        Button(reminderLabel) {
                            state.cycleReminderRule()
                        }
                    }

                    Toggle("自动记录天气", isOn: Binding(
                        get: { state.autoWeatherEnabled },
                        set: { state.setAutoWeather($0) }
                    ))

                    HStack {
                        Text("常用城市")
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
                        Button("\(state.defaultCity.label) ▾") {
                            cityPickerPresented = true
                        }
                        .fontWeight(.medium)
                    }
                }

                Section("AI 分析") {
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
                                .background(baseUrl == p.baseUrl ? JiTheme.accentSoft : JiTheme.bgSubtle)
                                .foregroundStyle(baseUrl == p.baseUrl ? JiTheme.accentText : JiTheme.textSecondary)
                                .clipShape(Capsule())
                            }
                        }
                    }
                    TextField("接口地址", text: $baseUrl)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("模型名称", text: $model)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("API 密钥（本地模型可留空）", text: $apiKey)

                    HStack {
                        Button("测试连接") {
                            let cfg = AiClientConfig(baseUrl: baseUrl, model: model, apiKey: apiKey)
                            busy = true
                            Task {
                                defer { busy = false }
                                do {
                                    try await state.testAiConnection(cfg)
                                    notice = "模型连接正常"
                                } catch {
                                    notice = error.localizedDescription
                                }
                            }
                        }
                        .disabled(busy)
                        Spacer()
                        Button("保存") {
                            state.saveAiConfig(AiClientConfig(baseUrl: baseUrl, model: model, apiKey: apiKey))
                            notice = "已保存模型配置"
                        }
                        .fontWeight(.semibold)
                    }
                }

                Section("数据与同步") {
                    ShareLink(item: state.exportJsonBackupText()) {
                        Text("导出 JSON 备份")
                    }
                    ShareLink(item: state.exportCsvText()) {
                        Text("导出 CSV 表格")
                    }

                    TextField("WebDAV 同步地址", text: $davUrl)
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
            .navigationTitle("设置")
            .onAppear {
                baseUrl = state.aiConfig.baseUrl
                model = state.aiConfig.model
                apiKey = state.aiConfig.apiKey
                davUrl = state.webdavConfig.endpointUrl
                davUser = state.webdavConfig.username
                davPass = state.webdavConfig.password
                davPhrase = state.webdavConfig.passphrase
            }
            .sheet(isPresented: $manageTopicsPresented) {
                TopicManageSheet()
                    .environmentObject(state)
            }
            .sheet(isPresented: $cityPickerPresented) {
                CityPickerSheet(onSelect: { city in
                    state.setDefaultCity(city)
                    notice = "已切换常用城市为：\(city.label)"
                })
                .environmentObject(state)
            }
        }
    }
}

struct CityPickerSheet: View {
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

                Section("搜索任意城市") {
                    HStack {
                        TextField("输入城市名，如厦门、大理、东京…", text: $query)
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
                                    Text(city.label).foregroundStyle(JiTheme.textPrimary)
                                    if let region = city.region {
                                        Text(region).font(.caption2).foregroundStyle(JiTheme.textTertiary)
                                    }
                                }
                                Spacer()
                                if state.defaultCity.key == city.key {
                                    Image(systemName: "checkmark").foregroundStyle(JiTheme.accent)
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
                                Text(city.label).foregroundStyle(JiTheme.textPrimary)
                                Spacer()
                                if state.defaultCity.key == city.key {
                                    Image(systemName: "checkmark").foregroundStyle(JiTheme.accent)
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
            if hits.isEmpty { errorMsg = "未找到匹配城市，请换个名称试试" }
            searching = false
        }
    }
}
