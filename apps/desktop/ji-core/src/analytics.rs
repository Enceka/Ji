use crate::models::{
    ContextSnapshot, DailyWeatherBaseline, EntryWithContext, EpochMs, EventTopic, ReportPeriodType,
    format_local_date_key, format_local_time_hm, now_ms, parse_local_date_key,
};
use chrono::{Datelike, Duration, Local, NaiveDate, TimeZone, Timelike};
use serde_json::json;
use std::collections::{HashMap, HashSet};

pub const MIN_SAMPLE_FOR_INSIGHTS: usize = 15;
pub const MIN_BASELINE_DAYS_FOR_LIFT: usize = 14;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct MergedWeatherView {
    pub location_label: Option<String>,
    pub weather_code: Option<String>,
    pub weather_text: Option<String>,
    pub temperature_c: Option<f64>,
    pub humidity_pct: Option<f64>,
    pub pressure_hpa: Option<f64>,
    pub temp_delta_24h_c: Option<f64>,
    pub aqi: Option<i32>,
    pub pm25: Option<f64>,
    pub apparent_temp_c: Option<f64>,
    pub dew_point_c: Option<f64>,
    pub pressure_delta_24h_hpa: Option<f64>,
    pub wind_speed_kmh: Option<f64>,
    pub precipitation_mm: Option<f64>,
    pub pm10: Option<f64>,
    pub dust: Option<f64>,
    pub ozone: Option<f64>,
    pub no2: Option<f64>,
    pub uv_index: Option<f64>,
    pub allergy_level: Option<i32>,
    pub allergy_category: Option<String>,
    pub flu_level: Option<i32>,
    pub flu_category: Option<String>,
    pub sleep_hours: Option<f64>,
    pub steps: Option<i32>,
    pub resting_hr: Option<i32>,
}

impl MergedWeatherView {
    pub fn merge(contexts: &[ContextSnapshot]) -> Option<Self> {
        if contexts.is_empty() {
            return None;
        }
        let mut ordered: Vec<&ContextSnapshot> = contexts.iter().collect();
        ordered.sort_by_key(|c| match c.provider_key.as_str() {
            "qweather_live" => 0,
            "device_health" => 2,
            _ => 1,
        });

        let mut out = Self::default();
        for ctx in ordered {
            if out.location_label.is_none() {
                out.location_label = ctx.location_label.clone();
            }
            if out.weather_code.is_none() {
                out.weather_code = ctx.weather_code.clone();
            }
            if out.temperature_c.is_none() {
                out.temperature_c = ctx.temperature_c;
            }
            if out.humidity_pct.is_none() {
                out.humidity_pct = ctx.humidity_pct;
            }
            if out.pressure_hpa.is_none() {
                out.pressure_hpa = ctx.pressure_hpa;
            }
            if out.temp_delta_24h_c.is_none() {
                out.temp_delta_24h_c = ctx.temp_delta_24h_c;
            }
            if out.aqi.is_none() {
                out.aqi = ctx.aqi;
            }
            if out.pm25.is_none() {
                out.pm25 = ctx.pm25;
            }
            if let Some(raw) = ctx.raw_payload_json.as_deref() {
                if let Ok(obj) = serde_json::from_str::<serde_json::Value>(raw) {
                    let num = |k: &str| obj.get(k).and_then(|v| v.as_f64());
                    let str_v = |k: &str| {
                        obj.get(k)
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim())
                            .filter(|s| !s.is_empty())
                            .map(|s| s.to_string())
                    };
                    if out.weather_text.is_none() { out.weather_text = str_v("weatherText"); }
                    if out.apparent_temp_c.is_none() { out.apparent_temp_c = num("apparentTempC"); }
                    if out.dew_point_c.is_none() { out.dew_point_c = num("dewPointC"); }
                    if out.pressure_delta_24h_hpa.is_none() { out.pressure_delta_24h_hpa = num("pressureDelta24hHpa"); }
                    if out.wind_speed_kmh.is_none() { out.wind_speed_kmh = num("windSpeedKmh"); }
                    if out.precipitation_mm.is_none() { out.precipitation_mm = num("precipitationMm"); }
                    if out.pm10.is_none() { out.pm10 = num("pm10"); }
                    if out.dust.is_none() { out.dust = num("dust"); }
                    if out.ozone.is_none() { out.ozone = num("ozone"); }
                    if out.no2.is_none() { out.no2 = num("no2"); }
                    if out.uv_index.is_none() { out.uv_index = num("uvIndex"); }
                    if out.allergy_level.is_none() {
                        out.allergy_level = num("allergyLevel").map(|v| v.round() as i32);
                    }
                    if out.allergy_category.is_none() { out.allergy_category = str_v("allergyCategory"); }
                    if out.flu_level.is_none() {
                        out.flu_level = num("fluLevel").map(|v| v.round() as i32);
                    }
                    if out.flu_category.is_none() { out.flu_category = str_v("fluCategory"); }
                    if out.sleep_hours.is_none() { out.sleep_hours = num("sleepHours"); }
                    if out.steps.is_none() {
                        out.steps = num("steps").map(|v| v.round() as i32);
                    }
                    if out.resting_hr.is_none() {
                        out.resting_hr = num("restingHr").map(|v| v.round() as i32);
                    }
                }
            }
        }
        if out.weather_text.is_none() {
            if let Some(code) = out.weather_code.as_deref() {
                out.weather_text = describe_weather_code(code).map(|s| s.to_string());
            }
        }
        Some(out)
    }
}

pub fn describe_weather_code(code: &str) -> Option<&'static str> {
    let n: i32 = code.parse().ok()?;
    Some(match n {
        0 => "晴",
        1 | 2 => "少云",
        3 => "阴",
        45 | 48 => "雾",
        51 | 53 | 55 | 56 | 57 => "毛毛雨",
        61 | 63 | 65 | 66 | 67 | 80 | 81 | 82 => "雨",
        71 | 73 | 75 | 77 | 85 | 86 => "雪",
        95 | 96 | 99 => "雷阵雨",
        _ => "多云",
    })
}

#[derive(Debug, Clone, PartialEq)]
pub struct MonthSummary {
    pub year: i32,
    pub month: u32,
    pub days_in_month: u32,
    pub first_weekday_sun0: u32,
    pub total_count: usize,
    pub prev_month_count: usize,
    pub delta_from_prev: i32,
    pub avg_severity: Option<f64>,
    pub longest_clear_streak_days: usize,
    pub daily_max_severity: HashMap<u32, i32>,
    pub daily_counts: HashMap<u32, usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PeriodBucket {
    pub label: String,
    pub count: usize,
    pub share: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct QuarterMonthStat {
    pub month: u32,
    pub label: String,
    pub count: usize,
    pub avg_severity: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct QuarterSummary {
    pub year: i32,
    pub quarter: u32,
    pub total_count: usize,
    pub prev_quarter_count: usize,
    pub delta_pct: Option<i32>,
    pub avg_severity: Option<f64>,
    pub avg_humidity_pct: Option<f64>,
    pub months: Vec<QuarterMonthStat>,
    pub time_of_day_buckets: Vec<PeriodBucket>,
    pub peak_time_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct YearHeatmapCell {
    pub date_key: String,
    pub label: String,
    pub max_severity: i32,
    pub count: usize,
    pub humidity_pct: Option<f64>,
    pub temperature_c: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct YearSummary {
    pub year: i32,
    pub total_count: usize,
    pub active_days_count: usize,
    pub avg_severity: Option<f64>,
    pub longest_clear_streak_days: usize,
    pub peak_month: Option<(u32, usize)>,
    pub monthly_counts: Vec<QuarterMonthStat>,
    pub heatmap_days: Vec<YearHeatmapCell>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct EnvironmentFactorStat {
    pub key: String,
    pub label: String,
    pub matched_count: usize,
    pub eligible_count: usize,
    pub share: f64,
    pub avg_severity: Option<f64>,
    pub highlight: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RiskLiftStat {
    pub key: String,
    pub label: String,
    pub exposed_days: usize,
    pub exposed_event_days: usize,
    pub exposed_rate: f64,
    pub control_days: usize,
    pub control_event_days: usize,
    pub control_rate: f64,
    pub relative_risk: Option<f64>,
    pub highlight: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct TagFrequencyStat {
    pub tag: String,
    pub count: usize,
    pub share: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LocalCorrelationReport {
    pub sample_count: usize,
    pub weather_covered_count: usize,
    pub baseline_days_count: usize,
    pub is_sufficient_sample: bool,
    pub factors: Vec<EnvironmentFactorStat>,
    pub risk_lifts: Vec<RiskLiftStat>,
    pub top_tags: Vec<TagFrequencyStat>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CrossTopicLink {
    pub source_topic_id: String,
    pub source_topic_name: String,
    pub target_topic_id: String,
    pub target_topic_name: String,
    pub lag_days: i32,
    pub lag_label: String,
    pub exposed_days: usize,
    pub co_occurrence_days: usize,
    pub exposed_rate: f64,
    pub control_rate: f64,
    pub relative_risk: Option<f64>,
    pub highlight: bool,
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn average(vals: &[f64]) -> Option<f64> {
    if vals.is_empty() {
        return None;
    }
    Some(round1(vals.iter().sum::<f64>() / vals.len() as f64))
}

fn days_in_month(year: i32, month: u32) -> u32 {
    let next = if month == 12 {
        NaiveDate::from_ymd_opt(year + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(year, month + 1, 1)
    };
    let start = NaiveDate::from_ymd_opt(year, month, 1).unwrap();
    (next.unwrap() - start).num_days() as u32
}

fn compute_longest_clear_streak(
    recorded_keys: &HashSet<String>,
    start: NaiveDate,
    end: NaiveDate,
) -> usize {
    let mut cursor = start;
    let mut max_streak = 0usize;
    let mut current = 0usize;
    while cursor <= end {
        let key = cursor.format("%Y-%m-%d").to_string();
        if recorded_keys.contains(&key) {
            current = 0;
        } else {
            current += 1;
            if current > max_streak {
                max_streak = current;
            }
        }
        cursor += Duration::days(1);
    }
    max_streak
}

pub fn build_month_summary(
    entries: &[EntryWithContext],
    year: i32,
    month: u32,
    now: Option<EpochMs>,
) -> MonthSummary {
    let dim = days_in_month(year, month);
    let month_start = NaiveDate::from_ymd_opt(year, month, 1).unwrap();
    let month_end = NaiveDate::from_ymd_opt(year, month, dim).unwrap();
    let first_weekday_sun0 = month_start.weekday().num_days_from_sunday();

    let (prev_y, prev_m) = if month == 1 {
        (year - 1, 12)
    } else {
        (year, month - 1)
    };

    let mut current_list = Vec::new();
    let mut prev_count = 0usize;
    let mut daily_max: HashMap<u32, i32> = HashMap::new();
    let mut daily_counts: HashMap<u32, usize> = HashMap::new();
    let mut recorded_keys: HashSet<String> = HashSet::new();

    for item in entries {
        if let Some(dt) = Local.timestamp_millis_opt(item.entry.occurred_at).single() {
            let d = dt.date_naive();
            if d.year() == year && d.month() == month {
                current_list.push(item);
                let day = d.day();
                *daily_counts.entry(day).or_insert(0) += 1;
                let max_e = daily_max.entry(day).or_insert(0);
                if item.entry.severity > *max_e {
                    *max_e = item.entry.severity;
                }
                recorded_keys.insert(d.format("%Y-%m-%d").to_string());
            } else if d.year() == prev_y && d.month() == prev_m {
                prev_count += 1;
            }
        }
    }

    let now_dt = Local
        .timestamp_millis_opt(now.unwrap_or_else(now_ms))
        .single()
        .unwrap_or_else(Local::now);
    let streak_end = if now_dt.year() == year && now_dt.month() == month {
        now_dt.date_naive()
    } else {
        month_end
    };

    let severities: Vec<f64> = current_list.iter().map(|e| e.entry.severity as f64).collect();

    MonthSummary {
        year,
        month,
        days_in_month: dim,
        first_weekday_sun0,
        total_count: current_list.len(),
        prev_month_count: prev_count,
        delta_from_prev: current_list.len() as i32 - prev_count as i32,
        avg_severity: average(&severities),
        longest_clear_streak_days: compute_longest_clear_streak(&recorded_keys, month_start, streak_end),
        daily_max_severity: daily_max,
        daily_counts,
    }
}

pub fn build_quarter_summary(
    entries: &[EntryWithContext],
    year: i32,
    quarter: u32,
) -> QuarterSummary {
    let q = quarter.clamp(1, 4);
    let start_month = (q - 1) * 3 + 1;
    let end_month = start_month + 2;
    let (prev_y, prev_q) = if q == 1 { (year - 1, 4) } else { (year, q - 1) };
    let prev_start_m = (prev_q - 1) * 3 + 1;
    let prev_end_m = prev_start_m + 2;

    let mut q_entries = Vec::new();
    let mut prev_count = 0usize;
    let mut by_month: [Vec<&EntryWithContext>; 3] = [Vec::new(), Vec::new(), Vec::new()];

    for item in entries {
        if let Some(dt) = Local.timestamp_millis_opt(item.entry.occurred_at).single() {
            let y = dt.year();
            let m = dt.month();
            if y == year && m >= start_month && m <= end_month {
                q_entries.push(item);
                by_month[(m - start_month) as usize].push(item);
            } else if y == prev_y && m >= prev_start_m && m <= prev_end_m {
                prev_count += 1;
            }
        }
    }

    let months: Vec<QuarterMonthStat> = (0..3)
        .map(|i| {
            let m = start_month + i as u32;
            let sevs: Vec<f64> = by_month[i].iter().map(|e| e.entry.severity as f64).collect();
            QuarterMonthStat {
                month: m,
                label: format!("{m} 月"),
                count: by_month[i].len(),
                avg_severity: average(&sevs),
            }
        })
        .collect();

    let bucket_defs: [(&str, fn(u32) -> bool); 4] = [
        ("晨起 06-10", |h| (6..10).contains(&h)),
        ("午间 10-16", |h| (10..16).contains(&h)),
        ("傍晚 16-22", |h| (16..22).contains(&h)),
        ("深夜 22-06", |h| !(6..22).contains(&h)),
    ];

    let total = q_entries.len();
    let buckets: Vec<PeriodBucket> = bucket_defs
        .iter()
        .map(|(label, pred)| {
            let count = q_entries
                .iter()
                .filter(|item| {
                    Local
                        .timestamp_millis_opt(item.entry.occurred_at)
                        .single()
                        .map(|dt| pred(dt.hour()))
                        .unwrap_or(false)
                })
                .count();
            PeriodBucket {
                label: (*label).to_string(),
                count,
                share: if total > 0 {
                    round2(count as f64 / total as f64)
                } else {
                    0.0
                },
            }
        })
        .collect();

    let peak_time_label = buckets
        .iter()
        .max_by_key(|b| b.count)
        .filter(|b| b.count > 0)
        .and_then(|b| b.label.split_whitespace().next().map(|s| s.to_string()));

    let severities: Vec<f64> = q_entries.iter().map(|e| e.entry.severity as f64).collect();
    let humidities: Vec<f64> = q_entries
        .iter()
        .filter_map(|e| MergedWeatherView::merge(&e.contexts).and_then(|w| w.humidity_pct))
        .collect();

    let delta_pct = if prev_count == 0 {
        None
    } else {
        Some((((total as f64 - prev_count as f64) / prev_count as f64) * 100.0).round() as i32)
    };

    QuarterSummary {
        year,
        quarter: q,
        total_count: total,
        prev_quarter_count: prev_count,
        delta_pct,
        avg_severity: average(&severities),
        avg_humidity_pct: average(&humidities),
        months,
        time_of_day_buckets: buckets,
        peak_time_label,
    }
}

pub fn build_year_summary(
    entries: &[EntryWithContext],
    year: i32,
    now: Option<EpochMs>,
) -> YearSummary {
    let mut by_date: HashMap<String, Vec<&EntryWithContext>> = HashMap::new();
    let mut by_month: Vec<Vec<&EntryWithContext>> = vec![Vec::new(); 12];
    let mut year_entries = Vec::new();

    for item in entries {
        if let Some(dt) = Local.timestamp_millis_opt(item.entry.occurred_at).single() {
            if dt.year() == year {
                year_entries.push(item);
                let key = dt.format("%Y-%m-%d").to_string();
                by_date.entry(key).or_default().push(item);
                let idx = (dt.month() - 1) as usize;
                if idx < 12 {
                    by_month[idx].push(item);
                }
            }
        }
    }

    let monthly_counts: Vec<QuarterMonthStat> = by_month
        .iter()
        .enumerate()
        .map(|(idx, list)| {
            let sevs: Vec<f64> = list.iter().map(|e| e.entry.severity as f64).collect();
            QuarterMonthStat {
                month: (idx + 1) as u32,
                label: format!("{} 月", idx + 1),
                count: list.len(),
                avg_severity: average(&sevs),
            }
        })
        .collect();

    let peak_month = monthly_counts
        .iter()
        .max_by_key(|m| m.count)
        .filter(|m| m.count > 0)
        .map(|m| (m.month, m.count));

    let y_start = NaiveDate::from_ymd_opt(year, 1, 1).unwrap();
    let y_end = NaiveDate::from_ymd_opt(year, 12, 31).unwrap();
    let mut heatmap_days = Vec::new();
    let mut cursor = y_start;
    while cursor <= y_end {
        let key = cursor.format("%Y-%m-%d").to_string();
        let list = by_date.get(&key);
        let max_sev = list
            .map(|l| l.iter().map(|e| e.entry.severity).max().unwrap_or(0))
            .unwrap_or(0);
        let count = list.map(|l| l.len()).unwrap_or(0);
        let w = list
            .and_then(|l| l.first())
            .and_then(|e| MergedWeatherView::merge(&e.contexts));
        heatmap_days.push(YearHeatmapCell {
            date_key: key,
            label: format!("{}月{}日", cursor.month(), cursor.day()),
            max_severity: max_sev,
            count,
            humidity_pct: w.as_ref().and_then(|x| x.humidity_pct),
            temperature_c: w.as_ref().and_then(|x| x.temperature_c),
        });
        cursor += Duration::days(1);
    }

    let now_dt = Local
        .timestamp_millis_opt(now.unwrap_or_else(now_ms))
        .single()
        .unwrap_or_else(Local::now);
    let streak_end = if now_dt.year() == year {
        now_dt.date_naive()
    } else {
        y_end
    };

    let recorded_keys: HashSet<String> = by_date.keys().cloned().collect();
    let severities: Vec<f64> = year_entries.iter().map(|e| e.entry.severity as f64).collect();

    YearSummary {
        year,
        total_count: year_entries.len(),
        active_days_count: by_date.len(),
        avg_severity: average(&severities),
        longest_clear_streak_days: compute_longest_clear_streak(&recorded_keys, y_start, streak_end),
        peak_month,
        monthly_counts,
        heatmap_days,
    }
}

pub fn compute_risk_lifts_from_date_keys(
    event_dates: &HashSet<String>,
    baselines: &[DailyWeatherBaseline],
) -> Vec<RiskLiftStat> {
    if baselines.len() < MIN_BASELINE_DAYS_FOR_LIFT || event_dates.is_empty() {
        return Vec::new();
    }

    type Pred = fn(&DailyWeatherBaseline) -> bool;
    let defs: [(&str, &str, Pred, Pred); 4] = [
        (
            "humidity_lt_35",
            "湿度 < 35%",
            |b| b.humidity_mean_pct.is_some(),
            |b| b.humidity_mean_pct.unwrap_or(100.0) < 35.0,
        ),
        (
            "temp_delta_gt_10",
            "日温差 > 10°C",
            |b| b.temp_delta_c.is_some(),
            |b| b.temp_delta_c.unwrap_or(0.0) > 10.0,
        ),
        (
            "pm25_gt_75",
            "PM2.5 > 75",
            |b| b.pm25_mean.is_some(),
            |b| b.pm25_mean.unwrap_or(0.0) > 75.0,
        ),
        (
            "temp_min_lt_5",
            "最低温 < 5°C",
            |b| b.temp_min_c.is_some(),
            |b| b.temp_min_c.unwrap_or(99.0) < 5.0,
        ),
    ];

    let mut lifts = Vec::new();
    for (key, label, has_metric, is_exposed) in defs {
        let eligible: Vec<&DailyWeatherBaseline> = baselines.iter().filter(|b| has_metric(b)).collect();
        if eligible.len() < MIN_BASELINE_DAYS_FOR_LIFT {
            continue;
        }
        let mut exposed_days = 0usize;
        let mut exposed_event_days = 0usize;
        let mut control_days = 0usize;
        let mut control_event_days = 0usize;

        for day in eligible {
            let happened = event_dates.contains(&day.date_key);
            if is_exposed(day) {
                exposed_days += 1;
                if happened {
                    exposed_event_days += 1;
                }
            } else {
                control_days += 1;
                if happened {
                    control_event_days += 1;
                }
            }
        }

        if exposed_days < 3 || control_days < 3 {
            continue;
        }

        let exposed_rate = exposed_event_days as f64 / exposed_days as f64;
        let control_rate = control_event_days as f64 / control_days as f64;
        let rr = if control_rate > 0.0 {
            Some(round2(exposed_rate / control_rate))
        } else {
            None
        };

        lifts.push(RiskLiftStat {
            key: key.to_string(),
            label: label.to_string(),
            exposed_days,
            exposed_event_days,
            exposed_rate: round2(exposed_rate),
            control_days,
            control_event_days,
            control_rate: round2(control_rate),
            relative_risk: rr,
            highlight: rr.unwrap_or(0.0) >= 1.5 && exposed_event_days >= 3,
        });
    }

    lifts.sort_by(|a, b| {
        b.relative_risk
            .unwrap_or(0.0)
            .partial_cmp(&a.relative_risk.unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    lifts
}

pub fn analyze_local_correlations(
    entries: &[EntryWithContext],
    baselines: &[DailyWeatherBaseline],
) -> LocalCorrelationReport {
    let enriched: Vec<(&EntryWithContext, Option<MergedWeatherView>)> = entries
        .iter()
        .map(|e| (e, MergedWeatherView::merge(&e.contexts)))
        .collect();

    let weather_covered = enriched
        .iter()
        .filter(|(_, w)| {
            w.as_ref().is_some_and(|c| {
                c.humidity_pct.is_some()
                    || c.temperature_c.is_some()
                    || c.temp_delta_24h_c.is_some()
                    || c.pm25.is_some()
            })
        })
        .count();

    let make_factor = |key: &str,
                       label: &str,
                       eligible_pred: fn(&MergedWeatherView) -> bool,
                       match_pred: fn(&MergedWeatherView) -> bool|
     -> EnvironmentFactorStat {
        let pool: Vec<&(&EntryWithContext, Option<MergedWeatherView>)> = enriched
            .iter()
            .filter(|(_, w)| w.as_ref().is_some_and(eligible_pred))
            .collect();
        let matched: Vec<&&(&EntryWithContext, Option<MergedWeatherView>)> = pool
            .iter()
            .filter(|(_, w)| w.as_ref().is_some_and(match_pred))
            .collect();
        let share = if pool.is_empty() {
            0.0
        } else {
            round2(matched.len() as f64 / pool.len() as f64)
        };
        let sevs: Vec<f64> = matched.iter().map(|(e, _)| e.entry.severity as f64).collect();
        EnvironmentFactorStat {
            key: key.to_string(),
            label: label.to_string(),
            matched_count: matched.len(),
            eligible_count: pool.len(),
            share,
            avg_severity: average(&sevs),
            highlight: share >= 0.45 && matched.len() >= 3,
        }
    };

    let mut factors = vec![
        make_factor(
            "humidity_lt_35",
            "湿度 < 35%",
            |w| w.humidity_pct.is_some(),
            |w| w.humidity_pct.unwrap_or(100.0) < 35.0,
        ),
        make_factor(
            "temp_delta_gt_10",
            "温差 > 10°C",
            |w| w.temp_delta_24h_c.is_some(),
            |w| w.temp_delta_24h_c.unwrap_or(0.0) > 10.0,
        ),
        make_factor(
            "pm25_gt_75",
            "PM2.5 > 75",
            |w| w.pm25.is_some(),
            |w| w.pm25.unwrap_or(0.0) > 75.0,
        ),
        make_factor(
            "temp_lt_5",
            "气温 < 5°C",
            |w| w.temperature_c.is_some(),
            |w| w.temperature_c.unwrap_or(99.0) < 5.0,
        ),
        make_factor(
            "humidity_gt_60",
            "湿度 > 60%",
            |w| w.humidity_pct.is_some(),
            |w| w.humidity_pct.unwrap_or(0.0) > 60.0,
        ),
    ];
    let pd_factor = make_factor(
        "pressure_drop_5",
        "气压骤降 > 5hPa",
        |w| w.pressure_delta_24h_hpa.is_some(),
        |w| w.pressure_delta_24h_hpa.unwrap_or(0.0) <= -5.0,
    );
    if pd_factor.eligible_count > 0 {
        factors.push(pd_factor);
    }
    let pm10_factor = make_factor(
        "pm10_gt_100",
        "PM10 > 100",
        |w| w.pm10.is_some(),
        |w| w.pm10.unwrap_or(0.0) > 100.0,
    );
    if pm10_factor.eligible_count > 0 {
        factors.push(pm10_factor);
    }
    let allergy_factor = make_factor(
        "allergy_high",
        "过敏易发 ≥ 3 级",
        |w| w.allergy_level.is_some(),
        |w| w.allergy_level.unwrap_or(0) >= 3,
    );
    if allergy_factor.eligible_count > 0 {
        factors.push(allergy_factor);
    }
    let sleep_factor = make_factor(
        "sleep_lt_6",
        "睡眠不足 < 6h",
        |w| w.sleep_hours.is_some(),
        |w| w.sleep_hours.unwrap_or(24.0) < 6.0,
    );
    if sleep_factor.eligible_count > 0 {
        factors.push(sleep_factor);
    }

    let mut tag_counts: HashMap<String, usize> = HashMap::new();
    for item in entries {
        for t in &item.entry.tags {
            *tag_counts.entry(t.clone()).or_insert(0) += 1;
        }
    }
    let mut tag_vec: Vec<(String, usize)> = tag_counts.into_iter().collect();
    tag_vec.sort_by(|a, b| b.1.cmp(&a.1));
    let top_tags: Vec<TagFrequencyStat> = tag_vec
        .into_iter()
        .take(6)
        .map(|(tag, count)| TagFrequencyStat {
            tag,
            count,
            share: if entries.is_empty() {
                0.0
            } else {
                round2(count as f64 / entries.len() as f64)
            },
        })
        .collect();

    let event_dates: HashSet<String> = entries
        .iter()
        .map(|e| format_local_date_key(e.entry.occurred_at))
        .collect();
    let risk_lifts = compute_risk_lifts_from_date_keys(&event_dates, baselines);

    LocalCorrelationReport {
        sample_count: entries.len(),
        weather_covered_count: weather_covered,
        baseline_days_count: baselines.len(),
        is_sufficient_sample: entries.len() >= MIN_SAMPLE_FOR_INSIGHTS,
        factors,
        risk_lifts,
        top_tags,
    }
}

pub fn analyze_cross_topic_links(
    target_topic_id: &str,
    topics: &[EventTopic],
    all_entries: &[EntryWithContext],
) -> Vec<CrossTopicLink> {
    let min_exposed_days = 3usize;
    let min_co_occurrences = 2usize;

    let Some(target_topic) = topics.iter().find(|t| t.id == target_topic_id) else {
        return Vec::new();
    };

    let mut dates_by_topic: HashMap<String, HashSet<String>> = HashMap::new();
    let mut min_date_key: Option<String> = None;
    let mut max_date_key: Option<String> = None;
    for item in all_entries {
        let key = format_local_date_key(item.entry.occurred_at);
        if min_date_key.as_ref().is_none_or(|cur| &key < cur) {
            min_date_key = Some(key.clone());
        }
        if max_date_key.as_ref().is_none_or(|cur| &key > cur) {
            max_date_key = Some(key.clone());
        }
        dates_by_topic
            .entry(item.entry.topic_id.clone())
            .or_default()
            .insert(key);
    }

    let Some(target_dates) = dates_by_topic.get(target_topic_id) else {
        return Vec::new();
    };
    if target_dates.len() < min_co_occurrences {
        return Vec::new();
    }

    let (Some(first_key), Some(last_key)) = (min_date_key.as_deref(), max_date_key.as_deref()) else {
        return Vec::new();
    };
    let (Some(start), Some(end)) = (
        NaiveDate::parse_from_str(first_key, "%Y-%m-%d").ok(),
        NaiveDate::parse_from_str(last_key, "%Y-%m-%d").ok(),
    ) else {
        return Vec::new();
    };

    let mut span = Vec::new();
    let mut cursor = start;
    while cursor <= end {
        span.push(cursor.format("%Y-%m-%d").to_string());
        cursor += Duration::days(1);
    }
    if span.len() < 7 {
        return Vec::new();
    }

    let mut best_by_source: HashMap<String, CrossTopicLink> = HashMap::new();
    for source in topics
        .iter()
        .filter(|t| t.id != target_topic_id && !t.is_archived)
    {
        let Some(source_dates) = dates_by_topic.get(&source.id) else {
            continue;
        };
        if source_dates.len() < min_exposed_days {
            continue;
        }

        for lag in [0i32, 1i32] {
            let mut exposed_set: HashSet<String> = HashSet::new();
            for d in source_dates {
                if lag == 0 {
                    exposed_set.insert(d.clone());
                } else if let Some(ms) = parse_local_date_key(d, 12, 0) {
                    exposed_set.insert(format_local_date_key(ms + 86_400_000));
                }
            }

            let mut exposed_days = 0usize;
            let mut co_hits = 0usize;
            let mut control_days = 0usize;
            let mut control_hits = 0usize;
            for day in &span {
                let hit = target_dates.contains(day);
                if exposed_set.contains(day) {
                    exposed_days += 1;
                    if hit {
                        co_hits += 1;
                    }
                } else {
                    control_days += 1;
                    if hit {
                        control_hits += 1;
                    }
                }
            }

            if exposed_days < min_exposed_days || co_hits < min_co_occurrences || control_days < 3 {
                continue;
            }
            let exposed_rate = co_hits as f64 / exposed_days as f64;
            let control_rate = control_hits as f64 / control_days as f64;
            let rr = if control_rate > 0.0 {
                Some(round2(exposed_rate / control_rate))
            } else {
                None
            };

            let link = CrossTopicLink {
                source_topic_id: source.id.clone(),
                source_topic_name: source.name.clone(),
                target_topic_id: target_topic.id.clone(),
                target_topic_name: target_topic.name.clone(),
                lag_days: lag,
                lag_label: if lag == 0 { "同日" } else { "次日" }.to_string(),
                exposed_days,
                co_occurrence_days: co_hits,
                exposed_rate: round2(exposed_rate),
                control_rate: round2(control_rate),
                relative_risk: rr,
                highlight: rr.unwrap_or(0.0) >= 1.5,
            };

            let replace = match best_by_source.get(&source.id) {
                None => true,
                Some(existing) => {
                    link.relative_risk.unwrap_or(link.exposed_rate)
                        > existing.relative_risk.unwrap_or(existing.exposed_rate)
                }
            };
            if replace {
                best_by_source.insert(source.id.clone(), link);
            }
        }
    }

    let mut out: Vec<CrossTopicLink> = best_by_source.into_values().collect();
    out.sort_by(|a, b| {
        b.relative_risk
            .unwrap_or(b.exposed_rate)
            .partial_cmp(&a.relative_risk.unwrap_or(a.exposed_rate))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    out
}

pub fn build_analysis_digest_json(
    topic_name: &str,
    period_type: ReportPeriodType,
    period_key: &str,
    entries: &[EntryWithContext],
    baselines: &[DailyWeatherBaseline],
    cross_topic_links: &[CrossTopicLink],
    include_notes: bool,
    quantified: bool,
) -> String {
    let corr = analyze_local_correlations(entries, baselines);
    let mut noted_asc: Vec<&EntryWithContext> = entries
        .iter()
        .filter(|e| !e.entry.note.trim().is_empty())
        .collect();
    let noted_count = noted_asc.len();
    noted_asc.sort_by_key(|e| e.entry.occurred_at);

    // Timeline-stratified sampling (up to 12 evenly spaced noted entries across full span).
    let mut noted_pool: Vec<&EntryWithContext> = Vec::new();
    if include_notes {
        if noted_asc.len() <= 12 {
            noted_pool = noted_asc;
        } else {
            let limit = 12usize;
            for i in 0..limit {
                let idx = ((i * (noted_asc.len() - 1)) as f64 / (limit - 1) as f64).round() as usize;
                noted_pool.push(noted_asc[idx.min(noted_asc.len() - 1)]);
            }
        }
    }

    let chosen_ids: HashSet<&str> = noted_pool.iter().map(|e| e.entry.id.as_str()).collect();
    let mut fallback_pool: Vec<&EntryWithContext> = Vec::new();
    if noted_pool.len() < 6 {
        let mut rest: Vec<&EntryWithContext> = entries
            .iter()
            .filter(|e| !chosen_ids.contains(e.entry.id.as_str()))
            .collect();
        rest.sort_by(|a, b| {
            b.entry
                .severity
                .cmp(&a.entry.severity)
                .then_with(|| b.entry.occurred_at.cmp(&a.entry.occurred_at))
        });
        fallback_pool = rest.into_iter().take(6 - noted_pool.len()).collect();
    }

    let notable_samples: Vec<serde_json::Value> = noted_pool
        .into_iter()
        .chain(fallback_pool)
        .map(|item| {
            let w = MergedWeatherView::merge(&item.contexts);
            let mut w_parts = Vec::new();
            if let Some(ref wv) = w {
                if let Some(t) = wv.temperature_c {
                    w_parts.push(format!("{}°C", t.round() as i32));
                }
                if let Some(h) = wv.humidity_pct {
                    w_parts.push(format!("湿{}%", h.round() as i32));
                }
                if let Some(d) = wv.temp_delta_24h_c {
                    w_parts.push(format!("差{}°C", d.round() as i32));
                }
                if let Some(p) = wv.pm25 {
                    w_parts.push(format!("PM{}", p.round() as i32));
                }
                if let Some(pd) = wv.pressure_delta_24h_hpa.filter(|v| v.abs() >= 4.0) {
                    w_parts.push(format!("压{}{}", if pd > 0.0 { "+" } else { "" }, pd.round() as i32));
                }
                if let Some(ref ac) = wv.allergy_category {
                    w_parts.push(format!("过敏:{ac}"));
                }
                if let Some(d) = wv.dust.filter(|v| *v >= 50.0) {
                    w_parts.push(format!("沙{}", d.round() as i32));
                }
                if let Some(sl) = wv.sleep_hours {
                    w_parts.push(format!("睡{sl:.1}h"));
                }
                if let Some(hr) = wv.resting_hr {
                    w_parts.push(format!("心率{hr}"));
                }
                if let Some(st) = wv.steps {
                    w_parts.push(format!("步{st}"));
                }
            }
            let raw_note = item.entry.note.trim();
            let clipped: String = if raw_note.chars().count() > 48 {
                format!("{}…", raw_note.chars().take(47).collect::<String>())
            } else {
                raw_note.to_string()
            };

            let mut obj = serde_json::Map::new();
            obj.insert("date".into(), json!(format_local_date_key(item.entry.occurred_at)));
            obj.insert(
                "tags".into(),
                json!(item.entry.tags.iter().take(3).cloned().collect::<Vec<_>>()),
            );
            obj.insert(
                "note".into(),
                json!(if include_notes { clipped } else { String::new() }),
            );
            if quantified {
                obj.insert("severity".into(), json!(item.entry.severity));
            }
            if !w_parts.is_empty() {
                obj.insert("weather".into(), json!(w_parts.join(" ")));
            }
            serde_json::Value::Object(obj)
        })
        .collect();

    let digest = json!({
        "topicName": topic_name,
        "periodType": period_type.as_str(),
        "periodKey": period_key,
        "quantified": quantified,
        "recommendedMinSamples": MIN_SAMPLE_FOR_INSIGHTS,
        "isSufficientSample": corr.is_sufficient_sample,
        "includeNotes": include_notes,
        "sampleCount": corr.sample_count,
        "notedEntriesCount": noted_count,
        "weatherCoveredCount": corr.weather_covered_count,
        "baselineDaysCount": corr.baseline_days_count,
        "riskLifts": corr.risk_lifts.iter().map(|r| json!({
            "label": r.label,
            "exposedRate": r.exposed_rate,
            "controlRate": r.control_rate,
            "relativeRisk": r.relative_risk,
        })).collect::<Vec<_>>(),
        "factors": corr.factors.iter().map(|f| json!({
            "label": f.label,
            "share": f.share,
            "matchedCount": f.matched_count,
        })).collect::<Vec<_>>(),
        "topTags": corr.top_tags.iter().map(|t| json!({
            "tag": t.tag,
            "count": t.count,
        })).collect::<Vec<_>>(),
        "crossTopicLinks": cross_topic_links.iter().map(|l| json!({
            "source": l.source_topic_name,
            "lag": l.lag_label,
            "coOccurrenceDays": l.co_occurrence_days,
            "exposedDays": l.exposed_days,
            "relativeRisk": l.relative_risk,
        })).collect::<Vec<_>>(),
        "notableSamples": notable_samples,
    });

    serde_json::to_string_pretty(&digest).unwrap_or_else(|_| "{}".to_string())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ComparisonMode {
    None,
    Mom,
    Yoy,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FactorChangeStat {
    pub label: String,
    pub current_share: f64,
    pub previous_share: f64,
    pub diff_pct_points: i32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PeriodComparisonSummary {
    pub comparison_label: String,
    pub current_period_key: String,
    pub previous_period_key: String,
    pub current_count: usize,
    pub previous_count: usize,
    pub entries_diff: i32,
    pub entries_pct: Option<i32>,
    pub current_avg_severity: Option<f64>,
    pub previous_avg_severity: Option<f64>,
    pub avg_severity_diff: Option<f64>,
    pub factor_changes: Vec<FactorChangeStat>,
}

#[derive(Debug, Clone)]
pub struct PeriodSlice {
    pub current_key: String,
    pub current_entries: Vec<EntryWithContext>,
    pub previous_key: Option<String>,
    pub comparison_label: Option<String>,
    pub previous_entries: Vec<EntryWithContext>,
}

pub fn slice_entries_for_period(
    entries: &[EntryWithContext],
    period_type: ReportPeriodType,
    mode: ComparisonMode,
) -> PeriodSlice {
    let now = Local::now();
    let y = now.year();
    let m = now.month();
    let q = ((m - 1) / 3) + 1;
    let eff_mode = if period_type == ReportPeriodType::Year && mode == ComparisonMode::Mom {
        ComparisonMode::Yoy
    } else {
        mode
    };

    let filter_ym = |start: NaiveDate, end_excl: NaiveDate| -> Vec<EntryWithContext> {
        entries
            .iter()
            .filter(|item| {
                Local
                    .timestamp_millis_opt(item.entry.occurred_at)
                    .single()
                    .map(|dt| {
                        let d = dt.date_naive();
                        d >= start && d < end_excl
                    })
                    .unwrap_or(false)
            })
            .cloned()
            .collect()
    };

    let next_month = |yr: i32, mo: u32| -> NaiveDate {
        if mo == 12 {
            NaiveDate::from_ymd_opt(yr + 1, 1, 1).unwrap()
        } else {
            NaiveDate::from_ymd_opt(yr, mo + 1, 1).unwrap()
        }
    };
    let add_months = |yr: i32, mo: u32, delta: i32| -> (i32, u32) {
        let total = (yr * 12 + (mo as i32 - 1)) + delta;
        let ny = total.div_euclid(12);
        let nm = (total.rem_euclid(12) + 1) as u32;
        (ny, nm)
    };

    let (cur_key, cur_start, cur_end) = match period_type {
        ReportPeriodType::Month => (
            format!("{y}-{m:02}"),
            NaiveDate::from_ymd_opt(y, m, 1).unwrap(),
            next_month(y, m),
        ),
        ReportPeriodType::Quarter => {
            let sm = (q - 1) * 3 + 1;
            let (ey, em) = add_months(y, sm, 3);
            (
                format!("{y}-Q{q}"),
                NaiveDate::from_ymd_opt(y, sm, 1).unwrap(),
                NaiveDate::from_ymd_opt(ey, em, 1).unwrap(),
            )
        }
        ReportPeriodType::Year => (
            format!("{y}"),
            NaiveDate::from_ymd_opt(y, 1, 1).unwrap(),
            NaiveDate::from_ymd_opt(y + 1, 1, 1).unwrap(),
        ),
    };
    let current_entries = filter_ym(cur_start, cur_end);

    if eff_mode == ComparisonMode::None {
        return PeriodSlice {
            current_key: cur_key,
            current_entries,
            previous_key: None,
            comparison_label: None,
            previous_entries: Vec::new(),
        };
    }

    let (prev_key, prev_start, prev_end, label) = match period_type {
        ReportPeriodType::Month => match eff_mode {
            ComparisonMode::Mom => {
                let (py, pm) = add_months(y, m, -1);
                let pk = format!("{py}-{pm:02}");
                (
                    pk.clone(),
                    NaiveDate::from_ymd_opt(py, pm, 1).unwrap(),
                    cur_start,
                    format!("环比（{cur_key} vs {pk}）"),
                )
            }
            _ => {
                let pk = format!("{}-{m:02}", y - 1);
                (
                    pk.clone(),
                    NaiveDate::from_ymd_opt(y - 1, m, 1).unwrap(),
                    next_month(y - 1, m),
                    format!("同比（{cur_key} vs {pk}）"),
                )
            }
        },
        ReportPeriodType::Quarter => match eff_mode {
            ComparisonMode::Mom => {
                let (py, pq) = if q == 1 { (y - 1, 4) } else { (y, q - 1) };
                let psm = (pq - 1) * 3 + 1;
                let pk = format!("{py}-Q{pq}");
                (
                    pk.clone(),
                    NaiveDate::from_ymd_opt(py, psm, 1).unwrap(),
                    cur_start,
                    format!("环比（{cur_key} vs {pk}）"),
                )
            }
            _ => {
                let sm = (q - 1) * 3 + 1;
                let (ey, em) = add_months(y - 1, sm, 3);
                let pk = format!("{}-Q{q}", y - 1);
                (
                    pk.clone(),
                    NaiveDate::from_ymd_opt(y - 1, sm, 1).unwrap(),
                    NaiveDate::from_ymd_opt(ey, em, 1).unwrap(),
                    format!("同比（{cur_key} vs {pk}）"),
                )
            }
        },
        ReportPeriodType::Year => {
            let pk = format!("{}", y - 1);
            (
                pk.clone(),
                NaiveDate::from_ymd_opt(y - 1, 1, 1).unwrap(),
                cur_start,
                format!("同比（{cur_key} vs {pk}）"),
            )
        }
    };

    let previous_entries = filter_ym(prev_start, prev_end);
    PeriodSlice {
        current_key: cur_key,
        current_entries,
        previous_key: Some(prev_key),
        comparison_label: Some(label),
        previous_entries,
    }
}

#[allow(clippy::too_many_arguments)]
pub fn build_comparison_digest(
    topic_name: &str,
    period_type: ReportPeriodType,
    comparison_label: &str,
    current_period_key: &str,
    current_entries: &[EntryWithContext],
    previous_period_key: &str,
    previous_entries: &[EntryWithContext],
    baselines: &[DailyWeatherBaseline],
    cross_topic_links: &[CrossTopicLink],
    include_notes: bool,
    quantified: bool,
) -> (PeriodComparisonSummary, String) {
    let cur_json = build_analysis_digest_json(
        topic_name,
        period_type,
        current_period_key,
        current_entries,
        baselines,
        cross_topic_links,
        include_notes,
        quantified,
    );
    let prev_json = build_analysis_digest_json(
        topic_name,
        period_type,
        previous_period_key,
        previous_entries,
        baselines,
        &[],
        include_notes,
        quantified,
    );
    let cur_corr = analyze_local_correlations(current_entries, baselines);
    let prev_corr = analyze_local_correlations(previous_entries, baselines);

    let diff = current_entries.len() as i32 - previous_entries.len() as i32;
    let pct = if previous_entries.is_empty() {
        None
    } else {
        Some(((diff as f64 / previous_entries.len() as f64) * 100.0).round() as i32)
    };
    let cur_avg = if quantified {
        let vals: Vec<f64> = current_entries.iter().map(|e| e.entry.severity as f64).collect();
        average(&vals)
    } else {
        None
    };
    let prev_avg = if quantified {
        let vals: Vec<f64> = previous_entries.iter().map(|e| e.entry.severity as f64).collect();
        average(&vals)
    } else {
        None
    };
    let sev_diff = match (cur_avg, prev_avg) {
        (Some(c), Some(p)) => Some(round1(c - p)),
        _ => None,
    };

    let prev_map: HashMap<String, f64> = prev_corr
        .factors
        .iter()
        .filter(|f| f.eligible_count > 0)
        .map(|f| (f.label.clone(), f.share))
        .collect();
    let mut factor_changes: Vec<FactorChangeStat> = cur_corr
        .factors
        .iter()
        .filter_map(|f| {
            if f.eligible_count == 0 {
                return None;
            }
            let p_share = *prev_map.get(&f.label)?;
            Some(FactorChangeStat {
                label: f.label.clone(),
                current_share: f.share,
                previous_share: p_share,
                diff_pct_points: ((f.share - p_share) * 100.0).round() as i32,
            })
        })
        .collect();
    factor_changes.sort_by(|a, b| b.diff_pct_points.abs().cmp(&a.diff_pct_points.abs()));
    factor_changes.truncate(5);

    let summary = PeriodComparisonSummary {
        comparison_label: comparison_label.to_string(),
        current_period_key: current_period_key.to_string(),
        previous_period_key: previous_period_key.to_string(),
        current_count: current_entries.len(),
        previous_count: previous_entries.len(),
        entries_diff: diff,
        entries_pct: pct,
        current_avg_severity: cur_avg,
        previous_avg_severity: prev_avg,
        avg_severity_diff: sev_diff,
        factor_changes: factor_changes.clone(),
    };

    let cur_val: serde_json::Value = serde_json::from_str(&cur_json).unwrap_or_else(|_| json!({}));
    let prev_val: serde_json::Value = serde_json::from_str(&prev_json).unwrap_or_else(|_| json!({}));
    let out = json!({
        "mode": "period_comparison",
        "topic": topic_name,
        "periodType": period_type.as_str(),
        "comparisonLabel": comparison_label,
        "current": cur_val,
        "previous": prev_val,
        "delta": {
            "entriesDiff": diff,
            "entriesPct": pct,
            "avgSeverityDiff": sev_diff,
        },
        "factorChanges": factor_changes.iter().map(|fc| json!({
            "factor": fc.label,
            "currentShare": fc.current_share,
            "previousShare": fc.previous_share,
            "diffPctPoints": fc.diff_pct_points,
        })).collect::<Vec<_>>(),
    });
    let out_json = serde_json::to_string_pretty(&out).unwrap_or_else(|_| "{}".to_string());
    (summary, out_json)
}

pub fn export_entries_to_csv(entries: &[EntryWithContext]) -> String {
    let mut lines = vec![
        "\u{FEFF}日期,时间,事件,程度,补记,标签,备注,地点,天气,气温C,湿度%,24h温差C,PM2.5,PM10,扬沙,臭氧,24h气压变化hPa,露点C,紫外线,过敏指数,睡眠(h),步数,静息心率".to_string(),
    ];
    let esc = |s: &str| -> String {
        if s.contains(',') || s.contains('"') || s.contains('\n') {
            format!("\"{}\"", s.replace('"', "\"\""))
        } else {
            s.to_string()
        }
    };

    for item in entries {
        let w = MergedWeatherView::merge(&item.contexts);
        let cols = [
            format_local_date_key(item.entry.occurred_at),
            format_local_time_hm(item.entry.occurred_at),
            item.topic
                .as_ref()
                .map(|t| t.name.clone())
                .unwrap_or_default(),
            item.entry.severity.to_string(),
            if item.entry.is_backfill { "是" } else { "否" }.to_string(),
            item.entry.tags.join(" / "),
            item.entry.note.clone(),
            w.as_ref()
                .and_then(|x| x.location_label.clone())
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.weather_text.clone())
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.temperature_c)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.humidity_pct)
                .map(|v| format!("{v:.0}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.temp_delta_24h_c)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.pm25)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.pm10)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.dust)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.ozone)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.pressure_delta_24h_hpa)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.dew_point_c)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.uv_index)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.allergy_category.clone())
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.sleep_hours)
                .map(|v| format!("{v:.1}"))
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.steps)
                .map(|v| v.to_string())
                .unwrap_or_default(),
            w.as_ref()
                .and_then(|x| x.resting_hr)
                .map(|v| v.to_string())
                .unwrap_or_default(),
        ];
        lines.push(cols.iter().map(|c| esc(c)).collect::<Vec<_>>().join(","));
    }

    lines.join("\n")
}
