use crate::crypto::{EncryptedSyncPackage, decrypt_envelope, encrypt_envelope, is_encrypted_payload};
use crate::models::{
    AiClientConfig, ContextSnapshot, ContextSourceMode, DailyWeatherBaseline, EnrichmentStatus,
    EpochMs, GeocodingConfig, GeocodingProvider, MergeResult, PresetCity, SyncEnvelope,
    WebDavConfig, format_local_date_key, now_ms,
};
use crate::sqlite_store::SqliteStore;
use crate::uuidv7::generate_uuidv7;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::time::Duration;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum RemoteError {
    #[error("{0}")]
    Message(String),
}

fn make_agent(timeout_sec: u64) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(timeout_sec)))
        .http_status_as_error(false)
        .build();
    config.into()
}

pub fn is_local_endpoint(base_url: &str) -> bool {
    let lower = base_url.trim().to_lowercase();
    if lower.starts_with("http://localhost")
        || lower.starts_with("http://127.0.0.1")
        || lower.starts_with("https://localhost")
    {
        return true;
    }
    let without_scheme = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
        .unwrap_or(&lower);
    let host_port = without_scheme.split('/').next().unwrap_or("");
    let host = if host_port.starts_with('[') {
        host_port.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    if host == "localhost" || host == "127.0.0.1" || host == "::1" || host.ends_with(".local") {
        return true;
    }
    if host.starts_with("192.168.") || host.starts_with("10.") {
        return true;
    }
    if let Some(rest) = host.strip_prefix("172.") {
        if let Some(second) = rest.split('.').next().and_then(|s| s.parse::<u8>().ok()) {
            if (16..=31).contains(&second) {
                return true;
            }
        }
    }
    false
}

pub struct WeatherService;

impl WeatherService {
    pub fn enrich_entry(store: &SqliteStore, entry_id: &str, city: &PresetCity) -> bool {
        let Ok(Some(mut entry)) = store.get_entry_by_id(entry_id) else {
            return false;
        };
        let dev_id = store.get_device_id().unwrap_or_else(|_| "dev-desktop".into());
        let now = now_ms();
        let is_historical = (now - entry.occurred_at) > 6 * 3600 * 1000;
        let mode = if is_historical {
            ContextSourceMode::Historical
        } else {
            ContextSourceMode::Live
        };

        let mut any_ok = false;
        if let Some(w) = Self::fetch_weather(&entry.id, entry.occurred_at, &mode, city, &dev_id, now) {
            let _ = store.upsert_context_snapshot(&w);
            any_ok = true;
        }
        if let Some(a) = Self::fetch_aqi(&entry.id, entry.occurred_at, &mode, city, &dev_id, now) {
            let _ = store.upsert_context_snapshot(&a);
            any_ok = true;
        }

        entry.enrichment_status = if any_ok {
            EnrichmentStatus::Done
        } else {
            EnrichmentStatus::Failed
        };
        entry.updated_at = now_ms();
        entry.sync_version += 1;
        let _ = store.upsert_entry(&entry);
        any_ok
    }

    fn fetch_weather(
        entry_id: &str,
        occurred_at: EpochMs,
        mode: &ContextSourceMode,
        city: &PresetCity,
        device_id: &str,
        now: EpochMs,
    ) -> Option<ContextSnapshot> {
        let date_key = format_local_date_key(occurred_at);
        let url = if *mode == ContextSourceMode::Live {
            format!(
                "https://api.open-meteo.com/v1/forecast?latitude={}&longitude={}&current=temperature_2m,relative_humidity_2m,surface_pressure,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1",
                city.latitude, city.longitude
            )
        } else {
            format!(
                "https://archive-api.open-meteo.com/v1/archive?latitude={}&longitude={}&start_date={}&end_date={}&daily=temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,weather_code&timezone=auto",
                city.latitude, city.longitude, date_key, date_key
            )
        };

        let agent = make_agent(15);
        let mut resp = agent.get(&url).header("User-Agent", "JiApp/2.0").call().ok()?;
        if resp.status() != 200 {
            return None;
        }
        let root: Value = resp.body_mut().read_json().ok()?;

        let mut temp_c = None;
        let mut humidity = None;
        let mut pressure = None;
        let mut temp_delta = None;
        let mut weather_code = None;

        if *mode == ContextSourceMode::Live {
            if let Some(cur) = root.get("current") {
                temp_c = cur.get("temperature_2m").and_then(|v| v.as_f64());
                humidity = cur.get("relative_humidity_2m").and_then(|v| v.as_f64());
                pressure = cur.get("surface_pressure").and_then(|v| v.as_f64());
                weather_code = cur
                    .get("weather_code")
                    .and_then(|v| v.as_i64())
                    .map(|n| n.to_string());
            }
        }

        if let Some(daily) = root.get("daily") {
            let hi = daily
                .get("temperature_2m_max")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .and_then(|v| v.as_f64());
            let lo = daily
                .get("temperature_2m_min")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .and_then(|v| v.as_f64());
            if let (Some(h), Some(l)) = (hi, lo) {
                temp_delta = Some(((h - l) * 10.0).round() / 10.0);
                if temp_c.is_none() {
                    temp_c = Some((((h + l) / 2.0) * 10.0).round() / 10.0);
                }
            }
            if humidity.is_none() {
                humidity = daily
                    .get("relative_humidity_2m_mean")
                    .and_then(|v| v.as_array())
                    .and_then(|a| a.first())
                    .and_then(|v| v.as_f64());
            }
            if weather_code.is_none() {
                weather_code = daily
                    .get("weather_code")
                    .and_then(|v| v.as_array())
                    .and_then(|a| a.first())
                    .and_then(|v| v.as_i64())
                    .map(|n| n.to_string());
            }
        }

        Some(ContextSnapshot {
            id: generate_uuidv7(Some(now)),
            entry_id: entry_id.to_string(),
            provider_key: "open_meteo_weather".to_string(),
            source_mode: mode.clone(),
            captured_at: now,
            latitude: Some(city.latitude),
            longitude: Some(city.longitude),
            location_label: Some(city.label.clone()),
            temperature_c: temp_c,
            humidity_pct: humidity,
            pressure_hpa: pressure,
            temp_delta_24h_c: temp_delta,
            aqi: None,
            pm25: None,
            weather_code,
            raw_payload_json: None,
            updated_at: now,
            deleted_at: None,
            device_id: device_id.to_string(),
            sync_version: 1,
        })
    }

    fn fetch_aqi(
        entry_id: &str,
        occurred_at: EpochMs,
        mode: &ContextSourceMode,
        city: &PresetCity,
        device_id: &str,
        now: EpochMs,
    ) -> Option<ContextSnapshot> {
        let date_key = format_local_date_key(occurred_at);
        let url = if *mode == ContextSourceMode::Live {
            format!(
                "https://air-quality-api.open-meteo.com/v1/air-quality?latitude={}&longitude={}&current=pm2_5,us_aqi&timezone=auto",
                city.latitude, city.longitude
            )
        } else {
            format!(
                "https://air-quality-api.open-meteo.com/v1/air-quality?latitude={}&longitude={}&start_date={}&end_date={}&hourly=pm2_5,us_aqi&timezone=auto",
                city.latitude, city.longitude, date_key, date_key
            )
        };

        let agent = make_agent(15);
        let mut resp = agent.get(&url).header("User-Agent", "JiApp/2.0").call().ok()?;
        if resp.status() != 200 {
            return None;
        }
        let root: Value = resp.body_mut().read_json().ok()?;

        let mut pm25 = None;
        let mut aqi = None;

        if *mode == ContextSourceMode::Live {
            if let Some(cur) = root.get("current") {
                pm25 = cur.get("pm2_5").and_then(|v| v.as_f64());
                aqi = cur
                    .get("us_aqi")
                    .and_then(|v| v.as_f64())
                    .map(|n| n.round() as i32);
            }
        } else if let Some(hourly) = root.get("hourly") {
            let pms: Vec<f64> = hourly
                .get("pm2_5")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_f64()).collect())
                .unwrap_or_default();
            if !pms.is_empty() {
                pm25 = Some(((pms.iter().sum::<f64>() / pms.len() as f64) * 10.0).round() / 10.0);
            }
            let aqis: Vec<f64> = hourly
                .get("us_aqi")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_f64()).collect())
                .unwrap_or_default();
            if !aqis.is_empty() {
                aqi = Some((aqis.iter().sum::<f64>() / aqis.len() as f64).round() as i32);
            }
        }

        if pm25.is_none() && aqi.is_none() {
            return None;
        }

        Some(ContextSnapshot {
            id: generate_uuidv7(Some(now)),
            entry_id: entry_id.to_string(),
            provider_key: "open_meteo_aqi".to_string(),
            source_mode: mode.clone(),
            captured_at: now,
            latitude: Some(city.latitude),
            longitude: Some(city.longitude),
            location_label: Some(city.label.clone()),
            temperature_c: None,
            humidity_pct: None,
            pressure_hpa: None,
            temp_delta_24h_c: None,
            aqi,
            pm25,
            weather_code: None,
            raw_payload_json: None,
            updated_at: now,
            deleted_at: None,
            device_id: device_id.to_string(),
            sync_version: 1,
        })
    }

    pub fn search_cities(query: &str, cfg: &GeocodingConfig) -> Vec<PresetCity> {
        let q = query.trim();
        if q.is_empty() {
            return PresetCity::all();
        }
        let q_lower = q.to_lowercase();
        let local_hits: Vec<PresetCity> = PresetCity::all()
            .into_iter()
            .filter(|c| c.label.to_lowercase().contains(&q_lower) || c.key.contains(&q_lower))
            .collect();

        let encoded = urlencoding::encode(q);
        let url = match cfg.provider {
            GeocodingProvider::Custom => {
                let tpl = cfg.custom_url.trim();
                if tpl.is_empty() {
                    format!(
                        "https://nominatim.openstreetmap.org/search?q={encoded}&format=json&addressdetails=1&accept-language=zh-CN&dedupe=1&limit=8"
                    )
                } else if tpl.contains("{query}") {
                    tpl.replace("{query}", &encoded)
                } else {
                    let sep = if tpl.contains('?') { '&' } else { '?' };
                    format!("{tpl}{sep}q={encoded}")
                }
            }
            GeocodingProvider::OpenMeteo => format!(
                "https://geocoding-api.open-meteo.com/v1/search?name={encoded}&count=8&language=zh&format=json"
            ),
            GeocodingProvider::Nominatim => format!(
                "https://nominatim.openstreetmap.org/search?q={encoded}&format=json&addressdetails=1&accept-language=zh-CN&dedupe=1&limit=8"
            ),
        };

        let agent = make_agent(12);
        let Ok(mut resp) = agent.get(&url).header("User-Agent", "JiApp/2.0").call() else {
            return local_hits;
        };
        if resp.status() != 200 {
            return local_hits;
        }
        let Ok(json_val) = resp.body_mut().read_json::<Value>() else {
            return local_hits;
        };

        if let Some(arr) = json_val.as_array() {
            let admin: Vec<&Value> = arr
                .iter()
                .filter(|item| {
                    let cls = item.get("class").and_then(|v| v.as_str()).unwrap_or("");
                    cls == "boundary" || cls == "place"
                })
                .collect();
            let pool: Vec<&Value> = if admin.is_empty() {
                arr.iter().collect()
            } else {
                admin
            };
            let mut seen = HashSet::new();
            let mut out = Vec::new();
            for item in pool {
                let Some(lat) = item
                    .get("lat")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<f64>().ok())
                else {
                    continue;
                };
                let Some(lon) = item
                    .get("lon")
                    .and_then(|v| v.as_str())
                    .and_then(|s| s.parse::<f64>().ok())
                else {
                    continue;
                };
                let display = item.get("display_name").and_then(|v| v.as_str()).unwrap_or("");
                let raw_name = item
                    .get("name")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| display.split(',').next().unwrap_or(""))
                    .trim();
                if raw_name.is_empty() {
                    continue;
                }
                let label = raw_name.split('/').next().unwrap_or(raw_name).trim().to_string();
                let parts: Vec<&str> = display
                    .split(',')
                    .map(|p| p.trim())
                    .filter(|p| {
                        !p.is_empty()
                            && *p != raw_name
                            && *p != label
                            && !(p.len() >= 4 && p.len() <= 6 && p.chars().all(|c| c.is_ascii_digit()))
                    })
                    .take(3)
                    .collect();
                let region = if parts.is_empty() {
                    None
                } else {
                    Some(parts.join(" · "))
                };
                let dedupe = format!("{label}|{}", region.as_deref().unwrap_or(""));
                if !seen.insert(dedupe) {
                    continue;
                }
                out.push(PresetCity {
                    key: PresetCity::custom_key(lat, lon),
                    label,
                    latitude: (lat * 10000.0).round() / 10000.0,
                    longitude: (lon * 10000.0).round() / 10000.0,
                    region,
                });
            }
            return if out.is_empty() { local_hits } else { out };
        }

        if let Some(results) = json_val.get("results").and_then(|v| v.as_array()) {
            let mut out = Vec::new();
            for item in results {
                let (Some(name), Some(lat), Some(lon)) = (
                    item.get("name").and_then(|v| v.as_str()),
                    item.get("latitude").and_then(|v| v.as_f64()),
                    item.get("longitude").and_then(|v| v.as_f64()),
                ) else {
                    continue;
                };
                let mut parts = Vec::new();
                for field in ["admin2", "admin1", "country"] {
                    if let Some(p) = item.get(field).and_then(|v| v.as_str()) {
                        if !p.is_empty() && p != name && !parts.contains(&p) {
                            parts.push(p);
                        }
                    }
                }
                let region = if parts.is_empty() {
                    None
                } else {
                    Some(parts.join(" · "))
                };
                out.push(PresetCity {
                    key: PresetCity::custom_key(lat, lon),
                    label: name.to_string(),
                    latitude: (lat * 10000.0).round() / 10000.0,
                    longitude: (lon * 10000.0).round() / 10000.0,
                    region,
                });
            }
            return if out.is_empty() { local_hits } else { out };
        }

        local_hits
    }

    pub fn sync_weather_baseline(
        store: &SqliteStore,
        city: &PresetCity,
        days_back: i64,
    ) -> Result<usize, RemoteError> {
        let now = now_ms();
        let end_ms = now - 86_400_000;
        let start_ms = end_ms - days_back.max(14) * 86_400_000;
        let start_date = format_local_date_key(start_ms);
        let end_date = format_local_date_key(end_ms);

        let url = format!(
            "https://archive-api.open-meteo.com/v1/archive?latitude={}&longitude={}&start_date={}&end_date={}&daily=temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean&timezone=auto",
            city.latitude, city.longitude, start_date, end_date
        );
        let agent = make_agent(25);
        let mut resp = agent
            .get(&url)
            .header("User-Agent", "JiApp/2.0")
            .call()
            .map_err(|_| RemoteError::Message("网络连接失败，请稍后重试".into()))?;
        if resp.status() != 200 {
            return Err(RemoteError::Message(format!(
                "历史天气接口返回异常（{}）",
                resp.status()
            )));
        }
        let root: Value = resp
            .body_mut()
            .read_json()
            .map_err(|_| RemoteError::Message("历史天气返回解析失败".into()))?;
        let Some(daily) = root.get("daily") else {
            return Ok(0);
        };
        let Some(dates) = daily.get("time").and_then(|v| v.as_array()) else {
            return Ok(0);
        };
        let max_arr = daily.get("temperature_2m_max").and_then(|v| v.as_array());
        let min_arr = daily.get("temperature_2m_min").and_then(|v| v.as_array());
        let hum_arr = daily
            .get("relative_humidity_2m_mean")
            .and_then(|v| v.as_array());
        let dev_id = store
            .get_device_id()
            .map_err(|e| RemoteError::Message(e.to_string()))?;

        let mut rows = Vec::new();
        for (i, d) in dates.iter().enumerate() {
            let Some(date_key) = d.as_str() else { continue };
            let hi = max_arr.and_then(|a| a.get(i)).and_then(|v| v.as_f64());
            let lo = min_arr.and_then(|a| a.get(i)).and_then(|v| v.as_f64());
            let hum = hum_arr.and_then(|a| a.get(i)).and_then(|v| v.as_f64());
            let delta = match (hi, lo) {
                (Some(h), Some(l)) => Some(((h - l) * 10.0).round() / 10.0),
                _ => None,
            };
            rows.push(DailyWeatherBaseline {
                id: generate_uuidv7(Some(now + i as i64)),
                city_key: city.key.clone(),
                date_key: date_key.to_string(),
                temp_min_c: lo,
                temp_max_c: hi,
                temp_delta_c: delta,
                humidity_mean_pct: hum,
                pm25_mean: None,
                updated_at: now,
                deleted_at: None,
                device_id: dev_id.clone(),
                sync_version: 1,
            });
        }
        store
            .upsert_weather_baselines(&rows)
            .map_err(|e| RemoteError::Message(e.to_string()))?;
        store
            .list_weather_baselines(&city.key)
            .map(|v| v.len())
            .map_err(|e| RemoteError::Message(e.to_string()))
    }
}

pub struct AiAnalysisClient;

impl AiAnalysisClient {
    fn resolve_endpoint_and_token(cfg: &AiClientConfig) -> Result<(String, String, String), RemoteError> {
        let base = cfg.base_url.trim().trim_end_matches('/');
        let model = cfg.model.trim();
        let key = cfg.api_key.trim();
        if base.is_empty() {
            return Err(RemoteError::Message("请先填写模型接口地址".into()));
        }
        if model.is_empty() {
            return Err(RemoteError::Message("请先填写模型名称".into()));
        }
        if key.is_empty() && !is_local_endpoint(base) {
            return Err(RemoteError::Message("请先在设置中填写 API 密钥".into()));
        }
        let endpoint = if base.ends_with("/chat/completions") {
            base.to_string()
        } else {
            format!("{base}/chat/completions")
        };
        let token = if key.is_empty() {
            "local-ollama".to_string()
        } else {
            key.to_string()
        };
        Ok((endpoint, model.to_string(), token))
    }

    pub fn test_connection(cfg: &AiClientConfig) -> Result<(), RemoteError> {
        let (endpoint, model, token) = Self::resolve_endpoint_and_token(cfg)?;
        let timeout_sec = cfg.normalized_timeout_sec();
        let body = json!({
            "model": model,
            "max_tokens": 4,
            "temperature": 0,
            "messages": [{"role": "user", "content": "ok"}]
        });
        let payload = Self::post_json(&endpoint, &token, timeout_sec, &body)?;
        let msg = payload
            .get("choices")
            .and_then(|c| c.as_array())
            .and_then(|a| a.first())
            .and_then(|f| f.get("message"));
        let ok = msg.is_some_and(|m| {
            m.get("content").and_then(|v| v.as_str()).is_some()
                || m.get("reasoning_content").and_then(|v| v.as_str()).is_some()
        });
        if !ok {
            return Err(RemoteError::Message("连接已到达，但响应格式不兼容 OpenAI 协议".into()));
        }
        Ok(())
    }

    pub fn generate_insight(cfg: &AiClientConfig, digest_json: &str) -> Result<String, RemoteError> {
        let (endpoint, model, token) = Self::resolve_endpoint_and_token(cfg)?;
        let timeout_sec = cfg.normalized_timeout_sec();
        let system_prompt = cfg.resolved_system_prompt();
        let user_prompt = format!(
            "以下是本周期的脱敏统计摘要与备注样本 JSON，请据此生成规律总结：\n\n{digest_json}"
        );
        let body = json!({
            "model": model,
            "temperature": 0.3,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt}
            ]
        });
        let payload = Self::post_json(&endpoint, &token, timeout_sec, &body)?;
        let content = payload
            .get("choices")
            .and_then(|c| c.as_array())
            .and_then(|a| a.first())
            .and_then(|f| f.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        content.ok_or_else(|| RemoteError::Message("模型未返回有效文本内容".into()))
    }

    fn post_json(
        endpoint: &str,
        token: &str,
        timeout_sec: u64,
        body: &Value,
    ) -> Result<Value, RemoteError> {
        let agent = make_agent(timeout_sec);
        let mut resp = agent
            .post(endpoint)
            .header("Content-Type", "application/json")
            .header("Authorization", &format!("Bearer {token}"))
            .send_json(body)
            .map_err(|err| {
                let msg = err.to_string().to_lowercase();
                if msg.contains("timeout") || msg.contains("timed out") {
                    RemoteError::Message(format!(
                        "请求超时（超过 {timeout_sec} 秒），可在 AI 设置中调大超时时长"
                    ))
                } else {
                    RemoteError::Message("网络连接失败，请检查接口地址或网络状态".into())
                }
            })?;

        let status = resp.status().as_u16();
        if status == 401 || status == 403 {
            return Err(RemoteError::Message("API 密钥无效或无权限，请检查设置".into()));
        }
        if status == 429 {
            return Err(RemoteError::Message("接口请求过于频繁或额度不足，请稍后再试".into()));
        }
        let payload: Value = resp
            .body_mut()
            .read_json()
            .map_err(|_| RemoteError::Message(format!("接口返回了无法解析的内容（状态码 {status}）")))?;
        if !(200..300).contains(&status) {
            let detail = payload
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .map(|m| format!("：{m}"))
                .unwrap_or_default();
            return Err(RemoteError::Message(format!("接口请求失败（{status}）{detail}")));
        }
        Ok(payload)
    }
}

#[derive(Debug, Clone)]
pub struct SyncRunSummary {
    pub had_remote_data: bool,
    pub merged: MergeResult,
    pub retries: usize,
    pub synced_at: EpochMs,
}

pub struct WebDavSyncClient;

impl WebDavSyncClient {
    fn auth_header(cfg: &WebDavConfig) -> Option<String> {
        if cfg.username.is_empty() && cfg.password.is_empty() {
            return None;
        }
        let raw = format!("{}:{}", cfg.username, cfg.password);
        Some(format!("Basic {}", BASE64.encode(raw.as_bytes())))
    }

    pub fn test_connection(cfg: &WebDavConfig) -> Result<(), RemoteError> {
        let url = cfg.endpoint_url.trim();
        if !url.starts_with("http") {
            return Err(RemoteError::Message("请先填写有效的 WebDAV 同步地址".into()));
        }
        let agent = make_agent(15);
        let mut req = agent.head(url);
        if let Some(auth) = Self::auth_header(cfg) {
            req = req.header("Authorization", &auth);
        }
        let resp = req
            .call()
            .map_err(|_| RemoteError::Message("无法连接到同步地址，请检查网络".into()))?;
        let code = resp.status().as_u16();
        if code == 401 || code == 403 {
            return Err(RemoteError::Message("账号或应用密码不正确".into()));
        }
        if (200..300).contains(&code) || code == 404 || code == 405 {
            Ok(())
        } else {
            Err(RemoteError::Message(format!("连接失败（状态码 {code}）")))
        }
    }

    pub fn sync(store: &SqliteStore, cfg: &WebDavConfig) -> Result<SyncRunSummary, RemoteError> {
        let url = cfg.endpoint_url.trim();
        if !url.starts_with("http") {
            return Err(RemoteError::Message("请先填写有效的 WebDAV 同步地址".into()));
        }
        let agent = make_agent(30);
        let auth = Self::auth_header(cfg);
        let now = now_ms();
        let mut retries = 0usize;

        loop {
            let mut get_req = agent.get(url);
            if let Some(ref a) = auth {
                get_req = get_req.header("Authorization", a);
            }
            let mut get_resp = get_req
                .call()
                .map_err(|_| RemoteError::Message("拉取远端数据失败，请检查网络".into()))?;
            let status = get_resp.status().as_u16();
            if status == 401 || status == 403 {
                return Err(RemoteError::Message("账号或应用密码不正确".into()));
            }
            let etag = get_resp
                .headers()
                .get("ETag")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string());
            let bytes = get_resp
                .body_mut()
                .read_to_vec()
                .map_err(|_| RemoteError::Message("读取远端响应失败".into()))?;

            let mut remote_env: Option<SyncEnvelope> = None;
            if status == 200 && !bytes.is_empty() {
                if is_encrypted_payload(&bytes) {
                    let pkg: EncryptedSyncPackage = serde_json::from_slice(&bytes)
                        .map_err(|_| RemoteError::Message("远端加密数据包解析失败".into()))?;
                    remote_env = Some(
                        decrypt_envelope(&pkg, &cfg.passphrase)
                            .map_err(|e| RemoteError::Message(e.to_string()))?,
                    );
                } else {
                    remote_env = Some(
                        serde_json::from_slice(&bytes)
                            .map_err(|_| RemoteError::Message("远端数据包格式有误".into()))?,
                    );
                }
            } else if status != 404 && !(200..300).contains(&status) {
                return Err(RemoteError::Message(format!("拉取远端数据失败（状态码 {status}）")));
            }

            let merged = match remote_env {
                Some(ref env) => store
                    .merge_sync_envelope(env)
                    .map_err(|e| RemoteError::Message(e.to_string()))?,
                None => MergeResult::default(),
            };

            let outgoing = store
                .export_sync_envelope(Some(now))
                .map_err(|e| RemoteError::Message(e.to_string()))?;

            let pass = cfg.passphrase.trim();
            let payload_bytes = if !pass.is_empty() {
                let encrypted = encrypt_envelope(&outgoing, pass, None, None, None)
                    .map_err(|e| RemoteError::Message(e.to_string()))?;
                serde_json::to_vec(&encrypted)
                    .map_err(|e| RemoteError::Message(e.to_string()))?
            } else {
                serde_json::to_vec(&outgoing)
                    .map_err(|e| RemoteError::Message(e.to_string()))?
            };

            let mut put_req = agent
                .put(url)
                .header("Content-Type", "application/json; charset=utf-8");
            if let Some(ref a) = auth {
                put_req = put_req.header("Authorization", a);
            }
            if let Some(ref tag) = etag {
                put_req = put_req.header("If-Match", tag);
            }
            let put_resp = put_req
                .send(payload_bytes.as_slice())
                .map_err(|_| RemoteError::Message("上传同步数据失败，请检查网络".into()))?;
            let put_code = put_resp.status().as_u16();
            if put_code == 412 && retries < 2 {
                retries += 1;
                continue;
            }
            if !(200..300).contains(&put_code) {
                return Err(RemoteError::Message(format!(
                    "上传同步数据失败（状态码 {put_code}）"
                )));
            }

            let _ = store.set_meta("last_sync_at", &now.to_string(), Some(now));
            return Ok(SyncRunSummary {
                had_remote_data: remote_env.is_some(),
                merged,
                retries,
                synced_at: now,
            });
        }
    }
}
