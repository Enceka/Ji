/**
 * 迁移 v2：每日城市环境基线表（用于对照组相对风险倍数 Lift 计算）
 * 属于可从公开历史气象重拉的本地缓存表，不进入 SyncEnvelope 以保持同步包轻量化。
 */

export const MIGRATION_002_SQL = `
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

CREATE INDEX IF NOT EXISTS idx_baseline_city_date ON daily_weather_baseline(city_key, date_key);
`;
