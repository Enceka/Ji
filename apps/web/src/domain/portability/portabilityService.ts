import type { EntryWithContext, JiStore, MergeResult, SyncEnvelope } from '@/db/types';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';

function formatIsoLocal(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value == null) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportEntriesToCsv(items: EntryWithContext[]): string {
  const headers = [
    '发生时间',
    '记录时间',
    '补记',
    '事件',
    '程度',
    '标签',
    '备注',
    '城市',
    '天气',
    '温度(°C)',
    '湿度(%)',
    '24h温差(°C)',
    'PM2.5',
    'AQI',
    'PM10',
    '扬沙',
    '臭氧',
    '24h气压变化(hPa)',
    '露点(°C)',
    '紫外线',
    '过敏指数',
    '睡眠(h)',
    '步数',
    '静息心率',
  ];

  const rows = items.map(({ entry, topic, contexts }) => {
    const ctx = mergeContextSnapshots(contexts);
    return [
      formatIsoLocal(entry.occurredAt),
      formatIsoLocal(entry.recordedAt),
      entry.isBackfill ? '是' : '否',
      topic?.name ?? '',
      entry.severity,
      entry.tags.join(' / '),
      entry.note,
      ctx?.locationLabel ?? '',
      ctx?.weatherText ?? '',
      ctx?.temperatureC ?? '',
      ctx?.humidityPct ?? '',
      ctx?.tempDelta24hC ?? '',
      ctx?.pm25 ?? '',
      ctx?.aqi ?? '',
      ctx?.pm10 ?? '',
      ctx?.dust ?? '',
      ctx?.ozone ?? '',
      ctx?.pressureDelta24hHpa ?? '',
      ctx?.dewPointC ?? '',
      ctx?.uvIndex ?? '',
      ctx?.allergyCategory ?? '',
      ctx?.sleepHours ?? '',
      ctx?.steps ?? '',
      ctx?.restingHr ?? '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  // 添加 UTF-8 BOM，确保 Excel 打开中文不乱码
  return `\uFEFF${headers.join(',')}\n${rows.join('\n')}\n`;
}

export function parseAndValidateSyncEnvelope(jsonText: string): SyncEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('备份文件不是有效的 JSON 格式');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('备份文件结构无效');
  }

  const obj = parsed as Partial<SyncEnvelope>;
  if (obj.schemaVersion !== 1 || !obj.records || typeof obj.records !== 'object') {
    throw new Error('不支持的备份版本或缺少记录字段');
  }

  const r = obj.records;
  if (
    !Array.isArray(r.topics) ||
    !Array.isArray(r.entries) ||
    !Array.isArray(r.contexts) ||
    !Array.isArray(r.reminders) ||
    !Array.isArray(r.reports)
  ) {
    throw new Error('备份数据表不完整');
  }

  return obj as SyncEnvelope;
}

export async function importSyncEnvelopeJson(
  store: JiStore,
  jsonText: string
): Promise<MergeResult> {
  const envelope = parseAndValidateSyncEnvelope(jsonText);
  return store.mergeSyncEnvelope(envelope);
}
