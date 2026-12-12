import { effectScope, nextTick } from 'vue'
import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { clearCacheByPrefix, DEFAULT_TTL, getCacheKey, setCachedData } from '../../../utils/api.js'
import {
  buildScheduleCacheKey,
  clearScheduleRenderSnapshot,
  migrateLegacyCalendarStartDateCaches,
  readScheduleRenderSnapshot,
  writeScheduleRenderSnapshot,
  writeScheduleRenderSnapshotWeek
} from '../../../utils/schedule_prefetch.js'
import { useScheduleData } from './useScheduleData'
import { useScheduleSemester } from './useScheduleSemester'

const sid = '2025100001'
const semester = '2026-2027-1'
const otherSemester = '2026-2027-2'
const baseKey = `hbu_schedule_render_snapshot_v1:${sid}`
const weekKey = `hbu_schedule_render_week_v1:${sid}`
const stored = new Map<string, string>()
const storage = {
  getItem: vi.fn((key: string) => stored.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => stored.set(key, value)),
  removeItem: vi.fn((key: string) => stored.delete(key))
}

const payload = (selected_week = 2, term = semester, course = '课程 A') => ({
  semester: term,
  selected_week,
  updated_at: '2026-12-04T00:00:00.000Z',
  meta: { semester: term, total_weeks: 20, current_week: 2 },
  remote_schedule_data: Array.from({ length: 100 }, (_, i) => ({
    id: `course-${i}`,
    name: course,
    weekday: 1 + i % 7,
    period: 1 + i % 11,
    djs: 1,
    weeks: [2, 3]
  }))
})

const read = (studentId = sid, term = semester) =>
  readScheduleRenderSnapshot(studentId, term) as {
    snapshot_revision: string
    selected_week: number
    remote_schedule_data: { name: string }[]
  } | null

const openSchedule = () => {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  return scope.run(() => {
    const scheduleSemester = useScheduleSemester({ isAnyOverlayOpen: () => false })
    const data = useScheduleData({ studentId: sid }, vi.fn(), { semester: scheduleSemester })
    return { data, ...scheduleSemester }
  })!
}

beforeEach(() => {
  vi.clearAllMocks()
  stored.clear()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('requestAnimationFrame', vi.fn())
})

afterEach(() => {
  clearCacheByPrefix(`schedule:${sid}`)
  clearCacheByPrefix('semesters')
  vi.unstubAllGlobals()
})

describe('课表周次快照', () => {
  const response = <T>(data: T) => ({ data, status: 200, statusText: 'OK', headers: {}, config: {} })
  const customResponse = (name: string) => response({
    success: true, data: name ? [{ name, weekday: 1, period: 1, weeks: [2] }] : []
  })
  const aborted = (signal: unknown) => signal instanceof AbortSignal && signal.aborted

  const seedScheduleCache = () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - DEFAULT_TTL - 1)
    setCachedData(`schedule:${sid}:${semester}`, {
      success: true, meta: { semester }, data: [payload().remote_schedule_data[0]]
    })
    now.mockRestore()
  }

  it('过期缓存立即显示，只有页面发起一次后台重验并回填新课表', async () => {
    seedScheduleCache()
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    const post = vi.spyOn(axios, 'post').mockImplementation(async url => {
      if (url.endsWith('/custom/list')) return customResponse('')
      await pending
      return response({ success: true, meta: { semester }, data: [payload(2, semester, '新课表').remote_schedule_data[0]] })
    })
    onTestFinished(() => { finish(); post.mockRestore() })
    const { data } = openSchedule()
    await data.fetchSchedule(semester)
    expect(data.remoteScheduleData.value[0]?.name).toBe('课程 A')
    expect(data.revalidating.value).toBe(true)
    expect(post.mock.calls.filter(([url]) => url.endsWith('/query'))).toHaveLength(1)
    finish()
    await vi.waitFor(() => expect(data.revalidating.value).toBe(false))
    expect(data.remoteScheduleData.value[0]?.name).toBe('新课表')
  })

  it('教务维护退避期间只读旧课表，用户强制刷新失败也不立即再次回源', async () => {
    seedScheduleCache()
    stored.set('hbu_jwxt_maintenance', '1')
    stored.set('hbu_jwxt_maintenance_fail_time', String(Date.now()))
    const post = vi.spyOn(axios, 'post').mockImplementation(async url =>
      url.endsWith('/custom/list') ? customResponse('') : response({ success: false, error: 'timeout' })
    )
    onTestFinished(() => post.mockRestore())
    const { data } = openSchedule()
    await data.fetchSchedule(semester)
    expect(post.mock.calls.filter(([url]) => url.endsWith('/query'))).toHaveLength(0)
    expect(data.remoteScheduleData.value[0]?.name).toBe('课程 A')
    await data.fetchSchedule(semester, { forceRemote: true })
    expect(post.mock.calls.filter(([url]) => url.endsWith('/query'))).toHaveLength(1)
    expect(data.remoteScheduleData.value[0]?.name).toBe('课程 A')
    expect(data.revalidatePendingOnline.value).toBe(true)
  })

  it('在有快照时每次刷新只读取一次自定义课程，后续编辑仍能刷新', async () => {
    writeScheduleRenderSnapshot(sid, payload())
    const post = vi.spyOn(axios, 'post').mockImplementation(async url =>
      url.endsWith('/custom/list') ? customResponse('第一门') : response({ success: true, data: [], meta: { semester } })
    )
    onTestFinished(() => post.mockRestore())
    const { data } = openSchedule()
    expect(data.initialRenderSnapshotApplied).toBe(true)
    await data.fetchSchedule(semester, { forceRemote: true })
    expect(post.mock.calls.filter(([url]) => url.endsWith('/custom/list'))).toHaveLength(1)
    post.mockResolvedValueOnce(customResponse('修改后'))
    await data.loadCustomCourses(semester)
    expect(data.customScheduleData.value[0]?.name).toBe('修改后')
  })

  it('后一次读取优先，暂时失败保留本学期自定义课程，成功的空列表才清除', async () => {
    let finish!: (response: ReturnType<typeof customResponse>) => void
    const pending = new Promise<ReturnType<typeof customResponse>>(resolve => { finish = resolve })
    const post = vi.spyOn(axios, 'post')
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(customResponse('新课程'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(customResponse(''))
    onTestFinished(() => post.mockRestore())
    const schedule = openSchedule()
    schedule.semester.value = semester
    const first = schedule.data.loadCustomCourses()
    await schedule.data.loadCustomCourses()
    expect(aborted(post.mock.calls[0]?.[2]?.signal)).toBe(true)
    finish(customResponse('旧课程'))
    expect(await first).toBe(false)
    expect(await schedule.data.loadCustomCourses()).toBe(false)
    expect(schedule.data.customScheduleData.value[0]?.name).toBe('新课程')
    expect(await schedule.data.loadCustomCourses()).toBe(true)
    expect(schedule.data.customScheduleData.value).toEqual([])
  })

  it('切换学期时不把缓存的自定义课程并入下一学期', async () => {
    const { data } = openSchedule()
    data.applyScheduleRenderSnapshot({ ...payload(), custom_schedule_data: customResponse('第一学期').data.data })
    expect(data.customScheduleData.value).toHaveLength(1)
    data.applySchedulePayload({ success: true, data: [], meta: { semester: otherSemester } })
    expect(data.customScheduleData.value).toEqual([])
    expect(data.scheduleData.value).toEqual([])
  })

  it.each(['handleSessionLogout', 'invalidateInFlightRequests'] as const)('%s 后拦截迟到的管理页与学期请求', async close => {
    let finish!: (response: ReturnType<typeof customResponse>) => void
    const pending = new Promise<ReturnType<typeof customResponse>>(resolve => { finish = resolve })
    const post = vi.spyOn(axios, 'post').mockReturnValue(pending)
    const get = vi.spyOn(axios, 'get').mockImplementation(async () => {
      await pending
      return response({ success: true, semesters: [semester], current: semester })
    })
    onTestFinished(() => { post.mockRestore(); get.mockRestore() })
    const schedule = openSchedule()
    schedule.semester.value = semester
    const { data } = schedule
    const reads = [data.loadAllCustomCourses(), data.loadCustomCourses(), data.fetchSemesterOptions()]
    await vi.waitFor(() => expect(get).toHaveBeenCalled())
    data[close]()
    expect(post.mock.calls.map(([, , config]) => aborted(config?.signal))).toEqual([true, true])
    expect(aborted(get.mock.calls[0]?.[1]?.signal)).toBe(true)
    finish(customResponse('迟到的课程'))
    await Promise.all(reads)
    expect(data.allCustomCourses.value).toEqual([])
    expect(data.customScheduleData.value).toEqual([])
    expect(data.semesterOptions.value).toEqual([])
    expect(read()).toBeFalsy()
  })

  it('翻周只读写小型元数据，重新进入时恢复最后选择的周次', async () => {
    writeScheduleRenderSnapshot(sid, payload())
    const base = stored.get(baseKey)
    const schedule = openSchedule()
    expect(schedule.data.initialRenderSnapshotApplied).toBe(true)
    expect(schedule.selectedWeek.value).toBe(2)
    storage.getItem.mockClear()
    storage.setItem.mockClear()

    for (let week = 3; week <= 12; week += 1) {
      schedule.selectedWeek.value = week
      await nextTick()
    }

    expect(stored.get(baseKey)).toBe(base)
    expect(storage.getItem).not.toHaveBeenCalledWith(baseKey)
    expect(storage.setItem.mock.calls.map(([key]) => key)).toEqual(Array(10).fill(weekKey))
    expect(storage.setItem.mock.calls.every(([, value]) => value.length < 200)).toBe(true)
    expect(openSchedule().selectedWeek.value).toBe(12)
  })

  it('承接旧快照已有的周次，且不同内容的旧快照使用各自的周次', () => {
    stored.set(baseKey, JSON.stringify({ schema_version: 1, ...payload(4) }))
    const legacy = read()!
    expect(legacy.selected_week).toBe(4)
    expect(writeScheduleRenderSnapshotWeek(sid, semester, legacy.snapshot_revision, 8)).toBe(true)
    expect(read()?.selected_week).toBe(8)

    // 同学期同时间戳的旧客户端写入了新课表。
    stored.set(baseKey, JSON.stringify({ schema_version: 1, ...payload(4, semester, '课程 B') }))
    const replacement = read()!
    expect(replacement.selected_week).toBe(4)
    expect(replacement.remote_schedule_data[0].name).toBe('课程 B')
    expect(replacement.snapshot_revision).not.toBe(legacy.snapshot_revision)
    expect(writeScheduleRenderSnapshotWeek(sid, semester, replacement.snapshot_revision, 9)).toBe(true)
    expect(writeScheduleRenderSnapshotWeek(sid, semester, legacy.snapshot_revision, 10)).toBe(false)
    expect(read()?.selected_week).toBe(9)
  })

  it('只有旧接口缓存时补写一次渲染快照，后续翻周仍只写周次', async () => {
    const { meta, remote_schedule_data } = payload()
    stored.set(getCacheKey(buildScheduleCacheKey(sid, semester)), JSON.stringify({
      data: { success: true, data: remote_schedule_data, meta },
      timestamp: Date.now()
    }))
    const schedule = openSchedule()
    expect(schedule.data.initialRenderSnapshotApplied).toBe(false)
    expect(schedule.data.applyCachedScheduleImmediately(semester)).toBe(true)
    schedule.data.initialFetchDone.value = true
    await nextTick()

    expect(read()?.selected_week).toBe(2)
    expect(storage.setItem.mock.calls.filter(([key]) => key === baseKey)).toHaveLength(1)
    storage.setItem.mockClear()
    schedule.selectedWeek.value = 3
    await nextTick()

    expect(storage.setItem.mock.calls.map(([key]) => key)).toEqual([weekKey])
    expect(openSchedule().selectedWeek.value).toBe(3)
  })

  it('隔离账号与学期，并拒绝迟到的旧组件覆盖新快照的周次', () => {
    writeScheduleRenderSnapshot(sid, payload())
    const revision = read()!.snapshot_revision
    const otherSid = '2025100002'
    writeScheduleRenderSnapshot(otherSid, payload(3))
    expect(writeScheduleRenderSnapshotWeek(otherSid, semester, revision, 9)).toBe(false)
    expect(writeScheduleRenderSnapshotWeek(sid, otherSemester, revision, 9)).toBe(false)
    expect(writeScheduleRenderSnapshotWeek(sid, semester, revision, 9)).toBe(true)
    expect(read(otherSid)?.selected_week).toBe(3)

    writeScheduleRenderSnapshot(sid, payload(4))
    const replacement = read()!
    expect(replacement.selected_week).toBe(4)
    expect(replacement.snapshot_revision).not.toBe(revision)
    expect(writeScheduleRenderSnapshotWeek(sid, semester, revision, 10)).toBe(false)
    expect(read()?.selected_week).toBe(4)
  })

  it('主快照或周次被单独淘汰后回落，清理时删除两条记录', () => {
    writeScheduleRenderSnapshot(sid, payload())
    const revision = read()!.snapshot_revision
    expect(writeScheduleRenderSnapshotWeek(sid, semester, revision, 7)).toBe(true)
    stored.delete(weekKey)
    expect(read()?.selected_week).toBe(2)
    expect(writeScheduleRenderSnapshotWeek(sid, semester, revision, 8)).toBe(true)
    stored.delete(baseKey)
    expect(read()).toBeNull()

    writeScheduleRenderSnapshot(sid, payload(3))
    expect(read()?.selected_week).toBe(3)
    clearScheduleRenderSnapshot(sid)
    expect(stored.has(baseKey)).toBe(false)
    expect(stored.has(weekKey)).toBe(false)
    expect(read()).toBeNull()
  })

  it('整份快照写入失败时继续使用上一份快照及其周次', () => {
    writeScheduleRenderSnapshot(sid, payload())
    const revision = read()!.snapshot_revision
    expect(writeScheduleRenderSnapshotWeek(sid, semester, revision, 8)).toBe(true)
    storage.setItem.mockImplementationOnce(() => { throw new Error('quota') })
    expect(writeScheduleRenderSnapshot(sid, payload(3))).toBeNull()
    expect(read()?.selected_week).toBe(8)
  })

  it('无缓存课表遇到 need_login 时标记 sessionExpired，且 handleSessionOnline 恢复后清除过期态 (#1445)', async () => {
    const postSpy = vi.spyOn(axios, 'post')
    onTestFinished(() => postSpy.mockRestore())

    postSpy.mockResolvedValueOnce({
      data: {
        success: false,
        need_login: true,
        error: '会话已过期，请重新登录'
      }
    } as any)

    const schedule = openSchedule()
    const firstOk = await schedule.data.fetchSchedule(semester)
    expect(firstOk).toBe(false)
    expect(schedule.data.offline.value).toBe(false)
    expect(schedule.data.sessionExpired.value).toBe(true)
    expect(schedule.data.errorMsg.value).toBe('会话已过期，请重新登录')

    // 模拟会话恢复在线后触发 handleSessionOnline（依次请求 query 与 custom/list）
    const recoveredCourses = payload(2, semester, '高等数学').remote_schedule_data.slice(0, 2)
    postSpy.mockResolvedValueOnce({
      data: {
        success: true,
        data: recoveredCourses,
        meta: { semester, total_weeks: 20, current_week: 2 }
      }
    } as any)
    postSpy.mockResolvedValueOnce({
      data: {
        success: true,
        data: []
      }
    } as any)

    schedule.data.handleSessionOnline()
    await vi.waitFor(() => {
      expect(schedule.data.loading.value).toBe(false)
      expect(schedule.data.scheduleData.value.length).toBeGreaterThan(0)
    })

    expect(schedule.data.sessionExpired.value).toBe(false)
    expect(schedule.data.offline.value).toBe(false)
    expect(schedule.data.errorMsg.value).toBe('')
  })

  it('并发课表请求全部结束后才解除加载状态', async () => {
    const expired = {
      data: { success: false, need_login: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {}
    }
    // 接口还有进程内缓存，这里使用独立学期保证两个请求都走模拟接口。
    const firstSemester = '2028-2029-1'
    const secondSemester = '2028-2029-2'
    let finishSecond!: (value: typeof expired) => void
    const secondResponse = new Promise<typeof expired>((resolve) => { finishSecond = resolve })
    const postSpy = vi.spyOn(axios, 'post').mockImplementation((_url, body) => {
      const requested = (body as { semester?: string } | undefined)?.semester
      return requested === secondSemester ? secondResponse : Promise.resolve(expired)
    })
    onTestFinished(() => {
      finishSecond(expired)
      postSpy.mockRestore()
    })
    const schedule = openSchedule()
    const first = schedule.data.fetchSchedule(firstSemester)
    const second = schedule.data.fetchSchedule(secondSemester)

    await first
    expect(schedule.data.loading.value).toBe(true)
    finishSecond(expired)
    await second
    expect(schedule.data.loading.value).toBe(false)
  })

  it('后台 revalidateScheduleOnline 在途期间暴露 revalidating=true，迟到 need_login 结束后提交过期态并解除在途 (#1445)', async () => {
    const expired = {
      data: { success: false, need_login: true, error: '会话已过期' },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {}
    }
    let finishRevalidate!: (value: typeof expired) => void
    const pendingResp = new Promise<typeof expired>((resolve) => { finishRevalidate = resolve })
    const postSpy = vi.spyOn(axios, 'post').mockReturnValueOnce(pendingResp as any)
    onTestFinished(() => {
      finishRevalidate(expired)
      postSpy.mockRestore()
    })

    const schedule = openSchedule()
    const promise = schedule.data.revalidateScheduleOnline('2028-2029-1')
    expect(schedule.data.revalidating.value).toBe(true)

    finishRevalidate(expired)
    await promise
    expect(schedule.data.revalidating.value).toBe(false)
    expect(schedule.data.sessionExpired.value).toBe(true)
  })

  it('跨周后旧快照静态停留在第 1 周时，重新进入课表自动定位到今日真实当前周 (#1435)', () => {
    vi.useFakeTimers()
    try {
      // 模拟今天为 2026-10-05，开学日 2026-08-31 → 应为第 6 周
      vi.setSystemTime(new Date(2026, 9, 5, 10, 0, 0))
      writeScheduleRenderSnapshot(sid, {
        ...payload(1),
        meta: {
          semester,
          start_date: '2026-08-31',
          total_weeks: 20,
          current_week: 1
        }
      })
      const schedule = openSchedule()
      expect(schedule.data.initialRenderSnapshotApplied).toBe(true)
      expect(schedule.currentWeek.value).toBe(6)
      expect(schedule.selectedWeek.value).toBe(6)
    } finally {
      vi.useRealTimers()
    }
  })

  it('升级后自动清理旧版无版本标记且含错误开学日(2026-09-07)的本地缓存，新版本缓存保留 (#1435)', () => {
    const apiCacheKey = getCacheKey(buildScheduleCacheKey(sid, semester))
    // 模拟旧版本遗留：无 calendar_fix_version 标记，且 start_date 被错算为 2026-09-07
    stored.set('hbu_semester_start_dates', JSON.stringify({ [semester]: '2026-09-07' }))
    stored.set(
      'hbu_schedule_meta',
      JSON.stringify({ semester, start_date: '2026-09-07', current_week: 1, total_weeks: 20 })
    )
    stored.set(
      baseKey,
      JSON.stringify({
        schema_version: 1,
        ...payload(1),
        meta: { semester, start_date: '2026-09-07', total_weeks: 20, current_week: 1 }
      })
    )
    stored.set(
      apiCacheKey,
      JSON.stringify({
        data: { success: true, data: [], meta: { semester, start_date: '2026-09-07' } },
        timestamp: Date.now()
      })
    )

    const schedule = openSchedule()
    // 旧错误快照应已被迁移清理，不会沿用 2026-09-07 渲染
    expect(schedule.data.initialRenderSnapshotApplied).toBe(false)
    expect(stored.has('hbu_semester_start_dates')).toBe(false)
    expect(stored.has(baseKey)).toBe(false)
    expect(stored.has(apiCacheKey)).toBe(false)
    // meta 保留学期字段，但清空旧错 start_date
    const migratedMeta = JSON.parse(stored.get('hbu_schedule_meta') || '{}')
    expect(migratedMeta.semester).toBe(semester)
    expect(migratedMeta.start_date).toBe('')

    // 新版本写入的正确 2026-08-31 快照不会被再次清理
    writeScheduleRenderSnapshot(sid, {
      ...payload(6),
      meta: { semester, start_date: '2026-08-31', total_weeks: 20, current_week: 6 }
    })
    const secondRun = migrateLegacyCalendarStartDateCaches(sid)
    expect(secondRun.migrated).toBe(false)
    expect(read()?.selected_week).toBe(6)
  })

  it('并发切学期时慢的旧学期响应迟到不得覆盖新学期课表，且卸载作废后迟到响应不污染状态 (#1450)', async () => {
    const oldSem = '2029-2030-1'
    const newSem = '2029-2030-2'
    let resolveOld!: (v: any) => void
    const oldPromise = new Promise((r) => { resolveOld = r })
    const postSpy = vi.spyOn(axios, 'post').mockImplementation((url, body: any) => {
      if (String(url).includes('/v2/schedule/custom/list')) {
        return Promise.resolve({ data: { success: true, data: [] } } as any)
      }
      if (body?.semester === oldSem) return oldPromise as any
      return Promise.resolve({
        data: {
          success: true,
          data: payload(2, newSem, '新学期课程').remote_schedule_data.slice(0, 1),
          meta: { semester: newSem, total_weeks: 20, current_week: 2 }
        }
      } as any)
    })
    onTestFinished(() => postSpy.mockRestore())

    const schedule = openSchedule()
    const slowOld = schedule.data.fetchSchedule(oldSem)
    const fastNew = schedule.data.fetchSchedule(newSem)
    await fastNew
    expect(schedule.semester.value).toBe(newSem)
    expect(schedule.data.remoteScheduleData.value[0]?.name).toBe('新学期课程')

    // 旧学期慢响应迟到返回：必须被令牌丢弃，不得回退覆盖新学期
    resolveOld({
      data: {
        success: true,
        data: payload(1, oldSem, '旧学期课程').remote_schedule_data.slice(0, 1),
        meta: { semester: oldSem, total_weeks: 20, current_week: 1 }
      }
    })
    expect(await slowOld).toBe(false)
    expect(schedule.semester.value).toBe(newSem)
    expect(schedule.data.remoteScheduleData.value[0]?.name).toBe('新学期课程')
    expect(schedule.data.loading.value).toBe(false)

    // 卸载作废在途请求后，后续调用立即拒绝落盘
    schedule.data.invalidateInFlightRequests()
    expect(await schedule.data.fetchSchedule(oldSem)).toBe(false)
  })
})
