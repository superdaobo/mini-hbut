import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { setAppStoreBuildOverrideForTests, setAppStoreSessionOverrideForTests } from '../../config/app_store_policy'
import type { NotificationSnapshot } from '../../utils/notify_center'
import { createNotificationChannels } from './channels'
import { buildNotificationActivity, selectNotificationSnapshot } from './notificationActivity'
import NotificationActivity from './NotificationActivity.vue'

const checked = new Date(2026, 11, 31, 8, 10)
const dormPath = ['south', 'building', 'floor', 'room']
const snapshot = (overrides: Partial<NotificationSnapshot> = {}): NotificationSnapshot => ({
  studentId: 'A',
  checkedAt: checked.toISOString(),
  grades: { changed: true, total: 1, latestItems: [{ course_name: 'Test course', final_score: '98.765' }] },
  exams: { upcoming: [{ course_name: 'Test exam', exam_date: '2027-01-01', exam_time: '09:00-11:00' }] },
  classReminder: { enabled: true, totalToday: 1, nextCourse: { name: 'Test class', startClock: '08:20', minsUntilStart: 99 } },
  electricity: { selectedPath: dormPath, quantity: 0, acQuantity: null, isDual: true },
  schoolInbox: { enabled: true, total: 3, triggered: 1 },
  chaoxingInbox: { enabled: true, total: 2, triggered: 0 },
  ...overrides
})

afterEach(() => {
  vi.useRealTimers()
  setAppStoreBuildOverrideForTests(null)
  setAppStoreSessionOverrideForTests(null)
})

describe('通知快照可见范围', () => {
  it('忽略未登录、异账号、无效或跳过的快照，允许新账号开始自己的时间线', () => {
    const previous = snapshot()
    expect(selectNotificationSnapshot('', previous)).toBeNull()
    expect(selectNotificationSnapshot('B', previous, previous)).toBeNull()
    expect(selectNotificationSnapshot('A', snapshot({ studentId: 'B' }), previous)).toBe(previous)
    expect(selectNotificationSnapshot('A', snapshot({ skipped: true }))).toBeNull()
    expect(selectNotificationSnapshot('A', snapshot({ checkedAt: 'not a date' }))).toBeNull()
    const other = snapshot({ studentId: 'B', checkedAt: new Date(0).toISOString() })
    expect(selectNotificationSnapshot('B', other, previous)).toBe(other)
  })

  it('旧手动检查即使最后才返回也不会覆盖更新的动态', () => {
    const earlier = snapshot()
    const later = snapshot({ checkedAt: new Date(checked.getTime() + 1).toISOString() })
    expect(selectNotificationSnapshot('A', earlier, later)).toBe(later)
    expect(selectNotificationSnapshot('A', later, earlier)).toBe(later)
  })

  it('不把其他房间电量带入当前卡片，保留真实零值且不把缺失空调读数写成零', () => {
    const card = (path: string[]) =>
      buildNotificationActivity(snapshot(), checked, path).find((item) => item.key === 'electricity')
    expect(card(dormPath)).toMatchObject({ light: 0, ac: null, dual: true })
    expect(card(['south', 'building', 'floor', 'another'])).toBeUndefined()
    expect(card([])).toBeUndefined()
  })
})

describe('按时间解释通知，不改写原始快照', () => {
  it('分钟倒计时按当前时间计算，过点或跨日不继续提示旧课', () => {
    const data = snapshot()
    const classAt = (date: Date) => buildNotificationActivity(data, date, dormPath)
      .find((item) => item.key === 'class_reminder')
    expect(classAt(new Date(2026, 11, 31, 8, 17))?.next?.minutes).toBe(3)
    expect(classAt(new Date(2026, 11, 31, 8, 21))?.next).toBeNull()
    expect(classAt(new Date(2027, 0, 1, 8, 17))).toBeUndefined()
    expect(data.classReminder).toMatchObject({ nextCourse: { minsUntilStart: 99 } })
  })

  it('跨年后重算“明日”与结束时间，保留未标注时段的考试', () => {
    const data = snapshot({ exams: { upcoming: [
      { course_name: 'Earlier', exam_date: '2026-12-30', is_tomorrow: true },
      { course_name: 'Final', exam_date: '2027/1/1', exam_time: '2027-01-01 09:00～11:00' },
      { course_name: 'Pending', exam_date: '2027.1.1' },
      { course_name: 'No end time', exam_date: '2027-01-01', exam_time: '09:00' }
    ] } })
    const examsAt = (date: Date) => buildNotificationActivity(data, date, dormPath)
      .find((item) => item.key === 'exams')
    expect(examsAt(checked)?.tomorrowCount).toBe(3)
    const nextMorning = examsAt(new Date(2027, 0, 1, 10, 30))
    expect(nextMorning?.tomorrowCount).toBe(0)
    expect(nextMorning?.items[0]).toMatchObject({ name: 'Final', time: '09:00～11:00' })
    expect(examsAt(new Date(2027, 0, 1, 11, 1))?.items.map((item) => item.name)).toEqual(['Pending', 'No end time'])
    expect(examsAt(new Date(2027, 0, 2))).toBeUndefined()
  })

  it('先展示有变化的消息，离线快照与来源不符的收件箱不冒充新消息', () => {
    const data = snapshot({
      schoolInbox: { enabled: true, total: 5, triggered: 3, reason: 'offline-snapshot' },
      chaoxingInbox: { enabled: true, triggered: 4, reason: 'source-mismatch' }
    })
    const cards = buildNotificationActivity(data, checked, dormPath)
    expect(cards.map((card) => card.key)).toEqual(['class_reminder', 'exams', 'grades', 'electricity', 'school_inbox'])
    expect(cards[cards.length - 1]).toMatchObject({ priority: false, triggered: 0, offline: true })
  })

  it('无快照及损坏数据安全降级', () => {
    expect(buildNotificationActivity(null, checked, dormPath)).toEqual([])
    expect(buildNotificationActivity(snapshot({
      grades: { latestItems: [null, 12, {}] }, exams: { upcoming: [null] },
      classReminder: null, schoolInbox: [], chaoxingInbox: null,
      electricity: { selectedPath: dormPath, quantity: 'invalid' }
    }), checked, dormPath)).toEqual([])
  })
})

describe('近期消息界面', () => {
  const render = async (data: NotificationSnapshot | null) => {
    vi.useFakeTimers()
    vi.setSystemTime(checked)
    return renderToString(createSSRApp(NotificationActivity, {
      snapshot: data, channels: createNotificationChannels(() => {}), studentId: 'A',
      dormPath, classLeadMinutes: 30, checking: false, demo: false, locale: 'zh-CN'
    }))
  }

  it('六张卡片指向原业务页，分数在用户主动查看前不进入 DOM', async () => {
    const navigate = vi.fn()
    const channels = createNotificationChannels(navigate)
    Object.values(channels).forEach(({ open }) => open())
    expect(navigate.mock.calls.map(([view]) => view)).toEqual([
      'schedule', 'exams', 'grades', 'electricity', 'school_inbox', 'chaoxing_inbox'
    ])
    const html = await render(snapshot())
    expect(html.match(/data-channel=/g)).toHaveLength(6)
    expect(html).toContain('Test course')
    expect(html).toContain('Test exam')
    expect(html).toContain('score-visibility')
    expect(html).not.toContain('98.765')
    expect(html).toContain('0.00')
    expect(html).not.toContain('notify.recent.')
  })

  it('切换账号后即使父级仍持有上一账号的快照，也不显示任何旧内容', async () => {
    const html = await render(snapshot({ studentId: 'B' }))
    expect(html).toContain('notify-empty')
    expect(html).not.toContain('data-channel=')
    expect(html).not.toContain('Test course')
  })

  it('商店审核会话不显示被禁用的电费与收件箱入口', async () => {
    setAppStoreBuildOverrideForTests(true)
    setAppStoreSessionOverrideForTests({ isLoggedIn: true, isDemoSession: true })
    const html = await render(snapshot())
    expect(html).toContain('data-channel="grades"')
    expect(html).not.toContain('data-channel="electricity"')
    expect(html).not.toContain('data-channel="school_inbox"')
    expect(html).not.toContain('data-channel="chaoxing_inbox"')
  })

  it('无动态时仍有刷新入口，不显示空白页或虚构消息', async () => {
    const html = await render(null)
    expect(html).toContain('notify-empty')
    expect(html).toContain('notify-refresh-btn')
    expect(html).not.toContain('data-channel=')
  })
})
