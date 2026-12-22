import type {
  NotificationScheduler,
  ScheduledReminderTrigger,
} from '@/domain/reminders/reminderService';

/**
 * 移动端本地通知调度器（iOS / Android，封装 expo-notifications）
 */
export function createPlatformNotificationScheduler(): NotificationScheduler {
  return {
    async replaceSchedule(triggers: ScheduledReminderTrigger[]): Promise<void> {
      try {
        const Notifications = await import('expo-notifications');
        await Notifications.cancelAllScheduledNotificationsAsync();
        if (triggers.length === 0) return;

        const perm = await Notifications.getPermissionsAsync();
        if (perm.status !== 'granted') {
          const req = await Notifications.requestPermissionsAsync();
          if (req.status !== 'granted') return;
        }

        for (const item of triggers) {
          await Notifications.scheduleNotificationAsync({
            content: {
              title: item.title,
              body: item.body,
              data: { targetDateKey: item.targetDateKey },
            },
            trigger: {
              type: Notifications.SchedulableTriggerInputTypes.DATE,
              date: new Date(item.fireAtMs),
            },
          });
        }
      } catch {
        // Ignore notification errors on unsupported simulators/environments
      }
    },
  };
}
