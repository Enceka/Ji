-- Ji (记) 跨平台统一 SQLite Schema (v2 — Sync-Ready)
-- iOS (SQLite3) / Android (SQLiteOpenHelper) / Desktop (rusqlite) / Web (IndexedDB) 必须遵守同一字段语义。

CREATE TABLE IF NOT EXISTS event_topics (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  icon TEXT NOT NULL,
  color_token TEXT NOT NULL,
  severity_scale INTEGER NOT NULL DEFAULT 5,
  quick_tags_json TEXT NOT NULL DEFAULT '[]',
  enabled_providers_json TEXT NOT NULL DEFAULT '["open_meteo_weather","open_meteo_aqi"]',
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  device_id TEXT NOT NULL,
  sync_version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS event_entries (
  id TEXT PRIMARY KEY NOT NULL,
  topic_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  is_backfill INTEGER NOT NULL DEFAULT 0,
  severity INTEGER NOT NULL DEFAULT 3,
  tags_json TEXT NOT NULL DEFAULT '[]',
  note TEXT NOT NULL DEFAULT '',
  enrichment_status TEXT NOT NULL DEFAULT 'pending',
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  device_id TEXT NOT NULL,
  sync_version INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (topic_id) REFERENCES event_topics(id)
);

CREATE TABLE IF NOT EXISTS context_snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  entry_id TEXT NOT NULL,
  provider_key TEXT NOT NULL,
  source_mode TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  latitude REAL,
  longitude REAL,
  location_label TEXT,
  temperature_c REAL,
  humidity_pct REAL,
  pressure_hpa REAL,
  temp_delta_24h_c REAL,
  aqi INTEGER,
  pm25 REAL,
  weather_code TEXT,
  raw_payload_json TEXT,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  device_id TEXT NOT NULL,
  sync_version INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (entry_id) REFERENCES event_entries(id),
  UNIQUE(entry_id, provider_key)
);

CREATE TABLE IF NOT EXISTS reminder_rules (
  id TEXT PRIMARY KEY NOT NULL,
  topic_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  strategy TEXT NOT NULL DEFAULT 'next_day_morning',
  trigger_time_hhmm TEXT NOT NULL DEFAULT '09:00',
  lookback_hours INTEGER NOT NULL DEFAULT 24,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  device_id TEXT NOT NULL,
  sync_version INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (topic_id) REFERENCES event_topics(id)
);

CREATE TABLE IF NOT EXISTS analysis_reports (
  id TEXT PRIMARY KEY NOT NULL,
  topic_id TEXT NOT NULL,
  period_type TEXT NOT NULL,
  period_key TEXT NOT NULL,
  engine_type TEXT NOT NULL,
  model_name TEXT,
  summary_json TEXT NOT NULL,
  markdown_content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  device_id TEXT NOT NULL,
  sync_version INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (topic_id) REFERENCES event_topics(id)
);

CREATE TABLE IF NOT EXISTS daily_weather_baseline (
  id TEXT PRIMARY KEY NOT NULL,
  city_key TEXT NOT NULL,
  date_key TEXT NOT NULL,
  temp_min_c REAL,
  temp_max_c REAL,
  temp_delta_c REAL,
  humidity_mean_pct REAL,
  pm25_mean REAL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  device_id TEXT NOT NULL,
  sync_version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(city_key, date_key)
);

CREATE TABLE IF NOT EXISTS sync_metadata (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entries_topic_occurred ON event_entries(topic_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_entries_enrichment ON event_entries(enrichment_status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_entries_updated ON event_entries(updated_at);
CREATE INDEX IF NOT EXISTS idx_topics_updated ON event_topics(updated_at);
CREATE INDEX IF NOT EXISTS idx_contexts_entry ON context_snapshots(entry_id);
CREATE INDEX IF NOT EXISTS idx_baseline_city_date ON daily_weather_baseline(city_key, date_key);
