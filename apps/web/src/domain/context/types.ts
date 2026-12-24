import type { ContextSourceMode } from '@/db/types';

export interface ResolvedLocation {
  latitude: number;
  longitude: number;
  label: string;
  source: 'gps' | 'city_preset';
}

export interface LocationResolver {
  resolve(): Promise<ResolvedLocation>;
}

export interface HttpResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type HttpFetcher = (
  url: string,
  init?: { headers?: Record<string, string> }
) => Promise<HttpResponseLike>;

export interface QWeatherConfig {
  apiHost: string;
  apiKey: string;
}

export const DEFAULT_QWEATHER_CONFIG: QWeatherConfig = {
  apiHost: '',
  apiKey: '',
};

export interface ExtendedContextMetrics {
  apparentTempC?: number | null;
  dewPointC?: number | null;
  pressureDelta24hHpa?: number | null;
  windSpeedKmh?: number | null;
  precipitationMm?: number | null;
  pm10?: number | null;
  dust?: number | null;
  ozone?: number | null;
  no2?: number | null;
  uvIndex?: number | null;
  weatherText?: string | null;
  allergyLevel?: number | null;
  allergyCategory?: string | null;
  fluLevel?: number | null;
  fluCategory?: string | null;
  sleepHours?: number | null;
  steps?: number | null;
  restingHr?: number | null;
}

export interface ContextQuery {
  entryId: string;
  occurredAt: number;
  nowMs: number;
  location: ResolvedLocation;
}

export interface ContextData {
  providerKey: string;
  sourceMode: ContextSourceMode;
  capturedAt: number;
  latitude: number;
  longitude: number;
  locationLabel: string;
  temperatureC?: number | null;
  humidityPct?: number | null;
  pressureHpa?: number | null;
  tempDelta24hC?: number | null;
  aqi?: number | null;
  pm25?: number | null;
  weatherCode?: string | null;
  rawPayloadJson?: string | null;
}

export interface ContextProvider {
  readonly key: string;
  fetch(query: ContextQuery): Promise<ContextData | null>;
}

export interface MergedContextSummary {
  locationLabel: string | null;
  weatherText: string | null;
  temperatureC: number | null;
  humidityPct: number | null;
  pressureHpa: number | null;
  tempDelta24hC: number | null;
  aqi: number | null;
  pm25: number | null;
  sourceMode: ContextSourceMode | null;
  apparentTempC?: number | null;
  dewPointC?: number | null;
  pressureDelta24hHpa?: number | null;
  windSpeedKmh?: number | null;
  precipitationMm?: number | null;
  pm10?: number | null;
  dust?: number | null;
  ozone?: number | null;
  no2?: number | null;
  uvIndex?: number | null;
  allergyLevel?: number | null;
  allergyCategory?: string | null;
  fluLevel?: number | null;
  fluCategory?: string | null;
  sleepHours?: number | null;
  steps?: number | null;
  restingHr?: number | null;
}
