use chrono::{Local, TimeZone};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub type EpochMs = i64;

pub const DEFAULT_SYSTEM_PROMPT: &str = "你是一位严谨、克制的个人生活与健康记录数据分析助手。\n\
请只根据用户提供的结构化统计摘要（包含时间、标签、天气环境以及用户备注样本 notableSamples），用简洁自然的中文输出规律观察，严禁编造摘要中不存在的数字或因果结论。\n\n\
分析要点：\n\
- 若 isSufficientSample 为 false（总条数低于 recommendedMinSamples），请在开头温和提示样本量尚少，结论仅供参考；\n\
- 若 notableSamples 中包含用户备注（如睡姿、饮食、作息、环境细节等），请主动归纳备注里反复出现的共性线索，并与时间/标签/天气交叉印证；\n\
- 若 quantified 为 false，说明该事件仅记录发生次数而非程度评分，请勿强行评价“平均严重度”。\n\n\
输出请严格分为三个简短部分：\n\
1. **主要规律**：直接归纳时间、环境、高频标签与备注中可见的共性特征。\n\
2. **待验证假设**：提出 1–2 条谨慎的诱因猜测，明确标注「尚需更多记录验证」。\n\
3. **下次可补充记录**：建议 1–2 个轻量标签或备注维度，帮助用户下阶段验证规律。\n\n\
最后加一句简短提示：「仅基于个人历史记录整理，不构成医疗诊断或治疗建议。」";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EnrichmentStatus {
    Pending,
    Done,
    Failed,
}

impl EnrichmentStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Done => "done",
            Self::Failed => "failed",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s {
            "done" => Self::Done,
            "failed" => Self::Failed,
            _ => Self::Pending,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContextSourceMode {
    Live,
    Historical,
    Manual,
}

impl ContextSourceMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Live => "live",
            Self::Historical => "historical",
            Self::Manual => "manual",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s {
            "historical" => Self::Historical,
            "manual" => Self::Manual,
            _ => Self::Live,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ReminderStrategy {
    #[serde(rename = "next_day_morning")]
    NextDayMorning,
    #[serde(rename = "same_day_evening")]
    SameDayEvening,
}

impl ReminderStrategy {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::NextDayMorning => "next_day_morning",
            Self::SameDayEvening => "same_day_evening",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s {
            "same_day_evening" => Self::SameDayEvening,
            _ => Self::NextDayMorning,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReportPeriodType {
    Month,
    Quarter,
    Year,
}

impl ReportPeriodType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Month => "month",
            Self::Quarter => "quarter",
            Self::Year => "year",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s {
            "quarter" => Self::Quarter,
            "year" => Self::Year,
            _ => Self::Month,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventTopic {
    pub id: String,
    pub name: String,
    pub icon: String,
    #[serde(default = "default_color_token")]
    pub color_token: String,
    #[serde(default = "default_severity_scale")]
    pub severity_scale: i32,
    #[serde(default)]
    pub quick_tags: Vec<String>,
    #[serde(default = "default_enabled_providers")]
    pub enabled_providers: Vec<String>,
    #[serde(default)]
    pub is_archived: bool,
    pub created_at: EpochMs,
    pub updated_at: EpochMs,
    #[serde(default)]
    pub deleted_at: Option<EpochMs>,
    pub device_id: String,
    #[serde(default = "default_sync_version")]
    pub sync_version: i32,
}

fn default_color_token() -> String {
    "accent".to_string()
}

fn default_severity_scale() -> i32 {
    5
}

fn default_enabled_providers() -> Vec<String> {
    vec!["open_meteo_weather".to_string(), "open_meteo_aqi".to_string()]
}

fn default_sync_version() -> i32 {
    1
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventEntry {
    pub id: String,
    pub topic_id: String,
    pub occurred_at: EpochMs,
    pub recorded_at: EpochMs,
    #[serde(default)]
    pub is_backfill: bool,
    #[serde(default = "default_severity")]
    pub severity: i32,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub note: String,
    #[serde(default = "default_enrichment_status")]
    pub enrichment_status: EnrichmentStatus,
    pub updated_at: EpochMs,
    #[serde(default)]
    pub deleted_at: Option<EpochMs>,
    pub device_id: String,
    #[serde(default = "default_sync_version")]
    pub sync_version: i32,
}

fn default_severity() -> i32 {
    3
}

fn default_enrichment_status() -> EnrichmentStatus {
    EnrichmentStatus::Pending
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextSnapshot {
    pub id: String,
    pub entry_id: String,
    pub provider_key: String,
    pub source_mode: ContextSourceMode,
    pub captured_at: EpochMs,
    #[serde(default)]
    pub latitude: Option<f64>,
    #[serde(default)]
    pub longitude: Option<f64>,
    #[serde(default)]
    pub location_label: Option<String>,
    #[serde(default)]
    pub temperature_c: Option<f64>,
    #[serde(default)]
    pub humidity_pct: Option<f64>,
    #[serde(default)]
    pub pressure_hpa: Option<f64>,
    #[serde(default)]
    pub temp_delta_24h_c: Option<f64>,
    #[serde(default)]
    pub aqi: Option<i32>,
    #[serde(default)]
    pub pm25: Option<f64>,
    #[serde(default)]
    pub weather_code: Option<String>,
    #[serde(default)]
    pub raw_payload_json: Option<String>,
    pub updated_at: EpochMs,
    #[serde(default)]
    pub deleted_at: Option<EpochMs>,
    pub device_id: String,
    #[serde(default = "default_sync_version")]
    pub sync_version: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderRule {
    pub id: String,
    pub topic_id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub strategy: ReminderStrategy,
    pub trigger_time_hhmm: String,
    #[serde(default = "default_lookback_hours")]
    pub lookback_hours: i32,
    pub updated_at: EpochMs,
    #[serde(default)]
    pub deleted_at: Option<EpochMs>,
    pub device_id: String,
    #[serde(default = "default_sync_version")]
    pub sync_version: i32,
}

fn default_true() -> bool {
    true
}

fn default_lookback_hours() -> i32 {
    24
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisReport {
    pub id: String,
    pub topic_id: String,
    pub period_type: ReportPeriodType,
    pub period_key: String,
    pub engine_type: String,
    #[serde(default)]
    pub model_name: Option<String>,
    pub summary_json: String,
    pub markdown_content: String,
    pub created_at: EpochMs,
    pub updated_at: EpochMs,
    #[serde(default)]
    pub deleted_at: Option<EpochMs>,
    pub device_id: String,
    #[serde(default = "default_sync_version")]
    pub sync_version: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyWeatherBaseline {
    pub id: String,
    pub city_key: String,
    pub date_key: String,
    #[serde(default)]
    pub temp_min_c: Option<f64>,
    #[serde(default)]
    pub temp_max_c: Option<f64>,
    #[serde(default)]
    pub temp_delta_c: Option<f64>,
    #[serde(default)]
    pub humidity_mean_pct: Option<f64>,
    #[serde(default)]
    pub pm25_mean: Option<f64>,
    pub updated_at: EpochMs,
    #[serde(default)]
    pub deleted_at: Option<EpochMs>,
    pub device_id: String,
    #[serde(default = "default_sync_version")]
    pub sync_version: i32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct EntryWithContext {
    pub entry: EventEntry,
    pub topic: Option<EventTopic>,
    pub contexts: Vec<ContextSnapshot>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncEnvelopeRecords {
    #[serde(default)]
    pub topics: Vec<EventTopic>,
    #[serde(default)]
    pub entries: Vec<EventEntry>,
    #[serde(default)]
    pub contexts: Vec<ContextSnapshot>,
    #[serde(default)]
    pub reminders: Vec<ReminderRule>,
    #[serde(default)]
    pub reports: Vec<AnalysisReport>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncEnvelope {
    pub schema_version: i32,
    pub exported_at: EpochMs,
    pub device_id: String,
    pub records: SyncEnvelopeRecords,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MergeResult {
    pub topics_merged: usize,
    pub entries_merged: usize,
    pub contexts_merged: usize,
    pub reminders_merged: usize,
    pub reports_merged: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetCity {
    pub key: String,
    pub label: String,
    pub latitude: f64,
    pub longitude: f64,
    #[serde(default)]
    pub region: Option<String>,
}

impl PresetCity {
    pub fn all() -> Vec<PresetCity> {
        vec![
            Self::new("beijing", "北京", 39.9042, 116.4074),
            Self::new("shanghai", "上海", 31.2304, 121.4737),
            Self::new("guangzhou", "广州", 23.1291, 113.2644),
            Self::new("shenzhen", "深圳", 22.5431, 114.0579),
            Self::new("hangzhou", "杭州", 30.2741, 120.1551),
            Self::new("chengdu", "成都", 30.5728, 104.0668),
            Self::new("nanjing", "南京", 32.0603, 118.7969),
            Self::new("wuhan", "武汉", 30.5928, 114.3055),
            Self::new("xian", "西安", 34.3416, 108.9398),
            Self::new("chongqing", "重庆", 29.5630, 106.5516),
            Self::new("suzhou", "苏州", 31.2990, 120.5853),
            Self::new("tianjin", "天津", 39.3434, 117.3616),
            Self::new("changsha", "长沙", 28.2282, 112.9388),
            Self::new("xiamen", "厦门", 24.4798, 118.0894),
            Self::new("qingdao", "青岛", 36.0671, 120.3826),
            Self::new("hefei", "合肥", 31.8206, 117.2272),
            Self::new("zhengzhou", "郑州", 34.7466, 113.6253),
            Self::new("fuzhou", "福州", 26.0745, 119.2965),
            Self::new("kunming", "昆明", 25.0389, 102.7183),
            Self::new("shenyang", "沈阳", 41.8057, 123.4315),
        ]
    }

    fn new(key: &str, label: &str, latitude: f64, longitude: f64) -> Self {
        Self {
            key: key.to_string(),
            label: label.to_string(),
            latitude,
            longitude,
            region: None,
        }
    }

    pub fn lookup(key: Option<&str>) -> Self {
        let all = Self::all();
        if let Some(k) = key {
            if let Some(hit) = all.iter().find(|c| c.key == k) {
                return hit.clone();
            }
        }
        all[0].clone()
    }

    pub fn custom_key(latitude: f64, longitude: f64) -> String {
        format!("custom_{:.2}_{:.2}", latitude, longitude)
    }

    pub fn parse_stored(json: Option<&str>, fallback_key: Option<&str>) -> Self {
        if let Some(raw) = json {
            if let Ok(parsed) = serde_json::from_str::<PresetCity>(raw) {
                if !parsed.label.trim().is_empty() {
                    return parsed;
                }
            }
        }
        Self::lookup(fallback_key)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum GeocodingProvider {
    #[serde(rename = "nominatim")]
    Nominatim,
    #[serde(rename = "open_meteo")]
    OpenMeteo,
    #[serde(rename = "custom")]
    Custom,
}

impl GeocodingProvider {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Nominatim => "nominatim",
            Self::OpenMeteo => "open_meteo",
            Self::Custom => "custom",
        }
    }

    pub fn from_str_lossy(s: &str) -> Self {
        match s {
            "open_meteo" => Self::OpenMeteo,
            "custom" => Self::Custom,
            _ => Self::Nominatim,
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            Self::Nominatim => "OpenStreetMap",
            Self::OpenMeteo => "Open-Meteo",
            Self::Custom => "自定义",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GeocodingConfig {
    pub provider: GeocodingProvider,
    pub custom_url: String,
}

impl Default for GeocodingConfig {
    fn default() -> Self {
        Self {
            provider: GeocodingProvider::Nominatim,
            custom_url: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct QWeatherConfig {
    pub api_host: String,
    pub api_key: String,
}

impl QWeatherConfig {
    pub fn normalized_host(&self) -> String {
        let trimmed = self.api_host.trim().trim_end_matches('/');
        if trimmed.is_empty() {
            return String::new();
        }
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            trimmed.to_string()
        } else {
            format!("https://{trimmed}")
        }
    }

    pub fn is_configured(&self) -> bool {
        !self.normalized_host().is_empty() && !self.api_key.trim().is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AiProviderPreset {
    pub key: &'static str,
    pub label: &'static str,
    pub base_url: &'static str,
    pub model: &'static str,
    pub requires_api_key: bool,
}

impl AiProviderPreset {
    pub fn all() -> &'static [AiProviderPreset] {
        &[
            AiProviderPreset {
                key: "deepseek",
                label: "DeepSeek",
                base_url: "https://api.deepseek.com/v1",
                model: "deepseek-chat",
                requires_api_key: true,
            },
            AiProviderPreset {
                key: "openai",
                label: "OpenAI",
                base_url: "https://api.openai.com/v1",
                model: "gpt-4o-mini",
                requires_api_key: true,
            },
            AiProviderPreset {
                key: "gemini",
                label: "Gemini",
                base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
                model: "gemini-2.5-flash",
                requires_api_key: true,
            },
            AiProviderPreset {
                key: "ollama",
                label: "Ollama",
                base_url: "http://localhost:11434/v1",
                model: "qwen2.5",
                requires_api_key: false,
            },
        ]
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AiClientConfig {
    pub base_url: String,
    pub model: String,
    pub api_key: String,
    pub timeout_sec: u64,
    pub stream_enabled: bool,
    pub custom_preference: String,
    pub system_prompt: String,
}

impl Default for AiClientConfig {
    fn default() -> Self {
        Self {
            base_url: "https://api.deepseek.com/v1".to_string(),
            model: "deepseek-chat".to_string(),
            api_key: String::new(),
            timeout_sec: 120,
            stream_enabled: true,
            custom_preference: String::new(),
            system_prompt: String::new(),
        }
    }
}

impl AiClientConfig {
    pub fn normalized_timeout_sec(&self) -> u64 {
        self.timeout_sec.clamp(10, 600)
    }

    pub fn resolved_system_prompt(&self) -> String {
        let base_trimmed = self.system_prompt.trim();
        let base = if base_trimmed.is_empty() {
            DEFAULT_SYSTEM_PROMPT
        } else {
            base_trimmed
        };
        let pref = self.custom_preference.trim();
        if pref.is_empty() {
            base.to_string()
        } else {
            format!("{base}\n\n用户补充偏好：\n{pref}")
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct WebDavConfig {
    pub endpoint_url: String,
    pub username: String,
    pub password: String,
    pub passphrase: String,
}

pub fn default_severity_labels(scale: i32) -> Vec<String> {
    match scale.clamp(1, 5) {
        1 => vec![],
        2 => vec!["轻微".into(), "明显".into()],
        3 => vec!["轻微".into(), "中度".into(), "严重".into()],
        4 => vec!["轻微".into(), "偏轻".into(), "较重".into(), "严重".into()],
        _ => vec![
            "轻微".into(),
            "偏轻".into(),
            "中度".into(),
            "较重".into(),
            "严重".into(),
        ],
    }
}

pub fn resolve_severity_labels(
    topic_id: &str,
    scale: i32,
    custom_map: &HashMap<String, Vec<String>>,
) -> Vec<String> {
    let clamped = scale.clamp(1, 5);
    if clamped <= 1 {
        return vec![];
    }
    let defaults = default_severity_labels(clamped);
    if let Some(custom) = custom_map.get(topic_id) {
        if custom.len() == clamped as usize {
            return custom
                .iter()
                .enumerate()
                .map(|(i, s)| {
                    let trimmed = s.trim();
                    if trimmed.is_empty() {
                        defaults[i].clone()
                    } else {
                        trimmed.to_string()
                    }
                })
                .collect();
        }
    }
    defaults
}

pub fn now_ms() -> EpochMs {
    Local::now().timestamp_millis()
}

pub fn format_local_date_key(ms: EpochMs) -> String {
    match Local.timestamp_millis_opt(ms).single() {
        Some(dt) => dt.format("%Y-%m-%d").to_string(),
        None => "1970-01-01".to_string(),
    }
}

pub fn format_local_time_hm(ms: EpochMs) -> String {
    match Local.timestamp_millis_opt(ms).single() {
        Some(dt) => dt.format("%H:%M").to_string(),
        None => "00:00".to_string(),
    }
}

pub fn parse_local_date_key(date_key: &str, hour: u32, minute: u32) -> Option<EpochMs> {
    let parts: Vec<&str> = date_key.split('-').collect();
    if parts.len() != 3 {
        return None;
    }
    let y: i32 = parts[0].parse().ok()?;
    let m: u32 = parts[1].parse().ok()?;
    let d: u32 = parts[2].parse().ok()?;
    Local
        .with_ymd_and_hms(y, m, d, hour, minute, 0)
        .earliest()
        .map(|dt| dt.timestamp_millis())
}
