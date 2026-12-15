import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { demoChaoxingTasks } from './demoChaoxing'
import { beginDeadlineUpdate, liveDeadlines, readStudyDeadlines, resetStudyDeadlines } from './study_deadlines'

const now = new Date(2026, 4, 6, 9, 30).getTime()
const minute = 60000
const hour = 60 * minute
const read = (time = now) => readStudyDeadlines('student', false, time)

describe('学习通待办的首页最小摘要', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    resetStudyDeadlines()
  })
  afterEach(() => {
    resetStudyDeadlines()
    vi.useRealTimers()
  })

  it('只保留 24 小时内未完成任务的数量与最近截止时间，按截止先后排序', () => {
    const { works, exams } = demoChaoxingTasks(now)
    const item = works.items[0]
    const times = [0, 24 * hour, 24 * hour + 1, -1, 3 * hour, NaN, Infinity]
    works.items = times.map(t => ({ ...item, deadline_ms: now + t }))
    works.items.push({ ...item, deadline_ms: now + minute, finished: true })
    exams.items[0].deadline_ms = now + hour
    beginDeadlineUpdate('student', false)(works, exams)
    expect(read()).toEqual([
      { kind: 'exam', count: 1, nearest: now + hour, sampledAt: now },
      { kind: 'work', count: 2, nearest: now + 3 * hour, sampledAt: now }
    ])
    expect(JSON.stringify(read())).not.toContain(item.name)
    expect(readStudyDeadlines('other', false, now)).toEqual([])
    expect(readStudyDeadlines('student', true, now)).toEqual([])
    expect(read(now + 10 * minute)).toEqual([])
    expect(read(now - minute)).toEqual([])
  })

  it('按实际缓存年龄到期，最近一项截止或完成后撤下提示', () => {
    const { works, exams } = demoChaoxingTasks(now)
    works.cache_age_seconds = 590
    beginDeadlineUpdate('student', false)(works, exams)
    expect(read(now + 9999)).toHaveLength(1)
    expect(liveDeadlines(read(), now + 10000)).toEqual([])
    works.cache_age_seconds = 0
    works.items[0].deadline_ms = now + minute
    beginDeadlineUpdate('student', false)(works, exams)
    expect(liveDeadlines(read(), now + minute)).toEqual([])
    works.items[0].finished = true
    beginDeadlineUpdate('student', false)(works, exams)
    expect(read()).toEqual([])
  })

  it('请求被新会话取代、刷新失败或任一栏不完整就不再推荐', () => {
    const { works, exams } = demoChaoxingTasks(now)
    for (const flags of [{ cache_stale: true }, { cache_age_seconds: 600 }, { failed_courses: 1 },
      { cache_age_seconds: -1 }, { success: false }, { cache_age_seconds: NaN }]) {
      beginDeadlineUpdate('student', false)(works, exams)
      expect(read()).toHaveLength(1)
      beginDeadlineUpdate('student', false)(works, { ...exams, ...flags })
      expect(read()).toEqual([])
    }
    const delayed = beginDeadlineUpdate('student', false)
    resetStudyDeadlines()
    delayed(works, exams)
    expect(read()).toEqual([])
    const old = beginDeadlineUpdate('student', false)
    beginDeadlineUpdate('other', false)(works, exams)
    old(works, exams)
    expect(readStudyDeadlines('other', false, now)).toHaveLength(1)
    expect(read()).toEqual([])
  })
})
