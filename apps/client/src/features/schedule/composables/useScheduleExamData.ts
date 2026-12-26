/**
 * 课表考试叠加层数据：按学期拉取考试安排，并按当前浏览周过滤。
 *
 * 设计要点：
 * - **复用「考试安排」页的数据与缓存**：同一接口 `POST /v2/exams`、同一缓存 key
 *   `exams:{学号}:{学期}`，因此先看过考试页再进课表可秒开，离线也能渲染已有考试；
 * - 返回课表或回前台时读取同账号、同学期的最新结果，过期再刷新；切周只过滤日期。
 * - 停用或切换账号、学期时取消旧请求，避免晚到的响应覆盖考试页刚写入的排考。
 */
import { computed, ref, watch } from 'vue'
import axios from 'axios'

import { DEFAULT_TTL, fetchWithCache, readExactCachedData, type ApiPayload } from '../../../utils/api.js'
import { normalizeScheduleExam, type ScheduleExam } from '../utils/examTypes'

export interface ScheduleExamDataOptions {
  props: any
  semester: any
  resolveCurrentSemester: () => string
}

export const useScheduleExamData = (options: ScheduleExamDataOptions) => {
  const { props, semester } = options
  const API_BASE = import.meta.env.VITE_API_BASE || '/api'

  /** 当前学期全部考试（camelCase 领域模型，已过滤非法记录） */
  const semesterExams = ref<ScheduleExam[]>([])
  const loadingExams = ref(false)

  let active = true
  let pending: AbortController | undefined
  let lastPayload: unknown
  let requestPayload: unknown
  const examStatus = ref<'loading' | 'ready' | 'offline' | 'missing' | 'failed'>('loading')
  const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false

  /** 当前浏览周的 ISO 日期（周一 → 周日），无法确定时为空数组 */
  const weekIsoDates = computed<string[]>(() => {
    const days = semester?.weekDates?.value
    if (!Array.isArray(days)) return []
    return days
      .map((day: any) => (typeof day?.iso === 'string' ? day.iso : ''))
      .filter((iso: string) => iso.length > 0)
  })

  /** 当前学期键（与考试页的 semester 参数同源） */
  const semesterKey = computed<string>(() =>
    String(semester?.semester?.value || semester?.semesterDraft?.value || options.resolveCurrentSemester() || '').trim()
  )

  const studentId = computed(() => String(props?.studentId || '').trim())
  const cacheKey = computed(() =>
    studentId.value ? `exams:${studentId.value}:${semesterKey.value || 'current'}` : ''
  )

  // 仅有效的空数组表示排考已撤销。离线回退和失败响应不能抹掉已显示的排考。
  const applyExams = (payload: ApiPayload | undefined) => {
    if (!payload || payload.success === false || payload.noCache) return false
    if (payload === lastPayload) return true
    if (payload.offline && lastPayload) return false
    const rows = Array.isArray(payload) ? payload : payload.data
    if (!Array.isArray(rows)) return false
    const exams = rows.map(normalizeScheduleExam).filter((exam): exam is ScheduleExam => exam !== null)
    if (rows.length && !exams.length) return false
    semesterExams.value = Array.from(new Map(exams.map(exam => [exam.id, exam])).values())
    lastPayload = payload
    return true
  }

  const cancelRequest = () => {
    pending?.abort()
    pending = undefined
    requestPayload = undefined
    loadingExams.value = false
  }

  // 开学前切换窗口内教学周仍为 0。沿用课表的学期判定，避免把通知套到手选的往期。
  const matchesCurrentSemester = () => !semesterKey.value || semesterKey.value === options.resolveCurrentSemester()

  // 通知检查的 current 没有明确学期，只能提示变化，不能直接覆盖所选学期的排考。
  const readExamSnapshot = () => {
    if (!semesterKey.value) return null
    return readExactCachedData<ApiPayload>(`exams:${studentId.value}:current`)
  }

  const hasNewerExamChanges = (timestamp: number, latest = readExamSnapshot()) => {
    if (!latest || latest.timestamp <= timestamp || latest.timestamp > Date.now() ||
        !latest.data?.success || latest.data.offline || !Array.isArray(latest.data.data)) return false
    if (!matchesCurrentSemester()) return false
    const rows = latest.data.data.map(normalizeScheduleExam).filter((exam): exam is ScheduleExam => !!exam)
    const displayed = semesterExams.value
    if (rows.length !== displayed.length) return true
    const keys = (list: ScheduleExam[]) => list.map(exam =>
      JSON.stringify([exam.courseName, exam.date, exam.timeText, exam.location, exam.seatNo])
    ).sort()
    const before = keys(displayed)
    return keys(rows).some((key, index) => key !== before[index])
  }

  const syncExams = async (reason: 'resume' | 'snapshot' | 'manual' = 'resume'): Promise<void> => {
    const key = cacheKey.value
    if (!active || !key || pending) return
    const snapshot = readExamSnapshot()
    const cached = readExactCachedData<ApiPayload>(key)
    const restored = cached && applyExams(cached.data)
    if (restored || lastPayload) {
      examStatus.value = offline() || cached?.data.offline ? 'offline' : 'ready'
    } else {
      examStatus.value = offline() ? 'missing' : 'loading'
    }
    if (restored && reason !== 'manual' && !cached.data.offline) {
      const age = Date.now() - cached.timestamp
      if ((reason === 'snapshot' || (age >= 0 && age < DEFAULT_TTL)) && !hasNewerExamChanges(cached.timestamp, snapshot)) return
    }

    // 精确学期缓存的时间是响应落盘时间，不能据此判断请求期间是否有更新的排考。
    const coveredSnapshot = snapshot?.timestamp ?? 0
    const controller = new AbortController()
    pending = controller
    const { signal } = controller
    loadingExams.value = true
    try {
      const result = await fetchWithCache(
        key,
        async () => {
          const response = await axios.post(`${API_BASE}/v2/exams`, {
            student_id: studentId.value,
            semester: semesterKey.value
          }, { signal })
          if (!signal.aborted) requestPayload = response.data
          return response.data
        },
        undefined,
        { forceRemote: true, priority: 'foreground', signal }
      )
      if (signal.aborted || key !== cacheKey.value) return
      const valid = applyExams(result?.data)
      const stale = offline() || result?.data?.offline || result.stale
      examStatus.value = valid && !stale ? 'ready' : lastPayload ? 'offline' : stale ? 'missing' : 'failed'
    } catch {
      if (!signal.aborted) examStatus.value = lastPayload ? 'offline' : offline() ? 'missing' : 'failed'
    } finally {
      if (pending === controller) {
        pending = undefined
        requestPayload = undefined
        loadingExams.value = false
        if (hasNewerExamChanges(coveredSnapshot)) await syncExams('manual')
      }
    }
  }

  const handleExamSnapshot = (event: Event) => {
    const detail = (event as CustomEvent<{ studentId?: string; exams?: { success?: boolean } }>).detail
    if (detail?.studentId !== studentId.value || !detail.exams?.success) return
    if (typeof document !== 'undefined' && document.hidden) return
    if (!matchesCurrentSemester()) return
    void syncExams('snapshot')
  }

  // 同学期的新缓存可能来自预热或考试页。及时使旧请求失效，避免晚到结果回写。
  const handleExamCache = (event: Event) => {
    const key = (event as CustomEvent<{ key?: string }>).detail?.key
    if (!active || !key || key !== cacheKey.value) return
    const cached = readExactCachedData<ApiPayload>(key)
    if (!cached || cached.data === requestPayload || !applyExams(cached.data)) return
    if (!cached.data.offline) cancelRequest()
    examStatus.value = offline() || cached.data.offline ? 'offline' : 'ready'
  }

  const handleConnectivity = () => {
    if (!active || !cacheKey.value) return
    if (offline()) {
      examStatus.value = lastPayload ? 'offline' : 'missing'
      return
    }
    if (examStatus.value === 'missing' || examStatus.value === 'offline' || examStatus.value === 'failed') {
      cancelRequest()
      void syncExams('manual')
    }
  }

  const deactivate = () => {
    active = false
    cancelRequest()
  }

  const activate = () => {
    if (active) return
    active = true
    void syncExams()
  }

  /**
   * Grid 消费入口：某天（1..7，周一 = 1）的考试。
   * 只做日期比对，不重复解析时间——时间已在 normalizeScheduleExam 中归一。
   */
  const getExamsForDay = (dayIndex: number): ScheduleExam[] => {
    const index = Number(dayIndex) - 1
    if (!Number.isInteger(index) || index < 0 || index > 6) return []
    const iso = weekIsoDates.value[index]
    if (!iso) return []
    return semesterExams.value.filter((exam) => exam.date === iso)
  }

  /** 该天是否有考试（日期头红点用） */
  const hasExamOnDay = (dayIndex: number): boolean => getExamsForDay(dayIndex).length > 0

  // 学生或学期变化即重新加载；首次进入也会立即拉一次。
  // 注意：切周不在依赖里——整学期数据已在内存，按周过滤即可。
  watch(
    cacheKey,
    () => {
      cancelRequest()
      examStatus.value = 'loading'
      lastPayload = undefined
      semesterExams.value = []
      void syncExams()
    },
    { immediate: true, flush: 'sync' }
  )

  return {
    semesterExams,
    loadingExams,
    examStatus,
    handleExamCache,
    handleConnectivity,
    weekIsoDates,
    getExamsForDay,
    hasExamOnDay,
    activate,
    deactivate,
    handleExamSnapshot,
    syncExams,
    refreshExams: () => syncExams('manual')
  }
}

export type ScheduleExamData = ReturnType<typeof useScheduleExamData>
