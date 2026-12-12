import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { readDarkModeCss } from '../utils/test_css_bundle'
import { readContractSource, readDashboardContractSources, readVueContractSource } from '../utils/contract_source_test'

/**
 * 首页模块表 / 分类表 / 快捷入口元数据已在 #1021 抽到 `config/dashboard_modules.ts`
 * （god-file 减行），契约断言因此覆盖「Dashboard.vue + 该配置模块」两处源码；
 * 断言内容本身不变。
 */
const source = () =>
  [readDashboardContractSources(), readContractSource('src/config/dashboard_modules.ts')].join('\n')

describe('Dashboard quick entry defaults', () => {
  it('uses exams instead of schedule in the default quick entries', () => {
    const vue = source()

    expect(vue).toContain("const defaultQuickEntries = ['grades', 'exams', 'classroom', 'electricity', 'ranking']")
    expect(vue).not.toContain("const defaultQuickEntries = ['grades', 'schedule', 'classroom', 'electricity', 'ranking']")
    // i18n 迁移（#786）：quickEntryMeta 的 name 存 i18n key，渲染时经 t() 取词
    expect(vue).toContain("exams: { name: 'home.module.exams'")
    expect(vue).toContain("schedule: { name: 'home.module.schedule'")
  })

  it('keeps per-module tinted quick-entry icon surfaces in dark mode', () => {
    const vue = source()
    const darkCss = readDarkModeCss()

    expect(vue).toContain('class="quick-entry-icon w-12 h-12')
    expect(vue).toContain(':data-module="item.id"')
    expect(vue).toContain('class="quick-entry-icon w-10 h-10')
    expect(vue).toContain(':data-module="id"')
    expect(vue).toContain('quick-entry-editor-item')
    expect(darkCss).not.toContain('html.dark .quick-entry-icon {\n  background: #000')
    expect(darkCss).toContain('html.dark .bg-blue-50')
    expect(darkCss).toContain('html.dark .quick-entry-editor-item--selected')
  })

  it('App Store guest/demo: drops empty feature categories and filters quick entries', () => {
    const vue = source()
    // 空分组（学习通/一码通被滤空后）不得残留 tab 标题
    expect(vue).toContain('return cats.filter((c) => Array.isArray(c.modules) && c.modules.length > 0)')
    // 快捷入口与编辑器均走 isModuleAllowed
    expect(vue).toContain('isModuleAllowed(item.id, homeModuleDisplaySessionOpts())')
    expect(vue).toContain('filterAllowedModules(scoped, homeModuleDisplaySessionOpts())')
    expect(vue).toContain('isModuleAllowed(moduleId, appStoreSessionOpts())')
    expect(vue).toContain('editableQuickEntryMeta')
    expect(vue).toContain('v-for="(meta, id) in editableQuickEntryMeta"')
  })
})

describe('Dashboard 今日安排个人日程契约 (#850)', () => {
  it('按今天的绝对日期读取个人日程并与课程合并排序', () => {
    const vue = source()

    expect(vue).toContain('/v2/schedule/event/list-range')
    expect(vue).toContain('start_date: date')
    expect(vue).toContain('end_date: date')
    expect(vue).toContain('buildTodayPersonalEvents')
    expect(vue).toContain('mergeTodayTimelineItems')
    expect(vue).toContain("kind: 'event'")
    expect(vue).toContain('a.startMinutes - b.startMinutes')
  })

  it('日程接口失败独立降级，且 CRUD/云恢复信号会刷新当前账号的今日安排', () => {
    const vue = source()

    expect(vue).toContain('fetchPersonalEventsForToday')
    expect(vue).toContain('catch (_error) {')
    expect(vue).toContain('return []')
    expect(vue).toContain('SCHEDULE_EVENT_CHANGED_EVENT')
    expect("String(detail?.studentId || '').trim() !== String(props.studentId || '').trim()")
    expect(vue).toContain('void fetchTodayCourses()')
  })

  it('首屏按实时周次推算、跨日自动重拉、SWR 回源及时刷新并响应会话恢复与云下载', () => {
    const vue = readVueContractSource('src/components/Dashboard.vue')

    expect(vue).toContain('resolveEffectiveCurrentWeek')
    expect(vue).toContain('readCachedScheduleMetaForSemester')
    expect(vue).toContain('lastTodayCoursesDateKey')
    expect(vue).toContain('todayKey !== lastTodayCoursesDateKey')
    expect(vue).toContain('syncNowTick({ refreshOnDateChange: false })')
    expect(vue).toContain('applyHomeSchedulePayload')
    expect(vue).toContain('freshPayloadFromSwr')
    expect(vue).toContain('activeTodayRequestTokens')
    expect(vue).toContain('latestStaleScheduleCacheKey')
    expect(vue).toContain('pendingSwrFreshByToken')
    expect(vue).toContain('currentCacheKey === cacheKey')
    expect(vue).toContain("window.addEventListener('hbu-session-online', handleHomeSessionOnline)")
    expect(vue).toContain("window.removeEventListener('hbu-session-online', handleHomeSessionOnline)")
    expect(vue).toContain('window.addEventListener(CLOUD_SYNC_UPDATED_EVENT, handleHomeCloudSyncUpdated)')
    expect(vue).toContain('window.removeEventListener(CLOUD_SYNC_UPDATED_EVENT, handleHomeCloudSyncUpdated)')
  })
})

describe('Dashboard 全局离线状态指示（E2 #1147，epic #1145）', () => {
  const readLocale = (name: string) =>
    readFileSync(new URL(`../utils/i18n/messages/${name}.ts`, import.meta.url), 'utf8')

  it('deviceOnline=false 且已登录：横幅 title/phase 优先 deviceOffline 相位（先于所有会话恢复分支）', () => {
    const vue = readVueContractSource('src/components/Dashboard.vue')
    const titleBlock = vue.slice(vue.indexOf('const maintenanceTitle'), vue.indexOf('const maintenancePhaseLabel'))
    const phaseBlock = vue.slice(vue.indexOf('const maintenancePhaseLabel'), vue.indexOf('const maintenanceNotices'))

    // 离线相位分支必须存在且先于现有 cached_offline 分支（优先级保证）
    expect(titleBlock.indexOf("t('home.maint.title.deviceOffline')")).toBeGreaterThan(-1)
    expect(titleBlock.indexOf("t('home.maint.title.deviceOffline')")).toBeLessThan(titleBlock.indexOf("t('home.maint.title.cachedOffline')"))
    expect(phaseBlock.indexOf("t('home.maint.phase.deviceOffline')")).toBeGreaterThan(-1)
    expect(phaseBlock.indexOf("t('home.maint.phase.deviceOffline')")).toBeLessThan(phaseBlock.indexOf("t('home.maint.phase.cachedOffline')"))
    // 离线相位仅在「已登录 && deviceOnline === false」时生效；未登录时维持现有行为
    expect(vue).toContain('const isDeviceOffline = computed(() => props.isLoggedIn && authStore.deviceOnline === false)')
  })

  it('状态点：离线+已登录 → red（与失败态一致，不新增颜色）；在线时不进入新分支（原行为不变）', () => {
    const vue = readVueContractSource('src/components/Dashboard.vue')
    const dotBlock = vue.slice(vue.indexOf('const sessionStatusVisual'))
    const guardIdx = dotBlock.indexOf("if (!props.isLoggedIn) return 'red'")
    const offlineIdx = dotBlock.indexOf("if (authStore.deviceOnline === false) return 'red'")
    expect(guardIdx).toBeGreaterThan(-1)
    // 离线红点紧跟未登录守卫之后，先于在线会话状态分支
    expect(offlineIdx).toBeGreaterThan(guardIdx)
    expect(offlineIdx).toBeLessThan(dotBlock.indexOf("const online = String(onlineSessionState.value || '')"))
  })

  it('详情提示：deviceOffline 提示优先（含优先于父级 hint prop），在线时回落到原分支链', () => {
    const vue = readVueContractSource('src/components/Dashboard.vue').replace(/\r\n/g, '\n')
    expect(vue).toContain("{{ isDeviceOffline\n            ? t('home.maint.hint.deviceOffline')")
    // 原分支链完整保留
    expect(vue).toContain("t('home.maint.hint.cachedOffline')")
    expect(vue).toContain("t('home.maint.hint.recovering')")
    expect(vue).toContain("t('home.maint.hint.generic')")
  })

  it('三语新增 key 齐备且 zh 文案符合约定', () => {
    const zh = readLocale('zh-CN')
    const en = readLocale('en')
    const ja = readLocale('ja')
    for (const key of ['home.maint.title.deviceOffline', 'home.maint.phase.deviceOffline', 'home.maint.hint.deviceOffline']) {
      expect(zh).toContain(`'${key}':`)
      expect(en).toContain(`'${key}':`)
      expect(ja).toContain(`'${key}':`)
    }
    expect(zh).toContain("'home.maint.title.deviceOffline': '当前离线',")
    expect(zh).toContain("'home.maint.hint.deviceOffline': '当前离线 · 展示本地缓存数据 · 恢复网络后自动刷新',")
  })
})

describe('Dashboard 今日课表 SWR 并发竞态回归 (#1453)', () => {
  type Deferred<T = any> = {
    promise: Promise<T>
    resolve: (value: T) => void
    reject: (error: unknown) => void
  }
  const deferred = <T = any>(): Deferred<T> => {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
  }
  const flushMicrotasks = async (rounds = 8) => {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve()
    }
  }

  const createHarness = (opts?: {
    preferredSemester?: () => string
    fetchPersonalEventsForToday?: () => Promise<any[]>
    fetchCustomCoursesForToday?: (semester: string) => Promise<any[]>
    axiosPost?: (url: string, body: any) => Promise<any>
    initialStaleByKey?: Record<string, any>
  }) => {
    const vue = readVueContractSource('src/components/Dashboard.vue')
    const start = vue.indexOf('const fetchTodayCourses = async ')
    const end = vue.indexOf('// 模块列表（BASE_MODULES', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const fnSource = vue.slice(start, end)

    const freshCache = new Map<string, { data: any }>()
    const staleCache = new Map<string, any>(Object.entries(opts?.initialStaleByKey || {}))
    const backgroundInflight = new Map<string, Promise<void>>()
    const storage = new Map<string, string>()

    const todayCourses = ref<any[]>([])
    const homeSearchCourses = ref<any[]>([])
    const todayLoading = ref(false)
    const todayError = ref('')
    const nowTick = ref(Date.now())
    const props = { isLoggedIn: true, studentId: '20230001' }

    const getPreferred = opts?.preferredSemester || (() => '2025-2026-2')
    let setCachedCount = 0
    const setCachedData = (key: string, data: any) => {
      setCachedCount += 1
      freshCache.set(key, { data })
      staleCache.set(key, data)
    }
    const getCachedData = (key: string) => freshCache.get(key) || null

    const fetchWithCache = async (key: string, fetcher: () => Promise<any>, _ttl?: any, options?: any) => {
      const forceRemote = options?.forceRemote === true
      const fresh = forceRemote ? null : getCachedData(key)
      if (fresh) {
        return { data: fresh.data, fromCache: true, stale: false }
      }
      if (!forceRemote && staleCache.has(key)) {
        if (!backgroundInflight.has(key)) {
          const task = (async () => {
            try {
              const data = await fetcher()
              if (data?.success && !data.offline) {
                setCachedData(key, data)
              }
            } finally {
              backgroundInflight.delete(key)
            }
          })()
          backgroundInflight.set(key, task)
        }
        return { data: staleCache.get(key), fromCache: true, stale: true }
      }
      const data = await fetcher()
      if (data?.success && !data.offline) {
        setCachedData(key, data)
      }
      return { data, fromCache: false, stale: false }
    }

    const script = `
      let todayRequestToken = 0
      const activeTodayRequestTokens = new Set()
      let isDashboardUnmounted = false
      let isDashboardDeactivated = false
      let lastTodayCoursesDateKey = ''
      let latestStaleScheduleCacheKey = ''
      const pendingSwrFreshByToken = new Map()
      ${fnSource}
      ;({
        fetchTodayCourses,
        setDeactivated: (value) => { isDashboardDeactivated = Boolean(value) },
        getState: () => ({
          todayRequestToken,
          activeTokens: [...activeTodayRequestTokens],
          latestStaleScheduleCacheKey,
          pendingSize: pendingSwrFreshByToken.size,
          storedMeta: localStorage.getItem('hbu_schedule_meta')
        })
      })
    `

    const ctx = {
      props,
      todayCourses,
      homeSearchCourses,
      todayLoading,
      todayError,
      nowTick,
      API_BASE: '/api',
      DEFAULT_SWR_OPTIONS: { staleWhileRevalidate: true, priority: 'foreground' },
      todayI18n: ref({ loadFailed: 'home.today.loadFailed' }),
      periodTimeMap: {},
      t: (k: string) => k,
      getTodayIsoDate: () => '2026-03-09',
      getPreferredScheduleSemester: () => ({ semester: getPreferred() }),
      buildScheduleCacheKey: (sid: string, sem: string) => (sem ? `schedule:${sid}:${sem}` : `schedule:${sid}`),
      getCachedData,
      setCachedData,
      fetchWithCache,
      axios: {
        post: opts?.axiosPost || (async () => ({ data: { success: true, data: [], meta: { semester: getPreferred() } } }))
      },
      fetchPersonalEventsForToday: opts?.fetchPersonalEventsForToday || (async () => []),
      buildTodayPersonalEvents: (items: any[]) => items,
      fetchCustomCoursesForToday: opts?.fetchCustomCoursesForToday || (async () => []),
      getCurrentWeek: (meta: any) => Number(meta?.current_week || 2),
      isTestAccountSession: () => false,
      readCachedScheduleMeta: () => null,
      readCachedScheduleMetaForSemester: () => null,
      updateStoredScheduleMeta: (meta: unknown) => storage.set('hbu_schedule_meta', JSON.stringify(meta)),
      isVacationPreviousMeta: (meta: any) =>
        String(meta?.auto_strategy || '').trim() === 'vacation_previous' ||
        String(meta?.vacation_notice || '').includes('当前为假期'),
      buildEffectiveSchedule: (_sid: string, _sem: string, remote: any[], custom: any[]) => [...remote, ...custom],
      buildTodayCourses: (courses: any[]) => courses.map((c) => ({ name: c.name })),
      mergeTodayTimelineItems: (courses: any[], events: any[]) => [...courses, ...events],
      buildWeeklyCourseSearchEntries: ({ courses }: { courses: any[] }) => courses,
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, String(v)) }
      }
    }

    const api = runInNewContext(script, ctx)
    return {
      ...api,
      todayCourses,
      freshCache,
      staleCache,
      backgroundInflight,
      getSetCachedCount: () => setCachedCount
    }
  }

  it('已过期的挂起请求不会阻塞陈旧缓存去重后的最新课表刷新', async () => {
    const key = 'schedule:20230001:2025-2026-2'
    const stalePayload = { success: true, data: [{ name: '昨日旧课' }], meta: { semester: '2025-2026-2' } }
    const freshPayload = { success: true, data: [{ name: '今日最新课' }], meta: { semester: '2025-2026-2' } }
    const expiredPersonalGate = deferred<any[]>()
    const swrGate = deferred<any>()
    let personalCall = 0

    const h = createHarness({
      initialStaleByKey: { [key]: stalePayload },
      fetchPersonalEventsForToday: () => {
        personalCall += 1
        return personalCall === 1 ? expiredPersonalGate.promise : Promise.resolve([])
      },
      axiosPost: () => swrGate.promise
    })

    // Req1：在个人日程阶段挂起，后续会被 Req2/Req3 取代成为“已过期请求”
    const req1 = h.fetchTodayCourses()
    // Req2：命中陈旧缓存并启动 SWR 后台回源，然后完成陈旧渲染
    const req2 = h.fetchTodayCourses()
    await req2
    expect(h.todayCourses.value).toEqual([{ name: '昨日旧课' }])

    // Req3：命中同一陈旧缓存（被 backgroundRefreshInflight 去重），并先于 SWR 完成
    const req3 = h.fetchTodayCourses()
    await req3
    expect(h.todayCourses.value).toEqual([{ name: '昨日旧课' }])
    // 此时只有已过期的 token=1 仍在挂起，最新 token=3 已结束
    expect(h.getState().activeTokens).toEqual([1])

    // SWR 回源返回最新课表：不能因过期的 Req1 挂起而漏掉刷新，且同一次回源仅写入一次缓存
    swrGate.resolve({ data: freshPayload })
    await flushMicrotasks()
    expect(h.todayCourses.value).toEqual([{ name: '今日最新课' }])
    expect(h.getState().latestStaleScheduleCacheKey).toBe('')
    expect(h.getSetCachedCount()).toBe(1)

    // 最后让已过期的 Req1 返回，不得回退或污染状态
    expiredPersonalGate.resolve([])
    await req1
    expect(h.todayCourses.value).toEqual([{ name: '今日最新课' }])
    expect(h.getState().activeTokens).toEqual([])
    expect(h.getState().pendingSize).toBe(0)
  })

  it('旧后台结果不会打断仍在途的新前台请求，且新前台请求在陈旧渲染后可升级到最新课表', async () => {
    const key = 'schedule:20230001:2025-2026-2'
    const stalePayload = { success: true, data: [{ name: '陈旧课' }], meta: { semester: '2025-2026-2' } }
    const freshPayload = { success: true, data: [{ name: '最新课' }], meta: { semester: '2025-2026-2' } }
    const swrGate = deferred<any>()
    const req2CustomGate = deferred<any[]>()
    let customCall = 0

    const h = createHarness({
      initialStaleByKey: { [key]: stalePayload },
      fetchCustomCoursesForToday: () => {
        customCall += 1
        return customCall === 2 ? req2CustomGate.promise : Promise.resolve([])
      },
      axiosPost: () => swrGate.promise
    })

    // Req1：启动 SWR 并完成陈旧渲染
    await h.fetchTodayCourses()
    // Req2：同 key 去重命中陈旧缓存，正停在自定义课程拉取（在途前台请求）
    const req2 = h.fetchTodayCourses()
    await flushMicrotasks()
    const tokenBeforeSwr = h.getState().todayRequestToken

    // Req1 的 SWR 返回：绝不能递增 token 打断 Req2
    swrGate.resolve({ data: freshPayload })
    await flushMicrotasks()
    expect(h.getState().todayRequestToken).toBe(tokenBeforeSwr)

    // Req2 继续完成并消费暂存的新鲜载荷，且同一次回源仅写入一次缓存
    req2CustomGate.resolve([])
    await req2
    expect(h.todayCourses.value).toEqual([{ name: '最新课' }])
    expect(h.getState().pendingSize).toBe(0)
    expect(h.getSetCachedCount()).toBe(1)
  })

  it('无缓存并发时，旧响应先返回不会覆盖或打断仍在途的较新前台请求', async () => {
    const olderGate = deferred<any>()
    const newerGate = deferred<any>()
    let queryCall = 0

    const h = createHarness({
      axiosPost: () => {
        queryCall += 1
        return queryCall === 1 ? olderGate.promise : newerGate.promise
      }
    })

    const req1 = h.fetchTodayCourses()
    await flushMicrotasks()
    expect(queryCall).toBe(1)

    const req2 = h.fetchTodayCourses()
    await flushMicrotasks()
    expect(queryCall).toBe(2)

    olderGate.resolve({ data: { success: true, data: [{ name: '旧请求结果' }], meta: { semester: '2025-2026-2' } } })
    await req1
    newerGate.resolve({ data: { success: true, data: [{ name: '新请求结果' }], meta: { semester: '2025-2026-2' } } })
    await req2

    expect(h.todayCourses.value).toEqual([{ name: '新请求结果' }])
    expect(h.getState().pendingSize).toBe(0)
  })

  it('已切到新学期后，旧学期的迟到 SWR 响应不会覆盖新学期首页课表', async () => {
    let currentSem = '2025-2026-1'
    const oldKey = 'schedule:20230001:2025-2026-1'
    const newKey = 'schedule:20230001:2025-2026-2'
    const oldSwrGate = deferred<any>()

    const h = createHarness({
      preferredSemester: () => currentSem,
      initialStaleByKey: {
        [oldKey]: { success: true, data: [{ name: '旧学期陈旧课' }], meta: { semester: '2025-2026-1' } },
        [newKey]: { success: true, data: [{ name: '新学期陈旧课' }], meta: { semester: '2025-2026-2' } }
      },
      axiosPost: (_url, body) => {
        if (body?.semester === '2025-2026-1') return oldSwrGate.promise
        return Promise.resolve({
          data: { success: true, data: [{ name: '新学期最新课' }], meta: { semester: '2025-2026-2' } }
        })
      }
    })

    await h.fetchTodayCourses()
    currentSem = '2025-2026-2'
    await h.fetchTodayCourses()
    await flushMicrotasks()
    expect(h.todayCourses.value).toEqual([{ name: '新学期最新课' }])

    oldSwrGate.resolve({
      data: { success: true, data: [{ name: '旧学期迟到课' }], meta: { semester: '2025-2026-1' } }
    })
    await flushMicrotasks()
    expect(h.todayCourses.value).toEqual([{ name: '新学期最新课' }])
  })

  it('假期旧学期命中 shouldForceOnlineRetry 升级新学期后，旧 SWR 迟到不得回退覆盖新学期 (#1453)', async () => {
    const oldSem = '2025-2026-2'
    const newSem = '2026-2027-1'
    const oldKey = `schedule:20230001:${oldSem}`
    const oldSwrGate = deferred<any>()

    const h = createHarness({
      preferredSemester: () => oldSem,
      initialStaleByKey: {
        [oldKey]: {
          success: true,
          offline: true,
          data: [{ name: '假期旧课' }],
          meta: { semester: oldSem, auto_strategy: 'vacation_previous', vacation_notice: '当前为假期' }
        }
      },
      axiosPost: (_url, body) => {
        if (body?.semester === oldSem) return oldSwrGate.promise
        return Promise.resolve({
          data: {
            success: true,
            offline: false,
            data: [{ name: '新学期在线课' }],
            meta: { semester: newSem, start_date: '2026-08-31', total_weeks: 20, current_week: 1 }
          }
        })
      }
    })

    await h.fetchTodayCourses()
    expect(h.todayCourses.value).toEqual([{ name: '新学期在线课' }])

    // 旧学期 SWR 迟到返回：不得覆盖已升级的新学期课表与 hbu_schedule_meta
    oldSwrGate.resolve({
      data: {
        success: true,
        offline: false,
        data: [{ name: '旧学期回源课' }],
        meta: { semester: oldSem, start_date: '2026-03-02', total_weeks: 20, current_week: 18 }
      }
    })
    await flushMicrotasks()
    expect(h.todayCourses.value).toEqual([{ name: '新学期在线课' }])
    expect(JSON.parse(h.getState().storedMeta || '{}').semester).toBe(newSem)
  })

  it('KeepAlive 停用期间迟到 SWR 响应不得覆写共享 hbu_schedule_meta (#1453)', async () => {
    let currentSem = '2025-2026-1'
    const oldKey = `schedule:20230001:${currentSem}`
    const oldSwrGate = deferred<any>()

    const h = createHarness({
      preferredSemester: () => currentSem,
      initialStaleByKey: {
        [oldKey]: {
          success: true,
          data: [{ name: '陈旧课' }],
          meta: { semester: '2025-2026-1', start_date: '2025-09-01', total_weeks: 20, current_week: 5 }
        }
      },
      axiosPost: () => oldSwrGate.promise
    })

    await h.fetchTodayCourses()
    // 切离首页并切到新学期
    h.setDeactivated(true)
    currentSem = '2025-2026-2'

    oldSwrGate.resolve({
      data: {
        success: true,
        data: [{ name: '旧学期迟到课' }],
        meta: { semester: '2025-2026-1', start_date: '2025-09-01', total_weeks: 20, current_week: 8 }
      }
    })
    await flushMicrotasks()
    expect(h.todayCourses.value).toEqual([{ name: '陈旧课' }])
    expect(JSON.parse(h.getState().storedMeta || '{}').current_week).toBe(5)
  })
})
