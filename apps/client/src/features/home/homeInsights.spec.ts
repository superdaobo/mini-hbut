import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getCacheKey } from '../../utils/api'
import { rememberUsage } from '../electricity/meterHistory'
import { powerStateKeyFor, snapshotKeyFor } from '../../utils/notify_center_util'
import { getPreferredSemesterFast } from '../../utils/semester.js'
import { TEST_ACCOUNT } from '../../utils/test_account.js'
import { demoChaoxingTasks } from '../../utils/demoChaoxing'
import { beginDeadlineUpdate, resetStudyDeadlines } from '../../utils/study_deadlines'
import { buildHomeSearchSections } from '../../utils/home_search'
import { homeAnswer } from './homeAnswers'
import { readFocusPreferences, selectHomeFocus, suppressFocus } from './homeFocus'
import { currentHomeSnapshot, readHomeSnapshot, type HomeScope } from './homeSnapshot'

const now = new Date(2026, 4, 6, 9, 30).getTime()
const hour = 3600000
const local = new Map<string, string>()
const getItem = vi.fn((key: string) => local.get(key) ?? null)
const set = (key: string, data: unknown) => local.set(key, JSON.stringify(data))
const cache = (key: string, data: object, timestamp = now) =>
  set(getCacheKey(key), { data: { success: true, ...data }, timestamp })
const titles = new Map(Object.entries({
  chaoxing_hub: '课程中心',
  grades: '成绩查询', schedule: '课表', classroom: '空教室', electricity: '电费', exams: '考试安排'
}))
const modules = [...titles].map(([id, name]) => ({ id, name }))
const scope: HomeScope = { sid: 'A', role: 'student', demo: false, allowed: new Set(titles.keys()) }
const t = (key: string) => key
const snapshot = () => currentHomeSnapshot(readHomeSnapshot(scope, true, now), now)
const ask = (query: string, data = snapshot()) => homeAnswer({
  query, snapshot: data, titles, first: buildHomeSearchSections({ query, modules })[0]?.items[0],
  today: [{ name: '早课', start: '8:20', end: '9:05', endMinutes: 545 },
    { name: '实验课', start: '9:15', end: '10:00', endMinutes: 600 }],
  week: [{ name: '通识课', weekday: 5, start: '14:00', end: '14:45' }], now, t
})
const exams = [
  { course_name: '已结束', exam_date: '2026-05-06', exam_time: '08:30-09:30' },
  { course_name: '明天', exam_date: '2026-05-07', exam_time: '12:00-13:00' },
  { course_name: '今天', exam_date: '2026-05-06', exam_time: '10:00-11:00', location: '二教' }
]
const grade = { course_name: '高等数学', final_score: '94', term: '2025-2026-2', xfjd: '4.2' }
const dorm = ['a', 'b', 'merged_1_11_12', 'r']
const setHot = () => {
  cache('exams:A:current', { data: exams })
  set('last_dorm_selection', dorm)
  cache('electricity:A:a-b-11-r', { quantity: '0' })
  set(snapshotKeyFor('A'), { studentId: 'A', checkedAt: new Date(now).toISOString(),
    grades: { success: true, changed: true } })
}
beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem })
  vi.useFakeTimers()
  vi.setSystemTime(now)
})
afterEach(() => {
  resetStudyDeadlines()
  local.clear()
  getItem.mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('本地即时查询', () => {
  it('uses only verified, recent consumption for an early warning and never adds a second power reminder', () => {
    const meterKey = 'electricity:A:test-b-1-light'
    set('last_dorm_selection', ['test','b','1','light'])
    cache(meterKey, { quantity: 15 })
    expect(selectHomeFocus(snapshot(), {}, now, t)).toEqual([])
    const series = { success: true, source: 'selected', room_verify: 'light', meter_verified: true,
      points: [3, 4, 5].map(day => ({ date: '2026-05-0' + day, value: 9 })) }
    expect(rememberUsage('A', meterKey, 'light', series, now)).toBe(true)
    const current = snapshot()
    expect(selectHomeFocus(current, {}, now, t).map(item => item.title)).toEqual(['home.focus.powerEstimate'])
    expect(ask('电费')?.rows[0].detail).toContain('electricity.usage.daysLeft')
    const expired = currentHomeSnapshot(current, now + 900_000)
    expect(expired.meters[0].estimate).toBeNull()
    expect(selectHomeFocus(expired, {}, now + 900_000, t)).toEqual([])
    cache(meterKey, { quantity: 5 })
    expect(selectHomeFocus(snapshot(), {}, now, t).map(item => item.title)).toEqual(['home.focus.lowPower'])
    set('last_dorm_selection', ['test','b','1','other'])
    cache('electricity:A:test-b-1-other', { quantity: 15 })
    expect(selectHomeFocus(snapshot(), {}, now, t)).toEqual([])
  })

  it('演示模式使用纯样本，不接触真实学期、寝室、账号快照或网络', () => {
    const network = vi.fn()
    vi.stubGlobal('fetch', network)
    const result = readHomeSnapshot({ ...scope, demo: true }, true, now)
    expect(result.exams.length).toBeGreaterThan(0)
    expect(result.grades.length).toBeGreaterThan(0)
    expect(result.rooms?.names.length).toBeGreaterThan(0)
    expect(result.meters[0].quantity).toBeGreaterThan(0)
    expect(ask('电费', result)?.stamp).toBe('home.answer.demo')
    expect(readHomeSnapshot({ ...scope, sid: TEST_ACCOUNT.studentId }, true, now).demo).toBe(true)
    expect(getItem).not.toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
  })
  it('访客、教师无权限模块均不触碰学生缓存', () => {
    setHot()
    for (const scoped of [{ ...scope, sid: '' }, { ...scope, role: 'teacher' as const, allowed: new Set<string>() }]) {
      expect(selectHomeFocus(readHomeSnapshot(scoped, true, now), {}, now, t)).toEqual([])
    }
    expect(getItem).not.toHaveBeenCalled()
    expect(readHomeSnapshot({ ...scope, sid: 'B' }, true, now).exams).toEqual([])
  })
  it('进入搜索后才读成绩和教室，复用结果响应查询，分数不写进公共文案', () => {
    cache('grades:A', { data: [grade, { course_name: '大学英语', final_score: '87' }] })
    expect(readHomeSnapshot(scope, false, now).grades).toEqual([])
    expect(getItem).not.toHaveBeenCalledWith('cache:grades:A')
    expect(getItem).not.toHaveBeenCalledWith('hbu_classroom_snapshot_v1:A')
    const data = snapshot()
    getItem.mockClear()
    const result = ask('高等数学成绩', data)
    expect(result?.rows).toEqual([{ label: '高等数学', detail: '2025-2026-2', score: '94 · home.answer.point 4.2' }])
    expect(ask('高等数学', data)).toBeNull()
    expect(ask('英语绩点', data)?.rows[0].score).toBe('87')
    expect(ask('不存在的课成绩', data)).toBeNull()
    expect(ask('cjcx', data)?.target).toBe('grades')
    expect(getItem).not.toHaveBeenCalled()
  })
  it('缺失、损坏或过期的考试缓存不能当作已确认空闲，仍展示有用记录', () => {
    expect(snapshot().examsComplete).toBe(false)
    cache('exams:A:current', { data: [] })
    const known = snapshot()
    expect(known.examsComplete).toBe(true)
    expect(currentHomeSnapshot(known, now + 8 * 24 * hour).examsComplete).toBe(false)
    cache('exams:A:current', { data: [...exams, { exam_date: 'bad' }] })
    const partial = snapshot()
    expect(partial.examsComplete).toBe(false)
    expect(partial.exams).toHaveLength(2)
    expect(partial.agendaEntries?.map(item => item.name)).toEqual(['已结束', '明天', '今天'])
    expect(readHomeSnapshot({ ...scope, allowed: new Set() }, false, now).agendaEntries).toBeUndefined()
    expect(readHomeSnapshot({ ...scope, sid: 'B' }, false, now).agendaEntries).toBeUndefined()
  })
  it('按时间排序并过滤刚结束的考试；更新的空结果覆盖旧考场', () => {
    cache('exams:A:current', { data: exams }, now - hour)
    expect(ask('考场')?.rows.map(row => row.label)).toEqual(['今天', '明天'])
    expect(ask('考试')?.rows[0].detail).toContain('二教')
    cache('exams:A:' + getPreferredSemesterFast(new Date(now)), { data: [] })
    expect(ask('考试')).toBeNull()
  })
  it('不读超时、损坏、时间在未来的数据', () => {
    cache('grades:A', { data: [grade] }, now - 31 * 24 * hour)
    cache('exams:A:current', { data: exams }, now + 10)
    local.set('last_dorm_selection', '{')
    local.set('hbu_classroom_snapshot_v1:A', 'null')
    expect(ask('成绩')).toBeNull()
    expect(ask('考场')).toBeNull()
    expect(ask('电费')).toBeNull()
    expect(ask('空教室')).toBeNull()
  })
  it('照明与空调分别选取最新读数，保留真实零值，换房间不串表', () => {
    setHot()
    set('last_dorm_ac_room', 'cool')
    cache('electricity:A:a-b-12-cool', { quantity: '5.45' }, now - 2 * hour)
    set(powerStateKeyFor('A', dorm.join('-')), {
      is_dual: true, last_quantity: 55, ac_quantity: 27, updated_at: new Date(now - hour).toISOString()
    })
    expect(ask('余额')?.rows.map(row => row.detail)).toEqual(['0.00 kWh', '27.00 kWh'])
    set('last_dorm_selection', ['a', 'b', '4', 's'])
    expect(ask('电费')).toBeNull()
  })
  it('空教室须精确匹配当天、节次、师生及已验证结果，不能用资源目录推断空闲', () => {
    const save = (availability: string, date_iso = '2026-05-06') => set('hbu_classroom_snapshot_v1:A', {
      student_id: 'A', schema_version: 1, role: 'student', filters: {}, updated_at: new Date(now).toISOString(),
      current_meta: { availability, date_iso, periods_str: '第3、4节' }, classrooms: [{ name: '二教101' }]
    })
    save('resource_catalog')
    expect(ask('自习室')).toBeNull()
    save('period_free', '2026-05-05')
    expect(ask('自习室')).toBeNull()
    save('period_free')
    expect(ask('自习室')?.rows[0].detail).toContain('第3、4节')
    expect(currentHomeSnapshot(snapshot(), now + 60_000).rooms).toBeNull()
    const key = 'hbu_classroom_snapshot_v1:A'
    const stored = JSON.parse(local.get(key)!)
    set(key, { ...stored, offline: true })
    expect(ask('自习室')).toBeNull()
    set(key, { ...stored, classrooms: [{ name: '二教101', status: '已占用' }] })
    expect(ask('自习室')).toBeNull()
  })
  it('空查询仅显示下一项；今日和本周互不混淆', () => {
    expect(ask('')?.rows.map(item => item.label)).toEqual(['实验课'])
    expect(ask('今天有什么课')?.rows).toHaveLength(2)
    expect(ask('本周课表')?.rows[0].label).toBe('通识课')
  })
})

describe('首页本地提醒', () => {
  it('作业截止只提示当前学生，支持直答、稍后、关闭和静默，不挤掉更紧急的考试和低电量', () => {
    const { works, exams } = demoChaoxingTasks(now)
    beginDeadlineUpdate('A', false)(works, exams)
    const data = snapshot()
    const [focus] = selectHomeFocus(data, {}, now, t)
    expect(focus.kind).toBe('chaoxing_hub')
    expect(focus.taskList).toBe('work')
    expect(ask('xxt', data)?.taskList).toBeUndefined()
    expect(ask('作业', data)?.taskList).toBe('work')
    expect(focus.detail).toContain('15:30')
    expect(JSON.stringify(focus)).not.toContain(works.items[0].name)
    for (const action of ['dismiss', 'later', 'mute'] as const) {
      expect(selectHomeFocus(data, suppressFocus({}, focus, action, now), now, t)).toEqual([])
    }
    for (const input of ['xxt', '作业什么时候交', 'homework', '課題の締切']) {
      expect(ask(input, data)?.rows[0]).toEqual({ label: focus.title, detail: focus.detail })
    }
    expect(ask('签到', data)).toBeNull()
    expect(ask('学习通考试', data)).toBeNull()
    exams.items[0].deadline_ms = now + hour
    beginDeadlineUpdate('A', false)(works, exams)
    expect(ask('学习通考试')?.taskList).toBe('exam')
    expect(selectHomeFocus(snapshot(), {}, now, t)[0].taskList).toBe('exam')
    for (const guard of [{ role: 'teacher' as const }, { demo: true }, { sid: 'B' }, { allowed: new Set<string>() }]) {
      expect(readHomeSnapshot({ ...scope, ...guard }, true, now).deadlines).toEqual([])
    }
    expect(currentHomeSnapshot(data, now + 600000).deadlines).toEqual([])
    setHot()
    expect(selectHomeFocus(snapshot(), {}, now, t).map(i => i.kind)).toEqual(['exams', 'electricity'])
  })

  it('演示账号只读取刚打开的演示任务，提醒和直答不走真实缓存或网络', () => {
    const network = vi.fn()
    vi.stubGlobal('fetch', network)
    const { works, exams } = demoChaoxingTasks(now)
    beginDeadlineUpdate(TEST_ACCOUNT.studentId, true)(works, exams)
    const data = readHomeSnapshot({ ...scope, demo: true }, true, now)
    expect(ask('作业', data)?.stamp).toBe('home.answer.demo')
    expect(data.deadlines[0].count).toBe(1)
    expect(getItem).not.toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
  })

  it('有上限、无占位，随考试结束、充电和更新过期而消失', () => {
    expect(selectHomeFocus(snapshot(), {}, now, t)).toEqual([])
    setHot()
    const data = snapshot()
    expect(selectHomeFocus(data, {}, now, t).map(i => i.kind)).toEqual(['exams', 'electricity'])
    expect(selectHomeFocus(data, {}, now + 2 * hour, t)[0].title).toContain('明天')
    cache('electricity:A:a-b-11-r', { quantity: 55 })
    expect(selectHomeFocus(snapshot(), {}, now, t).map(i => i.kind)).toEqual(['exams', 'grades'])
    expect(selectHomeFocus(data, {}, now + 24 * hour, t)).toEqual([])
  })
  it('关闭只作用于本次，稍后只暂停一小时，静默跨重启且不落盘成绩、考场等原文', () => {
    setHot()
    const data = snapshot()
    const [exam, power] = selectHomeFocus(data, {}, now, t)
    const once = suppressFocus({}, exam, 'dismiss', now)
    expect(selectHomeFocus(data, once, now, t)[0].kind).toBe('electricity')
    expect(selectHomeFocus(data, once, now + 2 * hour, t)[0].kind).toBe('exams')
    const later = suppressFocus({}, power, 'later', now)
    expect(selectHomeFocus(data, later, now, t)[1].kind).toBe('grades')
    expect(selectHomeFocus(data, later, now + hour, t)[1].kind).toBe('electricity')
    const mute = suppressFocus(once, power, 'mute', now)
    set('a', mute)
    expect(local.get('a')).not.toContain('二教')
    expect(readFocusPreferences('b', now)).toEqual({})
    expect(readFocusPreferences('a', now + 3 * hour)).toEqual({ electricity: { muted: true } })
  })
})
