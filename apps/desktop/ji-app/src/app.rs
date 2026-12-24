use std::collections::{HashMap, HashSet};
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use chrono::{Datelike, Local};
use directories::{ProjectDirs, UserDirs};
use gpui::{
    AppContext, Context, Entity, FocusHandle, Focusable, Image, ImageFormat, KeyBinding,
    PathPromptOptions, Window, actions,
};
use ji_core::{
    AiAnalysisClient, AiClientConfig, AnalysisReport, ComparisonMode, DEFAULT_PEER_SYNC_PORT,
    DEFAULT_SYSTEM_PROMPT, DailyWeatherBaseline, DiscoveredPeer, EnrichmentStatus,
    EntryWithContext, EventEntry, EventTopic, GeocodingConfig, GeocodingProvider,
    PEER_DISCOVERY_PORT, PeerDiscoveryScanner, PeerSyncClient, PeerSyncServerHandle, PresetCity,
    QWeatherConfig, ReminderRule, ReminderStrategy, ReportPeriodType, SqliteStore, SyncEnvelope,
    WeatherService, WebDavConfig, WebDavSyncClient, analyze_cross_topic_links,
    build_analysis_digest_json, build_comparison_digest, decrypt_envelope, default_severity_labels,
    export_entries_to_csv, format_local_date_key, generate_pair_code, generate_uuidv7,
    is_encrypted_payload, now_ms, parse_local_date_key, resolve_severity_labels,
    slice_entries_for_period,
};

use crate::text_input::TextInput;
use crate::theme::JiTheme;

actions!(
    ji_desktop,
    [
        TabRecord,
        TabReview,
        TabInsights,
        TabSettings,
        QuickRecord,
        SubmitRecord,
        QuitApp
    ]
);

pub fn bind_app_keys(cx: &mut gpui::App) {
    cx.bind_keys([
        KeyBinding::new("cmd-1", TabRecord, None),
        KeyBinding::new("ctrl-1", TabRecord, None),
        KeyBinding::new("cmd-2", TabReview, None),
        KeyBinding::new("ctrl-2", TabReview, None),
        KeyBinding::new("cmd-3", TabInsights, None),
        KeyBinding::new("ctrl-3", TabInsights, None),
        KeyBinding::new("cmd-4", TabSettings, None),
        KeyBinding::new("ctrl-4", TabSettings, None),
        KeyBinding::new("cmd-n", QuickRecord, None),
        KeyBinding::new("ctrl-n", QuickRecord, None),
        KeyBinding::new("cmd-enter", SubmitRecord, None),
        KeyBinding::new("ctrl-enter", SubmitRecord, None),
        KeyBinding::new("cmd-q", QuitApp, None),
        KeyBinding::new("ctrl-q", QuitApp, None),
    ]);
}

pub fn send_desktop_notification(title: &str, body: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            esc(body),
            esc(title)
        );
        let status = std::process::Command::new("osascript")
            .args(["-e", &script])
            .status()
            .map_err(|e| format!("无法调用系统通知：{e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("系统通知发送失败，请检查系统通知权限".into())
        }
    }
    #[cfg(target_os = "linux")]
    {
        let status = std::process::Command::new("notify-send")
            .args([title, body])
            .status()
            .map_err(|e| format!("未找到 notify-send：{e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("桌面通知发送失败".into())
        }
    }
    #[cfg(target_os = "windows")]
    {
        let esc = |s: &str| s.replace('\'', "''");
        let ps = format!(
            "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
            $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); \
            $nodes = $xml.GetElementsByTagName('text'); \
            $nodes.Item(0).AppendChild($xml.CreateTextNode('{}')) | Out-Null; \
            $nodes.Item(1).AppendChild($xml.CreateTextNode('{}')) | Out-Null; \
            $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
            [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('记').Show($toast)",
            esc(title),
            esc(body)
        );
        let status = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", &ps])
            .status()
            .map_err(|e| format!("无法调用系统通知：{e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("系统通知发送失败".into())
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MainTab {
    Record,
    Review,
    Insights,
    Settings,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewPeriod {
    Month,
    Quarter,
    Year,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SettingsSubPage {
    Root,
    Topics,
    Reminder,
    Location,
    Ai,
    Sync,
    Data,
    Appearance,
}

pub struct JiDesktopApp {
    pub db_path: PathBuf,
    pub focus_handle: FocusHandle,
    pub theme: JiTheme,
    pub active_tab: MainTab,
    pub settings_page: SettingsSubPage,
    pub needs_onboarding: bool,
    pub onboarding_name_input: Entity<TextInput>,
    pub onboarding_tags_input: Entity<TextInput>,
    pub onboarding_icon: String,
    pub onboarding_quantified: bool,

    // Persisted domain snapshots
    pub topics: Vec<EventTopic>,
    pub active_topic_id: String,
    pub entries: Vec<EntryWithContext>,
    pub baselines: Vec<DailyWeatherBaseline>,
    pub reports: Vec<AnalysisReport>,
    pub default_city: PresetCity,
    pub geocoding_config: GeocodingConfig,
    pub qweather_config: QWeatherConfig,
    pub ai_config: AiClientConfig,
    pub webdav_config: WebDavConfig,
    pub custom_severity_labels: HashMap<String, Vec<String>>,
    pub reminder_rule: Option<ReminderRule>,
    pub yesterday_prompt: Option<(EventTopic, String)>,
    pub icon_image_cache: HashMap<String, Arc<Image>>,

    // Record tab form state
    pub record_severity: i32,
    pub record_backfill_days: i64, // 0 = now, 1 = yesterday, 2 = day before, -1 = custom date
    pub record_custom_date_input: Entity<TextInput>,
    pub record_selected_tags: HashSet<String>,
    pub note_input: Entity<TextInput>,
    pub enriching_entry_ids: HashSet<String>,

    // Inline entry editing state
    pub editing_entry_id: Option<String>,
    pub edit_date_input: Entity<TextInput>,
    pub edit_severity: i32,
    pub edit_selected_tags: HashSet<String>,
    pub edit_note_input: Entity<TextInput>,

    // Review tab state
    pub review_period: ReviewPeriod,
    pub review_year: i32,
    pub review_month: u32,
    pub review_quarter: u32,

    // Insights tab state
    pub insight_period: ReportPeriodType,
    pub insight_compare_mode: ComparisonMode,
    pub insight_include_notes: bool,
    pub selected_report_id: Option<String>,
    pub is_ai_loading: bool,
    pub ai_thinking: bool,
    pub ai_streaming_text: Option<String>,
    pub is_baseline_loading: bool,

    // Settings: Reminder state
    pub reminder_enabled: bool,
    pub reminder_strategy: ReminderStrategy,
    pub reminder_time_input: Entity<TextInput>,

    // Settings: Topic editor state
    pub editing_topic_id: Option<String>,
    pub topic_name_input: Entity<TextInput>,
    pub topic_icon_input: Entity<TextInput>,
    pub topic_custom_image_icon: Option<String>,
    pub topic_quantified: bool,
    pub topic_severity_scale: i32,
    pub topic_sev_inputs: [Entity<TextInput>; 5],
    pub topic_tags_draft: Vec<String>,
    pub topic_new_tag_input: Entity<TextInput>,
    pub confirm_delete_topic_id: Option<String>,

    // Settings: Location state
    pub city_search_input: Entity<TextInput>,
    pub city_search_results: Vec<PresetCity>,
    pub is_city_searching: bool,
    pub geocoding_custom_url_input: Entity<TextInput>,
    pub qw_host_input: Entity<TextInput>,
    pub qw_key_input: Entity<TextInput>,
    pub is_qw_testing: bool,

    // Settings: AI state
    pub ai_base_url_input: Entity<TextInput>,
    pub ai_model_input: Entity<TextInput>,
    pub ai_key_input: Entity<TextInput>,
    pub ai_timeout_input: Entity<TextInput>,
    pub ai_stream_enabled: bool,
    pub ai_pref_input: Entity<TextInput>,
    pub ai_prompt_input: Entity<TextInput>,
    pub show_full_prompt_editor: bool,
    pub is_ai_testing: bool,
    pub ai_test_feedback: Option<(bool, String)>,

    // Settings: WebDAV sync state
    pub webdav_url_input: Entity<TextInput>,
    pub webdav_user_input: Entity<TextInput>,
    pub webdav_pass_input: Entity<TextInput>,
    pub webdav_e2ee_input: Entity<TextInput>,
    pub is_syncing: bool,
    pub peer_url_input: Entity<TextInput>,
    pub peer_code_input: Entity<TextInput>,
    pub peer_passphrase_input: Entity<TextInput>,
    pub peer_server: Option<PeerSyncServerHandle>,
    pub peer_server_qr_image: Option<Arc<Image>>,
    pub peer_discovery: Option<PeerDiscoveryScanner>,
    pub discovered_peers: Vec<DiscoveredPeer>,
    pub peer_merge_counter: Arc<AtomicUsize>,
    pub is_peer_syncing: bool,

    // Settings: Data import
    pub import_path_input: Entity<TextInput>,

    // Banner feedback
    pub status_message: Option<(String, bool)>, // (text, is_error)
}

impl Focusable for JiDesktopApp {
    fn focus_handle(&self, _: &gpui::App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl JiDesktopApp {
    pub fn default_db_path() -> PathBuf {
        if let Some(proj) = ProjectDirs::from("app", "ji", "Ji") {
            return proj.data_dir().join("ji.sqlite3");
        }
        PathBuf::from("ji.sqlite3")
    }

    pub fn new(cx: &mut Context<Self>) -> Self {
        let db_path = Self::default_db_path();
        let store = SqliteStore::open(&db_path).expect("failed to open local database");

        let is_dark = store
            .get_meta("theme_mode")
            .ok()
            .flatten()
            .as_deref()
            == Some("dark");
        let style = store.get_meta("interface_style").ok().flatten();
        let theme = JiTheme::new(is_dark, style.as_deref().unwrap_or("paper"));

        let topics = store.list_topics(true).unwrap_or_default();
        let onboarding_done = store
            .get_meta("onboarding_completed")
            .ok()
            .flatten()
            .as_deref()
            == Some("1");
        let needs_onboarding = !onboarding_done && topics.is_empty();
        let active_topic_id = topics
            .iter()
            .find(|t| !t.is_archived)
            .or_else(|| topics.first())
            .map(|t| t.id.clone())
            .unwrap_or_default();
        let entries = store.list_entries_with_context(None).unwrap_or_default();
        let default_city = store.load_default_city().unwrap_or_else(|_| PresetCity::lookup(None));
        let baselines = store
            .list_weather_baselines(&default_city.key)
            .unwrap_or_default();
        let reports = store.list_reports(None).unwrap_or_default();
        let geocoding_config = store.load_geocoding_config().unwrap_or_default();
        let qweather_config = store.load_qweather_config().unwrap_or_default();
        let ai_config = store.load_ai_config().unwrap_or_default();
        let webdav_config = store.load_webdav_config().unwrap_or_default();
        let custom_severity_labels = store.load_topic_severity_labels().unwrap_or_default();

        let now_dt = Local::now();
        let review_year = now_dt.year();
        let review_month = now_dt.month();
        let review_quarter = ((review_month - 1) / 3) + 1;

        let make_input = |cx: &mut Context<Self>,
                          placeholder: &str,
                          initial: &str,
                          secret: bool,
                          multiline: bool| {
            let ph = placeholder.to_string();
            let init = initial.to_string();
            cx.new(move |cx| TextInput::new(cx, ph, init, secret, multiline, theme))
        };

        let note_input = make_input(
            cx,
            "补充一句细节，例如诱因、睡姿、饮食或室内环境（选填）",
            "",
            false,
            false,
        );
        let default_custom_date = format_local_date_key(now_ms() - 3 * 86_400_000);
        let record_custom_date_input = make_input(
            cx,
            "YYYY-MM-DD",
            &default_custom_date,
            false,
            false,
        );
        let edit_date_input = make_input(cx, "YYYY-MM-DD", "", false, false);
        let edit_note_input = make_input(cx, "修改备注内容", "", false, false);
        let reminder_time_input = make_input(cx, "HH:mm，如 09:30", "09:30", false, false);
        let topic_name_input = make_input(cx, "输入事件名称", "", false, false);
        let topic_icon_input = make_input(cx, "输入图标或简称，如 🌙", "📝", false, false);
        let defaults5 = default_severity_labels(5);
        let topic_sev_inputs = [
            make_input(cx, "1 级名称", &defaults5[0], false, false),
            make_input(cx, "2 级名称", &defaults5[1], false, false),
            make_input(cx, "3 级名称", &defaults5[2], false, false),
            make_input(cx, "4 级名称", &defaults5[3], false, false),
            make_input(cx, "5 级名称", &defaults5[4], false, false),
        ];
        let topic_new_tag_input = make_input(cx, "输入标签后点添加", "", false, false);

        let city_search_input = make_input(cx, "输入城市或区县名称搜索", "", false, false);
        let geocoding_custom_url_input = make_input(
            cx,
            "自定义搜索地址（可用 {query} 占位）",
            &geocoding_config.custom_url,
            false,
            false,
        );
        let qw_host_input = make_input(
            cx,
            "如 https://xxxx.re.qweatherapi.com",
            &qweather_config.api_host,
            false,
            false,
        );
        let qw_key_input = make_input(
            cx,
            "留空则默认使用 Open-Meteo",
            &qweather_config.api_key,
            true,
            false,
        );

        let ai_base_url_input = make_input(
            cx,
            "例如 https://api.deepseek.com/v1",
            &ai_config.base_url,
            false,
            false,
        );
        let ai_model_input = make_input(cx, "例如 deepseek-chat", &ai_config.model, false, false);
        let ai_key_input = make_input(
            cx,
            "输入 API 密钥（本机/局域网模型可留空）",
            &ai_config.api_key,
            true,
            false,
        );
        let ai_timeout_input = make_input(
            cx,
            "10 - 600 秒",
            &ai_config.timeout_sec.to_string(),
            false,
            false,
        );
        let ai_pref_input = make_input(
            cx,
            "例如：重点关注睡姿与饮食、控制在 200 字以内",
            &ai_config.custom_preference,
            false,
            false,
        );
        let initial_prompt = if ai_config.system_prompt.trim().is_empty() {
            DEFAULT_SYSTEM_PROMPT.to_string()
        } else {
            ai_config.system_prompt.clone()
        };
        let ai_prompt_input = make_input(
            cx,
            "输入完整系统提示词（留空则使用默认提示词）",
            &initial_prompt,
            false,
            true,
        );

        let webdav_url_input = make_input(
            cx,
            "例如 https://dav.jianguoyun.com/dav/ji/sync.json",
            &webdav_config.endpoint_url,
            false,
            false,
        );
        let webdav_user_input = make_input(cx, "账号", &webdav_config.username, false, false);
        let webdav_pass_input = make_input(cx, "应用密码", &webdav_config.password, true, false);
        let webdav_e2ee_input = make_input(
            cx,
            "端到端加密口令（选填，多端须一致）",
            &webdav_config.passphrase,
            true,
            false,
        );
        let saved_peer_url = SqliteStore::open(&db_path)
            .ok()
            .and_then(|s| s.get_meta("peer_sync_url").ok().flatten())
            .unwrap_or_default();
        let peer_url_input = make_input(
            cx,
            "例如 http://192.168.1.8:17820",
            &saved_peer_url,
            false,
            false,
        );
        let peer_code_input = make_input(cx, "对方屏幕上的 6 位配对码", "", false, false);
        let peer_passphrase_input = make_input(
            cx,
            "加密口令（选填，两端保持一致）",
            "",
            true,
            false,
        );
        let onboarding_name_input = make_input(cx, "输入事件名称", "", false, false);
        let onboarding_tags_input = make_input(cx, "输入常用标签，用空格分隔", "", false, false);
        let import_path_input = make_input(
            cx,
            "输入备份 JSON 文件的完整路径",
            "",
            false,
            false,
        );

        let mut app = Self {
            db_path,
            focus_handle: cx.focus_handle(),
            theme,
            active_tab: MainTab::Record,
            settings_page: SettingsSubPage::Root,
            needs_onboarding,
            onboarding_name_input,
            onboarding_tags_input,
            onboarding_icon: "📝".to_string(),
            onboarding_quantified: false,
            topics,
            active_topic_id,
            entries,
            baselines,
            reports,
            default_city,
            geocoding_config,
            qweather_config,
            ai_config,
            webdav_config,
            custom_severity_labels,
            reminder_rule: None,
            yesterday_prompt: None,
            icon_image_cache: HashMap::new(),
            record_severity: 3,
            record_backfill_days: 0,
            record_custom_date_input,
            record_selected_tags: HashSet::new(),
            note_input,
            enriching_entry_ids: HashSet::new(),
            editing_entry_id: None,
            edit_date_input,
            edit_severity: 3,
            edit_selected_tags: HashSet::new(),
            edit_note_input,
            review_period: ReviewPeriod::Month,
            review_year,
            review_month,
            review_quarter,
            insight_period: ReportPeriodType::Year,
            insight_compare_mode: ComparisonMode::None,
            insight_include_notes: true,
            selected_report_id: None,
            is_ai_loading: false,
            ai_thinking: false,
            ai_streaming_text: None,
            is_baseline_loading: false,
            reminder_enabled: true,
            reminder_strategy: ReminderStrategy::NextDayMorning,
            reminder_time_input,
            editing_topic_id: None,
            topic_name_input,
            topic_icon_input,
            topic_custom_image_icon: None,
            topic_quantified: true,
            topic_severity_scale: 5,
            topic_sev_inputs,
            topic_tags_draft: vec![],
            topic_new_tag_input,
            confirm_delete_topic_id: None,
            city_search_input,
            city_search_results: vec![],
            is_city_searching: false,
            geocoding_custom_url_input,
            qw_host_input,
            qw_key_input,
            is_qw_testing: false,
            ai_base_url_input,
            ai_model_input,
            ai_key_input,
            ai_timeout_input,
            ai_stream_enabled: true,
            ai_pref_input,
            ai_prompt_input,
            show_full_prompt_editor: false,
            is_ai_testing: false,
            ai_test_feedback: None,
            webdav_url_input,
            webdav_user_input,
            webdav_pass_input,
            webdav_e2ee_input,
            is_syncing: false,
            peer_url_input,
            peer_code_input,
            peer_passphrase_input,
            peer_server: None,
            peer_server_qr_image: None,
            peer_discovery: None,
            discovered_peers: Vec::new(),
            peer_merge_counter: Arc::new(AtomicUsize::new(0)),
            is_peer_syncing: false,
            import_path_input,
            status_message: None,
        };
        app.ai_stream_enabled = app.ai_config.stream_enabled;
        app.reload_from_db();
        if let Some(ref rule) = app.reminder_rule {
            app.reminder_enabled = rule.enabled;
            app.reminder_strategy = rule.strategy.clone();
            let hhmm = rule.trigger_time_hhmm.clone();
            app.reminder_time_input
                .update(cx, |i, cx| i.set_value(hhmm, cx));
        }
        app.maybe_fire_startup_reminder_notification();
        app
    }

    fn maybe_fire_startup_reminder_notification(&self) {
        let Some((ref topic, ref y_key)) = self.yesterday_prompt else {
            return;
        };
        let Some(ref rule) = self.reminder_rule else {
            return;
        };
        if !rule.enabled {
            return;
        }
        let today_key = format_local_date_key(now_ms());
        let Ok(store) = SqliteStore::open(&self.db_path) else {
            return;
        };
        if store
            .get_meta("last_desktop_notif_date")
            .ok()
            .flatten()
            .as_deref()
            == Some(today_key.as_str())
        {
            return;
        }
        let _ = store.set_meta("last_desktop_notif_date", &today_key, None);
        let body = format!("昨天（{y_key}）未记录「{}」，有空可顺手补记", topic.name);
        std::thread::spawn(move || {
            let _ = send_desktop_notification("记", &body);
        });
    }

    pub fn send_test_notification(&mut self, cx: &mut Context<Self>) {
        let body = "温和提醒测试：每天顺手记一笔，规律慢慢显现。".to_string();
        cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move { send_desktop_notification("记", &body) })
                .await;
            let _ = this.update(cx, |view, cx| match res {
                Ok(()) => view.set_status("已发送系统提醒通知", false, cx),
                Err(e) => view.set_status(e, true, cx),
            });
        })
        .detach();
    }

    pub fn active_topics(&self) -> Vec<&EventTopic> {
        self.topics.iter().filter(|t| !t.is_archived).collect()
    }

    pub fn current_topic(&self) -> Option<&EventTopic> {
        self.topics
            .iter()
            .find(|t| t.id == self.active_topic_id)
            .or_else(|| self.topics.iter().find(|t| !t.is_archived))
            .or_else(|| self.topics.first())
    }

    pub fn entries_for_current_topic(&self) -> Vec<EntryWithContext> {
        let Some(t) = self.current_topic() else {
            return vec![];
        };
        self.entries
            .iter()
            .filter(|e| e.entry.topic_id == t.id)
            .cloned()
            .collect()
    }

    pub fn severity_labels_for(&self, topic: &EventTopic) -> Vec<String> {
        resolve_severity_labels(&topic.id, topic.severity_scale, &self.custom_severity_labels)
    }

    pub fn reload_from_db(&mut self) {
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            self.topics = store.list_topics(true).unwrap_or_default();
            let onboarding_done = store
                .get_meta("onboarding_completed")
                .ok()
                .flatten()
                .as_deref()
                == Some("1");
            self.needs_onboarding = !onboarding_done && self.topics.is_empty();
            if !self.topics.iter().any(|t| t.id == self.active_topic_id) {
                self.active_topic_id = self
                    .topics
                    .iter()
                    .find(|t| !t.is_archived)
                    .or_else(|| self.topics.first())
                    .map(|t| t.id.clone())
                    .unwrap_or_default();
            }
            self.entries = store.list_entries_with_context(None).unwrap_or_default();
            self.default_city = store
                .load_default_city()
                .unwrap_or_else(|_| PresetCity::lookup(None));
            self.baselines = store
                .list_weather_baselines(&self.default_city.key)
                .unwrap_or_default();
            self.reports = store.list_reports(None).unwrap_or_default();
            self.custom_severity_labels = store.load_topic_severity_labels().unwrap_or_default();

            // Rebuild decoded image cache for any data:image/ topic icons
            let icons: Vec<String> = self.topics.iter().map(|t| t.icon.clone()).collect();
            for icon in icons {
                self.ensure_icon_cached(&icon);
            }

            // Load / initialize primary reminder rule & yesterday prompt
            let mut prompt = None;
            let mut primary_rule = None;
            if let Some(primary) = self.topics.iter().find(|t| !t.is_archived).cloned() {
                let rules = store.list_reminder_rules().unwrap_or_default();
                let rule = if let Some(hit) = rules.into_iter().find(|r| r.topic_id == primary.id) {
                    hit
                } else {
                    let now = now_ms();
                    let dev = store.get_device_id().unwrap_or_else(|_| "dev-desktop".into());
                    let created = ReminderRule {
                        id: generate_uuidv7(Some(now)),
                        topic_id: primary.id.clone(),
                        enabled: true,
                        strategy: ReminderStrategy::NextDayMorning,
                        trigger_time_hhmm: "09:30".into(),
                        lookback_hours: 24,
                        updated_at: now,
                        deleted_at: None,
                        device_id: dev,
                        sync_version: 1,
                    };
                    let _ = store.upsert_reminder(&created);
                    created
                };
                let y_key = format_local_date_key(now_ms() - 86_400_000);
                let dismiss_key = format!("dismiss_backfill_{}_{}", primary.id, y_key);
                let dismissed = store.get_meta(&dismiss_key).ok().flatten().as_deref() == Some("1");
                let logged_yesterday = self.entries.iter().any(|e| {
                    e.entry.topic_id == primary.id
                        && format_local_date_key(e.entry.occurred_at) == y_key
                });
                if rule.enabled && !dismissed && !logged_yesterday {
                    prompt = Some((primary, y_key));
                }
                primary_rule = Some(rule);
            }
            self.reminder_rule = primary_rule;
            self.yesterday_prompt = prompt;
        }
    }

    pub fn ensure_icon_cached(&mut self, icon: &str) {
        if !icon.starts_with("data:image/") || self.icon_image_cache.contains_key(icon) {
            return;
        }
        let Some((header, b64)) = icon.split_once(',') else {
            return;
        };
        let Ok(bytes) = BASE64.decode(b64.trim()) else {
            return;
        };
        let format = if header.contains("png") {
            ImageFormat::Png
        } else if header.contains("webp") {
            ImageFormat::Webp
        } else {
            ImageFormat::Jpeg
        };
        let img = Arc::new(Image::from_bytes(format, bytes));
        self.icon_image_cache.insert(icon.to_string(), img);
    }

    pub fn set_status(&mut self, msg: impl Into<String>, is_error: bool, cx: &mut Context<Self>) {
        self.status_message = Some((msg.into(), is_error));
        cx.notify();
    }

    pub fn set_theme_dark(&mut self, dark: bool, cx: &mut Context<Self>) {
        self.theme = JiTheme::new(dark, self.theme.style_id);
        self.save_appearance("theme_mode", if dark { "dark" } else { "light" }, cx);
    }

    pub fn set_interface_style(&mut self, id: &str, cx: &mut Context<Self>) {
        self.theme = JiTheme::new(self.theme.is_dark, id);
        self.save_appearance("interface_style", self.theme.style_id, cx);
    }

    fn save_appearance(&mut self, key: &str, value: &str, cx: &mut Context<Self>) {
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.set_meta(key, value, None);
        }
        let all_inputs = [
            &self.note_input,
            &self.record_custom_date_input,
            &self.edit_date_input,
            &self.edit_note_input,
            &self.reminder_time_input,
            &self.topic_name_input,
            &self.topic_icon_input,
            &self.topic_sev_inputs[0],
            &self.topic_sev_inputs[1],
            &self.topic_sev_inputs[2],
            &self.topic_sev_inputs[3],
            &self.topic_sev_inputs[4],
            &self.topic_new_tag_input,
            &self.city_search_input,
            &self.geocoding_custom_url_input,
            &self.qw_host_input,
            &self.qw_key_input,
            &self.ai_base_url_input,
            &self.ai_model_input,
            &self.ai_key_input,
            &self.ai_timeout_input,
            &self.ai_pref_input,
            &self.ai_prompt_input,
            &self.webdav_url_input,
            &self.webdav_user_input,
            &self.webdav_pass_input,
            &self.webdav_e2ee_input,
            &self.peer_url_input,
            &self.peer_code_input,
            &self.peer_passphrase_input,
            &self.import_path_input,
        ];
        for input in all_inputs {
            input.update(cx, |i, cx| i.set_theme(self.theme, cx));
        }
        cx.notify();
    }

    pub fn select_topic(&mut self, topic_id: String, cx: &mut Context<Self>) {
        self.active_topic_id = topic_id;
        self.record_selected_tags.clear();
        if let Some(t) = self.current_topic() {
            let scale = t.severity_scale.clamp(1, 5);
            self.record_severity = if scale <= 1 { 1 } else { self.record_severity.clamp(1, scale) };
        }
        cx.notify();
    }

    /// Non-blocking record: writes local DB immediately, then fetches weather & AQI asynchronously.
    pub fn submit_record(&mut self, cx: &mut Context<Self>) {
        let Some(topic) = self.current_topic().cloned() else {
            self.set_status("请先创建一个事件分类", true, cx);
            return;
        };
        let now = now_ms();
        let (occurred_at, is_backfill) = if self.record_backfill_days == -1 {
            let raw_date = self.record_custom_date_input.read(cx).value().trim().to_string();
            let Some(parsed_ms) = parse_local_date_key(&raw_date, 12, 0) else {
                self.set_status("日期格式有误，请按 YYYY-MM-DD 填写（如 2026-12-20）", true, cx);
                return;
            };
            let today_key = format_local_date_key(now);
            (parsed_ms, raw_date != today_key)
        } else {
            (
                now - self.record_backfill_days * 86_400_000,
                self.record_backfill_days > 0,
            )
        };
        let severity = if topic.severity_scale <= 1 {
            1
        } else {
            self.record_severity.clamp(1, topic.severity_scale)
        };
        let note = self.note_input.read(cx).value().trim().to_string();
        let mut tags: Vec<String> = self.record_selected_tags.iter().cloned().collect();
        tags.sort();

        let store = match SqliteStore::open(&self.db_path) {
            Ok(s) => s,
            Err(e) => {
                self.set_status(format!("保存失败：{e}"), true, cx);
                return;
            }
        };
        let dev_id = store.get_device_id().unwrap_or_else(|_| "dev-desktop".into());
        let entry_id = generate_uuidv7(Some(now));
        let entry = EventEntry {
            id: entry_id.clone(),
            topic_id: topic.id.clone(),
            occurred_at,
            recorded_at: now,
            is_backfill,
            severity,
            tags,
            note,
            enrichment_status: EnrichmentStatus::Pending,
            updated_at: now,
            deleted_at: None,
            device_id: dev_id,
            sync_version: 1,
        };

        if let Err(e) = store.upsert_entry(&entry) {
            self.set_status(format!("保存失败：{e}"), true, cx);
            return;
        }

        // Immediate feedback
        self.note_input.update(cx, |i, cx| i.clear(cx));
        self.record_selected_tags.clear();
        self.record_backfill_days = 0;
        self.reload_from_db();
        self.set_status("已记录，正在后台补充天气与空气质量…", false, cx);

        // Background weather enrichment
        self.refetch_entry_weather(entry_id, cx);
    }

    pub fn refetch_entry_weather(&mut self, entry_id: String, cx: &mut Context<Self>) {
        if self.enriching_entry_ids.contains(&entry_id) {
            return;
        }
        self.enriching_entry_ids.insert(entry_id.clone());
        cx.notify();
        let db_path = self.db_path.clone();
        let city = self.default_city.clone();
        let qw = self.qweather_config.clone();
        let eid = entry_id.clone();
        cx.spawn(async move |this, cx| {
            let ok = cx
                .background_executor()
                .spawn(async move {
                    if let Ok(bg_store) = SqliteStore::open(&db_path) {
                        WeatherService::enrich_entry(&bg_store, &eid, &city, Some(&qw))
                    } else {
                        false
                    }
                })
                .await;
            let _ = this.update(cx, |view, cx| {
                view.enriching_entry_ids.remove(&entry_id);
                view.reload_from_db();
                if ok {
                    view.set_status("已更新天气与空气质量信息", false, cx);
                } else {
                    view.set_status("天气获取失败，可稍后重试", true, cx);
                }
            });
        })
        .detach();
    }

    pub fn start_edit_entry(&mut self, item: &EntryWithContext, cx: &mut Context<Self>) {
        self.editing_entry_id = Some(item.entry.id.clone());
        let date_str = format_local_date_key(item.entry.occurred_at);
        self.edit_date_input
            .update(cx, |i, cx| i.set_value(date_str, cx));
        self.edit_severity = item.entry.severity;
        self.edit_selected_tags = item.entry.tags.iter().cloned().collect();
        self.edit_note_input
            .update(cx, |i, cx| i.set_value(item.entry.note.clone(), cx));
        cx.notify();
    }

    pub fn cancel_edit_entry(&mut self, cx: &mut Context<Self>) {
        self.editing_entry_id = None;
        cx.notify();
    }

    pub fn save_edit_entry(&mut self, refetch_weather: bool, cx: &mut Context<Self>) {
        let Some(ref eid) = self.editing_entry_id.clone() else {
            return;
        };
        let Some(existing) = self.entries.iter().find(|e| &e.entry.id == eid).cloned() else {
            return;
        };
        let date_raw = self.edit_date_input.read(cx).value().trim().to_string();
        let orig_date = format_local_date_key(existing.entry.occurred_at);
        let occurred_at = if date_raw == orig_date {
            existing.entry.occurred_at
        } else if let Some(ms) = parse_local_date_key(&date_raw, 12, 0) {
            ms
        } else {
            self.set_status("日期格式有误，请按 YYYY-MM-DD 填写", true, cx);
            return;
        };
        let mut tags: Vec<String> = self.edit_selected_tags.iter().cloned().collect();
        tags.sort();
        let note = self.edit_note_input.read(cx).value().trim().to_string();
        let scale = existing
            .topic
            .as_ref()
            .map(|t| t.severity_scale)
            .unwrap_or(5);
        let severity = if scale <= 1 {
            1
        } else {
            self.edit_severity.clamp(1, scale)
        };

        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let now = now_ms();
            let dev = store.get_device_id().unwrap_or_else(|_| "dev-desktop".into());
            let updated = EventEntry {
                occurred_at,
                is_backfill: date_raw != format_local_date_key(existing.entry.recorded_at),
                severity,
                tags,
                note,
                updated_at: now,
                device_id: dev,
                sync_version: existing.entry.sync_version + 1,
                ..existing.entry
            };
            if let Err(e) = store.upsert_entry(&updated) {
                self.set_status(format!("保存修改失败：{e}"), true, cx);
                return;
            }
            self.editing_entry_id = None;
            self.reload_from_db();
            if refetch_weather || date_raw != orig_date {
                self.set_status("已保存修改，正在更新天气…", false, cx);
                self.refetch_entry_weather(updated.id, cx);
            } else {
                self.set_status("记录已更新", false, cx);
            }
        }
    }

    pub fn dismiss_yesterday_prompt(&mut self, cx: &mut Context<Self>) {
        let Some((topic, y_key)) = self.yesterday_prompt.clone() else {
            return;
        };
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let key = format!("dismiss_backfill_{}_{}", topic.id, y_key);
            let _ = store.set_meta(&key, "1", None);
            self.reload_from_db();
            cx.notify();
        }
    }

    pub fn save_reminder_settings(&mut self, cx: &mut Context<Self>) {
        let Some(mut rule) = self.reminder_rule.clone() else {
            return;
        };
        let raw_time = self.reminder_time_input.read(cx).value().trim().to_string();
        let valid_time = {
            let parts: Vec<&str> = raw_time.split(':').collect();
            if parts.len() == 2 {
                if let (Ok(h), Ok(m)) = (parts[0].parse::<u32>(), parts[1].parse::<u32>()) {
                    if h < 24 && m < 60 {
                        Some(format!("{h:02}:{m:02}"))
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            }
        };
        let Some(hhmm) = valid_time else {
            self.set_status("时间格式有误，请按 HH:mm 填写（如 09:30）", true, cx);
            return;
        };
        rule.enabled = self.reminder_enabled;
        rule.strategy = self.reminder_strategy.clone();
        rule.trigger_time_hhmm = hhmm.clone();
        rule.updated_at = now_ms();
        rule.sync_version += 1;
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.upsert_reminder(&rule);
            self.reminder_time_input
                .update(cx, |i, cx| i.set_value(hhmm, cx));
            self.reload_from_db();
            self.set_status("补记提醒设置已保存", false, cx);
        }
    }

    pub fn export_report_markdown(&mut self, report: &AnalysisReport, cx: &mut Context<Self>) {
        let topic_name = self
            .topics
            .iter()
            .find(|t| t.id == report.topic_id)
            .map(|t| t.name.clone())
            .unwrap_or_else(|| "事件".into());
        let date = format_local_date_key(report.created_at);
        let md = format!(
            "# {topic_name} · {} 总结\n\n- 生成日期：{date}\n- 模型：{}\n\n{}\n",
            report.period_key,
            report.model_name.as_deref().unwrap_or("AI"),
            report.markdown_content.trim()
        );
        let safe_name: String = topic_name
            .chars()
            .map(|c| if c == '/' || c == '\\' { '-' } else { c })
            .collect();
        let out_path =
            Self::downloads_dir().join(format!("ji-insight-{safe_name}-{}.md", report.period_key));
        match std::fs::write(&out_path, md) {
            Ok(()) => self.set_status(format!("已导出 Markdown 至 {}", out_path.display()), false, cx),
            Err(e) => self.set_status(format!("导出失败：{e}"), true, cx),
        }
    }

    pub fn delete_entry(&mut self, entry_id: String, cx: &mut Context<Self>) {
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.soft_delete_entry(&entry_id, None);
            self.reload_from_db();
            self.set_status("已删除该条记录", false, cx);
        }
    }

    // --- Insights actions ---

    pub fn sync_baseline(&mut self, cx: &mut Context<Self>) {
        if self.is_baseline_loading {
            return;
        }
        self.is_baseline_loading = true;
        self.set_status(
            format!("正在同步 {} 近 180 天历史天气…", self.default_city.label),
            false,
            cx,
        );
        let db_path = self.db_path.clone();
        let city = self.default_city.clone();
        cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move {
                    let store = SqliteStore::open(&db_path).map_err(|e| e.to_string())?;
                    WeatherService::sync_weather_baseline(&store, &city, 180)
                        .map_err(|e| e.to_string())
                })
                .await;
            let _ = this.update(cx, |view, cx| {
                view.is_baseline_loading = false;
                view.reload_from_db();
                match res {
                    Ok(count) => view.set_status(format!("已同步 {count} 天历史气象基线"), false, cx),
                    Err(e) => view.set_status(e, true, cx),
                }
            });
        })
        .detach();
    }

    pub fn run_ai_analysis(&mut self, cx: &mut Context<Self>) {
        if self.is_ai_loading {
            return;
        }
        let Some(topic) = self.current_topic().cloned() else {
            return;
        };
        let all_topic_entries = self.entries_for_current_topic();
        if all_topic_entries.is_empty() {
            self.set_status("当前事件暂无记录，请先记几笔再分析", true, cx);
            return;
        }

        let period_type = self.insight_period;
        let slice = slice_entries_for_period(&all_topic_entries, period_type, self.insight_compare_mode);
        let cross = analyze_cross_topic_links(&topic.id, &self.topics, &self.entries);

        let (period_key, digest, user_prompt_override, is_comparison) =
            if let (Some(prev_key), Some(cmp_label)) = (slice.previous_key.as_ref(), slice.comparison_label.as_ref()) {
                let (_sum, cmp_json) = build_comparison_digest(
                    &topic.name,
                    period_type,
                    cmp_label,
                    &slice.current_key,
                    &slice.current_entries,
                    prev_key,
                    &slice.previous_entries,
                    &self.baselines,
                    &cross,
                    self.insight_include_notes,
                    topic.severity_scale > 1,
                );
                let prompt = format!(
                    "请对比分析我在「{cmp_label}」关于「{}」的两个周期变化（发生频次、程度、环境因素占比与备注线索的异同），并指出可能原因与下阶段可验证项：\n\n{cmp_json}",
                    topic.name
                );
                (
                    format!("{} vs {prev_key}", slice.current_key),
                    cmp_json,
                    Some(prompt),
                    true,
                )
            } else {
                let d = build_analysis_digest_json(
                    &topic.name,
                    period_type,
                    &slice.current_key,
                    &slice.current_entries,
                    &self.baselines,
                    &cross,
                    self.insight_include_notes,
                    topic.severity_scale > 1,
                );
                (slice.current_key, d, None, false)
            };

        self.is_ai_loading = true;
        self.ai_thinking = false;
        self.ai_streaming_text = Some(String::new());
        self.set_status(
            format!("正在调用 {} 实时生成分析…", self.ai_config.model),
            false,
            cx,
        );

        let cfg = self.ai_config.clone();
        let db_path = self.db_path.clone();
        let topic_id = topic.id.clone();

        #[derive(Default)]
        struct StreamBuf {
            text: String,
            thinking: bool,
            done: bool,
            result: Option<Result<String, String>>,
        }
        let shared = Arc::new(Mutex::new(StreamBuf::default()));
        let shared_worker = shared.clone();

        std::thread::spawn(move || {
            let stream_res = AiAnalysisClient::generate_insight_stream(
                &cfg,
                &digest,
                user_prompt_override.as_deref(),
                |partial, thinking| {
                    if let Ok(mut g) = shared_worker.lock() {
                        g.thinking = thinking;
                        if !partial.is_empty() {
                            g.text = partial.to_string();
                        }
                    }
                },
            )
            .map_err(|e| e.to_string())
            .and_then(|md| {
                let store = SqliteStore::open(&db_path).map_err(|e| e.to_string())?;
                let now = now_ms();
                let dev = store.get_device_id().unwrap_or_else(|_| "dev-desktop".into());
                let rep_id = generate_uuidv7(Some(now));
                let report = AnalysisReport {
                    id: rep_id.clone(),
                    topic_id,
                    period_type,
                    period_key,
                    engine_type: "ai".into(),
                    model_name: Some(cfg.model.trim().to_string()),
                    summary_json: digest,
                    markdown_content: md,
                    created_at: now,
                    updated_at: now,
                    deleted_at: None,
                    device_id: dev,
                    sync_version: 1,
                };
                store.upsert_report(&report).map_err(|e| e.to_string())?;
                Ok(rep_id)
            });

            if let Ok(mut g) = shared_worker.lock() {
                g.result = Some(stream_res);
                g.done = true;
            }
        });

        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor()
                    .timer(Duration::from_millis(60))
                    .await;
                let (text_snap, thinking_snap, finished) = {
                    let mut g = shared.lock().unwrap();
                    let fin = if g.done { g.result.take() } else { None };
                    (g.text.clone(), g.thinking, fin)
                };
                if let Some(res) = finished {
                    let _ = this.update(cx, |view, cx| {
                        view.is_ai_loading = false;
                        view.ai_thinking = false;
                        view.ai_streaming_text = None;
                        view.reload_from_db();
                        match res {
                            Ok(rep_id) => {
                                view.selected_report_id = Some(rep_id);
                                view.set_status(
                                    if is_comparison {
                                        "双周期对比总结已生成并保存"
                                    } else {
                                        "AI 规律总结已生成并保存"
                                    },
                                    false,
                                    cx,
                                );
                            }
                            Err(e) => view.set_status(e, true, cx),
                        }
                    });
                    break;
                } else {
                    let alive = this
                        .update(cx, |view, cx| {
                            view.ai_thinking = thinking_snap;
                            view.ai_streaming_text = Some(text_snap);
                            cx.notify();
                        })
                        .is_ok();
                    if !alive {
                        break;
                    }
                }
            }
        })
        .detach();
    }

    // --- Settings: Topics ---

    pub fn start_new_topic_form(&mut self, cx: &mut Context<Self>) {
        self.editing_topic_id = None;
        self.topic_name_input.update(cx, |i, cx| i.clear(cx));
        self.topic_icon_input.update(cx, |i, cx| i.set_value("📝", cx));
        self.topic_custom_image_icon = None;
        self.topic_quantified = true;
        self.topic_severity_scale = 5;
        let defs = default_severity_labels(5);
        for (idx, inp) in self.topic_sev_inputs.iter().enumerate() {
            inp.update(cx, |i, cx| i.set_value(defs[idx].clone(), cx));
        }
        self.topic_tags_draft.clear();
        self.topic_new_tag_input.update(cx, |i, cx| i.clear(cx));
        cx.notify();
    }

    pub fn load_topic_into_form(&mut self, topic: &EventTopic, cx: &mut Context<Self>) {
        self.editing_topic_id = Some(topic.id.clone());
        self.topic_name_input
            .update(cx, |i, cx| i.set_value(topic.name.clone(), cx));
        if topic.icon.starts_with("data:image/") {
            self.topic_custom_image_icon = Some(topic.icon.clone());
            self.ensure_icon_cached(&topic.icon);
            self.topic_icon_input.update(cx, |i, cx| i.clear(cx));
        } else {
            self.topic_custom_image_icon = None;
            self.topic_icon_input
                .update(cx, |i, cx| i.set_value(topic.icon.clone(), cx));
        }
        let scale = topic.severity_scale.clamp(1, 5);
        self.topic_quantified = scale > 1;
        self.topic_severity_scale = if scale > 1 { scale } else { 5 };
        let labels = self.severity_labels_for(topic);
        let defs = default_severity_labels(self.topic_severity_scale);
        for (idx, inp) in self.topic_sev_inputs.iter().enumerate() {
            let text = labels
                .get(idx)
                .or_else(|| defs.get(idx))
                .cloned()
                .unwrap_or_default();
            inp.update(cx, |i, cx| i.set_value(text, cx));
        }
        self.topic_tags_draft = topic.quick_tags.clone();
        self.topic_new_tag_input.update(cx, |i, cx| i.clear(cx));
        cx.notify();
    }

    pub fn set_topic_scale(&mut self, scale: i32, cx: &mut Context<Self>) {
        let clamped = scale.clamp(2, 5);
        self.topic_severity_scale = clamped;
        let defs = default_severity_labels(clamped);
        for (idx, inp) in self.topic_sev_inputs.iter().enumerate() {
            if idx < defs.len() {
                inp.update(cx, |i, cx| i.set_value(defs[idx].clone(), cx));
            }
        }
        cx.notify();
    }

    pub fn add_draft_tag(&mut self, cx: &mut Context<Self>) {
        let raw = self.topic_new_tag_input.read(cx).value();
        let trimmed = raw.trim();
        if !trimmed.is_empty() && !self.topic_tags_draft.iter().any(|t| t == trimmed) {
            self.topic_tags_draft.push(trimmed.to_string());
        }
        self.topic_new_tag_input.update(cx, |i, cx| i.clear(cx));
        cx.notify();
    }

    pub fn pick_topic_image_icon(&mut self, cx: &mut Context<Self>) {
        let rx = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some("选择事件图标图片".into()),
        });
        cx.spawn(async move |this, cx| {
            let Ok(Ok(Some(paths))) = rx.await else {
                return;
            };
            let Some(path) = paths.into_iter().next() else {
                return;
            };
            let encoded = cx
                .background_executor()
                .spawn(async move {
                    let img = image::open(&path).map_err(|_| "无法读取图片，请选择 JPG/PNG/WebP 文件".to_string())?;
                    let thumb = img.resize_to_fill(96, 96, image::imageops::FilterType::Triangle);
                    let rgb_img = thumb.to_rgb8();
                    let mut buf = Cursor::new(Vec::new());
                    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 78);
                    enc.encode_image(&rgb_img)
                        .map_err(|_| "图片压缩失败".to_string())?;
                    Ok::<String, String>(format!(
                        "data:image/jpeg;base64,{}",
                        BASE64.encode(buf.into_inner())
                    ))
                })
                .await;
            let _ = this.update(cx, |view, cx| match encoded {
                Ok(data_url) => {
                    view.ensure_icon_cached(&data_url);
                    view.topic_custom_image_icon = Some(data_url);
                    view.set_status("已载入图片图标，点击「保存事件」生效", false, cx);
                }
                Err(e) => view.set_status(e, true, cx),
            });
        })
        .detach();
    }

    pub fn save_topic_form(&mut self, cx: &mut Context<Self>) {
        let name = self.topic_name_input.read(cx).value().trim().to_string();
        if name.is_empty() {
            self.set_status("请输入事件名称", true, cx);
            return;
        }
        let icon = if let Some(ref img_data) = self.topic_custom_image_icon {
            img_data.clone()
        } else {
            let icon_raw = self.topic_icon_input.read(cx).value().trim().to_string();
            if icon_raw.is_empty() {
                "📝".to_string()
            } else {
                icon_raw
            }
        };
        let scale = if self.topic_quantified {
            self.topic_severity_scale.clamp(2, 5)
        } else {
            1
        };

        let store = match SqliteStore::open(&self.db_path) {
            Ok(s) => s,
            Err(e) => {
                self.set_status(format!("保存失败：{e}"), true, cx);
                return;
            }
        };
        let now = now_ms();
        let dev = store.get_device_id().unwrap_or_else(|_| "dev-desktop".into());

        let topic = if let Some(ref edit_id) = self.editing_topic_id {
            if let Some(existing) = self.topics.iter().find(|t| &t.id == edit_id) {
                EventTopic {
                    name,
                    icon,
                    severity_scale: scale,
                    quick_tags: self.topic_tags_draft.clone(),
                    updated_at: now,
                    device_id: dev,
                    sync_version: existing.sync_version + 1,
                    ..existing.clone()
                }
            } else {
                return;
            }
        } else {
            EventTopic {
                id: generate_uuidv7(Some(now)),
                name,
                icon,
                color_token: "accent".into(),
                severity_scale: scale,
                quick_tags: self.topic_tags_draft.clone(),
                enabled_providers: vec!["open_meteo_weather".into(), "open_meteo_aqi".into()],
                is_archived: false,
                created_at: now,
                updated_at: now,
                deleted_at: None,
                device_id: dev,
                sync_version: 1,
            }
        };

        if let Err(e) = store.upsert_topic(&topic) {
            self.set_status(format!("保存事件失败：{e}"), true, cx);
            return;
        }

        // Persist custom severity labels if quantifiable
        if scale > 1 {
            let defs = default_severity_labels(scale);
            let custom: Vec<String> = (0..scale as usize)
                .map(|i| {
                    let v = self.topic_sev_inputs[i].read(cx).value().trim().to_string();
                    if v.is_empty() { defs[i].clone() } else { v }
                })
                .collect();
            self.custom_severity_labels.insert(topic.id.clone(), custom);
        } else {
            self.custom_severity_labels.remove(&topic.id);
        }
        let _ = store.save_topic_severity_labels(&self.custom_severity_labels);

        self.active_topic_id = topic.id.clone();
        self.reload_from_db();
        self.start_new_topic_form(cx);
        self.set_status("事件配置已保存", false, cx);
    }

    pub fn complete_onboarding(&mut self, cx: &mut Context<Self>) {
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.set_meta("onboarding_completed", "1", None);
        }
        self.needs_onboarding = false;
        cx.notify();
    }

    pub fn submit_onboarding_topic(&mut self, cx: &mut Context<Self>) {
        let name = self.onboarding_name_input.read(cx).value().trim().to_string();
        if name.is_empty() {
            self.set_status("请先填写事件名称", true, cx);
            return;
        }
        let tags_raw = self.onboarding_tags_input.read(cx).value().to_string();
        let quick_tags: Vec<String> = tags_raw
            .split(|c: char| c == ',' || c == '，' || c == '、' || c.is_whitespace())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .take(8)
            .collect();
        let scale = if self.onboarding_quantified { 5 } else { 1 };
        let icon = if self.onboarding_icon.trim().is_empty() {
            "📝".to_string()
        } else {
            self.onboarding_icon.clone()
        };
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let now = now_ms();
            let dev = store.get_device_id().unwrap_or_else(|_| "dev-desktop".into());
            let topic = EventTopic {
                id: generate_uuidv7(Some(now)),
                name,
                icon,
                color_token: "accent".into(),
                severity_scale: scale,
                quick_tags,
                enabled_providers: vec!["open_meteo_weather".into(), "open_meteo_aqi".into()],
                is_archived: false,
                created_at: now,
                updated_at: now,
                deleted_at: None,
                device_id: dev,
                sync_version: 1,
            };
            if let Err(e) = store.upsert_topic(&topic) {
                self.set_status(format!("创建事件失败：{e}"), true, cx);
                return;
            }
            let _ = store.set_meta("onboarding_completed", "1", None);
            self.active_topic_id = topic.id;
        }
        self.needs_onboarding = false;
        self.reload_from_db();
        self.set_status("已创建第一个事件，现在可以开始记录了", false, cx);
    }

    pub fn toggle_archive_topic(&mut self, topic_id: String, cx: &mut Context<Self>) {
        let Some(existing) = self.topics.iter().find(|t| t.id == topic_id).cloned() else {
            return;
        };
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let now = now_ms();
            let dev = store.get_device_id().unwrap_or_else(|_| "dev-desktop".into());
            let updated = EventTopic {
                is_archived: !existing.is_archived,
                updated_at: now,
                device_id: dev,
                sync_version: existing.sync_version + 1,
                ..existing
            };
            let _ = store.upsert_topic(&updated);
            self.reload_from_db();
            self.set_status(
                if updated.is_archived {
                    "已归档该事件"
                } else {
                    "已恢复该事件"
                },
                false,
                cx,
            );
        }
    }

    pub fn delete_topic_confirmed(&mut self, topic_id: String, cx: &mut Context<Self>) {
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.soft_delete_topic(&topic_id, None);
            self.custom_severity_labels.remove(&topic_id);
            let _ = store.save_topic_severity_labels(&self.custom_severity_labels);
            self.confirm_delete_topic_id = None;
            if self.editing_topic_id.as_deref() == Some(&topic_id) {
                self.start_new_topic_form(cx);
            }
            self.reload_from_db();
            self.set_status("已删除事件及其历史记录", false, cx);
        }
    }

    // --- Settings: Location ---

    pub fn select_city(&mut self, city: PresetCity, cx: &mut Context<Self>) {
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_default_city(&city);
            self.default_city = city.clone();
            self.baselines = store
                .list_weather_baselines(&city.key)
                .unwrap_or_default();
            self.set_status(format!("已将常用地点设为「{}」", city.label), false, cx);
        }
    }

    pub fn set_geocoding_provider(&mut self, provider: GeocodingProvider, cx: &mut Context<Self>) {
        self.geocoding_config.provider = provider;
        self.geocoding_config.custom_url =
            self.geocoding_custom_url_input.read(cx).value().trim().to_string();
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_geocoding_config(&self.geocoding_config);
        }
        self.set_status(format!("位置搜索源已切换为 {}", provider.label()), false, cx);
    }

    pub fn save_geocoding_custom_url(&mut self, cx: &mut Context<Self>) {
        self.geocoding_config.custom_url =
            self.geocoding_custom_url_input.read(cx).value().trim().to_string();
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_geocoding_config(&self.geocoding_config);
        }
        self.set_status("自定义搜索源已保存", false, cx);
    }

    pub fn save_qweather_config(&mut self, cx: &mut Context<Self>) {
        let cfg = QWeatherConfig {
            api_host: self.qw_host_input.read(cx).value().trim().to_string(),
            api_key: self.qw_key_input.read(cx).value().trim().to_string(),
        };
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_qweather_config(&cfg);
        }
        let configured = cfg.is_configured();
        self.qweather_config = cfg;
        self.set_status(
            if configured {
                "已保存和风天气配置"
            } else {
                "已清除和风天气配置，将使用 Open-Meteo"
            },
            false,
            cx,
        );
    }

    pub fn test_qweather_connection(&mut self, cx: &mut Context<Self>) {
        if self.is_qw_testing {
            return;
        }
        let cfg = QWeatherConfig {
            api_host: self.qw_host_input.read(cx).value().trim().to_string(),
            api_key: self.qw_key_input.read(cx).value().trim().to_string(),
        };
        self.is_qw_testing = true;
        self.set_status("正在测试和风天气连接…", false, cx);
        cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move {
                    WeatherService::test_qweather_connection(&cfg).map_err(|e| e.to_string())
                })
                .await;
            let _ = this.update(cx, |view, cx| {
                view.is_qw_testing = false;
                match res {
                    Ok(()) => view.set_status("和风天气连接正常", false, cx),
                    Err(e) => view.set_status(e, true, cx),
                }
            });
        })
        .detach();
    }

    pub fn search_cities(&mut self, cx: &mut Context<Self>) {
        if self.is_city_searching {
            return;
        }
        let query = self.city_search_input.read(cx).value().trim().to_string();
        if query.is_empty() {
            self.city_search_results.clear();
            cx.notify();
            return;
        }
        self.is_city_searching = true;
        cx.notify();
        let cfg = self.geocoding_config.clone();
        cx.spawn(async move |this, cx| {
            let results = cx
                .background_executor()
                .spawn(async move { WeatherService::search_cities(&query, &cfg) })
                .await;
            let _ = this.update(cx, |view, cx| {
                view.is_city_searching = false;
                view.city_search_results = results;
                cx.notify();
            });
        })
        .detach();
    }

    // --- Settings: AI ---

    pub fn apply_ai_preset(&mut self, base_url: &str, model: &str, cx: &mut Context<Self>) {
        self.ai_base_url_input
            .update(cx, |i, cx| i.set_value(base_url.to_string(), cx));
        self.ai_model_input
            .update(cx, |i, cx| i.set_value(model.to_string(), cx));
        self.save_ai_config(cx);
    }

    pub fn read_ai_config_from_inputs(&self, cx: &gpui::App) -> AiClientConfig {
        let base_url = self.ai_base_url_input.read(cx).value().trim().to_string();
        let model = self.ai_model_input.read(cx).value().trim().to_string();
        let api_key = self.ai_key_input.read(cx).value().trim().to_string();
        let timeout_sec = self
            .ai_timeout_input
            .read(cx)
            .value()
            .trim()
            .parse::<u64>()
            .unwrap_or(120)
            .clamp(10, 600);
        let custom_preference = self.ai_pref_input.read(cx).value().trim().to_string();
        let raw_prompt = self.ai_prompt_input.read(cx).value().trim().to_string();
        let system_prompt = if raw_prompt == DEFAULT_SYSTEM_PROMPT.trim() {
            String::new()
        } else {
            raw_prompt
        };
        AiClientConfig {
            base_url,
            model,
            api_key,
            timeout_sec,
            stream_enabled: self.ai_stream_enabled,
            custom_preference,
            system_prompt,
        }
    }

    pub fn toggle_ai_stream_enabled(&mut self, cx: &mut Context<Self>) {
        self.ai_stream_enabled = !self.ai_stream_enabled;
        self.save_ai_config(cx);
    }

    pub fn save_ai_config(&mut self, cx: &mut Context<Self>) {
        let cfg = self.read_ai_config_from_inputs(cx);
        self.ai_timeout_input
            .update(cx, |i, cx| i.set_value(cfg.timeout_sec.to_string(), cx));
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_ai_config(&cfg);
        }
        self.ai_config = cfg;
        self.set_status("AI 接口与提示词配置已保存", false, cx);
    }

    pub fn reset_ai_system_prompt(&mut self, cx: &mut Context<Self>) {
        self.ai_prompt_input
            .update(cx, |i, cx| i.set_value(DEFAULT_SYSTEM_PROMPT.to_string(), cx));
        self.ai_config.system_prompt.clear();
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_ai_config(&self.ai_config);
        }
        self.set_status("已恢复默认系统提示词", false, cx);
    }

    pub fn test_ai_connection(&mut self, cx: &mut Context<Self>) {
        if self.is_ai_testing {
            return;
        }
        let cfg = self.read_ai_config_from_inputs(cx);
        self.ai_config = cfg.clone();
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_ai_config(&cfg);
        }
        self.is_ai_testing = true;
        self.ai_test_feedback = None;
        self.set_status("正在测试模型连接…", false, cx);
        cx.spawn(async move |this, cx| {
            let t0 = std::time::Instant::now();
            let res = cx
                .background_executor()
                .spawn(async move {
                    AiAnalysisClient::test_connection(&cfg).map_err(|e| e.to_string())
                })
                .await;
            let elapsed_ms = t0.elapsed().as_millis();
            let _ = this.update(cx, |view, cx| {
                view.is_ai_testing = false;
                match res {
                    Ok(()) => {
                        let msg = format!("模型连接正常（{elapsed_ms} ms）");
                        view.ai_test_feedback = Some((true, msg.clone()));
                        view.set_status(msg, false, cx);
                    }
                    Err(e) => {
                        view.ai_test_feedback = Some((false, e.clone()));
                        view.set_status(e, true, cx);
                    }
                }
            });
        })
        .detach();
    }

    // --- Settings: WebDAV ---

    pub fn read_webdav_from_inputs(&self, cx: &gpui::App) -> WebDavConfig {
        WebDavConfig {
            endpoint_url: self.webdav_url_input.read(cx).value().trim().to_string(),
            username: self.webdav_user_input.read(cx).value().trim().to_string(),
            password: self.webdav_pass_input.read(cx).value(),
            passphrase: self.webdav_e2ee_input.read(cx).value().trim().to_string(),
        }
    }

    pub fn save_webdav_config(&mut self, cx: &mut Context<Self>) {
        let cfg = self.read_webdav_from_inputs(cx);
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_webdav_config(&cfg);
        }
        self.webdav_config = cfg;
        self.set_status("同步配置已保存", false, cx);
    }

    pub fn test_webdav(&mut self, cx: &mut Context<Self>) {
        if self.is_syncing {
            return;
        }
        let cfg = self.read_webdav_from_inputs(cx);
        self.webdav_config = cfg.clone();
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_webdav_config(&cfg);
        }
        self.is_syncing = true;
        self.set_status("正在测试同步连接…", false, cx);
        cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move { WebDavSyncClient::test_connection(&cfg).map_err(|e| e.to_string()) })
                .await;
            let _ = this.update(cx, |view, cx| {
                view.is_syncing = false;
                match res {
                    Ok(()) => view.set_status("同步地址可正常访问", false, cx),
                    Err(e) => view.set_status(e, true, cx),
                }
            });
        })
        .detach();
    }

    pub fn run_webdav_sync(&mut self, cx: &mut Context<Self>) {
        if self.is_syncing {
            return;
        }
        let cfg = self.read_webdav_from_inputs(cx);
        self.webdav_config = cfg.clone();
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.save_webdav_config(&cfg);
        }
        self.is_syncing = true;
        self.set_status("正在与云端合并同步…", false, cx);
        let db_path = self.db_path.clone();
        cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move {
                    let store = SqliteStore::open(&db_path).map_err(|e| e.to_string())?;
                    WebDavSyncClient::sync(&store, &cfg).map_err(|e| e.to_string())
                })
                .await;
            let _ = this.update(cx, |view, cx| {
                view.is_syncing = false;
                view.reload_from_db();
                match res {
                    Ok(sum) => view.set_status(
                        format!(
                            "同步完成：合入 {} 条事件、{} 条记录",
                            sum.merged.topics_merged, sum.merged.entries_merged
                        ),
                        false,
                        cx,
                    ),
                    Err(e) => view.set_status(e, true, cx),
                }
            });
        })
        .detach();
    }

    // --- Settings: Data export / import ---

    fn downloads_dir() -> PathBuf {
        UserDirs::new()
            .and_then(|u| u.download_dir().map(|p| p.to_path_buf()))
            .unwrap_or_else(|| PathBuf::from("."))
    }

    pub fn export_json_backup(&mut self, cx: &mut Context<Self>) {
        let Ok(store) = SqliteStore::open(&self.db_path) else {
            self.set_status("打开本地数据失败", true, cx);
            return;
        };
        let Ok(env) = store.export_sync_envelope(None) else {
            self.set_status("导出备份失败", true, cx);
            return;
        };
        let Ok(json) = serde_json::to_string_pretty(&env) else {
            self.set_status("序列化备份失败", true, cx);
            return;
        };
        let date = format_local_date_key(now_ms());
        let out_path = Self::downloads_dir().join(format!("ji-backup-{date}.json"));
        match std::fs::write(&out_path, json) {
            Ok(()) => self.set_status(format!("已导出至 {}", out_path.display()), false, cx),
            Err(e) => self.set_status(format!("写入文件失败：{e}"), true, cx),
        }
    }

    pub fn export_csv_table(&mut self, cx: &mut Context<Self>) {
        let csv = export_entries_to_csv(&self.entries);
        let date = format_local_date_key(now_ms());
        let out_path = Self::downloads_dir().join(format!("ji-records-{date}.csv"));
        match std::fs::write(&out_path, csv) {
            Ok(()) => self.set_status(format!("已导出表格至 {}", out_path.display()), false, cx),
            Err(e) => self.set_status(format!("写入文件失败：{e}"), true, cx),
        }
    }

    pub fn import_json_backup(&mut self, cx: &mut Context<Self>) {
        let raw_path = self.import_path_input.read(cx).value().trim().to_string();
        if raw_path.is_empty() {
            self.set_status("请先填写备份文件路径", true, cx);
            return;
        }
        let expanded = if let Some(rest) = raw_path.strip_prefix("~/") {
            UserDirs::new()
                .map(|u| u.home_dir().join(rest))
                .unwrap_or_else(|| PathBuf::from(&raw_path))
        } else {
            PathBuf::from(&raw_path)
        };
        let bytes = match std::fs::read(&expanded) {
            Ok(b) => b,
            Err(e) => {
                self.set_status(format!("无法读取文件：{e}"), true, cx);
                return;
            }
        };

        let envelope: SyncEnvelope = if is_encrypted_payload(&bytes) {
            let pass = self.webdav_config.passphrase.clone();
            match serde_json::from_slice(&bytes)
                .ok()
                .and_then(|pkg| decrypt_envelope(&pkg, &pass).ok())
            {
                Some(env) => env,
                None => {
                    self.set_status("文件已加密，请先在「多端同步」填写一致的加密口令", true, cx);
                    return;
                }
            }
        } else {
            match serde_json::from_slice(&bytes) {
                Ok(env) => env,
                Err(_) => {
                    self.set_status("备份文件格式不正确", true, cx);
                    return;
                }
            }
        };

        if let Ok(store) = SqliteStore::open(&self.db_path) {
            match store.merge_sync_envelope(&envelope) {
                Ok(m) => {
                    self.reload_from_db();
                    self.set_status(
                        format!(
                            "已合并导入 {} 个事件、{} 条记录",
                            m.topics_merged, m.entries_merged
                        ),
                        false,
                        cx,
                    );
                }
                Err(e) => self.set_status(format!("导入失败：{e}"), true, cx),
            }
        }
    }

    // Keyboard tab handlers
    pub fn on_tab_record(&mut self, _: &TabRecord, _: &mut Window, cx: &mut Context<Self>) {
        self.active_tab = MainTab::Record;
        cx.notify();
    }
    pub fn on_tab_review(&mut self, _: &TabReview, _: &mut Window, cx: &mut Context<Self>) {
        self.active_tab = MainTab::Review;
        cx.notify();
    }
    pub fn on_tab_insights(&mut self, _: &TabInsights, _: &mut Window, cx: &mut Context<Self>) {
        self.active_tab = MainTab::Insights;
        cx.notify();
    }
    pub fn on_tab_settings(&mut self, _: &TabSettings, _: &mut Window, cx: &mut Context<Self>) {
        self.active_tab = MainTab::Settings;
        self.settings_page = SettingsSubPage::Root;
        cx.notify();
    }
    pub fn on_quick_record(&mut self, _: &QuickRecord, window: &mut Window, cx: &mut Context<Self>) {
        self.active_tab = MainTab::Record;
        self.record_backfill_days = 0;
        let note_fh = self.note_input.read(cx).focus_handle(cx);
        window.focus(&note_fh, cx);
        cx.notify();
    }
    pub fn on_submit_record(&mut self, _: &SubmitRecord, _: &mut Window, cx: &mut Context<Self>) {
        if self.active_tab == MainTab::Record {
            self.submit_record(cx);
        }
    }
    pub fn on_quit(&mut self, _: &QuitApp, _: &mut Window, cx: &mut Context<Self>) {
        if let Some(srv) = self.peer_server.take() {
            srv.stop();
        }
        if let Some(sc) = self.peer_discovery.take() {
            sc.stop();
        }
        cx.quit();
    }

    // --- Settings: LAN Peer-to-Peer Sync ---

    pub fn start_peer_discovery(&mut self, cx: &mut Context<Self>) {
        if self.peer_discovery.is_some() {
            return;
        }
        let Some(scanner) = PeerDiscoveryScanner::start(PEER_DISCOVERY_PORT) else {
            return;
        };
        self.peer_discovery = Some(scanner);
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_millis(900)).await;
                let keep_going = this
                    .update(cx, |view, cx| {
                        if view.active_tab != MainTab::Settings
                            || view.settings_page != SettingsSubPage::Sync
                        {
                            if let Some(sc) = view.peer_discovery.take() {
                                sc.stop();
                            }
                            return false;
                        }
                        if let Some(ref sc) = view.peer_discovery {
                            let exclude = view.peer_server.as_ref().map(|s| s.lan_url.as_str());
                            let next = sc.snapshot(exclude);
                            if next != view.discovered_peers {
                                view.discovered_peers = next;
                                cx.notify();
                            }
                        }
                        true
                    })
                    .unwrap_or(false);
                if !keep_going {
                    break;
                }
            }
        })
        .detach();
    }

    pub fn select_discovered_peer(&mut self, url: String, cx: &mut Context<Self>) {
        self.peer_url_input
            .update(cx, |i, cx| i.set_value(url.clone(), cx));
        self.set_status(format!("已选择设备：{url}，填入 6 位配对码即可同步"), false, cx);
    }

    fn render_qr_png_image(uri: &str) -> Option<Arc<Image>> {
        let code = qrcode::QrCode::new(uri.as_bytes()).ok()?;
        let quiet = 4usize;
        let scale = 6usize;
        let w = code.width();
        let dim = (w + quiet * 2) * scale;
        let mut img_buf = image::RgbImage::from_pixel(dim as u32, dim as u32, image::Rgb([255, 255, 255]));
        for y in 0..w {
            for x in 0..w {
                if code[(x, y)] == qrcode::Color::Dark {
                    for dy in 0..scale {
                        for dx in 0..scale {
                            let px = ((x + quiet) * scale + dx) as u32;
                            let py = ((y + quiet) * scale + dy) as u32;
                            img_buf.put_pixel(px, py, image::Rgb([30, 29, 26]));
                        }
                    }
                }
            }
        }
        let mut png_bytes = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img_buf)
            .write_to(&mut png_bytes, image::ImageFormat::Png)
            .ok()?;
        Some(Arc::new(Image::from_bytes(ImageFormat::Png, png_bytes.into_inner())))
    }

    pub fn toggle_peer_server(&mut self, cx: &mut Context<Self>) {
        if let Some(srv) = self.peer_server.take() {
            srv.stop();
            self.peer_server_qr_image = None;
            self.set_status("已停止本机局域网同步服务", false, cx);
            return;
        }
        let code = generate_pair_code();
        let passphrase = self.peer_passphrase_input.read(cx).value().trim().to_string();
        let counter = self.peer_merge_counter.clone();
        let prev_count = counter.load(Ordering::Relaxed);
        let cb: Arc<dyn Fn(ji_core::MergeResult) + Send + Sync> = Arc::new(move |_| {
            counter.fetch_add(1, Ordering::Relaxed);
        });
        match PeerSyncServerHandle::start(
            self.db_path.clone(),
            DEFAULT_PEER_SYNC_PORT,
            code,
            passphrase,
            Some(cb),
        ) {
            Ok(handle) => {
                let msg = format!("本机服务已开启：{}（配对码 {}）", handle.lan_url, handle.pair_code);
                self.peer_server_qr_image = Self::render_qr_png_image(&handle.qr_uri);
                self.peer_server = Some(handle);
                self.set_status(msg, false, cx);

                let watch_counter = self.peer_merge_counter.clone();
                cx.spawn(async move |this, cx| {
                    let mut last_seen = prev_count;
                    loop {
                        cx.background_executor().timer(Duration::from_millis(400)).await;
                        let cur = watch_counter.load(Ordering::Relaxed);
                        let keep_going = this
                            .update(cx, |view, cx| {
                                if view.peer_server.is_none() {
                                    return false;
                                }
                                if cur != last_seen {
                                    last_seen = cur;
                                    view.reload_from_db();
                                    view.set_status("已接收并合并来自局域网设备的同步数据", false, cx);
                                }
                                true
                            })
                            .unwrap_or(false);
                        if !keep_going {
                            break;
                        }
                    }
                })
                .detach();
            }
            Err(e) => self.set_status(e.to_string(), true, cx),
        }
    }

    pub fn refresh_peer_server_code(&mut self, cx: &mut Context<Self>) {
        if self.peer_server.is_some() {
            if let Some(srv) = self.peer_server.take() {
                srv.stop();
            }
            self.toggle_peer_server(cx);
        }
    }

    pub fn test_peer_connection(&mut self, cx: &mut Context<Self>) {
        let url = self.peer_url_input.read(cx).value().trim().to_string();
        let code = self.peer_code_input.read(cx).value().trim().to_string();
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.set_meta("peer_sync_url", &url, None);
        }
        self.set_status("正在检测对方设备连接…", false, cx);
        cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move { PeerSyncClient::ping(&url, &code).map_err(|e| e.to_string()) })
                .await;
            let _ = this.update(cx, |view, cx| match res {
                Ok(()) => view.set_status("局域网设备连接正常，配对码有效", false, cx),
                Err(e) => view.set_status(e, true, cx),
            });
        })
        .detach();
    }

    pub fn run_peer_sync(&mut self, cx: &mut Context<Self>) {
        if self.is_peer_syncing {
            return;
        }
        let url = self.peer_url_input.read(cx).value().trim().to_string();
        let code = self.peer_code_input.read(cx).value().trim().to_string();
        let pass = self.peer_passphrase_input.read(cx).value().trim().to_string();
        if let Ok(store) = SqliteStore::open(&self.db_path) {
            let _ = store.set_meta("peer_sync_url", &url, None);
        }
        let db_path = self.db_path.clone();
        self.is_peer_syncing = true;
        self.set_status("正在与局域网设备双向同步…", false, cx);
        cx.spawn(async move |this, cx| {
            let res = cx
                .background_executor()
                .spawn(async move {
                    let store = SqliteStore::open(&db_path).map_err(|e| e.to_string())?;
                    PeerSyncClient::sync_with_peer(&store, &url, &code, &pass)
                        .map_err(|e| e.to_string())
                })
                .await;
            let _ = this.update(cx, |view, cx| {
                view.is_peer_syncing = false;
                view.reload_from_db();
                match res {
                    Ok(m) => view.set_status(
                        format!(
                            "双向同步完成：合入 {} 条记录、{} 个事件",
                            m.entries_merged, m.topics_merged
                        ),
                        false,
                        cx,
                    ),
                    Err(e) => view.set_status(e, true, cx),
                }
            });
        })
        .detach();
    }
}
