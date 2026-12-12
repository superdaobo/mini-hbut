<script setup>
import { ref, computed, onMounted, onBeforeUnmount, onActivated, onDeactivated, watch, nextTick } from 'vue'
defineOptions({ name: 'Dashboard' })
import axios from 'axios'
import { fetchWithCache, getCachedData, setCachedData, DEFAULT_SWR_OPTIONS } from '../utils/api'
import { showToast } from '../utils/toast'
import { openExternal } from '../utils/external_link'
import { stripMarkdown } from '../utils/markdown_text.js'
import { useHomeNoticeCenter } from '../features/home/useHomeNoticeCenter'
import { useDashboardWeather } from '../features/home/useDashboardWeather'
import { useDashboardLayoutDrag } from '../features/home/useDashboardLayoutDrag'
import { useDashboardQuickEntries } from '../features/home/useDashboardQuickEntries'
import { useDashboardSearch } from '../features/home/useDashboardSearch'
import { getSearchShortcuts, orderHomeModules } from '../features/home/homeCatalog'
import ThemeModuleIcon from './icons/ThemeModuleIcon.vue'
import LayoutCollisionFxLayer from './LayoutCollisionFxLayer.vue'
import SortableSurface from './SortableSurface.vue'
import { readScheduleLockDetail } from '../utils/schedule_prefetch.js'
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
import TeacherTodayCard from '../features/teacher/components/TeacherTodayCard.vue'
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
const { t } = useLocale()

// 兼容原生构建（base='/'）与官网子路径演示包（base='./'），统一使用轻量 UI 图标避免 91KB 源图进首屏
const SPLASH_DIR = `${import.meta.env.BASE_URL}splash/`
const appIconSmUrl = `${SPLASH_DIR}app_icon_sm.webp`
const courseDoneIconUrl = `${SPLASH_DIR}course_done_icon.webp`
const campusIllustrationUrl = `${SPLASH_DIR}campus_illustration.webp`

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
  profileCardRef,
  homeNoticePanelStyle,
  homeNoticeEntries,
  onSessionStatusClick,
  openHomeNotice,
  closeHomeNoticePanel
} = useHomeNoticeCenter(props, emit, sessionStatusVisual, sessionDetailOpen)

const uiSettings = useUiSettings()

const cardListeners = []
const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const LOGIN_METHOD_KEY = 'hbu_login_method'
const JWXT_MODULE_ALLOWLIST = new Set([
  'grades', 'classroom', 'exams', 'ranking', 'calendar', 'school_inbox', 'academic',
  'qxzkb', 'course_selection', 'training', 'teaching_eval', 'library', 'campus_map', 'campus_guide', 'resource_share',
  'chaoxing_hub', 'chaoxing_inbox', 'chaoxing_class', 'broadband', 'sports_venue', 'towergo', 'library_reserve',
  'chaoxing_reserve'
])
const loginMethod = ref('')
const isChaoxingMethod = (value) => String(value || '').trim().startsWith('chaoxing')

const refreshLoginMethod = () => {
  loginMethod.value = String(localStorage.getItem(LOGIN_METHOD_KEY) || '').trim()
}

const todayCourses = ref([])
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
const CLOCK_TICK_MS = 1000

const periodTimeMap = {
  1: { start: '08:20', end: '09:05' },
  2: { start: '09:10', end: '09:55' },
  3: { start: '10:15', end: '11:00' },
  4: { start: '11:05', end: '11:50' },
  5: { start: '14:00', end: '14:45' },
  6: { start: '14:50', end: '15:35' },
  7: { start: '15:55', end: '16:40' },
  8: { start: '16:45', end: '17:30' },
  9: { start: '18:30', end: '19:15' },
  10: { start: '19:20', end: '20:05' },
  11: { start: '20:10', end: '20:55' }
}

const toMinutes = (timeText) => {
  if (!timeText || !timeText.includes(':')) return 0
  const [h, m] = timeText.split(':').map(Number)
  return h * 60 + m
}

const currentMinute = computed(() => {
  const now = new Date(nowTick.value)
  return now.getHours() * 60 + now.getMinutes()
})

// 更细致的问候语（根据时间段）
const greetingText = computed(() => {
  const hour = new Date(nowTick.value).getHours()
  if (hour >= 5 && hour < 8) return t('home.greeting.dawn')
  if (hour >= 8 && hour < 11) return t('home.greeting.morning')
  if (hour >= 11 && hour < 13) return t('home.greeting.noon')
  if (hour >= 13 && hour < 17) return t('home.greeting.afternoon')
  if (hour >= 17 && hour < 19) return t('home.greeting.dusk')
  if (hour >= 19 && hour < 22) return t('home.greeting.evening')
  return t('home.greeting.night')
})

// 用户学院信息（从缓存的学生信息中读取）
const userCollegeInfo = computed(() => {
  const sid = String(props.studentId || '').trim()
  if (!sid) return t('home.profile.university')
  try {
    // fetchWithCache 存储格式: cache:studentinfo:{studentId} -> { data: { success, data: {...} }, timestamp }
    const raw = localStorage.getItem(`cache:studentinfo:${sid}`)
    if (raw) {
      const parsed = JSON.parse(raw)
      const info = parsed?.data?.data || parsed?.data || {}
      const college = String(info.college || '').trim()
      const grade = String(info.grade || '').trim()
      if (college && grade) return t('home.profile.collegeGrade').replace('{college}', college).replace('{grade}', grade)
      if (college) return college
    }
  } catch (_e) { /* ignore */ }
  return t('home.profile.university')
})

const currentMinutePrecise = computed(() => {
  const now = new Date(nowTick.value)
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60
})

const currentTimeText = computed(() => {
  const now = new Date(nowTick.value)
  const h = String(now.getHours()).padStart(2, '0')
  const m = String(now.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
})

const timelineCourses = computed(() => {
  return todayCourses.value
    .filter((course) => course.endMinutes > currentMinutePrecise.value)
})

const todayBlockTitle = computed(() => {
  if (!props.isLoggedIn) return t('home.today.blockTitle')
  if (timelineCourses.value.length === 0) return t('home.today.blockTitle')
  const first = timelineCourses.value[0]
  if (first.startMinutes <= currentMinutePrecise.value && currentMinutePrecise.value < first.endMinutes) {
    return t('home.today.blockOngoing')
  }
  return t('home.today.blockNext')
})

const syncNowTick = (options = {}) => {
  const { refreshOnDateChange = true } = options && typeof options === 'object' ? options : {}
  nowTick.value = Date.now()
  if (!refreshOnDateChange) return
  const todayKey = getTodayIsoDate()
  if (props.isLoggedIn && props.studentId && lastTodayCoursesDateKey && todayKey !== lastTodayCoursesDateKey) {
    void fetchTodayCourses()
  }
}
const handleFocusRefresh = () => { syncNowTick() }
const handleVisibilityRefresh = () => { if (document.visibilityState === 'visible') syncNowTick() }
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
const getTodayWeekday = () => { const day = new Date(nowTick.value).getDay(); return day === 0 ? 7 : day }

const readCachedScheduleMeta = () => {
  try {
    const cachedMeta = localStorage.getItem('hbu_schedule_meta')
    if (!cachedMeta) return null
    const parsed = JSON.parse(cachedMeta)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch (_e) { return null }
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
  try {
    const cachedMeta = localStorage.getItem('hbu_schedule_meta')
    if (!cachedMeta) return { semester: '', source: 'none', reason: '' }
    const parsed = JSON.parse(cachedMeta)
    return { semester: String(parsed?.semester || '').trim(), source: 'meta', reason: '' }
  } catch (e) { return { semester: '', source: 'none', reason: '' } }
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

const toPositiveInt = (value, fallback = 0) => {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.floor(num)
}

const normalizeWeeks = (weeks) => {
  if (!Array.isArray(weeks)) return []
  return weeks.map((item) => Number(item)).filter((item) => Number.isFinite(item) && item > 0)
}

const getCoursePeriodRange = (course) => {
  const startPeriod = toPositiveInt(course?.period ?? course?.start_period, 0)
  if (startPeriod < 1 || startPeriod > 11) return null
  const endByField = toPositiveInt(course?.end_period, 0)
  const span = Math.max(1, toPositiveInt(course?.djs ?? course?.duration, 1))
  const computedEnd = endByField > 0 ? endByField : startPeriod + span - 1
  const endPeriod = Math.min(11, Math.max(startPeriod, computedEnd))
  return { startPeriod, endPeriod }
}

const getTodayCourseSignature = (course, room, teacher) => {
  const name = String(course?.name || '').trim()
  const className = String(course?.class_name || '').trim()
  const building = String(course?.building || '').trim()
  const custom = course?.is_custom ? '1' : '0'
  return `${name}|${teacher}|${room}|${className}|${building}|${custom}`
}

const fetchCustomCoursesForToday = async (semester) => {
  const sid = String(props.studentId || '').trim()
  const sem = String(semester || '').trim()
  if (!sid || !sem) return []
  try {
    const res = await axios.post(`${API_BASE}/v2/schedule/custom/list`, { student_id: sid, semester: sem })
    if (!res.data?.success) return []
    const list = Array.isArray(res.data?.data) ? res.data.data : []
    return list.filter((course) => {
      const weekday = toPositiveInt(course?.weekday, 0)
      const hasName = !!String(course?.name || '').trim()
      const range = getCoursePeriodRange(course)
      return hasName && weekday >= 1 && weekday <= 7 && !!range
    })
  } catch (_error) { return [] }
}

const getTodayIsoDate = () => {
  const now = new Date(nowTick.value)
  const yyyy = String(now.getFullYear())
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

/** 首页只取“今天”这一日的个人日程；失败时独立降级为空，不影响课程时间线。 */
const fetchPersonalEventsForToday = async () => {
  const sid = String(props.studentId || '').trim()
  if (!sid) return []
  const date = getTodayIsoDate()
  try {
    const res = await axios.post(`${API_BASE}/v2/schedule/event/list-range`, {
      student_id: sid,
      start_date: date,
      end_date: date
    })
    if (!res.data?.success) return []
    return Array.isArray(res.data?.data) ? res.data.data : []
  } catch (_error) {
    return []
  }
}

const buildTodayPersonalEvents = (events) => {
  const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
  return (Array.isArray(events) ? events : [])
    .map((event) => {
      const id = String(event?.id || event?.event_id || '').trim()
      const name = String(event?.title || '').trim()
      const start = String(event?.start_time || event?.startTime || '').trim()
      const end = String(event?.end_time || event?.endTime || '').trim()
      if (!id || !name || !HH_MM_RE.test(start) || !HH_MM_RE.test(end)) return null
      const startMinutes = toMinutes(start)
      const endMinutes = toMinutes(end)
      if (endMinutes <= startMinutes) return null
      return {
        key: `event-${id}`,
        sourceId: id,
        kind: 'event',
        isEvent: true,
        name,
        teacher: '',
        room: String(event?.location || '').trim(),
        start,
        end,
        startMinutes,
        endMinutes
      }
    })
    .filter(Boolean)
}

const mergeTodayTimelineItems = (courseItems, eventItems) => {
  return [...(courseItems || []), ...(eventItems || [])].sort((a, b) => {
    return a.startMinutes - b.startMinutes ||
      a.endMinutes - b.endMinutes ||
      String(a.key || '').localeCompare(String(b.key || ''))
  })
}

const buildTodayCourses = (courses, currentWeek) => {
  const safeWeek = toPositiveInt(currentWeek, 1)
  const todayWeekday = getTodayWeekday()
  const normalized = (courses || [])
    .filter((course) => toPositiveInt(course?.weekday, 0) === todayWeekday)
    .filter((course) => {
      const weeks = normalizeWeeks(course?.weeks)
      return weeks.length === 0 || weeks.includes(safeWeek)
    })
    .map((course) => {
      const range = getCoursePeriodRange(course)
      if (!range) return null
      return { ...course, startPeriod: range.startPeriod, endPeriod: range.endPeriod, room: course?.room_code || course?.room || '-', teacher: course?.teacher || '-' }
    })
    .filter(Boolean)

  const signatureCount = new Map()
  normalized.forEach((course) => {
    const signature = getTodayCourseSignature(course, course.room, course.teacher)
    signatureCount.set(signature, (signatureCount.get(signature) || 0) + 1)
  })

  const daily = normalized
    .map((course) => {
      const signature = getTodayCourseSignature(course, course.room, course.teacher)
      const rawSpan = Math.max(1, course.endPeriod - course.startPeriod + 1)
      const duplicateCount = Number(signatureCount.get(signature) || 0)
      const unitSpan = course.is_custom ? rawSpan : (duplicateCount > 1 ? 1 : rawSpan)
      const endPeriod = Math.min(11, course.startPeriod + unitSpan - 1)
      return { ...course, signature, rawSpan, unitSpan, endPeriod }
    })
    .sort((a, b) => a.startPeriod - b.startPeriod || a.endPeriod - b.endPeriod)

  const merged = []
  let index = 0
  while (index < daily.length) {
    const current = daily[index]
    const room = current.room
    const teacher = current.teacher
    const startPeriod = current.startPeriod
    let endPeriod = current.endPeriod
    let nextIndex = index + 1
    while (nextIndex < daily.length) {
      const next = daily[nextIndex]
      if (current.unitSpan === 1 && next.unitSpan === 1 && next.signature === current.signature && next.startPeriod === endPeriod + 1) {
        endPeriod = next.endPeriod
        nextIndex += 1
      } else { break }
    }
    const startText = periodTimeMap[startPeriod]?.start || '--:--'
    const endText = periodTimeMap[endPeriod]?.end || '--:--'
    merged.push({
      key: `${current.name}-${teacher}-${startPeriod}-${endPeriod}-${room}`,
      kind: 'course',
      isEvent: false,
      name: current.name, teacher, room,
      // 教师「今日授课」展示教学班 / 人数（学生端为空串，模板不渲染）
      className: String(current.class_name || '').trim(),
      classSize: String(current.class_size || '').trim(),
      start: startText, end: endText,
      startMinutes: toMinutes(startText), endMinutes: toMinutes(endText)
    })
    index = nextIndex
  }
  return merged
}

const fetchTodayCourses = async (fetchOptions = {}) => {
  if (isDashboardUnmounted) return
  const token = ++todayRequestToken
  activeTodayRequestTokens.add(token)
  nowTick.value = Date.now()
  let sid = ''
  let personalItems = []
  const prevTodayCoursesDateKey = lastTodayCoursesDateKey
  try {
    if (!props.isLoggedIn || !props.studentId) {
      lastTodayCoursesDateKey = ''
      latestStaleScheduleCacheKey = ''
      pendingSwrFreshByToken.clear()
      todayCourses.value = []
      homeSearchCourses.value = []
      todayError.value = ''
      todayLoading.value = false
      return
    }
    lastTodayCoursesDateKey = getTodayIsoDate()
    sid = String(props.studentId || '').trim()
    const isSameActiveAccount = () =>
      !isDashboardUnmounted &&
      !isDashboardDeactivated &&
      props.isLoggedIn &&
      sid === String(props.studentId || '').trim()
    const isCurrentRequest = () =>
      token === todayRequestToken &&
      isSameActiveAccount()
    personalItems = buildTodayPersonalEvents(await fetchPersonalEventsForToday())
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
    const applyHomeSchedulePayload = async (nextPayload, fallbackCustomCourses = null, options = {}) => {
      const isFresh = options?.fresh === true
      const semesterForCustom = String(nextPayload?.meta?.semester || preferredSemester || '').trim()
      const customCourses = Array.isArray(fallbackCustomCourses)
        ? fallbackCustomCourses
        : await fetchCustomCoursesForToday(semesterForCustom)
      if (!isCurrentRequest()) return
      const week = getCurrentWeek(nextPayload?.meta, semesterForCustom)
      if (nextPayload?.meta && !isTestAccountSession()) {
        try {
          const rawCachedMeta = readCachedScheduleMeta() || {}
          const sameSemesterCachedMeta = readCachedScheduleMetaForSemester(semesterForCustom) || {}
          const resolvedTotalWeeks = Number(nextPayload.meta.total_weeks || sameSemesterCachedMeta.total_weeks || 25)
          localStorage.setItem('hbu_schedule_meta', JSON.stringify({
            ...(rawCachedMeta.calendar_fix_version ? { calendar_fix_version: rawCachedMeta.calendar_fix_version } : {}),
            ...sameSemesterCachedMeta,
            semester: semesterForCustom,
            start_date: String(nextPayload.meta.start_date || sameSemesterCachedMeta.start_date || '').trim(),
            current_week: week,
            total_weeks: Number.isFinite(resolvedTotalWeeks) && resolvedTotalWeeks > 0 ? Math.floor(resolvedTotalWeeks) : 25,
            vacation_notice: nextPayload.meta.vacation_notice ?? sameSemesterCachedMeta.vacation_notice ?? ''
          }))
        } catch {
          // 忽略受限存储写入异常，不阻断今日课表渲染
        }
      }
      const remoteCourses = Array.isArray(nextPayload?.data) ? nextPayload.data : []
      // #871：首页与课表页消费同一份有效课表——已移除的教务课程不得出现在今日安排与课程搜索
      const mergedCourses = buildEffectiveSchedule(props.studentId, semesterForCustom, remoteCourses, customCourses)
      todayCourses.value = mergeTodayTimelineItems(buildTodayCourses(mergedCourses, week), personalItems)
      homeSearchCourses.value = buildWeeklyCourseSearchEntries({ courses: mergedCourses, currentWeek: week, periodTimeMap })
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
            void applyHomeSchedulePayload(rsp.data, null, { fresh: true }).catch(() => {})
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
      const customItems = buildTodayCourses(customCourses, week)
      if (customItems.length > 0 || personalItems.length > 0) {
        todayCourses.value = mergeTodayTimelineItems(customItems, personalItems)
        homeSearchCourses.value = buildWeeklyCourseSearchEntries({ courses: customCourses, currentWeek: week, periodTimeMap })
        todayError.value = ''
      } else {
        todayCourses.value = []
        homeSearchCourses.value = []
        todayError.value = payload?.error || t(todayI18n.value.loadFailed)
      }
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
        await applyHomeSchedulePayload(pendingFresh, null, { fresh: true })
      }
    }
  } catch (error) {
    if (token !== todayRequestToken || isDashboardUnmounted || !props.isLoggedIn || (sid && sid !== String(props.studentId || '').trim())) return
    lastTodayCoursesDateKey = prevTodayCoursesDateKey
    latestStaleScheduleCacheKey = ''
    todayCourses.value = personalItems
    homeSearchCourses.value = []
    todayError.value = personalItems.length > 0 ? '' : t(todayI18n.value.loadFailed)
  } finally {
    activeTodayRequestTokens.delete(token)
    pendingSwrFreshByToken.delete(token)
    if (token === todayRequestToken && !isDashboardUnmounted) {
      todayLoading.value = false
    }
  }
}

// 模块列表（BASE_MODULES：name/desc 仅存 i18n key，渲染时经 moduleLabel/moduleDesc 按当前语言取词）

/** 模块名取词（key 形如 home.module.* / teacher.home.item.*；点击「更多」等合成项直接渲染译名） */
const moduleLabel = (module) => {
  const name = String(module?.name || '')
  return name.startsWith('home.') || name.startsWith('teacher.') ? t(name) : name
}
/** 模块描述取词 */
const moduleDesc = (module) => {
  const desc = String(module?.desc || '')
  return desc.startsWith('home.') || desc.startsWith('teacher.') ? t(desc) : desc
}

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
  const scoped = !isChaoxingMethod(loginMethod.value)
    ? BASE_MODULES
    : BASE_MODULES.filter((mod) => JWXT_MODULE_ALLOWLIST.has(mod.id))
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

const showAllModules = ref(false)
const isChaoxingLogin = computed(() => isChaoxingMethod(loginMethod.value))

// #1445：首页自定义拖拽布局、长按编辑与碰撞粒子动效收敛至 useDashboardLayoutDrag
const {
  homeWorkspaceRef,
  isHomeLayoutEditing,
  draftHomeWidgetsOrder,
  draftHomeModuleOrder,
  activeHomeDragSection,
  hoverLayoutKey,
  homeCollisionFx,
  orderedModules,
  displayModules,
  homeWidgetOrder,
  syncHomeLayoutDraft,
  getModuleCardStyle,
  stopHomeCollisionFxLoop,
  stopHomeLayoutDrag,
  enterHomeLayoutEdit,
  cancelHomeLayoutEdit,
  resetHomeLayoutEdit,
  saveHomeLayoutEdit,
  handleHomeDragStart,
  handleHomeDragMove,
  clearHomeLayoutLongPress,
  handleHomeLayoutPressStart,
  handleHomeLayoutPressMove,
  handleHomeLayoutPressEnd,
  isModuleClickSuppressed
} = useDashboardLayoutDrag({
  uiSettings,
  modules,
  t
})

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

const handleCategoryModuleClick = (moduleId) => { showAllModules.value = false; navigateTo(moduleId) }

const navigateTo = (moduleId) => {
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
  emit('navigate', moduleId)
}

// 计算课程倒计时文字
const getCourseCountdown = (course) => {
  const now = currentMinutePrecise.value
  if (course.startMinutes <= now && now < course.endMinutes) {
    const remaining = Math.ceil(course.endMinutes - now)
    return t('home.course.remaining').replace('{n}', String(remaining))
  }
  const minutesUntil = Math.ceil(course.startMinutes - now)
  if (minutesUntil <= 0) return t('home.status.startingSoon')
  if (minutesUntil < 60) return t('home.course.startsInMinutes').replace('{n}', String(minutesUntil))
  const hours = Math.floor(minutesUntil / 60)
  const mins = minutesUntil % 60
  return `${t('home.course.startsInPrefix')}${hours}h${mins > 0 ? mins + 'm' : ''}`
}

const handleModuleCardClick = (moduleId) => {
  if (isHomeLayoutEditing.value) return
  if (isModuleClickSuppressed()) return
  if (moduleId === '__more__') { showAllModules.value = true; return }
  navigateTo(moduleId)
}

const handleProfileClick = () => { emit('navigate', 'me') }

// #1445：天气数据、详情弹窗滚动锁与动态主题映射收敛至 useDashboardWeather
const {
  weatherData,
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
  quickEntryIds,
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
  currentRole,
  teacherHome,
  homeModuleDisplaySessionOpts,
  t,
  onBeforeNavigate: () => persistHomeFeatureTab(),
  onNavigateSchedule: () => emit('navigate', 'schedule'),
  onNavigateModule: (id) => navigateFromHome(id)
})

// === 推荐应用（#1407：SWR 缓存 + 定时/切前台动态刷新 + 湖工游乐场首屏拆分） ===
const { visibleApps: visibleRecommendedApps } = useAppCenterCatalog({
  role: currentRole,
  session: homeModuleDisplaySessionOpts,
  t
})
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
const navigateFromHome = (moduleId) => {
  persistHomeFeatureTab()
  navigateTo(moduleId)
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
  onNavigateSchedule: () => emit('navigate', 'schedule'),
  onNavigateModule: (target) => navigateFromHome(target)
})

const shareLink = computed(() => 'https://hbut.6661111.xyz')
const copyShareLink = async () => { if (shareLink.value) { await navigator.clipboard.writeText(shareLink.value); showToast(t('home.share.copied'), 'success') } }
const getRandomGradient = (idx) => { const gradients = ['linear-gradient(135deg, #f6d365 0%, #fda085 100%)', 'linear-gradient(135deg, #84fab0 0%, #8fd3f4 100%)', 'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)', 'linear-gradient(135deg, #fa709a 0%, #fee140 100%)']; return gradients[idx % gradients.length] }
const handleContentClick = async (e) => { const target = e.target.closest('a'); if (target && target.href) { e.preventDefault(); await openExternal(target.href) } }
const attachCardSpotlight = () => { const cards = document.querySelectorAll('.module-card'); cards.forEach((card) => { const handleMove = (event) => { const rect = card.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top; card.style.setProperty('--hover-x', `${x}px`); card.style.setProperty('--hover-y', `${y}px`) }; card.addEventListener('mousemove', handleMove); cardListeners.push({ card, handleMove }) }) }
const detachCardSpotlight = () => { cardListeners.forEach(({ card, handleMove }) => { card.removeEventListener('mousemove', handleMove) }); cardListeners.length = 0 }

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
  showAllModules.value = false
  showQuickEntryEditor.value = false
  sessionDetailOpen.value = false
}

onMounted(() => {
  refreshLoginMethod()
  loadQuickEntries()
  fetchWeather()
  attachCardSpotlight()
  syncNowTick({ refreshOnDateChange: false })
  clockTimer = window.setInterval(() => { syncNowTick() }, CLOCK_TICK_MS)
  attachDashboardGlobalListeners()
})

onActivated(() => {
  isDashboardDeactivated = false
  // #1445：KeepAlive 切回首页时恢复时钟与全局监听，并轻量同步时间、天气（遵循 5 分钟 TTL）、快捷入口与今日课表
  attachDashboardGlobalListeners()
  if (!clockTimer) {
    clockTimer = window.setInterval(() => { syncNowTick() }, CLOCK_TICK_MS)
  }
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
  // #1445：切离首页时关闭天气弹窗并同步释放 .app-shell 共享滚动锁，统一关闭全部弹层，暂停后台定时器、全局监听与拖拽态
  showWeatherDetail.value = false
  releaseWeatherScrollLock()
  closeDashboardOverlays()
  detachDashboardGlobalListeners()
  clearHomeLayoutLongPress()
  stopHomeLayoutDrag()
  stopHomeCollisionFxLoop()
  if (clockTimer) { window.clearInterval(clockTimer); clockTimer = null }
})

onBeforeUnmount(() => {
  isDashboardUnmounted = true
  activeTodayRequestTokens.clear()
  pendingSwrFreshByToken.clear()
  latestStaleScheduleCacheKey = ''
  closeDashboardOverlays()
  detachCardSpotlight()
  clearHomeLayoutLongPress()
  stopHomeLayoutDrag()
  stopHomeCollisionFxLoop()
  if (clockTimer) { window.clearInterval(clockTimer); clockTimer = null }
  detachDashboardGlobalListeners()
})

watch(() => [props.studentId, props.isLoggedIn], () => { refreshLoginMethod(); nowTick.value = Date.now(); fetchTodayCourses() }, { immediate: true })
/**
 * 教师首页：身份 / 账号切换时先清空今日授课与课程搜索，避免残留上一教师的数据
 * （`fetchTodayCourses` 有请求令牌保护，但清空能消除切换瞬间的旧数据闪现）。
 * 学生身份该 watch 恒返回 ''，不触发，学生端行为不变。
 */
watch(
  () => (isTeacherRole(currentRole.value) ? `${currentRole.value}:${String(props.studentId || '').trim()}` : ''),
  (next, prev) => {
    if (!next || next === prev) return
    todayCourses.value = []
    homeSearchCourses.value = []
    todayError.value = ''
  }
)
watch(() => [uiSettings.workspaceLayout.home.widgetsOrder.join('|'), uiSettings.workspaceLayout.home.moduleOrder.join('|')], () => { if (!isHomeLayoutEditing.value) syncHomeLayoutDraft() }, { immediate: true })
</script>

<template src="../templates/views/Dashboard.html"></template>

<style src="../styles/views/Dashboard.scoped.css" scoped></style>
