<script setup>
import { timeSchedule, periodClocks } from '../domain/academicPeriods'
import { formatLocalDateKey } from '../domain/civilDate'
import { classroomSlotFrom, filtersForSlot, matchesClassroomSlot } from '../domain/classroomSlot'
import { ref, onMounted, onBeforeUnmount, computed, watch } from 'vue'
import axios from 'axios'
import { fetchWithCache, LONG_TTL, SHORT_TTL } from '../utils/api.js'
import { createAcademicRequests } from '../features/academic/academicRequests'
import { useClassroomDeadline } from '../features/academic/useClassroomDeadline'
import { useAuthStore } from '../stores'
import {
  buildClassroomSnapshotKey, CLASSROOM_SNAPSHOT_SCHEMA,
  readClassroomSnapshotFor, remainingClassroomTime
} from '../utils/classroom_snapshot'
import { isTestAccountStudentId } from '../utils/test_account.js'
import { useAppSettings } from '../utils/app_settings'
import { formatRelativeTime } from '../utils/time.js'
import {
  buildClassroomCacheKey,
  buildClassroomQueryPayload,
  classroomBadgeKey,
  classroomCountKey,
  classroomEmptyMode,
  classroomNoticeKey,
  classroomResultCount,
  classroomRoleFromMeta,
  formatClassroomCalendarLabel,
  isClassroomResultTruncated,
  isVerifiedFree,
  normalizeClassroomMeta,
  normalizeRemoteWeeks,
  resolveBuildingQueryValue,
  resolveWeekOptions,
  shouldShowAvailabilityNotice
} from '../utils/classroom_result.js'
import { TPageHeader, TEmptyState } from './templates'
import { useLocale } from '../utils/app_i18n'

const { t } = useLocale()

/**
 * i18n 占位符插值：将 key 字典中的 {name} 占位替换为实际值。
 */
const tr = (key, params = {}) => {
  let text = t(key)
  for (const [name, value] of Object.entries(params)) {
    text = text.split(`{${name}}`).join(String(value))
  }
  return text
}

const props = defineProps({
  studentId: { type: String, default: '' },
  initialSlot: { type: Object, default: null }
})

const emit = defineEmits(['back', 'logout'])

const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const appSettings = useAppSettings()
const maxRetry = computed(() => appSettings.retry.classroom)
const retryDelayMs = computed(() => appSettings.retryDelayMs)
const CLASSROOM_AUTO_QUERY_COOLDOWN_MS = 20 * 1000
const CLASSROOM_DEFERRED_REFRESH_MS = 2500

// #753：楼栋显示名映射。教务接口返回「N号教学楼」等原文（同时是 jxlmc 查询值，
// 不可改动），页面按校内习惯显示为「N教」（数字转汉字）。
const CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九']
const displayBuildingName = (name) => {
  const m = String(name || '').trim().match(/^(\d+)(?:号教学(?:楼)?|号楼|教)$/)
  if (!m) return name
  const cn = m[1].split('').map((d) => CN_DIGITS[Number(d)] || d).join('')
  return `${cn}教`
}

// 状态
const loading = ref(false)
const buildings = ref([])
const classrooms = ref([])
const displayLimit = ref(50) // 初始显示 50 条，避免大量 DOM 导致卡顿
const errorMsg = ref('')
const offline = ref(false)
const syncTime = ref('')
/**
 * 结果元数据（#1062）：**唯一**的日期/周次来源 = 后端 `meta`。
 *
 * 历史缺陷：这里会被本机 `hbu_schedule_meta` 的当前周次覆盖，而教师 Rust 分支
 * 返回的 `date_str`/`week` 为空 → 出现「未知日期 + 第 7 周」的自相矛盾 UI。
 * 现在只接受后端 meta，绝不与本机课表周次混用（归一化见 `normalizeClassroomMeta`）。
 */
const currentMeta = ref(normalizeClassroomMeta({}))
const hasSuccessfulQuery = ref(false)
const verifiedAt = ref(null)
const expired = ref(false)
const filtersChanged = ref(false)
const revokeAvailability = () => {
  verifiedAt.value = null
  if (isVerifiedFree(currentMeta.value)) {
    currentMeta.value = { ...currentMeta.value, availability: 'unknown' }
    expired.value = true
  }
}
useClassroomDeadline(() => verifiedAt.value, (reason) => {
  if (reason === 'offline') offline.value = true
  revokeAvailability()
})
const trackAvailability = (timestamp, demo) => {
  expired.value = false
  if (offline.value) revokeAvailability()
  else verifiedAt.value = !demo && isVerifiedFree(currentMeta.value) ? timestamp ?? 0 : null
}
/** 本次结果是否为「服务端确实按时间筛选」的空闲结果（#1063 五态）。 */
const isPeriodVerified = computed(() => isVerifiedFree(currentMeta.value))
/** 结果可信度提示 key（资源目录 / 状态未知 / 其它）。 */
const availabilityNoticeKey = computed(() => expired.value || offline.value
  ? 'classroom.availability.previous'
  : classroomNoticeKey(currentMeta.value))
/** 是否需要展示可信度提示。 */
const showAvailabilityNotice = computed(() =>
  shouldShowAvailabilityNotice(currentMeta.value, hasSuccessfulQuery.value)
)
/** 教室卡片徽标 key（只有 period_free 才是「空闲」）。 */
const roomBadgeKey = computed(() => classroomBadgeKey(currentMeta.value))
/** 后端返回的真实可选周次（教师链路）；为空时回退本地范围。 */
const remoteWeekOptions = ref([])
/** 后端返回的全量资源目录条数（教师链路）。 */
const resourceTotal = ref(null)
/**
 * 教学楼筛选值的语义（由 `/v2/classroom/buildings` 的 `meta.source` 决定）：
 * - `teacher_resource_domain`：教师链路，后端按 `jxldm` id 过滤 → 提交 `b.code`
 * - 其它（学生链路）：后端按 `jxlmc` 名称本地过滤 → 提交 `b.name`
 *
 * #1063：师生候选列表与结果来源必须同域，因此筛选值的语义也必须按角色切换。
 */
const buildingsFromTeacherDomain = ref(false)
// 首次请求前就要隔离师生，收到结果时再用服务端声明校验。
const authStore = useAuthStore()
const classroomRole = computed(() => authStore.isTeacher ? 'teacher' : 'student')

/** 当前角色下该楼栋应提交给后端的值。 */
const buildingQueryValue = (building) =>
  resolveBuildingQueryValue(building, buildingsFromTeacherDomain.value)

// 显示的教室列表（带分页限制，避免大量 DOM 卡顿）
const displayedClassrooms = computed(() => classrooms.value.slice(0, displayLimit.value))
const hasMoreClassrooms = computed(() => classrooms.value.length > displayLimit.value)
const showMoreClassrooms = () => { displayLimit.value += 50 }
const queryDateLabel = computed(() => String(currentMeta.value?.date_str || '').trim())
const queryCalendarLabel = computed(() =>
  formatClassroomCalendarLabel(currentMeta.value, (n) => tr('classroom.week.nth', { n }))
)
/** 实际查询时间（避免用户把旧快照当成刚查的结果）。 */
const queryTimeLabel = computed(() => {
  const raw = String(currentMeta.value?.query_time || syncTime.value || '').trim()
  return raw ? formatRelativeTime(raw) : ''
})
/** 结果条数文案：只有 period_free 才允许说「空闲」。 */
const resultCountLabel = computed(() =>
  filtersChanged.value ? t('classroom.filter.changed') : tr(classroomCountKey(currentMeta.value), {
    n: classroomResultCount(currentMeta.value, classrooms.value.length)
  })
)
/** 结果被截断时展示「已加载 X / 共 Y」。 */
const resultTruncated = computed(() =>
  isClassroomResultTruncated(currentMeta.value, classrooms.value.length)
)
/** 空态模式：`verified-empty` / `unverified-empty` / `none`（错误与真正的空必须区分）。 */
const emptyMode = computed(() =>
  classroomEmptyMode({
    meta: currentMeta.value,
    roomCount: classrooms.value.length,
    loading: loading.value,
    hasError: !!errorMsg.value || !hasSuccessfulQuery.value
  })
)

// 生命周期与并发保护：
// 1) 组件卸载后不再写入响应数据，避免返回首页后被旧请求回写导致白屏
// 2) 仅允许“最后一次查询”生效，旧请求结果直接丢弃
let disposed = false
let retryTimer = null
let autoRefreshTimer = null
let lastAutoQueryAt = 0
let lastAutoQueryFingerprint = ''

const clearRetryTimer = () => {
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
}

const clearAutoRefreshTimer = () => {
  if (autoRefreshTimer) {
    clearTimeout(autoRefreshTimer)
    autoRefreshTimer = null
  }
}

const safeArray = (value) => (Array.isArray(value) ? value : [])

const selectCurrentWeek = () => {
  // 「本周」= 不指定周次，由后端按可靠学期历解析（本机不参与推算）
  filters.value.week = ''
}

const resolveStudentId = () => String(props.studentId || '').trim()
const requests = createAcademicRequests(resolveStudentId)
const readClassroomSnapshot = (sid = resolveStudentId()) => readClassroomSnapshotFor(sid, classroomRole.value)

// 只在成功读取结果时写入，不能因为切到后台、恢复或卸载就把旧数据刷新为“刚刚”。
const writeClassroomSnapshot = (queryFilters, timestamp) => {
  const sid = resolveStudentId()
  const key = buildClassroomSnapshotKey(sid)
  if (!sid || !key || !hasSuccessfulQuery.value) return false
  try {
    localStorage.setItem(key, JSON.stringify({
      schema_version: CLASSROOM_SNAPSHOT_SCHEMA,
      student_id: sid,
      // 角色一并落盘：师生走完全不同的空教室数据源，恢复时据此丢弃跨角色快照
      role: String(classroomRole.value || '').trim(),
      filters: queryFilters,
      current_meta: { ...currentMeta.value },
      classrooms: safeArray(classrooms.value),
      sync_time: String(syncTime.value || '').trim(),
      offline: !!offline.value,
      updated_at: new Date(timestamp).toISOString()
    }))
    return true
  } catch {
    return false
  }
}

const applyClassroomSnapshot = (snapshot, options = {}) => {
  if (!snapshot) return false
  filters.value = {
    week: String(snapshot.filters?.week || '').trim(),
    weekday: String(snapshot.filters?.weekday || '').trim(),
    periods: safeArray(snapshot.filters?.periods).map((item) => Number(item)).filter((item) => Number.isFinite(item)),
    building: String(snapshot.filters?.building || '').trim(),
    minSeats: String(snapshot.filters?.minSeats || '').trim(),
    maxSeats: String(snapshot.filters?.maxSeats || '').trim()
  }
  currentMeta.value = snapshot.current_meta
  classrooms.value = safeArray(snapshot.classrooms)
  syncTime.value = String(snapshot.sync_time || snapshot.updated_at || '').trim()
  offline.value = snapshot.offline || options?.markOffline !== false
  hasSuccessfulQuery.value = true
  trackAvailability(snapshot.timestamp, isTestAccountStudentId(snapshot.student_id))
  rememberFilters()
  if (options?.preserveMessage !== true) {
    errorMsg.value = ''
  }
  return true
}

const restoreClassroomSnapshot = (options = {}) => {
  const snapshot = readClassroomSnapshot()
  if (!snapshot) return false
  return applyClassroomSnapshot(snapshot, options)
}

// 筛选条件
const emptyFilters = () => ({
  week: '',
  weekday: '',
  periods: [], // 选中的节次
  building: '',
  minSeats: '',
  maxSeats: ''
})

const filters = ref(emptyFilters())
const homeSlot = ref(null)
const slotTime = computed(() => {
  const periods = homeSlot.value?.periods
  if (!periods?.length) return ''
  return timeSchedule[periods[0] - 1].start + ' – ' + timeSchedule[periods[periods.length - 1] - 1].end
})

// 选项数据
// 周次选项：优先使用后端返回的真实周次字典（教师链路），避免用户选中越界周次
// 被服务端静默忽略（实测非法 zcStr 会返回全量资源目录）。
const weekOptions = computed(() => resolveWeekOptions(remoteWeekOptions.value))
// 星期标签经 t() 取词（key 形如 classroom.weekday.1~7），保证语言切换即时生效
const weekdayOptions = [1, 2, 3, 4, 5, 6, 7].map((value) => ({
  value,
  label: t(`classroom.weekday.${value}`)
}))
const periodOptions = timeSchedule.map(({ p, start, end }) => ({ value: p, label: start + '-' + end }))
const periodGroups = [
  { key: 'morning', label: t('classroom.time.morning'), periods: periodOptions.slice(0, 4) },
  { key: 'afternoon', label: t('classroom.time.afternoon'), periods: periodOptions.slice(4, 8) },
  { key: 'evening', label: t('classroom.time.evening'), periods: periodOptions.slice(8, 11) }
]

// 获取教学楼列表
const fetchBuildings = async () => {
  const request = requests.begin('building')
  if (!request.current()) return
  const { signal } = request
  try {
    const sid = resolveStudentId()
    if (!sid) return
    const key = `classroom:${sid}:${classroomRole.value}:${formatLocalDateKey(new Date())}:buildings`
    const { data } = await fetchWithCache(key, async () => {
      const res = await axios.get(`${API_BASE}/v2/classroom/buildings`, { signal })

      return res.data
    }, LONG_TTL, { signal })
    if (!request.current()) return

    const teacherSource = data?.meta?.source === 'teacher_resource_domain'
    if (data?.success && teacherSource === (classroomRole.value === 'teacher')) {
      buildings.value = safeArray(data.data)
      // 教师链路：后端返回真实可选周次与全量资源目录条数（#1062/#1063）
      buildingsFromTeacherDomain.value = String(data?.meta?.source || '') === 'teacher_resource_domain'
      remoteWeekOptions.value = normalizeRemoteWeeks(data?.meta?.weeks)
      const total = Number(data?.meta?.resource_total)
      resourceTotal.value = Number.isFinite(total) && total > 0 ? total : null

    } else {

      buildings.value = []
      remoteWeekOptions.value = []
      resourceTotal.value = null
      buildingsFromTeacherDomain.value = false
      // #1063：教师链路不回退静态列表；把后端错误如实告知用户，避免展示「有权限不明」的楼栋。
      if (data?.error && !errorMsg.value) {
        errorMsg.value = String(data.error)
      }
    }
  } catch (e) {
    if (String(e?.name || '').trim() === 'CanceledError' || String(e?.message || '').includes('canceled')) {
      return
    }
    if (request.current()) buildings.value = []
  }
}

// 节次时间表：**学校真实值**（`GET /admin/pkgl/pkglqxzkb/getJcinfo` 实测，2026-2027-1）。
// 旧值（第1节 08:00-08:45 / 第9节 19:00-19:45 等）与学校实际不符，属展示错误，已纠正。
const CLASS_SCHEDULE = periodClocks

/** 第 1..4 / 5..8 / 9..11 节分别对应上午 / 下午 / 晚上。 */
const daypartRange = (period) => {
  if (period <= 4) return [1, 4]
  if (period <= 8) return [5, 8]
  return [9, 11]
}

const buildPeriodRange = (start, end) => {
  const items = []
  for (let i = start; i <= end; i += 1) items.push(i)
  return items
}

const buildQueryPayload = (studentId = resolveStudentId()) =>
  buildClassroomQueryPayload({ filters: filters.value, studentId })

const buildCurrentQueryFingerprint = (studentId = resolveStudentId()) => {
  const sid = String(studentId || '').trim()
  if (!sid) return ''
  return buildClassroomCacheKey(sid, buildQueryPayload(sid), classroomRole.value, homeSlot.value?.date)
}

// 编辑中的筛选条件不能被较早的响应或延时重试覆盖。只有发起查询与自动回填会更新基准。
let queryFingerprint = ''
const rememberFilters = () => {
  filtersChanged.value = false
  queryFingerprint = buildCurrentQueryFingerprint()
}
const editSlot = () => {
  homeSlot.value = null
  if (!loading.value && hasSuccessfulQuery.value) rememberFilters()
}
watch(() => buildCurrentQueryFingerprint(), (next) => {
  if (!queryFingerprint || next === queryFingerprint) return
  queryFingerprint = ''
  clearRetryTimer()
  clearAutoRefreshTimer()
  requests.cancel('query')
  loading.value = false
  filtersChanged.value = true
  errorMsg.value = ''
  offline.value = false
  verifiedAt.value = null
  hasSuccessfulQuery.value = false
  classrooms.value = []
  currentMeta.value = normalizeClassroomMeta({})
})

const scheduleDeferredAutoRefresh = (reason = 'deferred', delayMs = CLASSROOM_DEFERRED_REFRESH_MS) => {
  clearAutoRefreshTimer()
  if (disposed || document.hidden) return
  const safeDelay = Math.max(400, Number(delayMs) || CLASSROOM_DEFERRED_REFRESH_MS)
  autoRefreshTimer = setTimeout(() => {
    autoRefreshTimer = null
    void triggerAutoQuery(`${reason}:delayed`, {
      preserveResults: true,
      minIntervalMs: CLASSROOM_AUTO_QUERY_COOLDOWN_MS
    })
  }, safeDelay)
}

const triggerAutoQuery = async (reason = 'auto', options = {}) => {
  if (disposed || document.hidden || filtersChanged.value) return false
  if (loading.value && !options.force) {
    console.log(`[Classroom] skip auto query while loading: ${reason}`)
    return false
  }

  const sid = resolveStudentId()
  if (!sid) {
    await queryClassrooms(0, {
      preserveResults: options?.preserveResults !== false,
      reason,
      isAuto: true
    })
    return true
  }

  const fingerprint = buildCurrentQueryFingerprint(sid)
  const minIntervalMs = Number(options?.minIntervalMs) > 0
    ? Number(options.minIntervalMs)
    : CLASSROOM_AUTO_QUERY_COOLDOWN_MS
  const snapshot = !homeSlot.value && hasSuccessfulQuery.value ? readClassroomSnapshot(sid) : null
  const remaining = snapshot && !offline.value && !expired.value && !snapshot.offline
    ? remainingClassroomTime(snapshot.timestamp, Date.now()) : 0
  if (!options.force && remaining > 0) {
    scheduleDeferredAutoRefresh(reason, Math.max(CLASSROOM_DEFERRED_REFRESH_MS, remaining))
    return false
  }

  if (
    !options.force &&
    fingerprint &&
    lastAutoQueryFingerprint === fingerprint &&
    Date.now() - lastAutoQueryAt < minIntervalMs
  ) {
    console.log(`[Classroom] skip auto query cooldown: ${reason}`)
    return false
  }

  clearAutoRefreshTimer()
  lastAutoQueryFingerprint = fingerprint
  lastAutoQueryAt = Date.now()
  await queryClassrooms(0, {
    preserveResults: options?.preserveResults !== false,
    reason,
    isAuto: true
  })
  return true
}

const handleManualQuery = () => {
  clearAutoRefreshTimer()
  lastAutoQueryAt = 0
  lastAutoQueryFingerprint = ''
  return queryClassrooms(0, {
    preserveResults: true,
    reason: 'manual',
    isAuto: false
  })
}

// 根据当前时间推荐「同时间段剩余节次」（依据学校真实节次时间表）
// 上午 -> 上午剩余；上午结束后切到下午；下午 -> 下午剩余；下午结束后切到晚上。
const getCurrentClassPeriods = () => {
  const now = new Date()
  const currentMinutes = now.getHours() * 60 + now.getMinutes()

  for (let i = 0; i < CLASS_SCHEDULE.length; i += 1) {
    const [, , eh, em] = CLASS_SCHEDULE[i]
    const period = i + 1
    const endMinutes = eh * 60 + em

    // “当前时间 <= 本节结束时间”即归入该节
    if (currentMinutes <= endMinutes) {
      const [start, end] = daypartRange(period)
      return buildPeriodRange(period, end)
    }
  }

  // 当天末尾默认查询晚上节次
  return [9, 10, 11]
}

/**
 * 本地初值（**只用于筛选控件的默认值**，绝不用于展示日期/周次）。
 *
 * #1062：日期与周次一律来自后端 meta；本地不推算、不写入展示字段。
 */
const initLocalMeta = () => {
  const now = new Date()
  // 本地星期名经 t() 取词（key 形如 classroom.weekday.1~7，7 对应周日）
  const dayIndex = now.getDay()
  const weekdayKeyValue = dayIndex === 0 ? 7 : dayIndex

  // 默认选中今天（仅作为筛选控件初值）
  if (!filters.value.weekday) {
    filters.value.weekday = weekdayKeyValue
  }

  // 根据当前时间自动选择节次
  if (filters.value.periods.length === 0) {
    filters.value.periods = getCurrentClassPeriods()
  }
}

// 自动重试期间保持 loading（错误文案以 classroom.error.warmupRetry key 标记）
const WARMUP_RETRY_KEY = 'classroom.error.warmupRetry'

// 查询空教室。保留上一屏结果，避免 iOS 返回/恢复时出现白屏或黑屏。
const queryClassrooms = async (retryCount = 0, options = {}) => {
  if (disposed) return
  const sid = resolveStudentId()
  const preserveResults = options?.preserveResults !== false
  const reason = String(options?.reason || 'manual').trim() || 'manual'
  const isAuto = options?.isAuto === true

  if (isAuto && loading.value && retryCount === 0) {
    console.log(`[Classroom] ignore overlapped auto query: ${reason}`)
    return
  }

  if (!sid) {
    errorMsg.value = hasSuccessfulQuery.value
      ? t('classroom.error.loginRequiredCached')
      : t('classroom.error.loginRequired')
    loading.value = false
    return
  }
  clearRetryTimer()
  const request = requests.begin('query')
  if (!request.current()) return
  const { signal } = request
  loading.value = true
  rememberFilters()
  revokeAvailability()
  if (retryCount === 0) errorMsg.value = ''
  if (!preserveResults) {
    classrooms.value = []
  }

  try {
    const queryFilters = { ...filters.value, periods: [...filters.value.periods] }
    const payload = buildQueryPayload(sid)
    const preset = homeSlot.value

    const queryDay = formatLocalDateKey(new Date())
    const cacheKey = buildClassroomCacheKey(sid, payload, classroomRole.value, preset?.date ?? queryDay)
    const { data, timestamp, stale, demo } = await fetchWithCache(cacheKey, async () => {

      const res = await axios.post(`${API_BASE}/v2/classroom/query`, payload, { signal })

      return res.data
    }, SHORT_TTL, { signal, forceRemote: !isAuto || retryCount > 0 })

    if (!request.current() || queryFingerprint !== buildCurrentQueryFingerprint()) return
    if (formatLocalDateKey(new Date()) !== queryDay) {
      errorMsg.value = t('classroom.slot.changed')
      return
    }
    const resultRole = data?.meta ? classroomRoleFromMeta(data.meta) : ''
    if (resultRole && resultRole !== classroomRole.value) {
      errorMsg.value = t('classroom.error.queryFailed')
      return
    }
    if (data?.success && Array.isArray(data.data)) {
      if (preset && (!classroomSlotFrom(preset) || !matchesClassroomSlot(preset, data.meta))) {
        classrooms.value = []
        currentMeta.value = normalizeClassroomMeta({})
        hasSuccessfulQuery.value = false
        errorMsg.value = t('classroom.slot.changed')
        return
      }
      classrooms.value = data.data.filter(room => room && typeof room === 'object' && !Array.isArray(room))
      displayLimit.value = 50 // 重置分页
      offline.value = !!data.offline || !!stale || (!demo && navigator.onLine === false)
      syncTime.value = data.sync_time || (timestamp ? new Date(timestamp).toISOString() : '')
      hasSuccessfulQuery.value = true
      // 更新元数据：日期/周次**只**来自后端（#1062）
      if (data.meta) {
        currentMeta.value = normalizeClassroomMeta(data.meta, { rooms: data.data, offline: offline.value, payload })
        // 同步筛选器：星期/节次仅在用户未显式选择时回填。
        // 周次**不回填**：留空即代表「本周」，由后端每次按可靠学期历重新解析，
        // 避免把某次查询的周次固化到筛选器里（#1062：日期/周次来源唯一且一致）。
        if (!filters.value.weekday && currentMeta.value.weekday) filters.value.weekday = currentMeta.value.weekday
        if (filters.value.periods.length === 0 && data.meta.periods) {
          filters.value.periods = safeArray(data.meta.periods)
        }
      } else {
        // 后端未给 meta：不猜测日期/周次，明确置空（避免显示旧快照的日期）
        currentMeta.value = normalizeClassroomMeta({})
      }
      trackAvailability(timestamp, demo)
      rememberFilters()
      // 临时课间查询不能改写用户上次主动选的楼栋和筛选条件。
      if (!preset) writeClassroomSnapshot(queryFilters, timestamp)
    } else {
      if (data?.need_login) {
        offline.value = true
        errorMsg.value = hasSuccessfulQuery.value
          ? t('classroom.error.sessionExpiredCached')
          : t('classroom.error.sessionExpired')
        return
      }
      // 失败：清掉上一次的「空闲」语义，避免旧结果的徽标在新错误下继续显示为可用
      if (!preserveResults || !hasSuccessfulQuery.value) {
        classrooms.value = []
      }
      currentMeta.value = normalizeClassroomMeta({})
      errorMsg.value = data?.error || t('classroom.error.queryFailed')
    }
  } catch (e) {
    if (!request.current()) return
    if (String(e?.name || '').trim() === 'CanceledError' || String(e?.message || '').includes('canceled')) {
      return
    }

    // 自动重试逻辑
    if ([502, 504].includes(e?.response?.status) || String(e?.message || '').includes('Network Error')) {
      if (retryCount < maxRetry.value) {
        // 使用本地数据填充部分 UI，避免完全空白
        if (retryCount === 0 && !currentMeta.value.date_str) initLocalMeta()

        errorMsg.value = tr(WARMUP_RETRY_KEY, {
          cur: retryCount + 1,
          max: maxRetry.value
        })
        retryTimer = setTimeout(() => {
          retryTimer = null
          if (!request.current() || document.hidden) {
            if (request.current()) loading.value = false
            return
          }
          queryClassrooms(retryCount + 1, {
            preserveResults: true,
            reason: `${reason}:retry`,
            isAuto
          })
        }, retryDelayMs.value)
        return
      } else {
        errorMsg.value = hasSuccessfulQuery.value
          ? t('classroom.error.serverTimeoutCached')
          : t('classroom.error.serverTimeout')
      }
    } else {
      errorMsg.value = hasSuccessfulQuery.value
        ? t('classroom.error.connectionFailedCached')
        : t('classroom.error.connectionFailed')
    }
  } finally {
    if (request.current() && retryTimer === null) loading.value = false
  }
}

// 切换节次选择
const togglePeriod = (p) => {
  const index = filters.value.periods.indexOf(p)
  if (index > -1) {
    filters.value.periods.splice(index, 1)
  } else {
    filters.value.periods.push(p)
    filters.value.periods.sort((a, b) => a - b)
  }
}

// 快速选择时间段
const selectTimeRange = (type) => {
  if (type === 'morning') filters.value.periods = [1, 2, 3, 4]
  else if (type === 'afternoon') filters.value.periods = [5, 6, 7, 8]
  else if (type === 'evening') filters.value.periods = [9, 10, 11]
  else if (type === 'clear') filters.value.periods = []
}

const handleClassroomVisibilityChange = () => {
  if (document.hidden) {
    clearAutoRefreshTimer()
    return
  }
  if (filtersChanged.value) return
  if (!homeSlot.value && !hasSuccessfulQuery.value) restoreClassroomSnapshot({ markOffline: false })
  void triggerAutoQuery('visibility-resume', { preserveResults: true })
}

const cancelQueries = () => {
  clearRetryTimer()
  clearAutoRefreshTimer()
  requests.clear()
  verifiedAt.value = null
  queryFingerprint = ''
  loading.value = false
}

const loadClassroom = (initial = null) => {
  homeSlot.value = classroomRole.value === 'student' ? classroomSlotFrom(initial) : null
  if (homeSlot.value) filters.value = filtersForSlot(homeSlot.value)
  else initLocalMeta()
  rememberFilters()
  if (initial && !homeSlot.value) {
    filtersChanged.value = true
    errorMsg.value = t('classroom.slot.changed')
    void fetchBuildings()
    return
  }
  const restored = !homeSlot.value && restoreClassroomSnapshot({ markOffline: false })
  void fetchBuildings()
  void triggerAutoQuery('open', { preserveResults: true, force: !restored })
}

watch([resolveStudentId, classroomRole], () => {
  cancelQueries()
  buildings.value = []
  remoteWeekOptions.value = []
  resourceTotal.value = null
  buildingsFromTeacherDomain.value = false
  currentMeta.value = normalizeClassroomMeta({})
  classrooms.value = []
  filters.value = emptyFilters()
  syncTime.value = ''
  offline.value = false
  hasSuccessfulQuery.value = false
  filtersChanged.value = false
  expired.value = false
  homeSlot.value = null
  lastAutoQueryFingerprint = ''
  errorMsg.value = ''
  if (resolveStudentId()) loadClassroom()
})

onMounted(() => {
  document.addEventListener('visibilitychange', handleClassroomVisibilityChange)
  loadClassroom(props.initialSlot)
})

onBeforeUnmount(() => {
  disposed = true
  requests.dispose()
  document.removeEventListener('visibilitychange', handleClassroomVisibilityChange)
  cancelQueries()
})
</script>

<template>
  <div class="classroom-page min-h-screen bg-surface text-on-surface flex flex-col mx-auto max-w-[448px] relative">
    <!-- Header -->
    <TPageHeader icon="school" :title="t('classroom.title')" @back="$emit('back')" />

    <!-- Offline Banner -->
    <div v-if="offline" class="mx-4 mt-2 px-3 py-2 rounded-xl bg-error-container/60 text-on-error-container text-xs font-medium">
      {{ t('classroom.offline.updatedPrefix') }}{{ formatRelativeTime(syncTime) }}
    </div>

    <!-- Main Content -->
    <main class="flex-1 flex flex-col gap-5 pb-24">
      <!-- Filter Section -->
      <div v-if="homeSlot" class="classroom-slot mx-4 flex items-center gap-2 text-sm">
        <div class="min-w-0 flex-1">
          <span class="block text-xs text-on-surface-variant">
            {{ homeSlot.week ? tr('classroom.slot.request', { date: homeSlot.date }) : t('classroom.slot.caption') }}
          </span>
          <strong>{{ slotTime }}</strong>
        </div>
        <button type="button" class="text-sm text-primary min-h-11 px-2" @click="editSlot">
          {{ t('classroom.slot.change') }}
        </button>
        <button type="button" class="text-primary size-11 shrink-0" :disabled="loading"
          :aria-label="t('common.refresh')" @click="handleManualQuery">
          <span class="material-symbols-outlined text-[20px]" aria-hidden="true">refresh</span>
        </button>
      </div>
      <section v-else class="px-4 flex flex-col gap-3">
        <!-- Quick Time Selection -->
        <div class="grid grid-cols-3 gap-2">
          <button
            @click="selectTimeRange('morning')"
            :class="[
              'py-2.5 rounded-lg text-xs font-medium transition-transform active:scale-95 flex items-center justify-center gap-1',
              filters.periods.length > 0 && filters.periods.every(p => p <= 4)
                ? 'bg-primary-container text-on-primary-container border border-transparent shadow-[0_4px_15px_rgba(33,112,228,0.15)]'
                : 'bg-surface-container-lowest text-on-surface-variant border border-outline-variant/30 shadow-[0_4px_15px_rgba(0,0,0,0.03)]'
            ]"
          >
            <span class="material-symbols-outlined text-[16px]">wb_sunny</span>
            {{ t('classroom.time.morning') }}
          </button>
          <button
            @click="selectTimeRange('afternoon')"
            :class="[
              'py-2.5 rounded-lg text-xs font-medium transition-transform active:scale-95 flex items-center justify-center gap-1',
              filters.periods.length > 0 && filters.periods.every(p => p >= 5 && p <= 8)
                ? 'bg-primary-container text-on-primary-container border border-transparent shadow-[0_4px_15px_rgba(33,112,228,0.15)]'
                : 'bg-surface-container-lowest text-on-surface-variant border border-outline-variant/30 shadow-[0_4px_15px_rgba(0,0,0,0.03)]'
            ]"
          >
            <span class="material-symbols-outlined text-[16px]">routine</span>
            {{ t('classroom.time.afternoon') }}
          </button>
          <button
            @click="selectTimeRange('evening')"
            :class="[
              'py-2.5 rounded-lg text-xs font-medium transition-transform active:scale-95 flex items-center justify-center gap-1',
              filters.periods.length > 0 && filters.periods.every(p => p >= 9)
                ? 'bg-primary-container text-on-primary-container border border-transparent shadow-[0_4px_15px_rgba(33,112,228,0.15)]'
                : 'bg-surface-container-lowest text-on-surface-variant border border-outline-variant/30 shadow-[0_4px_15px_rgba(0,0,0,0.03)]'
            ]"
          >
            <span class="material-symbols-outlined text-[16px]">bedtime</span>
            {{ t('classroom.time.evening') }}
          </button>
        </div>

        <!-- Detailed Filters -->
        <div class="academic-panel flex flex-col gap-3 bg-surface-container-lowest p-4 rounded-[24px] shadow-[0_4px_15px_rgba(0,0,0,0.03)] mt-2">
          <!-- Building -->
          <div class="flex items-center">
            <span class="classroom-filter-label text-xs font-medium w-12 shrink-0">{{ t('classroom.filter.building') }}</span>
            <div class="flex overflow-x-auto no-scrollbar gap-2 pb-1">
              <button
                @click="filters.building = ''"
                :class="[
                  'px-3 py-1.5 rounded-full text-xs font-medium shrink-0',
                  !filters.building ? 'bg-primary/10 text-primary border border-primary/20' : 'bg-surface-container-lowest border border-outline-variant/50 text-on-surface-variant'
                ]"
              >{{ t('classroom.filter.all') }}</button>
              <button
                v-for="b in buildings.filter(b => b.code)"
                :key="b.code"
                @click="filters.building = buildingQueryValue(b)"
                :class="[
                  'px-3 py-1.5 rounded-full text-xs font-medium shrink-0',
                  filters.building === buildingQueryValue(b) ? 'bg-primary/10 text-primary border border-primary/20' : 'bg-surface-container-lowest border border-outline-variant/50 text-on-surface-variant'
                ]"
              >{{ displayBuildingName(b.name) }}</button>
            </div>
          </div>

          <!-- Week -->
          <div class="flex items-center">
            <span class="classroom-filter-label text-xs font-medium w-12 shrink-0">{{ t('classroom.filter.week') }}</span>
            <div class="flex overflow-x-auto no-scrollbar gap-2 pb-1">
              <button
                @click="selectCurrentWeek"
                :class="[
                  'px-3 py-1.5 rounded-full text-xs font-medium shrink-0',
                  !filters.week ? 'bg-primary/10 text-primary border border-primary/20' : 'bg-surface-container-lowest border border-outline-variant/50 text-on-surface-variant'
                ]"
              >{{ !filters.week && currentMeta.week ? tr('classroom.week.currentWithRange', { n: currentMeta.week }) : t('classroom.week.current') }}</button>
              <button
                v-for="w in weekOptions"
                :key="w"
                @click="filters.week = w"
                :class="[
                  'px-3 py-1.5 rounded-full text-xs font-medium shrink-0',
                  Number(filters.week) === w ? 'bg-primary/10 text-primary border border-primary/20' : 'bg-surface-container-lowest border border-outline-variant/50 text-on-surface-variant'
                ]"
              >{{ tr('classroom.week.nth', { n: w }) }}</button>
            </div>
          </div>

          <!-- Day -->
          <div class="flex items-center">
            <span class="classroom-filter-label text-xs font-medium w-12 shrink-0">{{ t('classroom.filter.weekday') }}</span>
            <div class="flex overflow-x-auto no-scrollbar gap-2 pb-1">
              <button
                v-for="w in weekdayOptions"
                :key="w.value"
                @click="filters.weekday = w.value"
                :class="[
                  'px-3 py-1.5 rounded-full text-xs font-medium shrink-0',
                  Number(filters.weekday) === w.value ? 'bg-primary/10 text-primary border border-primary/20' : 'bg-surface-container-lowest border border-outline-variant/50 text-on-surface-variant'
                ]"
              >{{ w.label }}</button>
            </div>
          </div>

          <!-- Periods (multi-select) -->
          <div class="flex items-start">
            <span class="classroom-filter-label text-xs font-medium w-12 shrink-0 pt-2">{{ t('classroom.filter.period') }}</span>
            <div class="classroom-period-groups">
              <div
                v-for="group in periodGroups"
                :key="group.key"
                class="classroom-period-row"
              >
                <span class="classroom-period-row-label">{{ group.label }}</span>
                <div class="classroom-period-row-buttons">
                  <button
                    v-for="p in group.periods"
                    :key="p.value"
                    @click="togglePeriod(p.value)"
                    :aria-label="tr('classroom.period.aria', { n: p.value })"
                    :title="tr('classroom.period.title', { n: p.value })"
                    :class="[
                      'classroom-period-button px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1',
                      filters.periods.includes(p.value)
                        ? 'bg-primary/10 text-primary border border-primary/20'
                        : 'bg-surface-container-lowest border border-outline-variant/50 text-on-surface-variant'
                    ]"
                  >
                    <span v-if="filters.periods.includes(p.value)" class="material-symbols-outlined text-[14px]">check</span>
                    {{ p.value }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Footer: count + reset + query -->
          <div class="mt-2 flex justify-between items-center pt-3 border-t border-surface-variant">
            <span class="text-on-surface-variant text-sm" data-testid="classroom-count-label" aria-live="polite">
              {{ hasSuccessfulQuery || filtersChanged ? resultCountLabel : '' }}
            </span>
            <button class="text-primary text-xs font-medium flex items-center gap-1" @click="selectTimeRange('clear'); filters.building = ''; filters.week = ''">
              <span class="material-symbols-outlined text-[16px]">filter_alt_off</span>
              {{ t('classroom.filter.reset') }}
            </button>
          </div>

          <!-- Query Button -->
          <button
            class="w-full py-3 rounded-xl bg-primary text-on-primary font-bold text-sm active:scale-95 transition-transform disabled:opacity-60"
            @click="handleManualQuery"
            :disabled="loading"
          >
            {{ loading ? t('classroom.query.loading') : t('classroom.query.idle') }}
          </button>
        </div>
      </section>

      <!-- Error Message -->
      <div v-if="errorMsg" class="mx-4 px-4 py-3 rounded-xl bg-error-container/60 text-on-error-container text-sm text-center" data-testid="classroom-error">
        {{ errorMsg }}
      </div>

      <!-- 结果可信度提示（#1063 五态）：非 period_free 时明确说明结果**不代表时段空闲** -->
      <div
        v-if="!loading && !errorMsg && showAvailabilityNotice"
        class="mx-4 px-4 py-3 rounded-xl bg-surface-container text-on-surface-variant text-xs leading-relaxed"
        data-testid="classroom-availability-notice"
      >
        {{ t(availabilityNoticeKey) }}
      </div>

      <!-- Results List -->
      <section class="px-4 flex flex-col gap-3">
        <div v-if="hasSuccessfulQuery || classrooms.length > 0" class="classroom-result-meta" data-testid="classroom-result-meta" aria-live="polite">
          <span>{{ t('classroom.meta.datePrefix') }}<strong>{{ queryDateLabel || t('classroom.meta.dateUnknown') }}</strong></span>
          <span v-if="queryCalendarLabel">{{ queryCalendarLabel }}</span>
          <span v-if="currentMeta.periods_str">{{ currentMeta.periods_str }}</span>
          <span v-if="queryTimeLabel" class="classroom-result-meta-time">{{ t('classroom.meta.queryTimePrefix') }}{{ queryTimeLabel }}</span>
        </div>

        <!-- 截断提示：results 少于 total 时不得让用户以为这就是全部 -->
        <div
          v-if="hasSuccessfulQuery && resultTruncated"
          class="px-3 py-2 rounded-xl bg-surface-container text-on-surface-variant text-xs"
          data-testid="classroom-truncated"
        >
          {{ tr('classroom.result.truncated', { loaded: currentMeta.loaded ?? classrooms.length, total: currentMeta.total ?? classrooms.length }) }}
        </div>

        <!-- Classroom Cards -->
        <div
          v-for="room in displayedClassrooms"
          :key="room.id || room.code || room.name"
          class="academic-panel bg-surface-container-lowest rounded-[24px] p-5 shadow-[0_4px_15px_rgba(0,0,0,0.03)] border border-outline-variant/10 flex flex-col gap-3 relative overflow-hidden"
        >
          <div class="absolute top-0 right-0 w-24 h-24 bg-gradient-to-bl from-success-teal/10 to-transparent rounded-bl-full pointer-events-none"></div>
          <div class="flex justify-between items-start">
            <div class="flex flex-col">
              <h3 class="text-lg font-bold text-on-surface flex items-center gap-2">
                {{ room.name }}
                <!-- 徽标只在服务端确实按时间筛选后才显示「空闲」 -->
                <span
                  v-if="isPeriodVerified"
                  class="px-2 py-0.5 rounded-md bg-success-teal/10 text-success-teal text-[10px] font-semibold"
                  data-testid="classroom-badge-free"
                >{{ t('classroom.badge.free') }}</span>
                <span
                  v-else
                  class="px-2 py-0.5 rounded-md bg-surface-container text-on-surface-variant text-[10px] font-semibold"
                  data-testid="classroom-badge-unverified"
                >{{ t(roomBadgeKey) }}</span>
              </h3>
              <span class="text-on-surface-variant text-sm mt-1">{{ room.type || room.campus }}</span>
            </div>
            <div class="flex flex-col items-end">
              <span class="text-primary text-xl font-bold">{{ room.seats }}</span>
              <span class="text-on-surface-variant text-[10px] font-semibold">{{ t('classroom.card.seats') }}</span>
            </div>
          </div>
          <div class="flex gap-2 mt-1">
            <span v-if="room.building" class="px-2.5 py-1 rounded bg-surface-container flex items-center gap-1 text-on-surface-variant text-[10px] font-semibold">
              <span class="material-symbols-outlined text-[14px]">apartment</span>
              {{ room.building }}
            </span>
            <span v-if="room.floor" class="px-2.5 py-1 rounded bg-surface-container flex items-center gap-1 text-on-surface-variant text-[10px] font-semibold">
              <span class="material-symbols-outlined text-[14px]">layers</span>
              {{ tr('classroom.card.floor', { n: room.floor }) }}
            </span>
          </div>
        </div>

        <!-- Load More -->
        <div v-if="hasMoreClassrooms" class="py-4 flex justify-center">
          <button
            class="px-6 py-2.5 rounded-full bg-surface-container-lowest border border-outline-variant/30 text-on-surface-variant text-xs font-medium active:scale-95 transition-transform"
            @click="showMoreClassrooms"
          >
            {{ tr('classroom.more.load', { n: classrooms.length - displayLimit }) }}
          </button>
        </div>

        <!-- Loading Spinner -->
        <div v-if="loading && classrooms.length > 0" class="py-6 flex flex-col items-center justify-center gap-2 text-on-surface-variant">
          <span class="material-symbols-outlined animate-spin">autorenew</span>
          <span class="text-xs font-medium">{{ t('classroom.loading.more') }}</span>
        </div>

        <!-- 空态：`verified-empty` 才说「没有找到空教室」；`unverified-empty` 明确区分 -->
        <TEmptyState
          v-if="emptyMode === 'verified-empty'"
          icon="🏢"
          :message="t('classroom.empty')"
        />
        <TEmptyState
          v-else-if="emptyMode === 'unverified-empty'"
          icon="🏢"
          :message="t('classroom.emptyUnverified')"
        />
      </section>
    </main>
  </div>
</template>

<style scoped>
.classroom-slot {
  padding: 8px 10px 8px 16px;
  border-radius: 18px;
  background: var(--ui-surface);
  color: var(--ui-text);
  font-variant-numeric: tabular-nums;
}

.classroom-filter-label {
  color: #334155;
}

.classroom-period-button {
  width: 42px;
  min-width: 42px;
  height: 32px;
  justify-content: center;
}

.classroom-period-groups {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.classroom-period-row {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}

.classroom-period-row-label {
  color: #64748b;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  text-align: right;
}

.classroom-period-row-buttons {
  display: grid;
  grid-template-columns: repeat(4, 42px);
  gap: 8px;
}

.classroom-period-row:last-child .classroom-period-row-buttons {
  grid-template-columns: repeat(3, 42px);
}

.classroom-result-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 0 2px;
  color: #475569;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}

.classroom-result-meta strong {
  color: #0f172a;
  font-weight: 700;
}

.classroom-result-meta-time {
  color: #475569;
  font-weight: 500;
}

.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
