import { MIGRATION_001_SQL } from './migrations/001_initial';
import { MIGRATION_002_SQL } from './migrations/002_weather_baseline';
import type { SqlExecutor, SqlParam } from './sqlExecutor';
import { shouldIncomingWin } from './syncMerge';
import type {
  AnalysisReport,
  ContextSnapshot,
  DailyWeatherBaseline,
  EventEntry,
  EventTopic,
  JiStore,
  MergeResult,
  ReminderRule,
  SyncEnvelope,
} from './types';
import { uuidv7 } from './uuidv7';

function parseStringArray(json: unknown): string[] {
  if (typeof json !== 'string') return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function mapTopicRow(row: Record<string, unknown>): EventTopic {
  return {
    id: String(row.id),
    name: String(row.name),
    icon: String(row.icon),
    colorToken: String(row.color_token),
    severityScale: Number(row.severity_scale),
    quickTags: parseStringArray(row.quick_tags_json),
    enabledProviders: parseStringArray(row.enabled_providers_json),
    isArchived: Number(row.is_archived) === 1,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at == null ? null : Number(row.deleted_at),
    deviceId: String(row.device_id),
    syncVersion: Number(row.sync_version),
  };
}

function mapEntryRow(row: Record<string, unknown>): EventEntry {
  return {
    id: String(row.id),
    topicId: String(row.topic_id),
    occurredAt: Number(row.occurred_at),
    recordedAt: Number(row.recorded_at),
    isBackfill: Number(row.is_backfill) === 1,
    severity: Number(row.severity),
    tags: parseStringArray(row.tags_json),
    note: String(row.note ?? ''),
    enrichmentStatus: String(row.enrichment_status) as EventEntry['enrichmentStatus'],
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at == null ? null : Number(row.deleted_at),
    deviceId: String(row.device_id),
    syncVersion: Number(row.sync_version),
  };
}

function mapContextRow(row: Record<string, unknown>): ContextSnapshot {
  return {
    id: String(row.id),
    entryId: String(row.entry_id),
    providerKey: String(row.provider_key),
    sourceMode: String(row.source_mode) as ContextSnapshot['sourceMode'],
    capturedAt: Number(row.captured_at),
    latitude: row.latitude == null ? null : Number(row.latitude),
    longitude: row.longitude == null ? null : Number(row.longitude),
    locationLabel: row.location_label == null ? null : String(row.location_label),
    temperatureC: row.temperature_c == null ? null : Number(row.temperature_c),
    humidityPct: row.humidity_pct == null ? null : Number(row.humidity_pct),
    pressureHpa: row.pressure_hpa == null ? null : Number(row.pressure_hpa),
    tempDelta24hC: row.temp_delta_24h_c == null ? null : Number(row.temp_delta_24h_c),
    aqi: row.aqi == null ? null : Number(row.aqi),
    pm25: row.pm25 == null ? null : Number(row.pm25),
    weatherCode: row.weather_code == null ? null : String(row.weather_code),
    rawPayloadJson: row.raw_payload_json == null ? null : String(row.raw_payload_json),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at == null ? null : Number(row.deleted_at),
    deviceId: String(row.device_id),
    syncVersion: Number(row.sync_version),
  };
}

function mapReminderRow(row: Record<string, unknown>): ReminderRule {
  return {
    id: String(row.id),
    topicId: String(row.topic_id),
    enabled: Number(row.enabled) === 1,
    strategy: String(row.strategy) as ReminderRule['strategy'],
    triggerTimeHhmm: String(row.trigger_time_hhmm),
    lookbackHours: Number(row.lookback_hours),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at == null ? null : Number(row.deleted_at),
    deviceId: String(row.device_id),
    syncVersion: Number(row.sync_version),
  };
}

function mapReportRow(row: Record<string, unknown>): AnalysisReport {
  return {
    id: String(row.id),
    topicId: String(row.topic_id),
    periodType: String(row.period_type) as AnalysisReport['periodType'],
    periodKey: String(row.period_key),
    engineType: String(row.engine_type) as AnalysisReport['engineType'],
    modelName: row.model_name == null ? null : String(row.model_name),
    summaryJson: String(row.summary_json),
    markdownContent: String(row.markdown_content),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at == null ? null : Number(row.deleted_at),
    deviceId: String(row.device_id),
    syncVersion: Number(row.sync_version),
  };
}

function mapBaselineRow(row: Record<string, unknown>): DailyWeatherBaseline {
  return {
    id: String(row.id),
    cityKey: String(row.city_key),
    dateKey: String(row.date_key),
    tempMinC: row.temp_min_c == null ? null : Number(row.temp_min_c),
    tempMaxC: row.temp_max_c == null ? null : Number(row.temp_max_c),
    tempDeltaC: row.temp_delta_c == null ? null : Number(row.temp_delta_c),
    humidityMeanPct: row.humidity_mean_pct == null ? null : Number(row.humidity_mean_pct),
    pm25Mean: row.pm25_mean == null ? null : Number(row.pm25_mean),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at == null ? null : Number(row.deleted_at),
    deviceId: String(row.device_id),
    syncVersion: Number(row.sync_version),
  };
}

export class SqliteStore implements JiStore {
  private initialized = false;
  private cachedDeviceId: string | null = null;

  constructor(private readonly sql: SqlExecutor) {}

  async init(): Promise<void> {
    if (this.initialized) return;
    await this.sql.exec(MIGRATION_001_SQL);
    await this.sql.exec(MIGRATION_002_SQL);
    this.initialized = true;
    await this.getDeviceId();
  }

  async getDeviceId(): Promise<string> {
    if (this.cachedDeviceId) return this.cachedDeviceId;
    const existing = await this.getMeta('device_id');
    if (existing) {
      this.cachedDeviceId = existing;
      return existing;
    }
    const created = `dev-${uuidv7()}`;
    await this.setMeta('device_id', created);
    this.cachedDeviceId = created;
    return created;
  }

  async getMeta(key: string): Promise<string | null> {
    const row = await this.sql.getFirst<{ value: string }>(
      'SELECT value FROM sync_metadata WHERE key = ?',
      [key]
    );
    return row ? String(row.value) : null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.sql.run(
      `INSERT INTO sync_metadata (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, Date.now()]
    );
  }

  async listTopics(includeArchived = false): Promise<EventTopic[]> {
    const where = includeArchived
      ? 'deleted_at IS NULL'
      : 'deleted_at IS NULL AND is_archived = 0';
    const rows = await this.sql.getAll(
      `SELECT * FROM event_topics WHERE ${where} ORDER BY created_at ASC`
    );
    return rows.map(mapTopicRow);
  }

  async getTopicById(id: string): Promise<EventTopic | null> {
    const row = await this.sql.getFirst(
      'SELECT * FROM event_topics WHERE id = ? AND deleted_at IS NULL',
      [id]
    );
    return row ? mapTopicRow(row) : null;
  }

  async upsertTopic(topic: EventTopic): Promise<void> {
    await this.sql.run(
      `INSERT INTO event_topics (
        id, name, icon, color_token, severity_scale, quick_tags_json,
        enabled_providers_json, is_archived, created_at,
        updated_at, deleted_at, device_id, sync_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        icon = excluded.icon,
        color_token = excluded.color_token,
        severity_scale = excluded.severity_scale,
        quick_tags_json = excluded.quick_tags_json,
        enabled_providers_json = excluded.enabled_providers_json,
        is_archived = excluded.is_archived,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id,
        sync_version = excluded.sync_version`,
      [
        topic.id,
        topic.name,
        topic.icon,
        topic.colorToken,
        topic.severityScale,
        JSON.stringify(topic.quickTags),
        JSON.stringify(topic.enabledProviders),
        topic.isArchived ? 1 : 0,
        topic.createdAt,
        topic.updatedAt,
        topic.deletedAt,
        topic.deviceId,
        topic.syncVersion,
      ]
    );
  }

  async softDeleteTopic(id: string, nowMs: number = Date.now()): Promise<void> {
    const deviceId = await this.getDeviceId();
    await this.sql.run(
      `UPDATE event_topics
       SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1
       WHERE id = ?`,
      [nowMs, nowMs, deviceId, id]
    );
    await this.sql.run(
      `UPDATE event_entries
       SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1
       WHERE topic_id = ? AND deleted_at IS NULL`,
      [nowMs, nowMs, deviceId, id]
    );
    await this.sql.run(
      `UPDATE reminder_rules
       SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1
       WHERE topic_id = ? AND deleted_at IS NULL`,
      [nowMs, nowMs, deviceId, id]
    );
  }

  async listEntries(options?: {
    topicId?: string;
    startMs?: number;
    endMs?: number;
    limit?: number;
  }): Promise<EventEntry[]> {
    const clauses: string[] = ['deleted_at IS NULL'];
    const params: SqlParam[] = [];

    if (options?.topicId) {
      clauses.push('topic_id = ?');
      params.push(options.topicId);
    }
    if (options?.startMs != null) {
      clauses.push('occurred_at >= ?');
      params.push(options.startMs);
    }
    if (options?.endMs != null) {
      clauses.push('occurred_at <= ?');
      params.push(options.endMs);
    }

    let query = `SELECT * FROM event_entries WHERE ${clauses.join(' AND ')} ORDER BY occurred_at DESC, recorded_at DESC`;
    if (options?.limit != null) {
      query += ' LIMIT ?';
      params.push(options.limit);
    }

    const rows = await this.sql.getAll(query, params);
    return rows.map(mapEntryRow);
  }

  async getEntryById(id: string): Promise<EventEntry | null> {
    const row = await this.sql.getFirst(
      'SELECT * FROM event_entries WHERE id = ? AND deleted_at IS NULL',
      [id]
    );
    return row ? mapEntryRow(row) : null;
  }

  async upsertEntry(entry: EventEntry): Promise<void> {
    await this.sql.run(
      `INSERT INTO event_entries (
        id, topic_id, occurred_at, recorded_at, is_backfill, severity,
        tags_json, note, enrichment_status,
        updated_at, deleted_at, device_id, sync_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        topic_id = excluded.topic_id,
        occurred_at = excluded.occurred_at,
        recorded_at = excluded.recorded_at,
        is_backfill = excluded.is_backfill,
        severity = excluded.severity,
        tags_json = excluded.tags_json,
        note = excluded.note,
        enrichment_status = excluded.enrichment_status,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id,
        sync_version = excluded.sync_version`,
      [
        entry.id,
        entry.topicId,
        entry.occurredAt,
        entry.recordedAt,
        entry.isBackfill ? 1 : 0,
        entry.severity,
        JSON.stringify(entry.tags),
        entry.note,
        entry.enrichmentStatus,
        entry.updatedAt,
        entry.deletedAt,
        entry.deviceId,
        entry.syncVersion,
      ]
    );
  }

  async softDeleteEntry(id: string, nowMs: number = Date.now()): Promise<void> {
    const deviceId = await this.getDeviceId();
    await this.sql.run(
      `UPDATE event_entries
       SET deleted_at = ?, updated_at = ?, device_id = ?, sync_version = sync_version + 1
       WHERE id = ?`,
      [nowMs, nowMs, deviceId, id]
    );
  }

  async listPendingEnrichmentEntries(limit = 20): Promise<EventEntry[]> {
    const rows = await this.sql.getAll(
      `SELECT * FROM event_entries
       WHERE deleted_at IS NULL AND enrichment_status = 'pending'
       ORDER BY recorded_at ASC
       LIMIT ?`,
      [limit]
    );
    return rows.map(mapEntryRow);
  }

  async listContextsByEntryIds(entryIds: string[]): Promise<ContextSnapshot[]> {
    if (entryIds.length === 0) return [];
    const chunkSize = 500;
    const out: ContextSnapshot[] = [];
    for (let i = 0; i < entryIds.length; i += chunkSize) {
      const chunk = entryIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await this.sql.getAll(
        `SELECT * FROM context_snapshots
         WHERE deleted_at IS NULL AND entry_id IN (${placeholders})
         ORDER BY captured_at DESC`,
        chunk
      );
      for (const r of rows) out.push(mapContextRow(r));
    }
    out.sort((a, b) => b.capturedAt - a.capturedAt);
    return out;
  }

  async upsertContextSnapshot(snapshot: ContextSnapshot): Promise<void> {
    await this.sql.run(
      `INSERT INTO context_snapshots (
        id, entry_id, provider_key, source_mode, captured_at,
        latitude, longitude, location_label,
        temperature_c, humidity_pct, pressure_hpa, temp_delta_24h_c,
        aqi, pm25, weather_code, raw_payload_json,
        updated_at, deleted_at, device_id, sync_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(entry_id, provider_key) DO UPDATE SET
        id = excluded.id,
        source_mode = excluded.source_mode,
        captured_at = excluded.captured_at,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        location_label = excluded.location_label,
        temperature_c = excluded.temperature_c,
        humidity_pct = excluded.humidity_pct,
        pressure_hpa = excluded.pressure_hpa,
        temp_delta_24h_c = excluded.temp_delta_24h_c,
        aqi = excluded.aqi,
        pm25 = excluded.pm25,
        weather_code = excluded.weather_code,
        raw_payload_json = excluded.raw_payload_json,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id,
        sync_version = excluded.sync_version`,
      [
        snapshot.id,
        snapshot.entryId,
        snapshot.providerKey,
        snapshot.sourceMode,
        snapshot.capturedAt,
        snapshot.latitude,
        snapshot.longitude,
        snapshot.locationLabel,
        snapshot.temperatureC,
        snapshot.humidityPct,
        snapshot.pressureHpa,
        snapshot.tempDelta24hC,
        snapshot.aqi,
        snapshot.pm25,
        snapshot.weatherCode,
        snapshot.rawPayloadJson,
        snapshot.updatedAt,
        snapshot.deletedAt,
        snapshot.deviceId,
        snapshot.syncVersion,
      ]
    );
  }

  async listReminderRules(): Promise<ReminderRule[]> {
    const rows = await this.sql.getAll(
      'SELECT * FROM reminder_rules WHERE deleted_at IS NULL ORDER BY updated_at DESC'
    );
    return rows.map(mapReminderRow);
  }

  async upsertReminderRule(rule: ReminderRule): Promise<void> {
    await this.sql.run(
      `INSERT INTO reminder_rules (
        id, topic_id, enabled, strategy, trigger_time_hhmm, lookback_hours,
        updated_at, deleted_at, device_id, sync_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        topic_id = excluded.topic_id,
        enabled = excluded.enabled,
        strategy = excluded.strategy,
        trigger_time_hhmm = excluded.trigger_time_hhmm,
        lookback_hours = excluded.lookback_hours,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id,
        sync_version = excluded.sync_version`,
      [
        rule.id,
        rule.topicId,
        rule.enabled ? 1 : 0,
        rule.strategy,
        rule.triggerTimeHhmm,
        rule.lookbackHours,
        rule.updatedAt,
        rule.deletedAt,
        rule.deviceId,
        rule.syncVersion,
      ]
    );
  }

  async listReports(topicId?: string): Promise<AnalysisReport[]> {
    if (topicId) {
      const rows = await this.sql.getAll(
        'SELECT * FROM analysis_reports WHERE deleted_at IS NULL AND topic_id = ? ORDER BY created_at DESC',
        [topicId]
      );
      return rows.map(mapReportRow);
    }
    const rows = await this.sql.getAll(
      'SELECT * FROM analysis_reports WHERE deleted_at IS NULL ORDER BY created_at DESC'
    );
    return rows.map(mapReportRow);
  }

  async upsertReport(report: AnalysisReport): Promise<void> {
    await this.sql.run(
      `INSERT INTO analysis_reports (
        id, topic_id, period_type, period_key, engine_type, model_name,
        summary_json, markdown_content, created_at,
        updated_at, deleted_at, device_id, sync_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        topic_id = excluded.topic_id,
        period_type = excluded.period_type,
        period_key = excluded.period_key,
        engine_type = excluded.engine_type,
        model_name = excluded.model_name,
        summary_json = excluded.summary_json,
        markdown_content = excluded.markdown_content,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at,
        device_id = excluded.device_id,
        sync_version = excluded.sync_version`,
      [
        report.id,
        report.topicId,
        report.periodType,
        report.periodKey,
        report.engineType,
        report.modelName,
        report.summaryJson,
        report.markdownContent,
        report.createdAt,
        report.updatedAt,
        report.deletedAt,
        report.deviceId,
        report.syncVersion,
      ]
    );
  }

  async listWeatherBaselines(
    cityKey: string,
    startDateKey?: string,
    endDateKey?: string
  ): Promise<DailyWeatherBaseline[]> {
    const clauses: string[] = ['deleted_at IS NULL', 'city_key = ?'];
    const params: SqlParam[] = [cityKey];
    if (startDateKey) {
      clauses.push('date_key >= ?');
      params.push(startDateKey);
    }
    if (endDateKey) {
      clauses.push('date_key <= ?');
      params.push(endDateKey);
    }
    const rows = await this.sql.getAll(
      `SELECT * FROM daily_weather_baseline WHERE ${clauses.join(' AND ')} ORDER BY date_key ASC`,
      params
    );
    return rows.map(mapBaselineRow);
  }

  async upsertWeatherBaselines(rows: DailyWeatherBaseline[]): Promise<void> {
    for (const row of rows) {
      await this.sql.run(
        `INSERT INTO daily_weather_baseline (
          id, city_key, date_key, temp_min_c, temp_max_c, temp_delta_c,
          humidity_mean_pct, pm25_mean,
          updated_at, deleted_at, device_id, sync_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(city_key, date_key) DO UPDATE SET
          temp_min_c = excluded.temp_min_c,
          temp_max_c = excluded.temp_max_c,
          temp_delta_c = excluded.temp_delta_c,
          humidity_mean_pct = excluded.humidity_mean_pct,
          pm25_mean = excluded.pm25_mean,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at,
          device_id = excluded.device_id,
          sync_version = excluded.sync_version`,
        [
          row.id,
          row.cityKey,
          row.dateKey,
          row.tempMinC,
          row.tempMaxC,
          row.tempDeltaC,
          row.humidityMeanPct,
          row.pm25Mean,
          row.updatedAt,
          row.deletedAt,
          row.deviceId,
          row.syncVersion,
        ]
      );
    }
  }

  async exportSyncEnvelope(nowMs: number = Date.now()): Promise<SyncEnvelope> {
    const deviceId = await this.getDeviceId();
    // 导出包含软删除墓碑，确保跨设备合并时已删除记录不会复活
    const [topics, entries, contexts, reminders, reports] = await Promise.all([
      this.sql.getAll('SELECT * FROM event_topics'),
      this.sql.getAll('SELECT * FROM event_entries'),
      this.sql.getAll('SELECT * FROM context_snapshots'),
      this.sql.getAll('SELECT * FROM reminder_rules'),
      this.sql.getAll('SELECT * FROM analysis_reports'),
    ]);

    return {
      schemaVersion: 1,
      exportedAt: nowMs,
      deviceId,
      records: {
        topics: topics.map(mapTopicRow),
        entries: entries.map(mapEntryRow),
        contexts: contexts.map(mapContextRow),
        reminders: reminders.map(mapReminderRow),
        reports: reports.map(mapReportRow),
      },
    };
  }

  async mergeSyncEnvelope(envelope: SyncEnvelope): Promise<MergeResult> {
    const result: MergeResult = {
      topicsMerged: 0,
      entriesMerged: 0,
      contextsMerged: 0,
      remindersMerged: 0,
      reportsMerged: 0,
    };

    for (const incoming of envelope.records.topics) {
      const localRow = await this.sql.getFirst(
        'SELECT updated_at, device_id FROM event_topics WHERE id = ?',
        [incoming.id]
      );
      const local = localRow
        ? { updatedAt: Number(localRow.updated_at), deviceId: String(localRow.device_id) }
        : null;
      if (shouldIncomingWin(local, incoming)) {
        await this.upsertTopic(incoming);
        result.topicsMerged += 1;
      }
    }

    for (const incoming of envelope.records.entries) {
      const localRow = await this.sql.getFirst(
        'SELECT updated_at, device_id FROM event_entries WHERE id = ?',
        [incoming.id]
      );
      const local = localRow
        ? { updatedAt: Number(localRow.updated_at), deviceId: String(localRow.device_id) }
        : null;
      if (shouldIncomingWin(local, incoming)) {
        await this.upsertEntry(incoming);
        result.entriesMerged += 1;
      }
    }

    for (const incoming of envelope.records.contexts) {
      const localRow = await this.sql.getFirst(
        'SELECT updated_at, device_id FROM context_snapshots WHERE entry_id = ? AND provider_key = ?',
        [incoming.entryId, incoming.providerKey]
      );
      const local = localRow
        ? { updatedAt: Number(localRow.updated_at), deviceId: String(localRow.device_id) }
        : null;
      if (shouldIncomingWin(local, incoming)) {
        await this.upsertContextSnapshot(incoming);
        result.contextsMerged += 1;
      }
    }

    for (const incoming of envelope.records.reminders) {
      const localRow = await this.sql.getFirst(
        'SELECT updated_at, device_id FROM reminder_rules WHERE id = ?',
        [incoming.id]
      );
      const local = localRow
        ? { updatedAt: Number(localRow.updated_at), deviceId: String(localRow.device_id) }
        : null;
      if (shouldIncomingWin(local, incoming)) {
        await this.upsertReminderRule(incoming);
        result.remindersMerged += 1;
      }
    }

    for (const incoming of envelope.records.reports) {
      const localRow = await this.sql.getFirst(
        'SELECT updated_at, device_id FROM analysis_reports WHERE id = ?',
        [incoming.id]
      );
      const local = localRow
        ? { updatedAt: Number(localRow.updated_at), deviceId: String(localRow.device_id) }
        : null;
      if (shouldIncomingWin(local, incoming)) {
        await this.upsertReport(incoming);
        result.reportsMerged += 1;
      }
    }

    return result;
  }
}
