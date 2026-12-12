import type { NotificationCardKey } from '../../config/ui_settings'
import { isViewAllowed } from '../../config/app_store_policy'

export const isNotificationChannelAllowed = (key: NotificationCardKey) =>
  isViewAllowed(key === 'class_reminder' ? 'schedule' : key)

// 近期消息与提醒设置共用渠道定义，打开详情仍交给应用壳处理登录与身份门禁。
export const createNotificationChannels = (openRecentCard: (view: string) => void) => ({
  class_reminder: {
    icon: 'schedule', color: 'icon-sky', title: 'notify.card.classReminder',
    description: 'notify.card.classReminderDesc', open: () => openRecentCard('schedule')
  },
  exams: {
    icon: 'edit_document', color: 'icon-orange', title: 'notify.card.exams',
    description: 'notify.card.examsDesc', open: () => openRecentCard('exams')
  },
  grades: {
    icon: 'school', color: 'icon-accent', title: 'notify.card.grades',
    description: 'notify.card.gradesDesc', open: () => openRecentCard('grades')
  },
  electricity: {
    icon: 'bolt', color: 'icon-teal', title: 'notify.card.electricity',
    description: 'notify.card.electricityDesc', open: () => openRecentCard('electricity')
  },
  school_inbox: {
    icon: 'mail', color: 'icon-indigo', title: 'notify.card.schoolInbox',
    description: 'notify.card.schoolInboxDesc', open: () => openRecentCard('school_inbox')
  },
  chaoxing_inbox: {
    icon: 'mark_email_unread', color: 'icon-teal', title: 'notify.card.chaoxingInbox',
    description: 'notify.card.chaoxingInboxDesc', open: () => openRecentCard('chaoxing_inbox')
  }
} satisfies Record<NotificationCardKey, {
  icon: string; color: string; title: string; description: string; open: () => void
}>)

export type NotificationChannels = ReturnType<typeof createNotificationChannels>
