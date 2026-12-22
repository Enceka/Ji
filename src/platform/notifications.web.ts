import type {
  NotificationScheduler,
  ScheduledReminderTrigger,
} from '@/domain/reminders/reminderService';

/**
 * Web 端通知调度器降级实现（.web.ts 平台隔离）：
 * Web 端依靠应用内「昨日未记」温和提示条，不引入移动端原生通知模块。
 */
export function createPlatformNotificationScheduler(): NotificationScheduler {
  return {
    async replaceSchedule(_triggers: ScheduledReminderTrigger[]): Promise<void> {
      // No-op on Web
    },
  };
}
