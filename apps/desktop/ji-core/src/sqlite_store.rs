use crate::models::{
    AiClientConfig, AnalysisReport, ContextSnapshot, ContextSourceMode, DailyWeatherBaseline,
    EnrichmentStatus, EntryWithContext, EpochMs, EventEntry, EventTopic, GeocodingConfig,
    GeocodingProvider, MergeResult, PresetCity, QWeatherConfig, ReminderRule, ReminderStrategy,
    ReportPeriodType, SyncEnvelope, SyncEnvelopeRecords, WebDavConfig, now_ms,
};
use crate::sync_merge::should_incoming_win;
use crate::uuidv7::generate_uuidv7;
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashMap;
use std::path::Path;
use thiserror::Error;

const SCHEMA_SQL: &str = include_str!("../../../../spec/schema.sql");

#[derive(Debug, Error)]
pub enum StoreError {
    #[error("数据库错误：{0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("序列化错误：{0}")]
    Serde(#[from] serde_json::Error),
    #[error("记录不存在")]
    NotFound,
}

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    pub fn open<P: AsRef<Path>>(path: P) -> Result<Self, StoreError> {
        if let Some(parent) = path.as_ref().parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        let store = Self { conn };
        store.init_schema()?;
        Ok(store)
    }

    pub fn open_in_memory() -> Result<Self, StoreError> {
        let conn = Connection::open_in_memory()?;
        let store = Self { conn };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<(), StoreError> {
        self.conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")?;
        self.conn.execute_batch(SCHEMA_SQL)?;
        Ok(())
    }

    pub fn get_meta(&self, key: &str) -> Result<Option<String>, StoreError> {
        Ok(self
            .conn
            .query_row(
                "SELECT value FROM sync_metadata WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn set_meta(&self, key: &str, value: &str, updated_at: Option<EpochMs>) -> Result<(), StoreError> {
        let ts = updated_at.unwrap_or_else(now_ms);
        self.conn.execute(
            "INSERT INTO sync_metadata(key, value, updated_at) VALUES(?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![key, value, ts],
        )?;
        Ok(())
    }

    pub fn get_device_id(&self) -> Result<String, StoreError> {
        if let Some(existing) = self.get_meta("device_id")? {
            if !existing.is_empty() {
                return Ok(existing);
            }
        }
        let dev = format!("dev-{}", generate_uuidv7(None));
        self.set_meta("device_id", &dev, None)?;
        Ok(dev)
    }

    pub fn ensure_default_topic(&self) -> Result<EventTopic, StoreError> {
        let topics = self.list_topics(true)?;
        if let Some(first) = topics.into_iter().next() {
            return Ok(first);
        }
        let now = now_ms();
        let dev = self.get_device_id()?;
        let topic = EventTopic {
            id: generate_uuidv7(Some(now)),
            name: "鼻炎鼻塞".to_string(),
            icon: "🌬️".to_string(),
            color_token: "accent".to_string(),
            severity_scale: 5,
            quick_tags: vec![
                "单侧鼻塞".to_string(),
                "双侧鼻塞".to_string(),
                "晨起喷嚏".to_string(),
                "空调房".to_string(),
                "换季温差".to_string(),
                "夜间加重".to_string(),
            ],
            enabled_providers: vec![
                "open_meteo_weather".to_string(),
                "open_meteo_aqi".to_string(),
            ],
            is_archived: false,
            created_at: now,
            updated_at: now,
            deleted_at: None,
            device_id: dev,
            sync_version: 1,
        };
        self.upsert_topic(&topic)?;
        Ok(topic)
    }

    pub fn list_topics(&self, include_archived: bool) -> Result<Vec<EventTopic>, StoreError> {
        let sql = if include_archived {
            "SELECT id, name, icon, color_token, severity_scale, quick_tags_json, enabled_providers_json,
                    is_archived, created_at, updated_at, deleted_at, device_id, sync_version
             FROM event_topics WHERE deleted_at IS NULL ORDER BY created_at ASC"
        } else {
            "SELECT id, name, icon, color_token, severity_scale, quick_tags_json, enabled_providers_json,
                    is_archived, created_at, updated_at, deleted_at, device_id, sync_version
             FROM event_topics WHERE deleted_at IS NULL AND is_archived = 0 ORDER BY created_at ASC"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map([], map_topic)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn list_all_topics_raw(&self) -> Result<Vec<EventTopic>, StoreError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, icon, color_token, severity_scale, quick_tags_json, enabled_providers_json,
                    is_archived, created_at, updated_at, deleted_at, device_id, sync_version
             FROM event_topics ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], map_topic)?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row?);
        }
        Ok(out)
    }

    pub fn upsert_topic(&self, topic: &EventTopic) -> Result<(), StoreError> {
        let tags_json = serde_json::to_string(&topic.quick_tags)?;
        let providers_json = serde_json::to_string(&topic.enabled_providers)?;
        self.conn.execute(
            "INSERT INTO event_topics(
                id, name, icon, color_token, severity_scale, quick_tags_json, enabled_providers_json,
                is_archived, created_at, updated_at, deleted_at, device_id, sync_version
             ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
             ON CONFLICT(id) DO UPDATE SET
                name=excluded.name, icon=excluded.icon, color_token=excluded.color_token,
                severity_scale=excluded.severity_scale, quick_tags_json=excluded.quick_tags_json,
                enabled_providers_json=excluded.enabled_providers_json, is_archived=excluded.is_archived,
                updated_at=excluded.updated_at, deleted_at=excluded.deleted_at,
                device_id=excluded.device_id, sync_version=excluded.sync_version",
            params![
                topic.id,
                topic.name,
                topic.icon,
                topic.color_token,
                topic.severity_scale,
                tags_json,
                providers_json,
                if topic.is_archived { 1 } else { 0 },
                topic.created_at,
                topic.updated_at,
                topic.deleted_at,
                topic.device_id,
                topic.sync_version,
            ],
        )?;
        Ok(())
    }

    pub fn soft_delete_topic(&self, topic_id: &str, ts: Option<EpochMs>) -> Result<(), StoreError> {
        let now = ts.unwrap_or_else(now_ms);
        let dev = self.get_device_id()?;
        self.conn.execute(
            "UPDATE event_topics
             SET deleted_at = ?1, updated_at = ?1, device_id = ?2, sync_version = sync_version + 1
             WHERE id = ?3",
            params![now, dev, topic_id],
        )?;
        self.conn.execute(
            "UPDATE event_entries
             SET deleted_at = ?1, updated_at = ?1, device_id = ?2, sync_version = sync_version + 1
             WHERE topic_id = ?3 AND deleted_at IS NULL",
            params![now, dev, topic_id],
        )?;
        self.conn.execute(
            "UPDATE reminder_rules
             SET deleted_at = ?1, updated_at = ?1, device_id = ?2, sync_version = sync_version + 1
             WHERE topic_id = ?3 AND deleted_at IS NULL",
            params![now, dev, topic_id],
        )?;
        Ok(())
    }

    pub fn upsert_entry(&self, entry: &EventEntry) -> Result<(), StoreError> {
        let tags_json = serde_json::to_string(&entry.tags)?;
        self.conn.execute(
            "INSERT INTO event_entries(
                id, topic_id, occurred_at, recorded_at, is_backfill, severity, tags_json, note,
                enrichment_status, updated_at, deleted_at, device_id, sync_version
             ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
             ON CONFLICT(id) DO UPDATE SET
                topic_id=excluded.topic_id, occurred_at=excluded.occurred_at, recorded_at=excluded.recorded_at,
                is_backfill=excluded.is_backfill, severity=excluded.severity, tags_json=excluded.tags_json,
                note=excluded.note, enrichment_status=excluded.enrichment_status,
                updated_at=excluded.updated_at, deleted_at=excluded.deleted_at,
                device_id=excluded.device_id, sync_version=excluded.sync_version",
            params![
                entry.id,
                entry.topic_id,
                entry.occurred_at,
                entry.recorded_at,
                if entry.is_backfill { 1 } else { 0 },
                entry.severity,
                tags_json,
                entry.note,
                entry.enrichment_status.as_str(),
                entry.updated_at,
                entry.deleted_at,
                entry.device_id,
                entry.sync_version,
            ],
        )?;
        Ok(())
    }

    pub fn get_entry_by_id(&self, entry_id: &str) -> Result<Option<EventEntry>, StoreError> {
        Ok(self
            .conn
            .query_row(
                "SELECT id, topic_id, occurred_at, recorded_at, is_backfill, severity, tags_json, note,
                        enrichment_status, updated_at, deleted_at, device_id, sync_version
                 FROM event_entries WHERE id = ?1",
                params![entry_id],
                map_entry,
            )
            .optional()?)
    }

    pub fn soft_delete_entry(&self, entry_id: &str, ts: Option<EpochMs>) -> Result<(), StoreError> {
        let now = ts.unwrap_or_else(now_ms);
        let dev = self.get_device_id()?;
        self.conn.execute(
            "UPDATE event_entries
             SET deleted_at = ?1, updated_at = ?1, device_id = ?2, sync_version = sync_version + 1
             WHERE id = ?3",
            params![now, dev, entry_id],
        )?;
        Ok(())
    }

    pub fn list_entries_with_context(
        &self,
        topic_id: Option<&str>,
    ) -> Result<Vec<EntryWithContext>, StoreError> {
        let topics: HashMap<String, EventTopic> = self
            .list_all_topics_raw()?
            .into_iter()
            .map(|t| (t.id.clone(), t))
            .collect();

        let entries: Vec<EventEntry> = if let Some(tid) = topic_id {
            let mut stmt = self.conn.prepare(
                "SELECT id, topic_id, occurred_at, recorded_at, is_backfill, severity, tags_json, note,
                        enrichment_status, updated_at, deleted_at, device_id, sync_version
                 FROM event_entries WHERE deleted_at IS NULL AND topic_id = ?1
                 ORDER BY occurred_at DESC",
            )?;
            let rows = stmt.query_map(params![tid], map_entry)?;
            rows.collect::<Result<Vec<_>, _>>()?
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, topic_id, occurred_at, recorded_at, is_backfill, severity, tags_json, note,
                        enrichment_status, updated_at, deleted_at, device_id, sync_version
                 FROM event_entries WHERE deleted_at IS NULL
                 ORDER BY occurred_at DESC",
            )?;
            let rows = stmt.query_map([], map_entry)?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        let mut ctx_by_entry: HashMap<String, Vec<ContextSnapshot>> = HashMap::new();
        {
            let mut stmt = self.conn.prepare(
                "SELECT id, entry_id, provider_key, source_mode, captured_at, latitude, longitude,
                        location_label, temperature_c, humidity_pct, pressure_hpa, temp_delta_24h_c,
                        aqi, pm25, weather_code, raw_payload_json, updated_at, deleted_at, device_id, sync_version
                 FROM context_snapshots WHERE deleted_at IS NULL",
            )?;
            let rows = stmt.query_map([], map_context)?;
            for row in rows {
                let c = row?;
                ctx_by_entry.entry(c.entry_id.clone()).or_default().push(c);
            }
        }

        Ok(entries
            .into_iter()
            .map(|entry| {
                let topic = topics.get(&entry.topic_id).cloned();
                let contexts = ctx_by_entry.remove(&entry.id).unwrap_or_default();
                EntryWithContext {
                    entry,
                    topic,
                    contexts,
                }
            })
            .collect())
    }

    pub fn upsert_context_snapshot(&self, snap: &ContextSnapshot) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT INTO context_snapshots(
                id, entry_id, provider_key, source_mode, captured_at, latitude, longitude,
                location_label, temperature_c, humidity_pct, pressure_hpa, temp_delta_24h_c,
                aqi, pm25, weather_code, raw_payload_json, updated_at, deleted_at, device_id, sync_version
             ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)
             ON CONFLICT(entry_id, provider_key) DO UPDATE SET
                id=excluded.id, source_mode=excluded.source_mode, captured_at=excluded.captured_at,
                latitude=excluded.latitude, longitude=excluded.longitude, location_label=excluded.location_label,
                temperature_c=excluded.temperature_c, humidity_pct=excluded.humidity_pct,
                pressure_hpa=excluded.pressure_hpa, temp_delta_24h_c=excluded.temp_delta_24h_c,
                aqi=excluded.aqi, pm25=excluded.pm25, weather_code=excluded.weather_code,
                raw_payload_json=excluded.raw_payload_json, updated_at=excluded.updated_at,
                deleted_at=excluded.deleted_at, device_id=excluded.device_id, sync_version=excluded.sync_version",
            params![
                snap.id,
                snap.entry_id,
                snap.provider_key,
                snap.source_mode.as_str(),
                snap.captured_at,
                snap.latitude,
                snap.longitude,
                snap.location_label,
                snap.temperature_c,
                snap.humidity_pct,
                snap.pressure_hpa,
                snap.temp_delta_24h_c,
                snap.aqi,
                snap.pm25,
                snap.weather_code,
                snap.raw_payload_json,
                snap.updated_at,
                snap.deleted_at,
                snap.device_id,
                snap.sync_version,
            ],
        )?;
        Ok(())
    }

    pub fn list_reminder_rules(&self) -> Result<Vec<ReminderRule>, StoreError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, topic_id, enabled, strategy, trigger_time_hhmm, lookback_hours,
                    updated_at, deleted_at, device_id, sync_version
             FROM reminder_rules WHERE deleted_at IS NULL ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ReminderRule {
                id: row.get(0)?,
                topic_id: row.get(1)?,
                enabled: row.get::<_, i32>(2)? != 0,
                strategy: ReminderStrategy::from_str_lossy(&row.get::<_, String>(3)?),
                trigger_time_hhmm: row.get(4)?,
                lookback_hours: row.get(5)?,
                updated_at: row.get(6)?,
                deleted_at: row.get(7)?,
                device_id: row.get(8)?,
                sync_version: row.get(9)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn upsert_reminder(&self, r: &ReminderRule) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT INTO reminder_rules(
                id, topic_id, enabled, strategy, trigger_time_hhmm, lookback_hours,
                updated_at, deleted_at, device_id, sync_version
             ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
             ON CONFLICT(id) DO UPDATE SET
                topic_id=excluded.topic_id, enabled=excluded.enabled, strategy=excluded.strategy,
                trigger_time_hhmm=excluded.trigger_time_hhmm, lookback_hours=excluded.lookback_hours,
                updated_at=excluded.updated_at, deleted_at=excluded.deleted_at,
                device_id=excluded.device_id, sync_version=excluded.sync_version",
            params![
                r.id,
                r.topic_id,
                if r.enabled { 1 } else { 0 },
                r.strategy.as_str(),
                r.trigger_time_hhmm,
                r.lookback_hours,
                r.updated_at,
                r.deleted_at,
                r.device_id,
                r.sync_version,
            ],
        )?;
        Ok(())
    }

    pub fn upsert_report(&self, report: &AnalysisReport) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT INTO analysis_reports(
                id, topic_id, period_type, period_key, engine_type, model_name,
                summary_json, markdown_content, created_at, updated_at, deleted_at, device_id, sync_version
             ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
             ON CONFLICT(id) DO UPDATE SET
                topic_id=excluded.topic_id, period_type=excluded.period_type, period_key=excluded.period_key,
                engine_type=excluded.engine_type, model_name=excluded.model_name,
                summary_json=excluded.summary_json, markdown_content=excluded.markdown_content,
                updated_at=excluded.updated_at, deleted_at=excluded.deleted_at,
                device_id=excluded.device_id, sync_version=excluded.sync_version",
            params![
                report.id,
                report.topic_id,
                report.period_type.as_str(),
                report.period_key,
                report.engine_type,
                report.model_name,
                report.summary_json,
                report.markdown_content,
                report.created_at,
                report.updated_at,
                report.deleted_at,
                report.device_id,
                report.sync_version,
            ],
        )?;
        Ok(())
    }

    pub fn list_reports(&self, topic_id: Option<&str>) -> Result<Vec<AnalysisReport>, StoreError> {
        if let Some(tid) = topic_id {
            let mut stmt = self.conn.prepare(
                "SELECT id, topic_id, period_type, period_key, engine_type, model_name,
                        summary_json, markdown_content, created_at, updated_at, deleted_at, device_id, sync_version
                 FROM analysis_reports WHERE deleted_at IS NULL AND topic_id = ?1
                 ORDER BY created_at DESC",
            )?;
            let rows = stmt.query_map(params![tid], map_report)?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, topic_id, period_type, period_key, engine_type, model_name,
                        summary_json, markdown_content, created_at, updated_at, deleted_at, device_id, sync_version
                 FROM analysis_reports WHERE deleted_at IS NULL
                 ORDER BY created_at DESC",
            )?;
            let rows = stmt.query_map([], map_report)?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }
    }

    pub fn upsert_weather_baselines(&self, rows: &[DailyWeatherBaseline]) -> Result<(), StoreError> {
        let tx = self.conn.unchecked_transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO daily_weather_baseline(
                    id, city_key, date_key, temp_min_c, temp_max_c, temp_delta_c,
                    humidity_mean_pct, pm25_mean, updated_at, deleted_at, device_id, sync_version
                 ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
                 ON CONFLICT(city_key, date_key) DO UPDATE SET
                    temp_min_c=excluded.temp_min_c, temp_max_c=excluded.temp_max_c,
                    temp_delta_c=excluded.temp_delta_c, humidity_mean_pct=excluded.humidity_mean_pct,
                    pm25_mean=excluded.pm25_mean, updated_at=excluded.updated_at,
                    deleted_at=excluded.deleted_at, device_id=excluded.device_id,
                    sync_version=excluded.sync_version",
            )?;
            for b in rows {
                stmt.execute(params![
                    b.id,
                    b.city_key,
                    b.date_key,
                    b.temp_min_c,
                    b.temp_max_c,
                    b.temp_delta_c,
                    b.humidity_mean_pct,
                    b.pm25_mean,
                    b.updated_at,
                    b.deleted_at,
                    b.device_id,
                    b.sync_version,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_weather_baselines(&self, city_key: &str) -> Result<Vec<DailyWeatherBaseline>, StoreError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, city_key, date_key, temp_min_c, temp_max_c, temp_delta_c,
                    humidity_mean_pct, pm25_mean, updated_at, deleted_at, device_id, sync_version
             FROM daily_weather_baseline WHERE deleted_at IS NULL AND city_key = ?1
             ORDER BY date_key ASC",
        )?;
        let rows = stmt.query_map(params![city_key], |row| {
            Ok(DailyWeatherBaseline {
                id: row.get(0)?,
                city_key: row.get(1)?,
                date_key: row.get(2)?,
                temp_min_c: row.get(3)?,
                temp_max_c: row.get(4)?,
                temp_delta_c: row.get(5)?,
                humidity_mean_pct: row.get(6)?,
                pm25_mean: row.get(7)?,
                updated_at: row.get(8)?,
                deleted_at: row.get(9)?,
                device_id: row.get(10)?,
                sync_version: row.get(11)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn export_sync_envelope(&self, ts: Option<EpochMs>) -> Result<SyncEnvelope, StoreError> {
        let exported_at = ts.unwrap_or_else(now_ms);
        let device_id = self.get_device_id()?;
        let topics = self.list_all_topics_raw()?;

        let entries = {
            let mut stmt = self.conn.prepare(
                "SELECT id, topic_id, occurred_at, recorded_at, is_backfill, severity, tags_json, note,
                        enrichment_status, updated_at, deleted_at, device_id, sync_version
                 FROM event_entries",
            )?;
            let rows = stmt.query_map([], map_entry)?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        let contexts = {
            let mut stmt = self.conn.prepare(
                "SELECT id, entry_id, provider_key, source_mode, captured_at, latitude, longitude,
                        location_label, temperature_c, humidity_pct, pressure_hpa, temp_delta_24h_c,
                        aqi, pm25, weather_code, raw_payload_json, updated_at, deleted_at, device_id, sync_version
                 FROM context_snapshots",
            )?;
            let rows = stmt.query_map([], map_context)?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        let reminders = {
            let mut stmt = self.conn.prepare(
                "SELECT id, topic_id, enabled, strategy, trigger_time_hhmm, lookback_hours,
                        updated_at, deleted_at, device_id, sync_version
                 FROM reminder_rules",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(ReminderRule {
                    id: row.get(0)?,
                    topic_id: row.get(1)?,
                    enabled: row.get::<_, i32>(2)? != 0,
                    strategy: ReminderStrategy::from_str_lossy(&row.get::<_, String>(3)?),
                    trigger_time_hhmm: row.get(4)?,
                    lookback_hours: row.get(5)?,
                    updated_at: row.get(6)?,
                    deleted_at: row.get(7)?,
                    device_id: row.get(8)?,
                    sync_version: row.get(9)?,
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        let reports = {
            let mut stmt = self.conn.prepare(
                "SELECT id, topic_id, period_type, period_key, engine_type, model_name,
                        summary_json, markdown_content, created_at, updated_at, deleted_at, device_id, sync_version
                 FROM analysis_reports",
            )?;
            let rows = stmt.query_map([], map_report)?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        Ok(SyncEnvelope {
            schema_version: 1,
            exported_at,
            device_id,
            records: SyncEnvelopeRecords {
                topics,
                entries,
                contexts,
                reminders,
                reports,
            },
        })
    }

    pub fn merge_sync_envelope(&self, incoming: &SyncEnvelope) -> Result<MergeResult, StoreError> {
        let mut res = MergeResult::default();
        let tx = self.conn.unchecked_transaction()?;

        {
            let mut local_topics: HashMap<String, (EpochMs, String)> = HashMap::new();
            {
                let mut q = tx.prepare("SELECT id, updated_at, device_id FROM event_topics")?;
                let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?)))?;
                for row in rows {
                    let (id, u, d) = row?;
                    local_topics.insert(id, (u, d));
                }
            }
            let mut upsert = tx.prepare(
                "INSERT INTO event_topics(
                    id, name, icon, color_token, severity_scale, quick_tags_json, enabled_providers_json,
                    is_archived, created_at, updated_at, deleted_at, device_id, sync_version
                 ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(id) DO UPDATE SET
                    name=excluded.name, icon=excluded.icon, color_token=excluded.color_token,
                    severity_scale=excluded.severity_scale, quick_tags_json=excluded.quick_tags_json,
                    enabled_providers_json=excluded.enabled_providers_json, is_archived=excluded.is_archived,
                    updated_at=excluded.updated_at, deleted_at=excluded.deleted_at,
                    device_id=excluded.device_id, sync_version=excluded.sync_version",
            )?;
            for topic in &incoming.records.topics {
                let win = match local_topics.get(&topic.id) {
                    None => true,
                    Some((lu, ld)) => should_incoming_win(*lu, ld, topic.updated_at, &topic.device_id),
                };
                if win {
                    let tags_json = serde_json::to_string(&topic.quick_tags)?;
                    let providers_json = serde_json::to_string(&topic.enabled_providers)?;
                    upsert.execute(params![
                        topic.id,
                        topic.name,
                        topic.icon,
                        topic.color_token,
                        topic.severity_scale,
                        tags_json,
                        providers_json,
                        if topic.is_archived { 1 } else { 0 },
                        topic.created_at,
                        topic.updated_at,
                        topic.deleted_at,
                        topic.device_id,
                        topic.sync_version,
                    ])?;
                    local_topics.insert(topic.id.clone(), (topic.updated_at, topic.device_id.clone()));
                    res.topics_merged += 1;
                }
            }
        }

        {
            let mut local_entries: HashMap<String, (EpochMs, String)> = HashMap::new();
            {
                let mut q = tx.prepare("SELECT id, updated_at, device_id FROM event_entries")?;
                let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?)))?;
                for row in rows {
                    let (id, u, d) = row?;
                    local_entries.insert(id, (u, d));
                }
            }
            let mut upsert = tx.prepare(
                "INSERT INTO event_entries(
                    id, topic_id, occurred_at, recorded_at, is_backfill, severity, tags_json, note,
                    enrichment_status, updated_at, deleted_at, device_id, sync_version
                 ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(id) DO UPDATE SET
                    topic_id=excluded.topic_id, occurred_at=excluded.occurred_at, recorded_at=excluded.recorded_at,
                    is_backfill=excluded.is_backfill, severity=excluded.severity, tags_json=excluded.tags_json,
                    note=excluded.note, enrichment_status=excluded.enrichment_status,
                    updated_at=excluded.updated_at, deleted_at=excluded.deleted_at,
                    device_id=excluded.device_id, sync_version=excluded.sync_version",
            )?;
            for entry in &incoming.records.entries {
                let win = match local_entries.get(&entry.id) {
                    None => true,
                    Some((lu, ld)) => should_incoming_win(*lu, ld, entry.updated_at, &entry.device_id),
                };
                if win {
                    let tags_json = serde_json::to_string(&entry.tags)?;
                    upsert.execute(params![
                        entry.id,
                        entry.topic_id,
                        entry.occurred_at,
                        entry.recorded_at,
                        if entry.is_backfill { 1 } else { 0 },
                        entry.severity,
                        tags_json,
                        entry.note,
                        entry.enrichment_status.as_str(),
                        entry.updated_at,
                        entry.deleted_at,
                        entry.device_id,
                        entry.sync_version,
                    ])?;
                    local_entries.insert(entry.id.clone(), (entry.updated_at, entry.device_id.clone()));
                    res.entries_merged += 1;
                }
            }
        }

        {
            let mut local_contexts: HashMap<(String, String), (EpochMs, String)> = HashMap::new();
            {
                let mut q = tx.prepare(
                    "SELECT entry_id, provider_key, updated_at, device_id FROM context_snapshots",
                )?;
                let rows = q.query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get(2)?,
                        r.get(3)?,
                    ))
                })?;
                for row in rows {
                    let (eid, pk, u, d) = row?;
                    local_contexts.insert((eid, pk), (u, d));
                }
            }
            let mut upsert = tx.prepare(
                "INSERT INTO context_snapshots(
                    id, entry_id, provider_key, source_mode, captured_at, latitude, longitude,
                    location_label, temperature_c, humidity_pct, pressure_hpa, temp_delta_24h_c,
                    aqi, pm25, weather_code, raw_payload_json, updated_at, deleted_at, device_id, sync_version
                 ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20)
                 ON CONFLICT(entry_id, provider_key) DO UPDATE SET
                    id=excluded.id, source_mode=excluded.source_mode, captured_at=excluded.captured_at,
                    latitude=excluded.latitude, longitude=excluded.longitude, location_label=excluded.location_label,
                    temperature_c=excluded.temperature_c, humidity_pct=excluded.humidity_pct,
                    pressure_hpa=excluded.pressure_hpa, temp_delta_24h_c=excluded.temp_delta_24h_c,
                    aqi=excluded.aqi, pm25=excluded.pm25, weather_code=excluded.weather_code,
                    raw_payload_json=excluded.raw_payload_json, updated_at=excluded.updated_at,
                    deleted_at=excluded.deleted_at, device_id=excluded.device_id, sync_version=excluded.sync_version",
            )?;
            for snap in &incoming.records.contexts {
                let key = (snap.entry_id.clone(), snap.provider_key.clone());
                let win = match local_contexts.get(&key) {
                    None => true,
                    Some((lu, ld)) => should_incoming_win(*lu, ld, snap.updated_at, &snap.device_id),
                };
                if win {
                    upsert.execute(params![
                        snap.id,
                        snap.entry_id,
                        snap.provider_key,
                        snap.source_mode.as_str(),
                        snap.captured_at,
                        snap.latitude,
                        snap.longitude,
                        snap.location_label,
                        snap.temperature_c,
                        snap.humidity_pct,
                        snap.pressure_hpa,
                        snap.temp_delta_24h_c,
                        snap.aqi,
                        snap.pm25,
                        snap.weather_code,
                        snap.raw_payload_json,
                        snap.updated_at,
                        snap.deleted_at,
                        snap.device_id,
                        snap.sync_version,
                    ])?;
                    local_contexts.insert(key, (snap.updated_at, snap.device_id.clone()));
                    res.contexts_merged += 1;
                }
            }
        }

        {
            let mut local_reminders: HashMap<String, (EpochMs, String)> = HashMap::new();
            {
                let mut q = tx.prepare("SELECT id, updated_at, device_id FROM reminder_rules")?;
                let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?)))?;
                for row in rows {
                    let (id, u, d) = row?;
                    local_reminders.insert(id, (u, d));
                }
            }
            let mut upsert = tx.prepare(
                "INSERT INTO reminder_rules(
                    id, topic_id, enabled, strategy, trigger_time_hhmm, lookback_hours,
                    updated_at, deleted_at, device_id, sync_version
                 ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
                 ON CONFLICT(id) DO UPDATE SET
                    topic_id=excluded.topic_id, enabled=excluded.enabled, strategy=excluded.strategy,
                    trigger_time_hhmm=excluded.trigger_time_hhmm, lookback_hours=excluded.lookback_hours,
                    updated_at=excluded.updated_at, deleted_at=excluded.deleted_at,
                    device_id=excluded.device_id, sync_version=excluded.sync_version",
            )?;
            for rem in &incoming.records.reminders {
                let win = match local_reminders.get(&rem.id) {
                    None => true,
                    Some((lu, ld)) => should_incoming_win(*lu, ld, rem.updated_at, &rem.device_id),
                };
                if win {
                    upsert.execute(params![
                        rem.id,
                        rem.topic_id,
                        if rem.enabled { 1 } else { 0 },
                        rem.strategy.as_str(),
                        rem.trigger_time_hhmm,
                        rem.lookback_hours,
                        rem.updated_at,
                        rem.deleted_at,
                        rem.device_id,
                        rem.sync_version,
                    ])?;
                    local_reminders.insert(rem.id.clone(), (rem.updated_at, rem.device_id.clone()));
                    res.reminders_merged += 1;
                }
            }
        }

        {
            let mut local_reports: HashMap<String, (EpochMs, String)> = HashMap::new();
            {
                let mut q = tx.prepare("SELECT id, updated_at, device_id FROM analysis_reports")?;
                let rows = q.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?)))?;
                for row in rows {
                    let (id, u, d) = row?;
                    local_reports.insert(id, (u, d));
                }
            }
            let mut upsert = tx.prepare(
                "INSERT INTO analysis_reports(
                    id, topic_id, period_type, period_key, engine_type, model_name,
                    summary_json, markdown_content, created_at, updated_at, deleted_at, device_id, sync_version
                 ) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(id) DO UPDATE SET
                    topic_id=excluded.topic_id, period_type=excluded.period_type, period_key=excluded.period_key,
                    engine_type=excluded.engine_type, model_name=excluded.model_name,
                    summary_json=excluded.summary_json, markdown_content=excluded.markdown_content,
                    updated_at=excluded.updated_at, deleted_at=excluded.deleted_at,
                    device_id=excluded.device_id, sync_version=excluded.sync_version",
            )?;
            for rep in &incoming.records.reports {
                let win = match local_reports.get(&rep.id) {
                    None => true,
                    Some((lu, ld)) => should_incoming_win(*lu, ld, rep.updated_at, &rep.device_id),
                };
                if win {
                    upsert.execute(params![
                        rep.id,
                        rep.topic_id,
                        rep.period_type.as_str(),
                        rep.period_key,
                        rep.engine_type,
                        rep.model_name,
                        rep.summary_json,
                        rep.markdown_content,
                        rep.created_at,
                        rep.updated_at,
                        rep.deleted_at,
                        rep.device_id,
                        rep.sync_version,
                    ])?;
                    local_reports.insert(rep.id.clone(), (rep.updated_at, rep.device_id.clone()));
                    res.reports_merged += 1;
                }
            }
        }

        tx.commit()?;
        Ok(res)
    }

    // --- App configuration helpers (same sync_metadata keys as Web/iOS/Android) ---

    pub fn load_default_city(&self) -> Result<PresetCity, StoreError> {
        let json = self.get_meta("default_city_json")?;
        let key = self.get_meta("default_city_key")?;
        Ok(PresetCity::parse_stored(json.as_deref(), key.as_deref()))
    }

    pub fn save_default_city(&self, city: &PresetCity) -> Result<(), StoreError> {
        let json = serde_json::to_string(city)?;
        self.set_meta("default_city_key", &city.key, None)?;
        self.set_meta("default_city_json", &json, None)?;
        Ok(())
    }

    pub fn load_geocoding_config(&self) -> Result<GeocodingConfig, StoreError> {
        let provider = self
            .get_meta("geocoding_provider")?
            .map(|s| GeocodingProvider::from_str_lossy(&s))
            .unwrap_or(GeocodingProvider::Nominatim);
        let custom_url = self.get_meta("geocoding_custom_url")?.unwrap_or_default();
        Ok(GeocodingConfig {
            provider,
            custom_url,
        })
    }

    pub fn save_geocoding_config(&self, cfg: &GeocodingConfig) -> Result<(), StoreError> {
        self.set_meta("geocoding_provider", cfg.provider.as_str(), None)?;
        self.set_meta("geocoding_custom_url", cfg.custom_url.trim(), None)?;
        Ok(())
    }

    pub fn load_qweather_config(&self) -> Result<QWeatherConfig, StoreError> {
        Ok(QWeatherConfig {
            api_host: self.get_meta("qweather_api_host")?.unwrap_or_default(),
            api_key: self.get_meta("qweather_api_key")?.unwrap_or_default(),
        })
    }

    pub fn save_qweather_config(&self, cfg: &QWeatherConfig) -> Result<(), StoreError> {
        self.set_meta("qweather_api_host", cfg.api_host.trim(), None)?;
        self.set_meta("qweather_api_key", cfg.api_key.trim(), None)?;
        Ok(())
    }

    pub fn load_ai_config(&self) -> Result<AiClientConfig, StoreError> {
        let base_url = self
            .get_meta("ai_base_url")?
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "https://api.deepseek.com/v1".to_string());
        let model = self
            .get_meta("ai_model")?
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "deepseek-chat".to_string());
        let api_key = self.get_meta("ai_api_key")?.unwrap_or_default();
        let timeout_sec = self
            .get_meta("ai_timeout_sec")?
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(120)
            .clamp(10, 600);
        let stream_enabled = self
            .get_meta("ai_stream_enabled")?
            .as_deref()
            != Some("0");
        let custom_preference = self.get_meta("ai_custom_preference")?.unwrap_or_default();
        let system_prompt = self.get_meta("ai_system_prompt")?.unwrap_or_default();
        Ok(AiClientConfig {
            base_url,
            model,
            api_key,
            timeout_sec,
            stream_enabled,
            custom_preference,
            system_prompt,
        })
    }

    pub fn save_ai_config(&self, cfg: &AiClientConfig) -> Result<(), StoreError> {
        self.set_meta("ai_base_url", cfg.base_url.trim(), None)?;
        self.set_meta("ai_model", cfg.model.trim(), None)?;
        self.set_meta("ai_api_key", cfg.api_key.trim(), None)?;
        self.set_meta("ai_timeout_sec", &cfg.normalized_timeout_sec().to_string(), None)?;
        self.set_meta(
            "ai_stream_enabled",
            if cfg.stream_enabled { "1" } else { "0" },
            None,
        )?;
        self.set_meta("ai_custom_preference", cfg.custom_preference.trim(), None)?;
        self.set_meta("ai_system_prompt", cfg.system_prompt.trim(), None)?;
        Ok(())
    }

    pub fn load_webdav_config(&self) -> Result<WebDavConfig, StoreError> {
        Ok(WebDavConfig {
            endpoint_url: self.get_meta("webdav_url")?.unwrap_or_default(),
            username: self.get_meta("webdav_user")?.unwrap_or_default(),
            password: self.get_meta("webdav_pass")?.unwrap_or_default(),
            passphrase: self.get_meta("webdav_e2ee_passphrase")?.unwrap_or_default(),
        })
    }

    pub fn save_webdav_config(&self, cfg: &WebDavConfig) -> Result<(), StoreError> {
        self.set_meta("webdav_url", cfg.endpoint_url.trim(), None)?;
        self.set_meta("webdav_user", cfg.username.trim(), None)?;
        self.set_meta("webdav_pass", &cfg.password, None)?;
        self.set_meta("webdav_e2ee_passphrase", cfg.passphrase.trim(), None)?;
        Ok(())
    }

    pub fn load_topic_severity_labels(&self) -> Result<HashMap<String, Vec<String>>, StoreError> {
        if let Some(raw) = self.get_meta("topic_severity_labels_json")? {
            if let Ok(map) = serde_json::from_str::<HashMap<String, Vec<String>>>(&raw) {
                return Ok(map);
            }
        }
        Ok(HashMap::new())
    }

    pub fn save_topic_severity_labels(
        &self,
        map: &HashMap<String, Vec<String>>,
    ) -> Result<(), StoreError> {
        let json = serde_json::to_string(map)?;
        self.set_meta("topic_severity_labels_json", &json, None)?;
        Ok(())
    }
}

fn map_topic(row: &rusqlite::Row<'_>) -> rusqlite::Result<EventTopic> {
    let tags_str: String = row.get(5)?;
    let providers_str: String = row.get(6)?;
    Ok(EventTopic {
        id: row.get(0)?,
        name: row.get(1)?,
        icon: row.get(2)?,
        color_token: row.get(3)?,
        severity_scale: row.get(4)?,
        quick_tags: serde_json::from_str(&tags_str).unwrap_or_default(),
        enabled_providers: serde_json::from_str(&providers_str).unwrap_or_default(),
        is_archived: row.get::<_, i32>(7)? != 0,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        deleted_at: row.get(10)?,
        device_id: row.get(11)?,
        sync_version: row.get(12)?,
    })
}

fn map_entry(row: &rusqlite::Row<'_>) -> rusqlite::Result<EventEntry> {
    let tags_str: String = row.get(6)?;
    let status_str: String = row.get(8)?;
    Ok(EventEntry {
        id: row.get(0)?,
        topic_id: row.get(1)?,
        occurred_at: row.get(2)?,
        recorded_at: row.get(3)?,
        is_backfill: row.get::<_, i32>(4)? != 0,
        severity: row.get(5)?,
        tags: serde_json::from_str(&tags_str).unwrap_or_default(),
        note: row.get(7)?,
        enrichment_status: EnrichmentStatus::from_str_lossy(&status_str),
        updated_at: row.get(9)?,
        deleted_at: row.get(10)?,
        device_id: row.get(11)?,
        sync_version: row.get(12)?,
    })
}

fn map_context(row: &rusqlite::Row<'_>) -> rusqlite::Result<ContextSnapshot> {
    let mode_str: String = row.get(3)?;
    Ok(ContextSnapshot {
        id: row.get(0)?,
        entry_id: row.get(1)?,
        provider_key: row.get(2)?,
        source_mode: ContextSourceMode::from_str_lossy(&mode_str),
        captured_at: row.get(4)?,
        latitude: row.get(5)?,
        longitude: row.get(6)?,
        location_label: row.get(7)?,
        temperature_c: row.get(8)?,
        humidity_pct: row.get(9)?,
        pressure_hpa: row.get(10)?,
        temp_delta_24h_c: row.get(11)?,
        aqi: row.get(12)?,
        pm25: row.get(13)?,
        weather_code: row.get(14)?,
        raw_payload_json: row.get(15)?,
        updated_at: row.get(16)?,
        deleted_at: row.get(17)?,
        device_id: row.get(18)?,
        sync_version: row.get(19)?,
    })
}

fn map_report(row: &rusqlite::Row<'_>) -> rusqlite::Result<AnalysisReport> {
    let pt: String = row.get(2)?;
    Ok(AnalysisReport {
        id: row.get(0)?,
        topic_id: row.get(1)?,
        period_type: ReportPeriodType::from_str_lossy(&pt),
        period_key: row.get(3)?,
        engine_type: row.get(4)?,
        model_name: row.get(5)?,
        summary_json: row.get(6)?,
        markdown_content: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        deleted_at: row.get(10)?,
        device_id: row.get(11)?,
        sync_version: row.get(12)?,
    })
}
