import type { ContextSnapshot, JiStore } from '@/db/types';
import { uuidv7 } from '@/db/uuidv7';
import type {
  ContextProvider,
  ExtendedContextMetrics,
  LocationResolver,
  MergedContextSummary,
  ResolvedLocation,
} from './types';
import { wmoCodeToChinese } from './weatherCodes';

function parseExtendedMetrics(raw: string | null | undefined): ExtendedContextMetrics {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const num = (k: string): number | null =>
      typeof obj[k] === 'number' && Number.isFinite(obj[k]) ? (obj[k] as number) : null;
    const str = (k: string): string | null =>
      typeof obj[k] === 'string' && obj[k].trim().length > 0 ? (obj[k] as string).trim() : null;
    return {
      apparentTempC: num('apparentTempC'),
      dewPointC: num('dewPointC'),
      pressureDelta24hHpa: num('pressureDelta24hHpa'),
      windSpeedKmh: num('windSpeedKmh'),
      precipitationMm: num('precipitationMm'),
      pm10: num('pm10'),
      dust: num('dust'),
      ozone: num('ozone'),
      no2: num('no2'),
      uvIndex: num('uvIndex'),
      weatherText: str('weatherText'),
      allergyLevel: num('allergyLevel'),
      allergyCategory: str('allergyCategory'),
      fluLevel: num('fluLevel'),
      fluCategory: str('fluCategory'),
      sleepHours: num('sleepHours'),
      steps: num('steps'),
      restingHr: num('restingHr'),
    };
  } catch {
    return {};
  }
}

/**
 * 合并同一记录下多个 Provider（和风实时优先 + Open-Meteo 天气/AQI 补全）的快照为统一展示结构
 */
export function mergeContextSnapshots(snapshots: ContextSnapshot[]): MergedContextSummary | null {
  if (snapshots.length === 0) return null;

  // 优先读取 qweather_live（国内精细实况与过敏指数），其余字段由 Open-Meteo 与系统健康快照补齐
  const ordered = [...snapshots].sort((a, b) => {
    const rank = (k: string) => (k === 'qweather_live' ? 0 : k === 'device_health' ? 2 : 1);
    return rank(a.providerKey) - rank(b.providerKey);
  });

  let locationLabel: string | null = null;
  let weatherCode: string | null = null;
  let weatherTextOverride: string | null = null;
  let temperatureC: number | null = null;
  let humidityPct: number | null = null;
  let pressureHpa: number | null = null;
  let tempDelta24hC: number | null = null;
  let aqi: number | null = null;
  let pm25: number | null = null;
  let sourceMode: ContextSnapshot['sourceMode'] | null = null;
  let apparentTempC: number | null = null;
  let dewPointC: number | null = null;
  let pressureDelta24hHpa: number | null = null;
  let windSpeedKmh: number | null = null;
  let precipitationMm: number | null = null;
  let pm10: number | null = null;
  let dust: number | null = null;
  let ozone: number | null = null;
  let no2: number | null = null;
  let uvIndex: number | null = null;
  let allergyLevel: number | null = null;
  let allergyCategory: string | null = null;
  let fluLevel: number | null = null;
  let fluCategory: string | null = null;
  let sleepHours: number | null = null;
  let steps: number | null = null;
  let restingHr: number | null = null;

  for (const s of ordered) {
    if (locationLabel == null && s.locationLabel != null) locationLabel = s.locationLabel;
    if (weatherCode == null && s.weatherCode != null) weatherCode = s.weatherCode;
    if (temperatureC == null && s.temperatureC != null) temperatureC = s.temperatureC;
    if (humidityPct == null && s.humidityPct != null) humidityPct = s.humidityPct;
    if (pressureHpa == null && s.pressureHpa != null) pressureHpa = s.pressureHpa;
    if (tempDelta24hC == null && s.tempDelta24hC != null) tempDelta24hC = s.tempDelta24hC;
    if (aqi == null && s.aqi != null) aqi = s.aqi;
    if (pm25 == null && s.pm25 != null) pm25 = s.pm25;
    if (sourceMode == null) sourceMode = s.sourceMode;

    const ext = parseExtendedMetrics(s.rawPayloadJson);
    if (weatherTextOverride == null && ext.weatherText != null) weatherTextOverride = ext.weatherText;
    if (apparentTempC == null && ext.apparentTempC != null) apparentTempC = ext.apparentTempC;
    if (dewPointC == null && ext.dewPointC != null) dewPointC = ext.dewPointC;
    if (pressureDelta24hHpa == null && ext.pressureDelta24hHpa != null) {
      pressureDelta24hHpa = ext.pressureDelta24hHpa;
    }
    if (windSpeedKmh == null && ext.windSpeedKmh != null) windSpeedKmh = ext.windSpeedKmh;
    if (precipitationMm == null && ext.precipitationMm != null) precipitationMm = ext.precipitationMm;
    if (pm10 == null && ext.pm10 != null) pm10 = ext.pm10;
    if (dust == null && ext.dust != null) dust = ext.dust;
    if (ozone == null && ext.ozone != null) ozone = ext.ozone;
    if (no2 == null && ext.no2 != null) no2 = ext.no2;
    if (uvIndex == null && ext.uvIndex != null) uvIndex = ext.uvIndex;
    if (allergyLevel == null && ext.allergyLevel != null) allergyLevel = ext.allergyLevel;
    if (allergyCategory == null && ext.allergyCategory != null) allergyCategory = ext.allergyCategory;
    if (fluLevel == null && ext.fluLevel != null) fluLevel = ext.fluLevel;
    if (fluCategory == null && ext.fluCategory != null) fluCategory = ext.fluCategory;
    if (sleepHours == null && ext.sleepHours != null) sleepHours = ext.sleepHours;
    if (steps == null && ext.steps != null) steps = Math.round(ext.steps);
    if (restingHr == null && ext.restingHr != null) restingHr = Math.round(ext.restingHr);
  }

  return {
    locationLabel,
    weatherText: weatherTextOverride ?? wmoCodeToChinese(weatherCode),
    temperatureC,
    humidityPct,
    pressureHpa,
    tempDelta24hC,
    aqi,
    pm25,
    sourceMode,
    apparentTempC,
    dewPointC,
    pressureDelta24hHpa,
    windSpeedKmh,
    precipitationMm,
    pm10,
    dust,
    ozone,
    no2,
    uvIndex,
    allergyLevel,
    allergyCategory,
    fluLevel,
    fluCategory,
    sleepHours,
    steps,
    restingHr,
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
        ? this.providers.filter((p) => enabledKeys.has(p.key) || p.key === 'qweather_live')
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
