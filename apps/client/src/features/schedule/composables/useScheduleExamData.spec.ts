/**
 * 课表考试叠加层数据测试。
 *
 * 覆盖：整学期只请求一次、切周零请求、切学生 / 切学期竞态丢弃、
 * 失败静默降级、非法记录过滤、缺时间考试保留（timeTbd）。
 */
import { nextTick, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useScheduleExamData } from './useScheduleExamData'
import { resolveSemesterByStartDate } from '../utils/semester'

const { postMock, readCache } = vi.hoisted(() => ({ postMock: vi.fn(), readCache: vi.fn() }))

vi.mock('axios', () => ({ default: { post: postMock } }))

// 测试里把缓存层收敛为「直接执行 fetcher」，专注数据层自身的竞态与归一逻辑；
// 缓存命中 / 离线回退由 utils/api 的既有测试看守。
vi.mock('../../../utils/api.js', () => ({
  DEFAULT_TTL: 300_000,
  readExactCachedData: readCache,
  fetchWithCache: async (_key: string, fetcher: () => Promise<unknown>) => ({
    data: await fetcher(),
    fromCache: false,
    timestamp: Date.now()
  })
}))

const buildWeek = (firstIso: string) => {
  const start = new Date(`${firstIso}T00:00:00`)
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start)
    day.setDate(start.getDate() + index)
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    return { iso, isToday: false }
  })
}

const rawExam = (course: string, date: string, time = '09:00-11:00') => ({
  course_name: course,
  exam_date: date,
  exam_time: time,
  location: '一教 201',
  seat_no: '18'
})

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const flush = async () => {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

const makeHarness = (studentId = 'student_A', semester = '2025-2026-1', firstIso = '2026-07-13') => {
  const props = reactive({ studentId })
  const semesterRef = ref(semester)
  const weekDates = ref(buildWeek(firstIso))
  const weekOfToday = ref(0)
  const currentSemester = ref('')
  const data = useScheduleExamData({
    props,
    resolveCurrentSemester: () => currentSemester.value,
    semester: { semester: semesterRef, semesterDraft: semesterRef, weekDates, weekOfToday }
  })
  return { props, semesterRef, weekDates, weekOfToday, currentSemester, data }
}

beforeEach(() => {
  postMock.mockReset()
  readCache.mockReset()
})

describe('useScheduleExamData', () => {
  it('首屏拉一次整学期考试，并按周日期取到对应考试', async () => {
    postMock.mockResolvedValue({
      data: {
        success: true,
        data: [rawExam('高等数学 A', '2026-07-15'), rawExam('大学英语', '2026-07-18', '14:00-16:00')]
      }
    })

    const { data } = makeHarness()
    await flush()

    expect(postMock).toHaveBeenCalledTimes(1)
    expect(postMock).toHaveBeenCalledWith('/api/v2/exams', {
      student_id: 'student_A',
      semester: '2025-2026-1'
    }, { signal: expect.any(AbortSignal) })
    expect(data.semesterExams.value).toHaveLength(2)
    expect(data.getExamsForDay(3).map((exam) => exam.courseName)).toEqual(['高等数学 A'])
    expect(data.getExamsForDay(6).map((exam) => exam.courseName)).toEqual(['大学英语'])
    expect(data.hasExamOnDay(3)).toBe(true)
    expect(data.hasExamOnDay(1)).toBe(false)
  })

  it('考试页新排、改期和撤销后，切回课表立即消费同学期缓存且不重复请求', async () => {
    postMock.mockResolvedValue({ data: { success: true, data: [] } })
    const { data } = makeHarness()
    data.activate()
    await flush()
    const publish = (rows: unknown[]) => {
      data.deactivate()
      readCache.mockReturnValue({ timestamp: Date.now(), data: { success: true, data: rows } })
      data.activate()
      expect(readCache).toHaveBeenLastCalledWith('exams:student_A:2025-2026-1')
    }
    publish([rawExam('新排期末考', '2026-07-15')])
    expect(data.hasExamOnDay(3)).toBe(true)
    publish([rawExam('新排期末考', '2026-07-17')])
    expect(data.hasExamOnDay(3)).toBe(false)
    expect(data.hasExamOnDay(5)).toBe(true)
    publish([])
    expect(data.semesterExams.value).toEqual([])
    expect(postMock).toHaveBeenCalledTimes(1)
  })

  it('离开课表取消旧请求，慢响应不能覆盖考试页的新结果', async () => {
    const oldRequest = deferred<any>()
    postMock.mockReturnValueOnce(oldRequest.promise)
    const { data } = makeHarness()
    const signal = postMock.mock.calls[0][2].signal
    data.deactivate()
    expect(signal.aborted).toBe(true)
    readCache.mockReturnValue({
      timestamp: Date.now(), data: { success: true, data: [rawExam('新排考', '2026-07-15')] }
    })
    data.activate()
    oldRequest.resolve({ data: { success: true, data: [] } })
    await flush()
    expect(data.getExamsForDay(3)[0]?.courseName).toBe('新排考')
    expect(data.loadingExams.value).toBe(false)
  })

  it('回到前台遇到过期数据仅刷新一次，离线或无效响应保留已有排考', async () => {
    const cached = { data: { success: true, data: [rawExam('已有排考', '2026-07-15')] }, timestamp: Date.now() }
    readCache.mockReturnValue(cached)
    const { data } = makeHarness()
    expect(postMock).not.toHaveBeenCalled()
    cached.timestamp -= 301_000
    postMock.mockRejectedValueOnce(new Error('offline'))
    await Promise.all([data.syncExams(), data.syncExams()])
    expect(postMock).toHaveBeenCalledTimes(1)
    expect(data.hasExamOnDay(3)).toBe(true)
    for (const payload of [{ success: false, data: [] }, { success: true, data: [], offline: true }, { success: true, data: [{}] }]) {
      postMock.mockResolvedValueOnce({ data: payload })
      await data.syncExams()
      expect(data.hasExamOnDay(3)).toBe(true)
    }
    postMock.mockResolvedValueOnce({ data: { success: true, data: [] } })
    await data.syncExams()
    expect(data.hasExamOnDay(3)).toBe(false)
  })

  it('非活跃时切换账号或学期清空旧结果，直到重新激活才请求', async () => {
    postMock.mockResolvedValueOnce({ data: { success: true, data: [rawExam('甲', '2026-07-15')] } })
    const { props, semesterRef, data } = makeHarness()
    await flush()
    expect(data.hasExamOnDay(3)).toBe(true)
    data.deactivate()
    props.studentId = 'student_B'
    semesterRef.value = '2026-2027-1'
    await flush()
    expect(data.semesterExams.value).toEqual([])
    expect(postMock).toHaveBeenCalledTimes(1)
    data.activate()
    expect(readCache).toHaveBeenLastCalledWith('exams:student_B:2026-2027-1')
    expect(postMock).toHaveBeenCalledTimes(2)
  })

  it('后台提醒仅作为变化信号，按所选学期确认，忽略其他账号、往期和顺序变化', async () => {
    const first = rawExam('第一场', '2026-07-15')
    const second = rawExam('第二场', '2026-07-16')
    const now = Date.now()
    const exact = { timestamp: now - 1000, data: { success: true, data: [first, second] } }
    const current = { timestamp: now, data: { success: true, data: [second, first] } }
    readCache.mockImplementation((key: string) => key.endsWith(':current') ? current : exact)
    const { currentSemester, weekOfToday, data } = makeHarness()
    const notify = (studentId: string, success = true) => data.handleExamSnapshot({
      detail: { studentId, exams: { success } }
    } as CustomEvent)
    weekOfToday.value = 16
    currentSemester.value = '2025-2026-1'
    notify('student_A')
    current.data.data = [rawExam('当前学期变动', '2026-07-17')]
    notify('student_B')
    notify('student_A', false)
    currentSemester.value = '2025-2026-2'
    notify('student_A')
    expect(postMock).not.toHaveBeenCalled()
    currentSemester.value = '2025-2026-1'
    const check = deferred<any>()
    postMock.mockReturnValueOnce(check.promise)
    notify('student_A')
    notify('student_A')
    expect(postMock).toHaveBeenCalledTimes(1)
    expect(postMock.mock.calls[0][1].semester).toBe('2025-2026-1')
    expect(data.hasExamOnDay(5)).toBe(false)
    check.resolve({ data: { success: true, data: [rawExam('已核实', '2026-07-17')] } })
    await flush()
    expect(data.getExamsForDay(5)[0]?.courseName).toBe('已核实')
  })

  it('开学前已切到新学期时，即使教学周为 0 也按新学期核对排考', async () => {
    const term = '2026-2027-1'
    const now = Date.now()
    const exact = { timestamp: now - 1000, data: { success: true, data: [] } }
    const current = { timestamp: now, data: { success: true, data: [rawExam('补考', '2026-09-01')] } }
    readCache.mockImplementation((key: string) => key.endsWith(':current') ? current : exact)
    const { data, currentSemester, weekOfToday } = makeHarness('student_A', term, '2026-08-31')
    currentSemester.value = resolveSemesterByStartDate([
      { semester: '2025-2026-2', start_date: '2026-03-02' },
      { semester: term, start_date: '2026-08-31' }
    ], new Date(2026, 7, 29))!
    expect(weekOfToday.value).toBe(0)
    postMock.mockResolvedValueOnce({ data: current.data })
    data.handleExamSnapshot({ detail: { studentId: 'student_A', exams: { success: true } } } as CustomEvent)
    await flush()
    expect(postMock).toHaveBeenCalledTimes(1)
    expect(postMock.mock.calls[0][1]).toEqual({ student_id: 'student_A', semester: term })
    expect(data.getExamsForDay(2)[0]?.courseName).toBe('补考')
  })

  it.each([
    { responseIsCurrent: false, requests: 2 },
    { responseIsCurrent: true, requests: 1 }
  ])('慢请求结束时检查并发快照，只补查尚未覆盖的变更（请求数 $requests）', async ({ responseIsCurrent, requests }) => {
    const now = Date.now()
    const old = rawExam('期末考', '2026-07-15')
    const updated = { ...old, location: '二教 303' }
    const exact = { timestamp: now - 3000, data: { success: true, data: [old] } }
    const current = { timestamp: now - 2000, data: { success: true, data: [old] } }
    readCache.mockImplementation((key: string) => key.endsWith(':current') ? current : exact)
    const { data, weekOfToday, currentSemester } = makeHarness()
    currentSemester.value = '2025-2026-1'
    weekOfToday.value = 16
    const slow = deferred<any>()
    postMock.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({
      data: { success: true, data: [updated] }
    })
    const request = data.refreshExams()
    const notify = () => data.handleExamSnapshot({
      detail: { studentId: 'student_A', exams: { success: true } }
    } as CustomEvent)
    current.timestamp = now - 1000
    current.data.data = [updated]
    notify()
    notify()
    expect(postMock).toHaveBeenCalledTimes(1)
    // 模拟 fetchWithCache 在慢响应返回时才写入精确学期缓存。
    exact.timestamp = now
    exact.data = { success: true, data: [responseIsCurrent ? updated : old] }
    slow.resolve({ data: exact.data })
    await request
    await flush()
    expect(postMock).toHaveBeenCalledTimes(requests)
    expect(postMock.mock.lastCall?.[1]).toEqual({ student_id: 'student_A', semester: '2025-2026-1' })
    expect(data.getExamsForDay(3)[0]?.location).toBe('二教 303')
    expect(data.loadingExams.value).toBe(false)
  })

  it('切周不重复请求：整学期数据在内存里按周过滤', async () => {
    postMock.mockResolvedValue({
      data: { success: true, data: [rawExam('期末大考', '2026-07-20')] }
    })

    const { weekDates, data } = makeHarness()
    await flush()
    expect(postMock).toHaveBeenCalledTimes(1)
    expect(data.getExamsForDay(3)).toHaveLength(0)

    weekDates.value = buildWeek('2026-07-20')
    await flush()

    expect(postMock).toHaveBeenCalledTimes(1)
    expect(data.getExamsForDay(1).map((exam) => exam.courseName)).toEqual(['期末大考'])
  })

  it('切学期重新请求，旧学期慢响应不得覆盖新学期', async () => {
    const oldRequest = deferred<any>()
    postMock
      .mockImplementationOnce(() => oldRequest.promise)
      .mockResolvedValueOnce({
        data: { success: true, data: [rawExam('新学期考试', '2026-07-15')] }
      })

    const { semesterRef, data } = makeHarness()
    expect(postMock).toHaveBeenCalledTimes(1)

    semesterRef.value = '2026-2027-1'
    await flush()

    expect(postMock).toHaveBeenCalledTimes(2)
    expect(postMock).toHaveBeenLastCalledWith('/api/v2/exams', {
      student_id: 'student_A',
      semester: '2026-2027-1'
    }, { signal: expect.any(AbortSignal) })
    expect(data.semesterExams.value.map((exam) => exam.courseName)).toEqual(['新学期考试'])

    oldRequest.resolve({ data: { success: true, data: [rawExam('旧学期考试', '2026-07-15')] } })
    await flush()

    expect(data.semesterExams.value.map((exam) => exam.courseName)).toEqual(['新学期考试'])
  })

  it('切学生重新请求，旧学生慢响应不得污染新学生', async () => {
    const requestA = deferred<any>()
    postMock
      .mockImplementationOnce(() => requestA.promise)
      .mockResolvedValueOnce({
        data: { success: true, data: [rawExam('学生 B 的考试', '2026-07-15')] }
      })

    const { props, data } = makeHarness('student_A')
    props.studentId = 'student_B'
    await flush()

    expect(postMock).toHaveBeenLastCalledWith('/api/v2/exams', {
      student_id: 'student_B',
      semester: '2025-2026-1'
    }, { signal: expect.any(AbortSignal) })
    expect(data.semesterExams.value.map((exam) => exam.courseName)).toEqual(['学生 B 的考试'])

    requestA.resolve({ data: { success: true, data: [rawExam('学生 A 的考试', '2026-07-15')] } })
    await flush()

    expect(data.semesterExams.value.map((exam) => exam.courseName)).toEqual(['学生 B 的考试'])
  })

  it('登出（studentId 变空）立即清空并让在途请求失效', async () => {
    const requestA = deferred<any>()
    postMock.mockImplementationOnce(() => requestA.promise)

    const { props, data } = makeHarness('student_A')
    props.studentId = ''
    await flush()

    expect(data.semesterExams.value).toEqual([])
    expect(data.loadingExams.value).toBe(false)

    requestA.resolve({ data: { success: true, data: [rawExam('过期考试', '2026-07-15')] } })
    await flush()

    expect(data.semesterExams.value).toEqual([])
  })

  it('请求失败安全退化为空数组，不制造假成功', async () => {
    postMock.mockRejectedValue(new Error('bridge offline'))

    const { data } = makeHarness()
    await flush()

    expect(data.semesterExams.value).toEqual([])
    expect(data.loadingExams.value).toBe(false)
  })

  it('非法记录被过滤，缺时间的考试保留并标记 timeTbd', async () => {
    postMock.mockResolvedValue({
      data: {
        success: true,
        data: [
          rawExam('有效考试', '2026-07-15'),
          { course_name: '坏日期', exam_date: '2026-02-30', exam_time: '09:00' },
          { course_name: '无时间', exam_date: '2026-07-16', exam_time: '', location: '二教 305' }
        ]
      }
    })

    const { data } = makeHarness()
    await flush()

    expect(data.semesterExams.value.map((exam) => exam.courseName)).toEqual(['有效考试', '无时间'])
    const noTime = data.semesterExams.value.find((exam) => exam.courseName === '无时间')
    expect(noTime?.timeTbd).toBe(true)
    expect(noTime?.startMinute).toBeNull()
  })
})
