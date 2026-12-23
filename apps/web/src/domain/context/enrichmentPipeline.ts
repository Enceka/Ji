import type { ContextSnapshot, JiStore } from '@/db/types';
import { uuidv7 } from '@/db/uuidv7';
import type { ContextProvider, LocationResolver, MergedContextSummary, ResolvedLocation } from './types';
import { wmoCodeToChinese } from './weatherCodes';

/**
 * 合并同一记录下多个 Provider（天气 + AQI）的快照为统一展示结构
 */
export function mergeContextSnapshots(snapshots: ContextSnapshot[]): MergedContextSummary | null {
  if (snapshots.length === 0) return null;

  let locationLabel: string | null = null;
  let weatherCode: string | null = null;
  let temperatureC: number | null = null;
  let humidityPct: number | null = null;
  let pressureHpa: number | null = null;
  let tempDelta24hC: number | null = null;
  let aqi: number | null = null;
  let pm25: number | null = null;
  let sourceMode: ContextSnapshot['sourceMode'] | null = null;

  for (const s of snapshots) {
    if (locationLabel == null && s.locationLabel != null) locationLabel = s.locationLabel;
    if (weatherCode == null && s.weatherCode != null) weatherCode = s.weatherCode;
    if (temperatureC == null && s.temperatureC != null) temperatureC = s.temperatureC;
    if (humidityPct == null && s.humidityPct != null) humidityPct = s.humidityPct;
    if (pressureHpa == null && s.pressureHpa != null) pressureHpa = s.pressureHpa;
    if (tempDelta24hC == null && s.tempDelta24hC != null) tempDelta24hC = s.tempDelta24hC;
    if (aqi == null && s.aqi != null) aqi = s.aqi;
    if (pm25 == null && s.pm25 != null) pm25 = s.pm25;
    if (sourceMode == null) sourceMode = s.sourceMode;
  }

  return {
    locationLabel,
    weatherText: wmoCodeToChinese(weatherCode),
    temperatureC,
    humidityPct,
    pressureHpa,
    tempDelta24hC,
    aqi,
    pm25,
    sourceMode,
  };
}

/**
 * 非阻塞异步上下文采集与离线补齐管道（纯 TypeScript，平台无关）
 */
export class ContextEnrichmentPipeline {
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly store: JiStore,
    private readonly locationResolver: LocationResolver,
    private readonly providers: ContextProvider[]
  ) {}

  async enrichEntry(
    entryId: string,
    nowMs: number = Date.now(),
    overrideLocation?: ResolvedLocation
  ): Promise<boolean> {
    if (this.inFlight.has(entryId)) return false;
    this.inFlight.add(entryId);

    try {
      const entry = await this.store.getEntryById(entryId);
      if (!entry) return false;

      const topic = await this.store.getTopicById(entry.topicId);
      const enabledKeys = topic?.enabledProviders?.length
        ? new Set(topic.enabledProviders)
        : null;

      const activeProviders = enabledKeys
        ? this.providers.filter((p) => enabledKeys.has(p.key))
        : this.providers;

      if (activeProviders.length === 0) return false;

      const location = overrideLocation ?? (await this.locationResolver.resolve());
      const deviceId = await this.store.getDeviceId();

      const results = await Promise.allSettled(
        activeProviders.map((provider) =>
          provider.fetch({
            entryId: entry.id,
            occurredAt: entry.occurredAt,
            nowMs,
            location,
          })
        )
      );

      let savedCount = 0;
      for (const result of results) {
        if (result.status !== 'fulfilled' || !result.value) continue;
        const data = result.value;
        const snapshot: ContextSnapshot = {
          id: uuidv7(nowMs),
          entryId: entry.id,
          providerKey: data.providerKey,
          sourceMode: data.sourceMode,
          capturedAt: data.capturedAt,
          latitude: data.latitude,
          longitude: data.longitude,
          locationLabel: data.locationLabel,
          temperatureC: data.temperatureC ?? null,
          humidityPct: data.humidityPct ?? null,
          pressureHpa: data.pressureHpa ?? null,
          tempDelta24hC: data.tempDelta24hC ?? null,
          aqi: data.aqi ?? null,
          pm25: data.pm25 ?? null,
          weatherCode: data.weatherCode ?? null,
          rawPayloadJson: data.rawPayloadJson ?? null,
          updatedAt: nowMs,
          deletedAt: null,
          deviceId,
          syncVersion: 1,
        };
        await this.store.upsertContextSnapshot(snapshot);
        savedCount += 1;
      }

      if (savedCount > 0) {
        await this.store.upsertEntry({
          ...entry,
          enrichmentStatus: 'done',
          updatedAt: nowMs,
          deviceId,
          syncVersion: entry.syncVersion + 1,
        });
        return true;
      }

      // 全部 Provider 失败（如断网）时保持 pending，便于恢复联网或重启后自动重试
      return false;
    } finally {
      this.inFlight.delete(entryId);
    }
  }

  async processPendingQueue(limit = 10, nowMs: number = Date.now()): Promise<number> {
    const pending = await this.store.listPendingEnrichmentEntries(limit);
    let succeeded = 0;
    for (const entry of pending) {
      const ok = await this.enrichEntry(entry.id, nowMs);
      if (ok) succeeded += 1;
    }
    return succeeded;
  }
}
