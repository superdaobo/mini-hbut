// 学习通课程列表领域（课程/学期筛选/搜索/分批渲染/会话状态）
// 描述：课程列表加载、学期 Tab、搜索过滤、分批渲染与滚动自动扩展、会话状态徽章。
import { computed, onScopeDispose, ref, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { pushDebugLog } from '../../../utils/debug_logger'
import { t } from '../../../utils/app_i18n'
import { normalizeCourse } from '../utils/normalize'
import { mergeCourseProgress, type ProgressStatus } from '../utils/courseProgress'
import {
  COURSE_LOAD_MORE_STEP,
  INITIAL_COURSE_BATCH,
  IOS_PROGRESSIVE_FIRST_BATCH,
  MAX_COURSE_LIST_SIZE,
  type ChaoxingHubCore
} from './useChaoxingHubCore'
import type { ChaoxingCourse } from '../types'

/** 课程缓存超过该时长后，进入页面时后台静默刷新（避免一直显示旧快照） */
const STALE_LIST_MS = 30 * 60 * 1000

export interface ChaoxingCourseList {
  courses: Ref<ChaoxingCourse[]>
  semesterTabs: Ref<string[]>
  activeSemester: Ref<string>
  searchQuery: Ref<string>
  statusMeta: Ref<Record<string, unknown>>
  filteredCourses: ComputedRef<ChaoxingCourse[]>
  visibleCourses: ComputedRef<ChaoxingCourse[]>
  hasMoreCourses: ComputedRef<boolean>
  totalPending: ComputedRef<number>
  pendingText: ComputedRef<string>
  progressStatus: Ref<ProgressStatus>
  badgeType: ComputedRef<'success' | 'warning' | 'muted'>
  badgeText: ComputedRef<string>
  /** 离线降级（E5/#1150）：课程列表来自本地快照时 true，附缓存时间 */
  listOffline: Ref<boolean>
  listSyncTime: Ref<string>
  courseRenderLimit: Ref<number>
  loadMoreSentinelRef: Ref<HTMLElement | null>
  loadList: (options?: { silent?: boolean; force?: boolean }) => Promise<void>
  resetList: () => void
  loadMoreCourses: () => void
  resetCourseRenderLimit: () => void
  onIosMemoryWarning: () => void
}

export const useChaoxingCourseList = (core: ChaoxingHubCore): ChaoxingCourseList => {
  const courses = ref<ChaoxingCourse[]>([])
  const semesterTabs = ref<string[]>(['全部'])
  const activeSemester = ref('全部')
  const searchQuery = ref('')
  const statusMeta = ref<Record<string, unknown>>({})
  /** 离线降级（E5/#1150）：课程列表为本地快照（offline:true）时列表区显示横幅 */
  const listOffline = ref(false)
  const listSyncTime = ref('')
  const courseRenderLimit = ref(core.isIOSLikeDevice ? IOS_PROGRESSIVE_FIRST_BATCH : INITIAL_COURSE_BATCH)

  const filteredCourses = computed(() => {
    let list = courses.value
    if (activeSemester.value && activeSemester.value !== '全部') {
      list = list.filter((c) => c.semester === activeSemester.value)
    }
    const q = searchQuery.value.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (c) => c.title.toLowerCase().includes(q) || c.teacher.toLowerCase().includes(q)
    )
  })

  const visibleCourses = computed(() => {
    // 所有平台分批渲染：先渲染 courseRenderLimit 门，滚动到底自动扩展
    return filteredCourses.value.slice(0, courseRenderLimit.value)
  })

  const hasMoreCourses = computed(
    () => visibleCourses.value.length < filteredCourses.value.length
  )

  const progressStatus = ref<ProgressStatus>('ready')
  const totalPending = computed(() =>
    filteredCourses.value.reduce((s, c) => s + (c.progressUnknown ? 0 : c.pendingCount), 0)
  )
  const pendingText = computed(() => {
    if (progressStatus.value === 'loading') return '…'
    if (progressStatus.value === 'partial' && filteredCourses.value.some(c => c.progressUnknown)) {
      return totalPending.value ? `${totalPending.value}+` : '—'
    }
    return String(totalPending.value)
  })

  const loadProgress = async (revision: string, force: boolean, current: () => boolean) => {
    try {
      const result = await core.cxInvoke('chaoxing_fetch_courses', { force, progress_for: revision })
      if (current()) progressStatus.value = mergeCourseProgress(courses.value, revision, result)
    } catch {
      if (current()) progressStatus.value = 'partial'
    }
  }

  const badgeType = computed<'success' | 'warning' | 'muted'>(() => {
    if (statusMeta.value?.connected === true) return 'success'
    if (courses.value.length) return 'warning'
    return 'muted'
  })
  const badgeText = computed(() => {
    if (statusMeta.value?.connected === true) return t('chaoxing.hub.connected')
    if (courses.value.length) return t('chaoxing.hub.cached')
    return t('chaoxing.hub.disconnected')
  })

  const resetCourseRenderLimit = () => {
    if (core.mutable.progressiveRenderRaf) {
      cancelAnimationFrame(core.mutable.progressiveRenderRaf)
      core.mutable.progressiveRenderRaf = 0
    }
    courseRenderLimit.value = core.isIOSLikeDevice
      ? IOS_PROGRESSIVE_FIRST_BATCH
      : INITIAL_COURSE_BATCH
  }

  /** iOS 渐进渲染：首帧小批插入，rAF 逐批递增，平滑「列表加载完成瞬间」的渲染峰值 */
  const scheduleProgressiveCourseRender = () => {
    if (core.mutable.progressiveRenderRaf) cancelAnimationFrame(core.mutable.progressiveRenderRaf)
    const step = () => {
      if (core.mutable.disposed) return
      if (courseRenderLimit.value < INITIAL_COURSE_BATCH) {
        courseRenderLimit.value = Math.min(
          INITIAL_COURSE_BATCH,
          courseRenderLimit.value + 3
        )
        core.mutable.progressiveRenderRaf = requestAnimationFrame(step)
      } else {
        core.mutable.progressiveRenderRaf = 0
      }
    }
    core.mutable.progressiveRenderRaf = requestAnimationFrame(step)
  }

  /** 滚动自动扩展：防抖（300ms）避免快速滚到底时一次性加载全部 */
  const loadMoreCourses = () => {
    if (!hasMoreCourses.value) return
    const now = Date.now()
    if (now - core.mutable.lastCourseAutoLoadAt < 300) return
    core.mutable.lastCourseAutoLoadAt = now
    courseRenderLimit.value += COURSE_LOAD_MORE_STEP
  }

  // 滚动哨兵：列表末尾元素进入视口 → 自动加载下一批（IntersectionObserver）
  const loadMoreSentinelRef = ref<HTMLElement | null>(null)

  const ensureLoadMoreObserver = () => {
    if (core.mutable.loadMoreObserver || typeof IntersectionObserver === 'undefined') return
    core.mutable.loadMoreObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) loadMoreCourses()
        }
      },
      { rootMargin: '240px 0px' }
    )
  }

  watch([hasMoreCourses, loadMoreSentinelRef], ([more, element]) => {
    const previous = core.mutable.loadMoreObserverTarget
    if (previous) core.mutable.loadMoreObserver?.unobserve(previous)
    core.mutable.loadMoreObserverTarget = null
    if (!more || !element || core.mutable.disposed) return
    ensureLoadMoreObserver()
    if (core.mutable.loadMoreObserver) {
      core.mutable.loadMoreObserverTarget = element
      core.mutable.loadMoreObserver.observe(element)
    }
  }, { flush: 'post' })

  let sequence = 0
  let refreshTimer: ReturnType<typeof setTimeout> | null = null
  const invalidate = () => {
    sequence++
    if (progressStatus.value === 'loading') progressStatus.value = 'partial'
    if (refreshTimer !== null) clearTimeout(refreshTimer)
    refreshTimer = null
  }
  onScopeDispose(invalidate)

  const resetList = () => {
    invalidate()
    courses.value = []
    progressStatus.value = 'ready'
    semesterTabs.value = ['全部']
    activeSemester.value = '全部'
    searchQuery.value = ''
    statusMeta.value = {}
    listOffline.value = false
    listSyncTime.value = ''
    core.loading.value = false
    core.refreshing.value = false
    core.error.value = ''
    core.mutable.lastCourseAutoLoadAt = 0
    resetCourseRenderLimit()
  }

  const loadList = async ({ silent = false, force = false } = {}) => {
    if (core.mutable.disposed) return
    invalidate()
    const request = sequence
    const current = () => !core.mutable.disposed && request === sequence
    core.loading.value = !silent
    core.refreshing.value = silent
    core.error.value = ''
    const t0 = Date.now()
    try {
      const courseRes = await core.cxInvoke('chaoxing_fetch_courses', { force, catalog_only: true })
      if (!current()) return
      if (courseRes?.success === false || !Array.isArray(courseRes?.courses)) {
        throw new Error(courseRes?.error || t('chaoxing.hub.loadFailed'))
      }
      listOffline.value = Boolean(courseRes.offline)
      listSyncTime.value = String(courseRes.sync_time || '')
      // 缓存里的连接标记属于上次会话。首屏先画课程，远程验证不阻塞渲染。
      statusMeta.value = !listOffline.value && !courseRes.cached ? courseRes.platform_status ?? {} : {}
      if (!force && courseRes.cached && !listOffline.value) {
        const cachedAt = Date.parse(listSyncTime.value)
        if (!Number.isFinite(cachedAt) || Date.now() - cachedAt > STALE_LIST_MS || cachedAt > Date.now()) {
          // 强制更新课程时后端已验证会话，不再单独探测。
          refreshTimer = setTimeout(() => {
            refreshTimer = null
            if (current()) void loadList({ silent: true, force: true })
          }, 300)
        } else {
          void core.cxInvoke('chaoxing_get_session_status', {}).then(
            (status) => {
              if (current() && status?.success !== false) statusMeta.value = status || {}
            },
            () => { /* 探测失败不覆盖仍能查看的缓存 */ }
          )
        }
      }
      let list: Array<Record<string, unknown>> = courseRes.courses
      // 数据规模防护：先记录数量摘要，超限截断，避免超大列表拖垮 iOS WebView
      pushDebugLog('ChaoxingHub', `课程原始数据 count=${list.length}`, 'info')
      if (list.length > MAX_COURSE_LIST_SIZE) {
        pushDebugLog(
          'ChaoxingHub',
          `课程数量超限 raw=${list.length}，已截断至 ${MAX_COURSE_LIST_SIZE}`,
          'warn'
        )
        list = list.slice(0, MAX_COURSE_LIST_SIZE)
      }
      courses.value = list.map(normalizeCourse).filter((c) => c.courseId && c.clazzId)
      const deferred = courseRes.progress_deferred === true
      progressStatus.value = courseRes.progress_partial || courses.value.some(c => c.progressUnknown)
        ? 'partial' : 'ready'
      if (deferred) {
        const revision = courseRes.catalog_revision
        courses.value.forEach(c => { c.progressUnknown = true })
        const resume = !listOffline.value && refreshTimer === null && typeof revision === 'string' && !!revision
        progressStatus.value = resume || refreshTimer !== null ? 'loading' : 'partial'
        // 先显示可点击的课程。旧批次即将刷新时，不再排队读取其进度。
        if (resume) void loadProgress(revision, force, current)
      }
      // iOS：首帧小批渲染 + rAF 逐批递增，平滑「列表加载完成瞬间」的渲染峰值
      if (core.isIOSLikeDevice) {
        courseRenderLimit.value = Math.min(INITIAL_COURSE_BATCH, IOS_PROGRESSIVE_FIRST_BATCH)
        scheduleProgressiveCourseRender()
      }
      pushDebugLog(
        'ChaoxingHub',
        `课程列表完成 count=${courses.value.length} cached=${!!courseRes.cached} (${Date.now() - t0}ms)`,
        'info'
      )

      const fromApi = Array.isArray(courseRes?.semesters)
        ? courseRes.semesters.map((s: unknown) => String(s ?? '').trim()).filter(Boolean)
        : []
      const fromCourses = [...new Set(courses.value.map((c) => c.semester).filter(Boolean))]
      const merged: string[] = []
      for (const s of [...fromApi, ...fromCourses]) {
        if (!merged.includes(s)) merged.push(s)
      }
      // 本学期优先，未分学期靠后
      merged.sort((a, b) => {
        const rank = (s: string) => {
          if (s === '本学期') return 0
          if (String(s).includes('年') || String(s).includes('学期')) return 1
          if (s === '历史课程') return 2
          if (s === '未分学期') return 4
          return 3
        }
        const d = rank(a) - rank(b)
        if (d !== 0) return d
        return String(b).localeCompare(String(a), 'zh')
      })
      semesterTabs.value = ['全部', ...merged]
      if (!semesterTabs.value.includes(activeSemester.value)) {
        activeSemester.value = '全部'
      }
      pushDebugLog('ChaoxingHub', `学期列表 count=${merged.length}`, 'info')
    } catch (e) {
      if (!current()) return
      core.error.value = String((e as Error)?.message || e).trim() || t('chaoxing.hub.loadFailed')
    } finally {
      if (current()) {
        // iOS：loading 退场延后一帧，避免「列表首渲染 + 移除加载动画」同帧峰值
        if (core.isIOSLikeDevice) {
          requestAnimationFrame(() => {
            if (!current()) return
            core.loading.value = false
            core.refreshing.value = false
          })
        } else {
          core.loading.value = false
          core.refreshing.value = false
        }
      }
    }
  }

  /** iOS 原生层内存告警：立即收缩课程渲染批量，降低 DOM 与内存压力 */
  const onIosMemoryWarning = () => {
    if (core.mutable.progressiveRenderRaf) {
      cancelAnimationFrame(core.mutable.progressiveRenderRaf)
      core.mutable.progressiveRenderRaf = 0
    }
    courseRenderLimit.value = INITIAL_COURSE_BATCH
    pushDebugLog('ChaoxingHub', '收到 iOS 内存告警，收缩课程渲染批量', 'warn')
  }

  return {
    courses,
    semesterTabs,
    activeSemester,
    searchQuery,
    statusMeta,
    filteredCourses,
    visibleCourses,
    hasMoreCourses,
    totalPending,
    pendingText,
    progressStatus,
    badgeType,
    badgeText,
    listOffline,
    listSyncTime,
    courseRenderLimit,
    loadMoreSentinelRef,
    loadList,
    resetList,
    loadMoreCourses,
    resetCourseRenderLimit,
    onIosMemoryWarning
  }
}
