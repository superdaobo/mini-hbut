<script setup>
import { ref, shallowRef, computed, onMounted, onBeforeUnmount, onActivated, onDeactivated, watch, nextTick } from 'vue'
defineOptions({ name: 'Dashboard' })
import axios from 'axios'
import { fetchWithCache, getCachedData, setCachedData, DEFAULT_SWR_OPTIONS } from '../utils/api'
import { showToast } from '../utils/toast'
import { stripMarkdown } from '../utils/markdown_text.js'
import { useHomeNoticeCenter } from '../features/home/useHomeNoticeCenter'
import { weatherLabel } from '../features/home/weatherLabels'
import { useDashboardWeather } from '../features/home/useDashboardWeather'
import { useDashboardQuickEntries } from '../features/home/useDashboardQuickEntries'
import { useHomeRoutine } from '../features/home/useHomeRoutine'
import { useDashboardSearch } from '../features/home/useDashboardSearch'
import { periodTimeMap } from '../domain/academicPeriods'
import { formatLocalDateKey } from '../domain/civilDate'
import { agendaDate, buildHomeAgenda, coursePeriodRange } from '../features/home/agenda'
import { useHomeInsights } from '../features/home/useHomeInsights'
import HomeFocusList from '../features/home/HomeFocusList.vue'
import HomeSearchAnswer from '../features/home/HomeSearchAnswer.vue'
import HomeServiceIcon from '../features/home/HomeServiceIcon.vue'
import { getSearchShortcuts, orderHomeModules, scopeHomeModules } from '../features/home/homeCatalog'
import { readStoredSemesterMeta as readCachedScheduleMeta } from '../utils/semester.js'
import { readScheduleLockDetail, updateStoredScheduleMeta } from '../utils/schedule_prefetch.js'
import { useUiSettings } from '../utils/ui_settings'
import { buildWeeklyCourseSearchEntries } from '../utils/home_search.js'
import { getTemperatureColor, getTemperatureRangeStyle } from '../utils/weather_visuals'
import { isTestAccountSession } from '../utils/test_account.js'
import { filterAllowedModules, isModuleAllowed, isViewAllowed } from '../config/app_store_policy'
import { homeModuleAccessSession, homeModuleDisplaySession } from '../utils/home_module_sessions'
import { filterModulesForRole, isTeacherRole, isViewAllowedForRole } from '../config/role_capabilities'
// 首页模块/分类/快捷入口元数据（#1021 从本文件抽出，抽取为零行为变化）
import { BASE_MODULES, buildModuleCategories } from '../config/dashboard_modules'
import { useTeacherHome } from '../features/teacher/composables/useTeacherHome'
import HomeAgenda from '../features/home/HomeAgenda.vue'
import HomeLayoutPicker from '../features/appearance/HomeLayoutPicker.vue'
import HomeRecommendedApps from '../features/appCenter/components/HomeRecommendedApps.vue'
import AppDetailModal from '../features/appCenter/components/AppDetailModal.vue'
import { useAppCenterCatalog } from '../features/appCenter/useAppCenterCatalog'
import { decideHomeNavigate } from '../utils/moduleAccess'
import { useAuthStore } from '../stores'
import { useViewportBreakpoint } from '../composables/useViewportBreakpoint'
import { useLocale } from '../utils/app_i18n'
import {
  SCHEDULE_EVENT_CHANGED_EVENT
} from '../utils/schedule_event_signal'
import {
  SCHEDULE_VISIBILITY_CHANGED_EVENT,
  buildEffectiveSchedule
} from '../utils/schedule_visibility'
import { CLOUD_SYNC_UPDATED_EVENT } from '../utils/cloud_sync.js'
import { getScheduleInvalidationRevision } from '../utils/schedule_invalidation'
import { resolveEffectiveCurrentWeek } from '../features/schedule/utils/weeks'

// 响应式取词：必须经 useLocale() 解构 t（locale 变化触发重渲染），不可直接 import { t }
const { t, locale } = useLocale()

const props = defineProps({
  studentId: { type: String, default: '' },
  userUuid: { type: String, default: '' },
  isLoggedIn: { type: Boolean, default: false },
  jwxtMaintenance: { type: Boolean, default: false },
  jwxtMaintenanceHint: { type: String, default: '' },
  jwxtMaintenanceDetail: { type: String, default: '' },
  jwxtRecoveryPhase: { type: String, default: 'idle' },
  jwxtLastCheckTime: { type: String, default: '' },
  tickerNotices: { type: Array, default: () => [] },
  pinnedNotices: { type: Array, default: () => [] },
  confirmNotices: { type: Array, default: () => [] },
  noticeList: { type: Array, default: () => [] }
})

const emit = defineEmits([
  'navigate',
  'logout',
  'require-login',
  'retry-session-recovery',
  'open-notice',
  'openSettings'
])

const maintenanceTitle = computed(() => {
  const phase = String(props.jwxtRecoveryPhase || '')
  // E2 #1147：设备离线相位优先于一切会话恢复相位（离线时「正在恢复」文案有误导性）
  if (isDeviceOffline.value) return t('home.maint.title.deviceOffline')
  // #659：本地身份已恢复但教务在线会话未恢复（尚未进入恢复轮询）
  if (onlineSessionState.value === 'cached_offline' && phase === 'idle') {
    return t('home.maint.title.cachedOffline')
  }
  if (phase === 'recovering') return t('home.maint.title.recovering')
  if (phase === 'need_login') return t('home.maint.title.needLogin')
  if (phase === 'failed') return t('home.maint.title.failed')
  return t('home.maint.title.maintenance')
})

const maintenancePhaseLabel = computed(() => {
  const phase = String(props.jwxtRecoveryPhase || '')
  // E2 #1147：设备离线相位优先于一切会话恢复相位
  if (isDeviceOffline.value) return t('home.maint.phase.deviceOffline')
  if (onlineSessionState.value === 'cached_offline' && phase === 'idle') return t('home.maint.phase.cachedOffline')
  if (phase === 'recovering') return t('home.maint.phase.recovering')
  if (phase === 'need_login') return t('home.maint.phase.needLogin')
  if (phase === 'failed') return t('home.maint.phase.failed')
  if (phase === 'maintenance') return t('home.maint.phase.maintenance')
  return t('home.maint.phase.unknown')
})

const maintenanceNotices = computed(() => {
  const pick = (list) =>
    (Array.isArray(list) ? list : [])
      .map((n) => ({
        id: n?.id || n?.key || n?.title || '',
        title: String(n?.title || n?.name || stripMarkdown(n?.content || n?.body || '') || '').trim(),
        raw: n
      }))
      .filter((n) => n.title)
  const pinned = pick(props.pinnedNotices).slice(0, 3)
  if (pinned.length) return pinned
  const ticker = pick(props.tickerNotices).slice(0, 3)
  if (ticker.length) return ticker
  return pick(props.noticeList).slice(0, 3)
})

/**
 * 会话状态点（仅圆点，无文字）：
 * - red：未登录 / 失败 / 需登录 / 维护
 * - blink：后台重连中
 * - green：已连接
 * 注意：不要在 onMounted 人为先红后绿（进出模块会 remount，会闪红点）。
 * 绿点打开通知中心；非绿状态仍按原有逻辑展示登录/维护详情。
 */
const sessionDetailOpen = ref(false)

/**
 * 在线会话状态（GitHub #659）：缓存身份 ≠ 在线会话。
 * 直接读 auth store（App.vue 未透传该 prop，避免改壳层）。
 */
const authStore = useAuthStore()
const onlineSessionState = computed(() => authStore.onlineSessionState || '')
/**
 * 设备离线相位（E2 #1147，epic #1145）：`deviceOnline === false` 且已登录时，
 * 横幅 title/phase/hint 统一切到「当前离线」文案，优先于 recovering/failed 等
 * 会话恢复相位；未登录（!isLoggedIn）时维持现有行为。
 * deviceOnline 由 E1 的 window online/offline 监听驱动，恢复网络后本相位自动退出，
 * 横幅/状态点随现有状态机回到正常态。
 */
const isDeviceOffline = computed(() => props.isLoggedIn && authStore.deviceOnline === false)
/**
 * 当前登录身份（`student` / `teacher`），供角色能力过滤使用。
 * 教师模式下首页需隐藏依赖学生专属教务接口的入口（否则点进去只会报错）。
 * 由 auth store 的 `isTeacher` 推导，保持单一事实源。
 */
const currentRole = computed(() => (authStore.isTeacher ? 'teacher' : 'student'))

/**
 * 教师首页语义（#1021）：两分类功能目录、教师快捷入口、今日授课文案。
 * 学生身份下全部回落到原有学生数据/文案，保证零回归。
 */
const teacherHome = useTeacherHome({ role: currentRole })
/** 教师首页「今日授课」/ 学生「今日安排」的角色化文案 key */
const todayI18n = computed(() => teacherHome.todayI18n.value)
/** 是否教师首页（模板分流：今日授课语义、教师专属条目信息） */
const isTeacherHome = computed(() => teacherHome.isTeacher.value)

const sessionStatusVisual = computed(() => {
  if (!props.isLoggedIn) return 'red'
  // E2 #1147：设备离线 → 与失败态一致的红点（不新增颜色）；
  // deviceOnline === true 时不进入本分支，行为与现状 100% 一致
  if (authStore.deviceOnline === false) return 'red'
  // #659：优先以「在线会话状态」为准 —— 缓存身份 ≠ 在线会话
  const online = String(onlineSessionState.value || '')
  if (online === 'online') return 'green'
  if (online === 'recovering') return 'blink'
  if (online === 'cached_offline' || online === 'needs_login') return 'red'
  // 兼容旧行为（unknown 时回退到维护相位判断）
  const phase = String(props.jwxtRecoveryPhase || 'idle')
  if (phase === 'recovering') return 'blink'
  if (phase === 'failed' || phase === 'need_login' || phase === 'maintenance') {
    return 'red'
  }
  // maintenance 布尔为 true 但 phase 已 idle：视为仍异常
  if (props.jwxtMaintenance && phase !== 'idle') return 'red'
  if (props.jwxtMaintenance && phase === 'idle') return 'red'
  return 'green'
})

const sessionStatusAria = computed(() => {
  const v = sessionStatusVisual.value
  if (v === 'green') return t('home.session.connected')
  if (v === 'blink') return t('home.session.reconnecting')
  return t('home.session.offline')
})

const {
  homeNoticePanelOpen,
  noticeTrigger,
  toggleHomeNoticePanel,
  homeNoticePanelStyle,
  homeNoticeEntries,
  onSessionStatusClick,
  openHomeNotice,
  closeHomeNoticePanel
} = useHomeNoticeCenter(props, emit, sessionStatusVisual, sessionDetailOpen)

const uiSettings = useUiSettings()
const homeLayout = computed(() => props.isLoggedIn ? uiSettings.homeLayout : 'compact')
const inlineEditor = computed(() => homeLayout.value === 'glance' || homeLayout.value === 'timeline')
const draftLayout = ref(uiSettings.homeLayout)

const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const LOGIN_METHOD_KEY = 'hbu_login_method'
const loginMethod = ref('')

const refreshLoginMethod = () => {
  loginMethod.value = String(localStorage.getItem(LOGIN_METHOD_KEY) || '').trim()
}

const agendaDays = shallowRef([])
const todayCourses = shallowRef([])
const homeSearchCourses = ref([])
const todayLoading = ref(false)
const todayError = ref('')
const nowTick = ref(Date.now())
let todayRequestToken = 0
const activeTodayRequestTokens = new Set()
let isDashboardUnmounted = false
let isDashboardDeactivated = false
let lastHomeInvalidationRevision = getScheduleInvalidationRevision(props.studentId)
let lastTodayCoursesDateKey = ''
let latestStaleScheduleCacheKey = ''
const pendingSwrFreshByToken = new Map()
let clockTimer = null
const agendaMinute = computed(() => Math.floor(nowTick.value / 60000))
const homeToday = computed(() => new Date(agendaMinute.value * 60000))
const homeDate = computed(() =>
  new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric' }).format(homeToday.value))
const homeWeekday = computed(() => t('schedule.weekday.' + (homeToday.value.getDay() || 7)))
const homeWeek = computed(() => agendaDays.value[0]?.week || 0)

const syncNowTick = (options = {}) => {
  const { refreshOnDateChange = true } = options && typeof options === 'object' ? options : {}
  nowTick.value = Date.now()
  if (!refreshOnDateChange) return
  const todayKey = getTodayIsoDate()
  if (props.isLoggedIn && props.studentId && lastTodayCoursesDateKey && todayKey !== lastTodayCoursesDateKey) {
    void fetchTodayCourses()
  }
}
// 只在分钟边界推进倒计时。每次按墙上时间重算，避免后台挂起后逐渐偏离整分。
const stopDashboardClock = () => {
  if (clockTimer !== null) window.clearTimeout(clockTimer)
  clockTimer = null
}
const startDashboardClock = () => {
  stopDashboardClock()
  if (isDashboardDeactivated || isDashboardUnmounted || document.visibilityState === 'hidden') return
  clockTimer = window.setTimeout(() => {
    syncNowTick()
    startDashboardClock()
  }, 60000 - Date.now() % 60000)
}
const handleFocusRefresh = () => {
  syncNowTick()
  startDashboardClock()
}
const handleVisibilityRefresh = () => {
  if (document.visibilityState === 'visible') handleFocusRefresh()
  else stopDashboardClock()
}
const handleHomeSessionOnline = (event) => {
  const sid = String(props.studentId || '').trim()
  const eventStudentId = String(event?.detail?.studentId || '').trim()
  if (!props.isLoggedIn || !sid || (eventStudentId && eventStudentId !== sid)) return
  // #1453：会话恢复时强制回源，避免命中离线/恢复前卡住的 backgroundRefreshInflight 去重
  void fetchTodayCourses({ forceRemote: true })
}
const handleHomeCloudSyncUpdated = (event) => {
  const detail = event?.detail || {}
  const sid = String(props.studentId || '').trim()
  if (!props.isLoggedIn || !sid) return
  if (detail?.action !== 'download' || !detail?.success || detail?.empty) return
  if (detail?.studentId && String(detail.studentId).trim() !== sid) return
  void fetchTodayCourses()
}
const handleScheduleEventChanged = (event) => {
  const detail = event?.detail || {}
  if (String(detail?.studentId || '').trim() !== String(props.studentId || '').trim()) return
  void fetchTodayCourses()
}
// #871：教务课程可见性变化（移除/恢复/云同步）后，首页今日安排与课程搜索即时重算
const handleScheduleVisibilityChanged = (event) => {
  const detail = event?.detail || {}
  if (String(detail?.studentId || '').trim() !== String(props.studentId || '').trim()) return
  void fetchTodayCourses()
}
const readCachedScheduleMetaForSemester = (targetSemester = '') => {
  const cachedMeta = readCachedScheduleMeta()
  if (!cachedMeta) return null
  const target = String(targetSemester || '').trim()
  const cachedSem = String(cachedMeta.semester || '').trim()
  if (target && cachedSem !== target) return null
  return cachedMeta
}

const getCurrentWeek = (metaOrWeek, fallbackSemester = '') => {
  const metaObj = metaOrWeek && typeof metaOrWeek === 'object'
    ? metaOrWeek
    : (Number(metaOrWeek) > 0 ? { current_week: Number(metaOrWeek) } : null)
  const targetSemester = String(metaObj?.semester || fallbackSemester || '').trim()
  const cachedMeta = readCachedScheduleMetaForSemester(targetSemester)
  return resolveEffectiveCurrentWeek(metaObj, cachedMeta, new Date(nowTick.value))
}

const getPreferredScheduleSemester = () => {
  const lockDetail = readScheduleLockDetail(props.studentId)
  const lockedSemester = String(lockDetail?.semester || '').trim()
  if (lockedSemester) return { semester: lockedSemester, source: 'lock', reason: String(lockDetail?.reason || '').trim() }
  const cached = readCachedScheduleMeta()
  return { semester: String(cached?.semester || '').trim(), source: cached ? 'meta' : 'none', reason: '' }
}

const isVacationPreviousMeta = (meta = {}) => {
  const strategy = String(meta?.auto_strategy || '').trim()
  const notice = String(meta?.vacation_notice || '').trim()
  return strategy === 'vacation_previous' || notice.includes('当前为假期')
}

const buildScheduleCacheKey = (studentId, semester) => {
  const sid = String(studentId || '').trim()
  const sem = String(semester || '').trim()
  if (!sid) return ''
  return sem ? `schedule:${sid}:${sem}` : `schedule:${sid}`
}

const fetchCustomCoursesForToday = async (semester) => {
  const sid = String(props.studentId || '').trim()
  const sem = String(semester || '').trim()
  if (!sid || !sem) return null
  try {
    const res = await axios.post(`${API_BASE}/v2/schedule/custom/list`, { student_id: sid, semester: sem })
    if (!res.data?.success || !Array.isArray(res.data.data)) return null
    return res.data.data.filter(course => {
      const weekday = Number(course?.weekday)
      return String(course?.name || '').trim() && weekday >= 1 && weekday <= 7 && coursePeriodRange(course)
    })
  } catch { return null }
}

const getTodayIsoDate = () => formatLocalDateKey(new Date(nowTick.value))

/** 同一次本地范围查询覆盖未来七天。读取失败与确实没有日程需要分开处理。 */
const fetchPersonalEventsForToday = async (date) => {
  const sid = String(props.studentId || '').trim()
  if (!sid) return null
  try {
    const res = await axios.post(`${API_BASE}/v2/schedule/event/list-range`, {
      student_id: sid,
      start_date: date,
      end_date: agendaDate(date, 6)
    })
    return res.data?.success && Array.isArray(res.data.data) ? res.data.data : null
  } catch { return null }
}

const applyHomeAgenda = (courses, week, events, meta, complete) => {
  const cached = isTestAccountSession() ? null : readCachedScheduleMetaForSemester(meta?.semester)
  const days = buildHomeAgenda({
    today: getTodayIsoDate(), week, courses, events: events || [],
    startDate: meta?.start_date || cached?.start_date, totalWeeks: meta?.total_weeks || cached?.total_weeks,
    vacation: isVacationPreviousMeta(meta || cached || {}), complete: complete && Array.isArray(events)
  })
  agendaDays.value = days
  todayCourses.value = days[0]?.items || []
  homeSearchCourses.value = buildWeeklyCourseSearchEntries({ courses, currentWeek: days[0]?.week || 0, periodTimeMap })
  return days.some(day => day.items.length > 0)
}

const fetchTodayCourses = async (fetchOptions = {}) => {
  if (isDashboardUnmounted) return
  const token = ++todayRequestToken
  activeTodayRequestTokens.add(token)
  nowTick.value = Date.now()
  let sid = ''
  let personalEvents = null
  const prevTodayCoursesDateKey = lastTodayCoursesDateKey
  try {
    if (!props.isLoggedIn || !props.studentId) {
      lastTodayCoursesDateKey = ''
      latestStaleScheduleCacheKey = ''
      pendingSwrFreshByToken.clear()
      todayCourses.value = []
      agendaDays.value = []
      homeSearchCourses.value = []
      todayError.value = ''
      todayLoading.value = false
      return
    }
    const requestedDate = getTodayIsoDate()
    if (lastTodayCoursesDateKey && lastTodayCoursesDateKey !== requestedDate) {
      agendaDays.value = []
      todayCourses.value = []
      homeSearchCourses.value = []
    }
    lastTodayCoursesDateKey = requestedDate
    sid = String(props.studentId || '').trim()
    const isSameActiveAccount = () =>
      !isDashboardUnmounted &&
      !isDashboardDeactivated &&
      props.isLoggedIn &&
      sid === String(props.studentId || '').trim()
    const isCurrentRequest = () =>
      token === todayRequestToken &&
      isSameActiveAccount()
    personalEvents = await fetchPersonalEventsForToday(requestedDate)
    if (!isCurrentRequest()) return
    const preferredInfo = getPreferredScheduleSemester()
    const preferredSemester = String(preferredInfo?.semester || '').trim()
    const cacheKey = buildScheduleCacheKey(props.studentId, preferredSemester)
    const forceRemote = fetchOptions?.forceRemote === true
    const prefetchedSchedule = forceRemote ? null : fetchOptions?.prefetchedSchedule
    const hasMatchingPrefetch = Boolean(
      prefetchedSchedule &&
      prefetchedSchedule.cacheKey === cacheKey &&
      prefetchedSchedule.payload?.success &&
      !prefetchedSchedule.payload?.offline
    )
    // 优先用缓存或刚回源的新鲜数据立即渲染，避免空白/loading 闪烁
    const cached = forceRemote || hasMatchingPrefetch ? null : getCachedData(cacheKey)
    if (hasMatchingPrefetch || (cached?.data?.success && !cached.data.offline)) {
      todayLoading.value = false
    } else {
      todayLoading.value = true
    }
    const applyHomeSchedulePayload = async (nextPayload, fallbackCustomCourses = undefined, options = {}) => {
      const isFresh = options?.fresh === true
      const semesterForCustom = String(nextPayload?.meta?.semester || preferredSemester || '').trim()
      const customResult = fallbackCustomCourses !== undefined
        ? fallbackCustomCourses
        : await fetchCustomCoursesForToday(semesterForCustom)
      if (!isCurrentRequest()) return
      const week = getCurrentWeek(nextPayload?.meta, semesterForCustom)
      if (nextPayload?.meta && !isTestAccountSession()) {
        updateStoredScheduleMeta({ ...nextPayload.meta, current_week: week }, semesterForCustom, {
          fromCache: !isFresh || !!nextPayload.offline
        })
      }
      const remoteCourses = Array.isArray(nextPayload?.data) ? nextPayload.data : []
      // #871：首页与课表页消费同一份有效课表——已移除的教务课程不得出现在今日安排与课程搜索
      const customCourses = customResult || []
      const mergedCourses = buildEffectiveSchedule(props.studentId, semesterForCustom, remoteCourses, customCourses)
      applyHomeAgenda(mergedCourses, week, personalEvents, nextPayload.meta,
        isFresh && !nextPayload.offline && Array.isArray(customResult) && Array.isArray(nextPayload.data))
      todayError.value = ''
      if (isFresh) {
        latestStaleScheduleCacheKey = ''
        pendingSwrFreshByToken.delete(token)
      } else {
        latestStaleScheduleCacheKey = cacheKey
      }
    }
    todayError.value = ''
    let customCourses = []
    let payload = hasMatchingPrefetch ? prefetchedSchedule.payload : cached?.data
    let payloadIsFresh = hasMatchingPrefetch || Boolean(cached?.data?.success && !cached.data.offline)
    let swrUsedStaleCache = false
    let stalePaintCompleted = false
    let onlineRetrySucceeded = false
    let freshPayloadFromSwr = null
    if (!payload?.success) {
      const res = await fetchWithCache(cacheKey, async () => {
        const rsp = await axios.post(`${API_BASE}/v2/schedule/query`, { student_id: props.studentId, semester: preferredSemester || undefined })
        if (rsp?.data?.success && !rsp.data.offline) {
          freshPayloadFromSwr = rsp.data
          const currentPreferred = String(getPreferredScheduleSemester()?.semester || '').trim()
          const currentCacheKey = buildScheduleCacheKey(props.studentId, currentPreferred)
          if (stalePaintCompleted && swrUsedStaleCache && !onlineRetrySucceeded && isCurrentRequest() && currentCacheKey === cacheKey) {
            void applyHomeSchedulePayload(rsp.data, undefined, { fresh: true }).catch(() => {})
          } else if (swrUsedStaleCache && token !== todayRequestToken && isSameActiveAccount()) {
            if (currentCacheKey === cacheKey) {
              const latestToken = todayRequestToken
              if (activeTodayRequestTokens.has(latestToken)) {
                // 仅当「最新前台请求」本身仍在途时才暂存，不受已过期请求挂起状态干扰；
                // 缓存写入交由 fetchWithCache/refreshCacheInBackground 统一完成，避免同一次回源重复写缓存。
                pendingSwrFreshByToken.set(latestToken, { cacheKey, payload: rsp.data })
              } else if (latestStaleScheduleCacheKey === cacheKey) {
                // 最新前台请求已结束，且当前界面正停留在同一 cacheKey 的陈旧缓存（因 backgroundRefreshInflight 去重所致）：
                // 直接透传刚回源的新鲜载荷触发刷新，缓存仍由 fetchWithCache 统一写入一次。
                void fetchTodayCourses({ prefetchedSchedule: { cacheKey, payload: rsp.data } })
              }
            }
          }
        }
        return rsp.data
      }, undefined, forceRemote ? { ...DEFAULT_SWR_OPTIONS, forceRemote: true } : DEFAULT_SWR_OPTIONS)
      swrUsedStaleCache = Boolean(res?.stale)
      if (!isCurrentRequest()) return
      payload = freshPayloadFromSwr || res?.data
      payloadIsFresh = Boolean(freshPayloadFromSwr || (!res?.stale && !res?.data?.offline))
    }
    const shouldForceOnlineRetry = !!payload?.success && !!payload?.offline && isVacationPreviousMeta(payload?.meta)
    if (shouldForceOnlineRetry && sid) {
      try {
        const onlineRes = await axios.post(`${API_BASE}/v2/schedule/query`, { student_id: sid, semester: undefined })
        if (!isCurrentRequest()) return
        const onlinePayload = onlineRes?.data
        if (onlinePayload?.success && !onlinePayload?.offline) {
          payload = onlinePayload
          payloadIsFresh = true
          onlineRetrySucceeded = true
          swrUsedStaleCache = false
          const onlineSemester = String(onlinePayload?.meta?.semester || '').trim()
          if (onlineSemester) setCachedData(`schedule:${sid}:${onlineSemester}`, onlinePayload)
          setCachedData(`schedule:${sid}`, onlinePayload)
        }
      } catch (_error) { /* keep stale payload */ }
    }
    const semesterForCustom = String(payload?.meta?.semester || preferredSemester || '').trim()
    customCourses = await fetchCustomCoursesForToday(semesterForCustom)
    if (!isCurrentRequest()) return
    if (!payload?.success) {
      latestStaleScheduleCacheKey = ''
      const week = getCurrentWeek(null, semesterForCustom)
      const hasItems = applyHomeAgenda(customCourses || [], week, personalEvents, { semester: semesterForCustom }, false)
      todayError.value = hasItems ? '' : payload?.error || t(todayI18n.value.loadFailed)
      return
    }
    await applyHomeSchedulePayload(payload, customCourses, { fresh: payloadIsFresh })
    stalePaintCompleted = true
    const queuedEntry = !payloadIsFresh && !onlineRetrySucceeded ? pendingSwrFreshByToken.get(token) : null
    const queuedFresh = queuedEntry && queuedEntry.cacheKey === cacheKey ? queuedEntry.payload : null
    const pendingFresh = !payloadIsFresh && !onlineRetrySucceeded ? (freshPayloadFromSwr || queuedFresh) : null
    if (pendingFresh && pendingFresh !== payload && isCurrentRequest()) {
      const currentPreferred = String(getPreferredScheduleSemester()?.semester || '').trim()
      const currentCacheKey = buildScheduleCacheKey(props.studentId, currentPreferred)
      if (currentCacheKey === cacheKey) {
        pendingSwrFreshByToken.delete(token)
        await applyHomeSchedulePayload(pendingFresh, undefined, { fresh: true })
      }
    }
  } catch (error) {
    if (token !== todayRequestToken || isDashboardUnmounted || !props.isLoggedIn || (sid && sid !== String(props.studentId || '').trim())) return
    lastTodayCoursesDateKey = prevTodayCoursesDateKey
    latestStaleScheduleCacheKey = ''
    const hasEvents = applyHomeAgenda([], 0, personalEvents, null, false)
    todayError.value = hasEvents ? '' : t(todayI18n.value.loadFailed)
  } finally {
    activeTodayRequestTokens.delete(token)
    pendingSwrFreshByToken.delete(token)
    if (token === todayRequestToken && !isDashboardUnmounted) {
      todayLoading.value = false
    }
  }
}

// 模块列表（BASE_MODULES：name/desc 仅存 i18n key，渲染时经 moduleLabel 按当前语言取词）

/** 模块名取词（key 形如 home.module.* / teacher.home.item.*；点击「更多」等合成项直接渲染译名） */
const moduleLabel = (module) => {
  const name = String(module?.name || '')
  return name.startsWith('home.') || name.startsWith('teacher.') ? t(name) : name
}
/** 模块描述取词 */
// 首页可见目录使用“本地缓存身份”，执行/深链权限仍使用在线验证（#1043）。
// 两套 Session 必须保持隔离：显示入口不等于允许打开模块。
const homeModuleDisplaySessionOpts = () =>
  homeModuleDisplaySession(props.isLoggedIn, isTestAccountSession())
const appStoreSessionOpts = () =>
  homeModuleAccessSession(props.isLoggedIn, authStore.sessionVerified, isTestAccountSession())

const permittedModules = computed(() => {
  // 依赖登录态：离线恢复缓存身份后仍应展示原有模块与分类
  void props.studentId
  // 教师首页（#1021）：不能用学生白名单过滤教师专属模块；但游客/演示仍遵守合规展示范围
  if (isTeacherRole(currentRole.value)) {
    return filterAllowedModules(teacherHome.homeModules.value, homeModuleDisplaySessionOpts())
  }
  const scoped = scopeHomeModules(BASE_MODULES, loginMethod.value)
  const allowed = filterAllowedModules(scoped, homeModuleDisplaySessionOpts())
  return filterModulesForRole(allowed, currentRole.value)
})

const modules = computed(() => orderHomeModules(
  permittedModules.value,
  isTeacherHome.value ? [] : uiSettings.workspaceLayout.home.moduleOrder
))
const searchModules = computed(() => [
  ...modules.value,
  ...getSearchShortcuts(currentRole.value, homeModuleDisplaySessionOpts())
])

// 与布局编辑器共用同一份顺序。完整目录仅在需要时挂载，保留喜欢经典展开布局的选择。
const toolsFirst = computed(() => uiSettings.workspaceLayout.home.widgetsOrder[0] === 'module_grid')
const directoryStorageKey = computed(() => 'hbu_home_directory_v1:' + currentRole.value)
const directoryExpanded = ref(false)
watch(directoryStorageKey, (key) => {
  try { directoryExpanded.value = localStorage.getItem(key) === '1' }
  catch { directoryExpanded.value = false }
}, { immediate: true })

const toggleDirectory = () => {
  directoryExpanded.value = !directoryExpanded.value
  try { localStorage.setItem(directoryStorageKey.value, directoryExpanded.value ? '1' : '0') }
  catch { showToast(t('home.custom.saveFailed')) }
}

// 合规 guest/demo 下学习通、一码通等整组会被滤空：不渲染空分组标题，避免误导审核员
// （title 仅存 key，渲染时经 categoryLabel 取词；activeFeatureTab 持久化同样存 key）
const categoryLabel = (cat) => {
  const title = String(cat?.title || '')
  return title.startsWith('home.') || title.startsWith('teacher.') ? t(title) : title
}

const moduleCategories = computed(() => {
  // 教师首页（#1021）：分类只来自教师目录（教务系统 / 资源），不出现第三类
  const cats = isTeacherRole(currentRole.value)
    ? teacherHome.featureCategories.value.map((cat) => ({
        ...cat,
        modules: cat.modules.filter((mod) => modules.value.some((item) => item.id === mod.id))
      }))
    : buildModuleCategories(modules.value)
  return cats.filter((c) => Array.isArray(c.modules) && c.modules.length > 0)
})

const navigateTo = (moduleId, payload = null) => {
  // 点击/真实路由仍受在线会话及 App Store 合规策略限制，绝不信任仅缓存的身份。
  if (!isModuleAllowed(moduleId, appStoreSessionOpts()) ||
      !isViewAllowedForRole(moduleId, currentRole.value) ||
      !searchModules.value.some(item => item.id === moduleId)) {
    showToast(
      props.isLoggedIn && !authStore.sessionVerified && !isTestAccountSession()
        ? t('home.common.onlineVerificationRequired')
        : t('home.common.featureUnavailable')
    )
    return
  }
  // 唯一准入：decideHomeNavigate（available:false / 硬禁用 sports_venue / 需登录）
  // 禁止只改 BASE_MODULES.available 却旁路打开模块
  const access = decideHomeNavigate(moduleId, searchModules.value, {
    isLoggedIn: props.isLoggedIn
  })
  if (!access.ok) {
    if (access.needLogin) {
      emit('require-login')
      return
    }
    showToast(access.reason || t('home.common.unavailable'))
    return
  }
  emit('navigate', payload ? { view: moduleId, payload } : moduleId)
}

// #1445：天气数据、详情弹窗滚动锁与动态主题映射收敛至 useDashboardWeather
const {
  weatherData,
  weatherLoading,
  weatherDemo,
  showWeatherDetail,
  releaseWeatherScrollLock,
  forecastTemperatureBounds,
  weatherIconColor,
  getWeatherIconColor,
  weatherModalTheme,
  weatherGradientClass,
  weatherTextClass,
  weatherGlowClass,
  weatherTempClass,
  weatherPillTextClass,
  hourlyForecast,
  fetchWeather
} = useDashboardWeather(t)

// #1445：可配置快捷入口（按身份分槽存储 + 策略过滤）收敛至 useDashboardQuickEntries
const HOME_FEATURE_TAB_KEY = 'hbu_home_feature_tab'
const {
  showQuickEntryEditor,
  draftQuickEntries,
  quickEntryMeta,
  quickEntryItems,
  editableQuickEntryMeta,
  loadQuickEntries,
  saveQuickEntries,
  openQuickEntryEditor,
  toggleDraftEntry,
  handleQuickEntryClick
} = useDashboardQuickEntries({
  modules,
  currentRole,
  teacherHome,
  homeModuleDisplaySessionOpts,
  t,
  onBeforeNavigate: () => persistHomeFeatureTab(),
  onPreferencesSave: () => {
    saveRoutine()
    if (props.isLoggedIn) uiSettings.homeLayout = draftLayout.value
  },
  onNavigateSchedule: () => emit('navigate', 'schedule'),
  onNavigateModule: (id) => navigateFromHome(id)
})

const agendaPanel = ref(null)
watch(showQuickEntryEditor, open => { if (open) draftLayout.value = uiSettings.homeLayout })
const routineAllowed = computed(() => new Set(modules.value.filter(item =>
  isModuleAllowed(item.id, appStoreSessionOpts()) && isViewAllowedForRole(item.id, currentRole.value) &&
  decideHomeNavigate(item.id, searchModules.value, { isLoggedIn: props.isLoggedIn }).ok
).map(item => item.id)))
const {
  draft: routineDraft, canEdit: canEditRoutine, allowGap, suggested, save: saveRoutine, dismiss: dismissRoutine
} = useHomeRoutine({
  account: () => props.isLoggedIn ? String(props.studentId || '') : '',
  role: currentRole, today: homeToday, editor: showQuickEntryEditor, allowed: routineAllowed, pins: quickEntryItems, t
})

// === 推荐应用（#1407：SWR 缓存 + 定时/切前台动态刷新 + 湖工游乐场首屏拆分） ===
const { visibleApps: catalogApps } = useAppCenterCatalog({
  role: currentRole,
  session: homeModuleDisplaySessionOpts,
  autoSubscribe: !isTestAccountSession(),
  t
})
const visibleRecommendedApps = computed(() => isTestAccountSession()
  ? catalogApps.value.filter(entry => entry.isBuiltin)
  : catalogApps.value)
const canOpenAppCenter = computed(
  () => isViewAllowed('app_center', homeModuleDisplaySessionOpts()) && isViewAllowedForRole('app_center', currentRole.value)
)
const openAppCenterFromHome = () => {
  if (!isViewAllowed('app_center', appStoreSessionOpts()) || !isViewAllowedForRole('app_center', currentRole.value)) {
    showToast(t('home.common.featureUnavailable'))
    return
  }
  persistHomeFeatureTab()
  emit('navigate', 'app_center')
}
const activeRecommendedApp = ref(null)
const recommendedAppNeedOnlineVerify = computed(() => props.isLoggedIn && !authStore.sessionVerified && !isTestAccountSession())
const handleRecommendedAppSelect = (entry) => { if (entry) activeRecommendedApp.value = entry }
const closeRecommendedAppDetail = () => { activeRecommendedApp.value = null }
const handleRecommendedAppNavigate = (view) => { persistHomeFeatureTab(); emit('navigate', view) }

// === 全部功能 Tab ===
// activeFeatureTab 持久化存 i18n key（home.cat.*）；旧版本存的是中文标题，读取时映射回 key
const FEATURE_TAB_KEY_MAP = { 教务服务: 'home.cat.academic', 学习通: 'home.cat.chaoxing', 一码通: 'home.cat.yimatong', 资源: 'home.cat.resource' }
const readStoredHomeFeatureTab = () => {
  try {
    const stored = localStorage.getItem(HOME_FEATURE_TAB_KEY) || ''
    return FEATURE_TAB_KEY_MAP[stored] || stored || 'home.cat.academic'
  } catch (_e) {
    return 'home.cat.academic'
  }
}

const activeFeatureTab = ref(readStoredHomeFeatureTab())
const persistHomeFeatureTab = () => {
  try {
    localStorage.setItem(HOME_FEATURE_TAB_KEY, activeFeatureTab.value)
  } catch (_e) {
    // ignore storage failure
  }
}

// 空分组被滤掉后，若缓存 tab 指向「学习通/一码通」等，回落到首个可见分类
watch(
  moduleCategories,
  (cats) => {
    if (!cats.length) return
    if (!cats.some((c) => c.title === activeFeatureTab.value)) {
      activeFeatureTab.value = cats[0].title
      persistHomeFeatureTab()
    }
  },
  { immediate: true }
)
/** 宽屏感知（≥768px，查询串收口于 composables/useViewportBreakpoint）：驱动宫格扩列与通知交互模式 */
const isWideViewport = useViewportBreakpoint()
// 双栏及明确选择「快捷入口优先」时并排/顺排展示，不隐藏用户指定的首个组件。
const pocketMode = computed(() => homeLayout.value === 'pocket' && !isWideViewport.value && !toolsFirst.value)
const pocketTab = ref('pins')
watch([pocketMode, () => props.studentId, currentRole], () => { pocketTab.value = 'pins' })
const searchShortcutLabel = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
/** 所有功能宫格列数：窄屏 4 列（与 template grid-cols-4 一致），≥768 扩为 6 列（与 scoped css 同步） */
const FEATURE_GRID_COLS = 4
const featureGridCols = computed(() => (isWideViewport.value ? 6 : FEATURE_GRID_COLS))

/**
 * 各分类模块数不同会导致宫格高度骤变：
 * 滑到底后从「教务服务」切到「学习通」时内容变矮，滚动被夹断，页面上跳。
 * 用「最满分类」的行数锁定 min-height，切换时占位稳定。
 */
const featureGridMaxRows = computed(() => {
  const counts = moduleCategories.value.map((c) => (Array.isArray(c.modules) ? c.modules.length : 0))
  const maxCount = counts.length ? Math.max(...counts) : 1
  return Math.max(1, Math.ceil(maxCount / featureGridCols.value))
})

/** 单行约 74px（图标+间距+文案），行间距 gap-y-6=24px */
const featureGridMinHeightPx = computed(() => {
  const rows = featureGridMaxRows.value
  const rowBody = 74
  const rowGap = 24
  return rows * rowBody + Math.max(0, rows - 1) * rowGap
})

const featureGridStyle = computed(() => ({
  minHeight: `${featureGridMinHeightPx.value}px`
}))

const readHomeShellScrollTop = () => {
  try {
    const shell = typeof document !== 'undefined' ? document.querySelector('.app-shell') : null
    if (shell && typeof shell.scrollTop === 'number' && Number.isFinite(shell.scrollTop)) {
      return Math.max(0, shell.scrollTop)
    }
  } catch {
    // ignore
  }
  return null
}

const restoreHomeShellScrollTop = (top) => {
  if (top == null || !Number.isFinite(top)) return
  try {
    const shell = typeof document !== 'undefined' ? document.querySelector('.app-shell') : null
    if (!shell) return
    const maxTop = Math.max(0, (shell.scrollHeight || 0) - (shell.clientHeight || 0))
    shell.scrollTop = Math.min(Math.max(0, top), maxTop)
  } catch {
    // ignore
  }
}

const setActiveFeatureTab = (title) => {
  if (title === activeFeatureTab.value) {
    persistHomeFeatureTab()
    return
  }
  // 切换前记住滚动，避免高度变化时视口被浏览器夹断上跳
  const prevTop = readHomeShellScrollTop()
  activeFeatureTab.value = title
  persistHomeFeatureTab()
  nextTick(() => {
    restoreHomeShellScrollTop(prevTop)
    // 再等一帧，等 grid 完成布局
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => restoreHomeShellScrollTop(prevTop))
    }
  })
}
const openStudyRoom = slot => {
  persistHomeFeatureTab()
  navigateTo('classroom', slot)
}
const openCampusBuilding = buildingId => {
  persistHomeFeatureTab()
  navigateTo('campus_map', { buildingId })
}
const navigateFromHome = (moduleId) => {
  persistHomeFeatureTab()
  navigateTo(moduleId)
}
const openHomeResult = (target, taskList) => {
  if (target !== 'chaoxing_hub' || !taskList) return navigateFromHome(target)
  persistHomeFeatureTab()
  navigateTo(target, { taskList })
}
const featureTabModules = computed(() => {
  const cat = moduleCategories.value.find(c => c.title === activeFeatureTab.value) || moduleCategories.value[0]
  return cat ? cat.modules : []
})

// 全部功能图标底色/图标（含教师首页专属入口，见 useTeacherHome）
const featureIconColors = teacherHome.featureIconColors
const featureIcons = teacherHome.featureIcons

// 聚合可在首页搜索的公告。
const noticeItems = computed(() => [...props.noticeList])
const allNotices = computed(() => {
  const map = new Map()
  ;[...props.tickerNotices, ...props.pinnedNotices, ...noticeItems.value].forEach((item) => {
    if (!item) return
    const key = item.id || item.title
    if (key && !map.has(key)) map.set(key, item)
  })
  return [...map.values()]
})
const noticeSummary = (notice) => notice?.summary || stripMarkdown(notice?.content || '') || t('home.notice.viewDetail')

// #1445：首页搜索浮层聚合与快捷键收敛至 useDashboardSearch
const {
  showHomeSearch,
  homeSearchQuery,
  homeSearchInputRef,
  homeSearchOverlayRef,
  homeSearchContentRef,
  homeSearchHasQuery,
  homeSearchSections,
  homeSearchSuggestions,
  openHomeSearch,
  closeHomeSearch,
  clearHomeSearchQuery,
  getHomeSearchItemIcon,
  getHomeSearchIconClass,
  selectHomeSearchItem,
  selectFirstHomeSearchItem,
  handleHomeSearchKeydown
} = useDashboardSearch({
  modules: searchModules,
  visibleRecommendedApps,
  homeSearchCourses,
  allNotices,
  noticeSummary,
  quickEntryItems,
  quickEntryMeta,
  featureIcons,
  t,
  onSelectRecommendedApp: (raw) => handleRecommendedAppSelect(raw),
  onOpenNotice: (raw) => emit('open-notice', raw),
  onNavigateSchedule: (slot) => emit('navigate', slot ? { view: 'schedule', payload: slot } : 'schedule'),
  onNavigateModule: openHomeResult
})

const {
  answer: homeAnswer, chips: answerChips, resultSections, focusItems, mutedKinds,
  titles: homeTitles, silenceFocus, restoreFocus, agendaExams
} = useHomeInsights({
  account: () => props.isLoggedIn ? String(props.studentId || '') : '',
  teacher: isTeacherHome, modules: searchModules, search: showHomeSearch,
  query: homeSearchQuery, sections: homeSearchSections, today: todayCourses, days: agendaDays,
  week: homeSearchCourses, clock: nowTick, t
})
const openStudyPlan = (studyPlan) => {
  closeHomeSearch()
  persistHomeFeatureTab()
  navigateTo('ai', { studyPlan })
}
const extraShortcuts = computed(() => {
  const listed = new Set(answerChips.value.map(chip => chip.id))
  return homeSearchSuggestions.value.filter(item => !listed.has(item.id))
})
const searchDisplaySections = computed(() => {
  if (homeSearchHasQuery.value) return resultSections.value
  if (pocketMode.value || !extraShortcuts.value.length) return []
  return [{ title: t('home.search.frequent'), items: extraShortcuts.value }]
})
const chooseAnswerChip = (chip) => {
  if (chip.id === 'campus_code') {
    selectHomeSearchItem({ target: chip.id })
    return
  }
  homeSearchQuery.value = chip.label
  homeSearchInputRef.value?.blur()
}

const openFocusItem = (item) => {
  if (item.kind === 'grades') silenceFocus(item, 'dismiss')
  openHomeResult(item.kind, item.taskList)
}

const detachDashboardGlobalListeners = () => {
  window.removeEventListener('focus', handleFocusRefresh)
  window.removeEventListener('hbu-session-online', handleHomeSessionOnline)
  window.removeEventListener(CLOUD_SYNC_UPDATED_EVENT, handleHomeCloudSyncUpdated)
  window.removeEventListener(SCHEDULE_EVENT_CHANGED_EVENT, handleScheduleEventChanged)
  window.removeEventListener(SCHEDULE_VISIBILITY_CHANGED_EVENT, handleScheduleVisibilityChanged)
  document.removeEventListener('visibilitychange', handleVisibilityRefresh)
}

const attachDashboardGlobalListeners = () => {
  detachDashboardGlobalListeners()
  window.addEventListener('focus', handleFocusRefresh)
  window.addEventListener('hbu-session-online', handleHomeSessionOnline)
  window.addEventListener(CLOUD_SYNC_UPDATED_EVENT, handleHomeCloudSyncUpdated)
  window.addEventListener(SCHEDULE_EVENT_CHANGED_EVENT, handleScheduleEventChanged)
  window.addEventListener(SCHEDULE_VISIBILITY_CHANGED_EVENT, handleScheduleVisibilityChanged)
  document.addEventListener('visibilitychange', handleVisibilityRefresh)
}

let hasDashboardDeactivated = false

const closeDashboardOverlays = () => {
  showWeatherDetail.value = false
  releaseWeatherScrollLock()
  closeHomeNoticePanel()
  closeHomeSearch()
  closeRecommendedAppDetail()
  showQuickEntryEditor.value = false
  sessionDetailOpen.value = false
}

onMounted(() => {
  refreshLoginMethod()
  fetchWeather()
  syncNowTick({ refreshOnDateChange: false })
  startDashboardClock()
  attachDashboardGlobalListeners()
})

onActivated(() => {
  isDashboardDeactivated = false
  // #1445：KeepAlive 切回首页时恢复时钟与全局监听，并轻量同步时间、天气（遵循 5 分钟 TTL）、快捷入口与今日课表
  attachDashboardGlobalListeners()
  if (clockTimer === null) startDashboardClock()
  if (!hasDashboardDeactivated) return
  hasDashboardDeactivated = false
  syncNowTick({ refreshOnDateChange: false })
  loadQuickEntries()
  void fetchWeather()
  const latestInvalidation = getScheduleInvalidationRevision(props.studentId)
  if (latestInvalidation > lastHomeInvalidationRevision) {
    lastHomeInvalidationRevision = latestInvalidation
    void fetchTodayCourses({ forceRemote: true })
  } else {
    void fetchTodayCourses()
  }
})

onDeactivated(() => {
  isDashboardDeactivated = true
  hasDashboardDeactivated = true
  // #1445：切离首页时关闭天气弹窗并同步释放 .app-shell 共享滚动锁，统一关闭全部弹层，暂停后台定时器、全局监听
  showWeatherDetail.value = false
  releaseWeatherScrollLock()
  closeDashboardOverlays()
  detachDashboardGlobalListeners()
  stopDashboardClock()
})

onBeforeUnmount(() => {
  isDashboardUnmounted = true
  activeTodayRequestTokens.clear()
  pendingSwrFreshByToken.clear()
  latestStaleScheduleCacheKey = ''
  closeDashboardOverlays()
  stopDashboardClock()
  detachDashboardGlobalListeners()
})

// 登录、切号和角色变化统一取消旧视图数据，不能只保护教师账号。
watch([() => props.studentId, () => props.isLoggedIn, currentRole], () => {
  todayCourses.value = []
  agendaDays.value = []
  homeSearchCourses.value = []
  todayError.value = ''
  closeDashboardOverlays()
  refreshLoginMethod()
  nowTick.value = Date.now()
  void fetchTodayCourses()
}, { immediate: true })
</script>

<template src="../templates/views/Dashboard.html"></template>

<style src="../styles/views/Dashboard.scoped.css" scoped></style>
<style src="../styles/surfaces/home-layouts.css"></style>
<style src="../styles/surfaces/home-pocket.css"></style>
