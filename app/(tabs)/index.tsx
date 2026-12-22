import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { EntryDetailModal } from '@/components/EntryDetailModal';
import { PageContainer } from '@/components/PageContainer';
import { QuickRecordModal, type QuickTimePreset } from '@/components/QuickRecordModal';
import { TopicManageModal } from '@/components/TopicManageModal';
import type { EntryWithContext, EventTopic } from '@/db/types';
import { mergeContextSnapshots } from '@/domain/context/enrichmentPipeline';
import { useAppData } from '@/state/AppContext';
import { useTheme } from '@/theme/ThemeContext';
import { RADII, SEVERITY_LABELS } from '@/theme/tokens';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function formatHeaderDate(now: Date): string {
  return `${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS[now.getDay()]}`;
}

function formatEntryTime(occurredAt: number): string {
  const now = new Date();
  const d = new Date(occurredAt);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay =
    now.getFullYear() === d.getFullYear() &&
    now.getMonth() === d.getMonth() &&
    now.getDate() === d.getDate();
  if (sameDay) return `今天 ${hh}:${mm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

export default function RecordScreen() {
  const { palette } = useTheme();
  const { width } = useWindowDimensions();
  const isWide = width >= 768;
  const {
    ready,
    topics,
    allTopics,
    monthCounts,
    recentEntries,
    yesterdayPrompt,
    defaultCityKey,
    enrichingEntryIds,
    recordEvent,
    updateEntry,
    retryEnrichment,
    createTopic,
    updateTopic,
    deleteEntry,
    dismissYesterdayPrompt,
  } = useAppData();

  const [activeTopic, setActiveTopic] = useState<EventTopic | null>(null);
  const [timePreset, setTimePreset] = useState<QuickTimePreset>('now');
  const [manageVisible, setManageVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<EntryWithContext | null>(null);

  const headerDate = useMemo(() => formatHeaderDate(new Date()), []);

  const openQuickLog = (topic: EventTopic, preset: QuickTimePreset = 'now') => {
    setActiveTopic(topic);
    setTimePreset(preset);
  };

  // Keep detail modal synced with fresh weather after refetch
  const liveEditingItem = useMemo(() => {
    if (!editingItem) return null;
    return recentEntries.find((x) => x.entry.id === editingItem.entry.id) ?? editingItem;
  }, [editingItem, recentEntries]);

  if (!ready) {
    return (
      <PageContainer>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={palette.accent} />
        </View>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      {/* 顶栏 */}
      <View style={styles.header}>
        <View>
          <Text style={[styles.dateText, { color: palette.textTertiary }]}>{headerDate}</Text>
          <Text style={[styles.title, { color: palette.textPrimary }]}>记</Text>
        </View>
        {topics[0] && (
          <Pressable
            onPress={() => openQuickLog(topics[0], 'now')}
            style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
          >
            <Text style={styles.primaryBtnText}>＋ 记一笔</Text>
          </Pressable>
        )}
      </View>

      {/* 温和的昨日补记条 */}
      {yesterdayPrompt && (
        <View
          style={[
            styles.backfillBanner,
            { backgroundColor: palette.warmBg, borderColor: palette.warmBorder },
          ]}
        >
          <View style={styles.flexOne}>
            <Text style={[styles.backfillTitle, { color: palette.warmText }]}>
              昨日未记「{yesterdayPrompt.topic.name}」
            </Text>
            <Text style={[styles.backfillSub, { color: palette.warmText }]}>
              补记自动附带昨日天气
            </Text>
          </View>
          <View style={styles.backfillActions}>
            <Pressable
              onPress={() => openQuickLog(yesterdayPrompt.topic, 'yesterday')}
              style={[styles.warmBtn, { backgroundColor: palette.warmText }]}
            >
              <Text style={styles.warmBtnText}>补记</Text>
            </Pressable>
            <Pressable onPress={() => void dismissYesterdayPrompt()} style={styles.warmLink}>
              <Text style={{ fontSize: 12, color: palette.warmText }}>无事</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* 常用事件 */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionLabel, { color: palette.textTertiary }]}>常用事件</Text>
        <Pressable onPress={() => setManageVisible(true)}>
          <Text style={[styles.sectionAction, { color: palette.accentText }]}>管理</Text>
        </Pressable>
      </View>

      <View style={[styles.topicGrid, { gap: 10 }]}>
        {topics.map((topic, idx) => (
          <Pressable
            key={topic.id}
            onPress={() => openQuickLog(topic, 'now')}
            style={[
              styles.topicCard,
              {
                width: isWide ? '31.8%' : '48.2%',
                backgroundColor: palette.bgSurface,
                borderColor: idx === 0 ? palette.accent : palette.borderSubtle,
              },
            ]}
          >
            <View style={styles.topicHead}>
              <View style={[styles.topicIconBox, { backgroundColor: palette.bgSubtle }]}>
                <Text style={{ fontSize: 15 }}>{topic.icon}</Text>
              </View>
              <View style={[styles.topicPlus, { backgroundColor: palette.accentSoft }]}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: palette.accentText }}>＋</Text>
              </View>
            </View>
            <Text style={[styles.topicName, { color: palette.textPrimary }]} numberOfLines={1}>
              {topic.name}
            </Text>
            <Text style={[styles.topicMeta, { color: palette.textTertiary }]}>
              本月 {monthCounts[topic.id] ?? 0} 次
            </Text>
          </Pressable>
        ))}
      </View>

      {/* 近期记录 */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionLabel, { color: palette.textTertiary }]}>近期</Text>
        <Text style={[styles.sectionMeta, { color: palette.textTertiary }]}>
          {recentEntries.length} 条
        </Text>
      </View>

      {recentEntries.length === 0 ? (
        <View
          style={[
            styles.emptyCard,
            { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
          ]}
        >
          <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>还没有记录</Text>
          <Text style={[styles.emptySub, { color: palette.textTertiary }]}>
            点上方任意事件，3 秒记下一笔
          </Text>
        </View>
      ) : (
        recentEntries.map((item) => {
          const { entry, topic, contexts } = item;
          const sevColor = palette.severity[Math.min(5, Math.max(1, entry.severity))];
          const weather = mergeContextSnapshots(contexts);
          const isFetching = Boolean(enrichingEntryIds[entry.id]);
          return (
            <Pressable
              key={entry.id}
              onPress={() => setEditingItem(item)}
              style={[
                styles.entryCard,
                { backgroundColor: palette.bgSurface, borderColor: palette.borderSubtle },
              ]}
            >
              <View style={styles.entryTop}>
                <View style={styles.entryTitleGroup}>
                  <View style={[styles.sevDot, { backgroundColor: sevColor }]} />
                  <Text style={[styles.entryTopic, { color: palette.textPrimary }]}>
                    {topic?.name ?? '事件'}
                  </Text>
                  {(topic?.severityScale ?? 5) > 1 && (
                    <View style={[styles.sevBadge, { backgroundColor: palette.bgSubtle }]}>
                      <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                        {entry.severity}级 · {SEVERITY_LABELS[entry.severity] ?? ''}
                      </Text>
                    </View>
                  )}
                  {entry.isBackfill && (
                    <View
                      style={[
                        styles.backfillBadge,
                        { backgroundColor: palette.warmBg, borderColor: palette.warmBorder },
                      ]}
                    >
                      <Text style={{ fontSize: 10, color: palette.warmText }}>补记</Text>
                    </View>
                  )}
                </View>
                <Text style={[styles.entryTime, { color: palette.textTertiary }]}>
                  {formatEntryTime(entry.occurredAt)}
                </Text>
              </View>

              {entry.tags.length > 0 && (
                <View style={styles.tagRow}>
                  {entry.tags.map((tag) => (
                    <View
                      key={tag}
                      style={[styles.tagPill, { backgroundColor: palette.bgSubtle }]}
                    >
                      <Text style={{ fontSize: 11, color: palette.textSecondary }}>{tag}</Text>
                    </View>
                  ))}
                </View>
              )}

              {entry.note.length > 0 && (
                <Text style={[styles.entryNote, { color: palette.textPrimary }]}>{entry.note}</Text>
              )}

              <View style={[styles.ctxRow, { borderTopColor: palette.borderSubtle }]}>
                <View style={styles.ctxChips}>
                  {weather ? (
                    <>
                      {weather.locationLabel && (
                        <View style={[styles.ctxChip, { backgroundColor: palette.bgSubtle }]}>
                          <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                            {weather.locationLabel}
                          </Text>
                        </View>
                      )}
                      {(weather.weatherText || weather.temperatureC != null) && (
                        <View style={[styles.ctxChip, { backgroundColor: palette.bgSubtle }]}>
                          <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                            {[
                              weather.weatherText,
                              weather.temperatureC != null
                                ? `${Math.round(weather.temperatureC)}°C`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(' ')}
                          </Text>
                        </View>
                      )}
                      {weather.humidityPct != null && (
                        <View style={[styles.ctxChip, { backgroundColor: palette.bgSubtle }]}>
                          <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                            湿度 {Math.round(weather.humidityPct)}%
                          </Text>
                        </View>
                      )}
                      {weather.tempDelta24hC != null && (
                        <View style={[styles.ctxChip, { backgroundColor: palette.bgSubtle }]}>
                          <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                            温差 {Math.round(weather.tempDelta24hC)}°C
                          </Text>
                        </View>
                      )}
                      {weather.pm25 != null && (
                        <View style={[styles.ctxChip, { backgroundColor: palette.bgSubtle }]}>
                          <Text style={{ fontSize: 11, color: palette.textSecondary }}>
                            PM2.5 {Math.round(weather.pm25)}
                          </Text>
                        </View>
                      )}
                    </>
                  ) : (
                    <Pressable
                      disabled={isFetching}
                      onPress={(e) => {
                        e.stopPropagation();
                        void retryEnrichment(entry.id);
                      }}
                      style={[styles.ctxChip, { backgroundColor: palette.accentSoft }]}
                    >
                      <Text style={{ fontSize: 11, color: palette.accentText }}>
                        {isFetching ? '获取天气中…' : '补充天气'}
                      </Text>
                    </Pressable>
                  )}
                </View>

                <Text style={{ fontSize: 11, color: palette.textTertiary }}>编辑 ›</Text>
              </View>
            </Pressable>
          );
        })
      )}

      <QuickRecordModal
        visible={activeTopic !== null}
        topic={activeTopic}
        initialTimePreset={timePreset}
        defaultCityKey={defaultCityKey}
        onClose={() => setActiveTopic(null)}
        onSubmit={recordEvent}
      />

      <EntryDetailModal
        visible={liveEditingItem !== null}
        item={liveEditingItem}
        onClose={() => setEditingItem(null)}
        onSave={updateEntry}
        onRefetchWeather={retryEnrichment}
        onDelete={deleteEntry}
      />

      <TopicManageModal
        visible={manageVisible}
        topics={allTopics}
        onClose={() => setManageVisible(false)}
        onUpdateTopic={updateTopic}
        onCreateTopic={async (input) => {
          await createTopic(input);
        }}
      />
    </PageContainer>
  );
}

const styles = StyleSheet.create({
  loadingWrap: {
    paddingVertical: 80,
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  dateText: {
    fontSize: 12,
    marginBottom: 2,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
  },
  primaryBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  backfillBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  flexOne: {
    flex: 1,
  },
  backfillTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  backfillSub: {
    fontSize: 11,
    opacity: 0.82,
    marginTop: 2,
  },
  backfillActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  warmBtn: {
    borderRadius: RADII.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  warmBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  warmLink: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 9,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  sectionAction: {
    fontSize: 12,
    fontWeight: '600',
  },
  sectionMeta: {
    fontSize: 12,
  },
  topicGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 6,
  },
  topicCard: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: 13,
  },
  topicHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  topicIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topicPlus: {
    width: 22,
    height: 22,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topicName: {
    fontSize: 15,
    fontWeight: '600',
  },
  topicMeta: {
    fontSize: 11,
    marginTop: 2,
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingVertical: 32,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 4,
  },
  emptySub: {
    fontSize: 12,
  },
  entryCard: {
    borderWidth: 1,
    borderRadius: RADII.md,
    padding: 14,
    marginBottom: 10,
  },
  entryTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  entryTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    flex: 1,
  },
  sevDot: {
    width: 8,
    height: 8,
    borderRadius: RADII.pill,
  },
  entryTopic: {
    fontSize: 14,
    fontWeight: '600',
  },
  sevBadge: {
    borderRadius: RADII.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  backfillBadge: {
    borderWidth: 1,
    borderRadius: RADII.pill,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  entryTime: {
    fontSize: 11,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  tagPill: {
    borderRadius: RADII.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  entryNote: {
    fontSize: 13,
    lineHeight: 20,
    marginBottom: 8,
  },
  ctxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderTopWidth: 1,
    paddingTop: 9,
  },
  ctxChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
  ctxChip: {
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
});
