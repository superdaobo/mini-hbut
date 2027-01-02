<script setup>
import { ref, computed, watch } from 'vue'
import axios from 'axios'
import { fetchWithCache, EXTRA_LONG_TTL } from '../utils/api.js'
import { formatRelativeTime } from '../utils/time.js'
import { invokeNative, isTauriRuntime } from '../platform/native'
import { t, useLocale } from '../utils/app_i18n'
import { TEmptyState } from './templates'
import AccountPanel from '../features/account/AccountPanel.vue'
import { useAuthStore } from '../stores/auth'
import { isTestAccountSession, isTestAccountStudentId } from '../utils/test_account.js'

// i18n：响应式 locale（语言切换即时生效），t() 按当前语言取词
const { locale } = useLocale()

/** i18n 插值：把 {{n}} 占位符替换为参数 */
const tParams = (key, params) => {
  const text = t(key)
  return Object.entries(params ?? {}).reduce(
    (acc, [name, value]) => acc.replaceAll(`{{${name}}}`, String(value)),
    text
  )
}

const API_BASE = import.meta.env.VITE_API_BASE || '/api'

const props = defineProps({
  studentId: { type: String, required: true }
})

const emit = defineEmits(['back', 'logout'])

const auth = useAuthStore()
const demo = computed(() => isTestAccountStudentId(props.studentId) || isTestAccountSession())
const owner = computed(() => props.studentId && auth.studentId === props.studentId ? props.studentId : '')
const section = ref('profile')
const sections = [
  { id: 'profile', label: 'account.profile' },
  { id: 'school', label: 'account.schoolProfile' },
  { id: 'developer', label: 'developer.title' }
]
const schoolTabs = ['basic', 'login', 'access']
const loading = ref(true)
let schoolGeneration = 0
let schoolStarted = false
const refreshing = ref(false)
const accessLoading = ref(false)
const error = ref('')
const infoError = ref('')
const accessError = ref('')
// P0-2（#1158）：离线且无缓存时的可读态标记（基本信息 / 登录访问记录各自独立）
const infoNoCache = ref(false)
const accessNoCache = ref(false)
const orientationError = ref('')
const orientationNotice = ref('')
const orientationLoading = ref(false)
const orientationSource = ref('')
const mentor = ref(null)
const counselor = ref(null)
const dorm = ref(null)
const activeTab = ref('basic')
const info = ref(null)
const offline = ref(false)
const accessOffline = ref(false)
const accessSyncTime = ref('')
const syncTime = ref('')

const pageSizeOptions = [10, 20, 50]
const accessPage = ref(1)
const accessPageSize = ref(10)

const emptyLoginAccess = () => ({
  current_login: {},
  current_logins: [],
  app_access_records: [],
  auth_info: {
    phone_verified: false,
    phone: '-',
    email_verified: false,
    email: '-',
    password_hint: '-'
  },
  app_access_pagination: {
    page: 1,
    page_size: 10,
    total: 0,
    total_pages: 1
  }
})

const loginAccess = ref(emptyLoginAccess())

/** 学籍字段标签：数据驱动枚举，label 为 i18n key，渲染时取词 */
const fieldLabels = [
  { key: 'student_id', labelKey: 'studentinfo.field.studentId', icon: 'badge' },
  { key: 'name', labelKey: 'studentinfo.field.name', icon: 'person' },
  { key: 'gender', labelKey: 'studentinfo.field.gender', icon: 'person' },
  { key: 'grade', labelKey: 'studentinfo.field.grade', icon: 'calendar_month' },
  { key: 'college', labelKey: 'studentinfo.field.college', icon: 'school' },
  { key: 'major', labelKey: 'studentinfo.field.major', icon: 'book' },
  { key: 'class_name', labelKey: 'studentinfo.field.class', icon: 'groups' },
  { key: 'id_number', labelKey: 'studentinfo.field.idNumber', icon: 'credit_card' },
  { key: 'ethnicity', labelKey: 'studentinfo.field.ethnicity', icon: 'diversity_3' },
  { key: 'birth_date', labelKey: 'studentinfo.field.birthDate', icon: 'cake' },
  { key: 'phone', labelKey: 'studentinfo.field.phone', icon: 'smartphone' },
  { key: 'email', labelKey: 'studentinfo.field.email', icon: 'mail' }
]

const normalizeString = (value, fallback = '-') => {
  if (value === null || value === undefined) return fallback
  const text = String(value).trim()
  return text || fallback
}

const normalizeAuthResult = (value) => {
  const text = normalizeString(value, 'unknown')
  const lower = text.toLowerCase()
  if (lower.includes('success') || lower.includes('pass') || lower === 'ok' || text.includes('成功')) {
    return t('studentinfo.auth.success')
  }
  if (lower.includes('fail') || lower.includes('deny') || lower.includes('reject') || text.includes('失败')) {
    return t('studentinfo.auth.fail')
  }
  if (lower === 'unknown') return t('studentinfo.auth.unknown')
  return text
}

const normalizeLoginItem = (item) => ({
  client_ip: normalizeString(item.client_ip ?? item.clientIp ?? item.ip),
  ip_location: normalizeString(item.ip_location ?? item.ipLocation ?? item.location, t('common.unknown')),
  login_time: normalizeString(item.login_time ?? item.loginTime ?? item.last_login_time),
  browser: normalizeString(item.browser ?? item.browser_name ?? item.client_browser)
})

const normalizeAccessItem = (item, index) => ({
  id: `${normalizeString(item.app_name ?? item.appName ?? item.title ?? item.name, 'app')}-${index}`,
  app_name: normalizeString(item.app_name ?? item.appName ?? item.title ?? item.name),
  access_time: normalizeString(item.access_time ?? item.accessTime ?? item.time),
  auth_result: normalizeAuthResult(item.auth_result ?? item.authResult ?? item.status),
  browser: normalizeString(item.browser),
  link_url: typeof item.link_url === 'string' ? item.link_url : ''
})

const normalizeAuthInfo = (item) => ({
  phone_verified: item?.phone_verified === true || item?.phone_verified === 'true' || item?.phone_verified === 1 || item?.phone_verified === '1',
  phone: normalizeString(item?.phone, '-'),
  email_verified: item?.email_verified === true || item?.email_verified === 'true' || item?.email_verified === 1 || item?.email_verified === '1',
  email: normalizeString(item?.email, '-'),
  password_hint: normalizeString(item?.password_hint, '-')
})

const normalizePagination = (raw, fallbackTotal, fallbackPage = 1, fallbackPageSize = 10) => {
  const page = Number(raw?.page) || fallbackPage
  const pageSize = Number(raw?.page_size ?? raw?.pageSize) || fallbackPageSize
  const total = Number(raw?.total ?? raw?.totalCount) || fallbackTotal
  const totalPages = Number(raw?.total_pages ?? raw?.totalPages) || Math.max(1, Math.ceil(total / Math.max(pageSize, 1)))

  return {
    page,
    page_size: pageSize,
    total,
    total_pages: totalPages
  }
}

const normalizeLoginAccess = (payload, fallbackPage = 1, fallbackPageSize = 10) => {
  const data = payload && typeof payload === 'object' ? payload : {}

  const listSource = Array.isArray(data.current_logins)
    ? data.current_logins
    : Array.isArray(data.login_records)
      ? data.login_records
      : []

  const currentRaw = data.current_login && typeof data.current_login === 'object' ? data.current_login : null

  const currentLogins = listSource
    .map(normalizeLoginItem)
    .filter((item) => item.client_ip !== '-' || item.login_time !== '-' || item.browser !== '-')

  if (currentLogins.length === 0 && currentRaw) {
    currentLogins.push(normalizeLoginItem(currentRaw))
  }

  const appRecordsRaw = Array.isArray(data.app_access_records) ? data.app_access_records : []
  const appAccessRecords = appRecordsRaw.map((item, index) => normalizeAccessItem(item, index))

  const pagination = normalizePagination(
    data.app_access_pagination,
    appAccessRecords.length,
    fallbackPage,
    fallbackPageSize
  )

  return {
    current_login: currentLogins[0] || normalizeLoginItem({}),
    current_logins: currentLogins,
    app_access_records: appAccessRecords,
    auth_info: normalizeAuthInfo(data.auth_info || data.authInfo || {}),
    app_access_pagination: pagination
  }
}

// P0-2（#1158）：设备是否离线（无 navigator 的环境视为在线）。
const isDeviceOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

const fetchStudentInfo = async (force = false) => {
  const generation = schoolGeneration
  const studentId = owner.value
  infoNoCache.value = false
  try {
    const result = await fetchWithCache(
      `studentinfo:${studentId}`,
      async () => {
        const res = await axios.post(`${API_BASE}/v2/student_info`, {
          student_id: studentId
        })
        return res.data
      },
      EXTRA_LONG_TTL,
      { cacheOfflinePayload: true, forceRemote: force }
    )
    if (generation !== schoolGeneration) return null
    const data = result?.data
    // P0-1 标准离线空态（离线且无缓存）：渲染可读态，不显示原始错误。
    if (data?.noCache) {
      infoNoCache.value = true
      infoError.value = ''
      return { ...data, _noCache: true }
    }
    if (data?.success) {
      info.value = data.data || {}
      infoError.value = ''
      // 标记数据来源，供 offline 横幅判定区分"缓存回源"与"本次请求失败"
      return { ...data, _fromCache: !!result?.fromCache, _stale: !!result?.stale }
    }

    infoError.value = data?.error || t('studentinfo.error.basic')
    return null
  } catch (e) {
    if (generation !== schoolGeneration) return null
    infoError.value = e.response?.data?.error || t('studentinfo.error.basic')
    return null
  }
}

const fetchLoginAccess = async (page = accessPage.value, pageSize = accessPageSize.value, options = {}) => {
  const generation = schoolGeneration
  const normalizedPage = Math.max(1, Number(page) || 1)
  const normalizedPageSize = pageSizeOptions.includes(Number(pageSize)) ? Number(pageSize) : 10
  const showLoading = options.showLoading !== false

  accessNoCache.value = false
  if (showLoading) {
    accessLoading.value = true
  }

  try {
    const res = await axios.post(`${API_BASE}/v2/student_login_access`, {
      student_id: props.studentId,
      page: normalizedPage,
      page_size: normalizedPageSize
    })
    if (generation !== schoolGeneration) return null
    const data = res.data

    if (data?.success) {
      loginAccess.value = normalizeLoginAccess(data.data, normalizedPage, normalizedPageSize)
      accessError.value = ''

      const serverPage = Number(loginAccess.value.app_access_pagination?.page) || normalizedPage
      const serverPageSize = Number(loginAccess.value.app_access_pagination?.page_size) || normalizedPageSize
      accessPage.value = Math.max(1, serverPage)
      accessPageSize.value = pageSizeOptions.includes(serverPageSize) ? serverPageSize : 10
      return data
    }

    accessError.value = data?.error || t('studentinfo.error.access')
    return null
  } catch (e) {
    if (generation !== schoolGeneration) return null
    // P0-2（#1158）：离线时 fetchLoginAccess 失败 → 可读离线态（该模块无 JS 缓存，走裸 axios）。
    if (isDeviceOffline()) {
      accessNoCache.value = true
      accessError.value = ''
      return null
    }
    accessError.value =
      e?.response?.data?.error ||
      (typeof e === 'string' ? e : e?.message) ||
      t('studentinfo.error.access')
    return null
  } finally {
    if (generation === schoolGeneration && showLoading) {
      accessLoading.value = false
    }
  }
}

/** 班导师 / 辅导员 / 宿舍：智慧迎新只读块（#485，非阻断） */
const fetchOrientationBlocks = async () => {
  const generation = schoolGeneration
  orientationLoading.value = true
  orientationError.value = ''
  orientationNotice.value = ''
  try {
    if (!isTauriRuntime()) {
      // Web/HTTP 桥可选：不阻断个人信息
      orientationNotice.value = t('studentinfo.orientation.webHint')
      return null
    }
    const res = await invokeNative('smart_orientation_profile_blocks', {})
    if (generation !== schoolGeneration) return null
    mentor.value = res?.mentor || null
    counselor.value = res?.counselor || null
    dorm.value = res?.dorm || null
    orientationSource.value = String(res?.source || '')
    orientationNotice.value = String(res?.notice || '').trim()
    if (res?.error) {
      orientationError.value = String(res.error)
    }
    return res
  } catch (e) {
    if (generation !== schoolGeneration) return null
    mentor.value = null
    counselor.value = null
    dorm.value = null
    orientationError.value = String(e?.message || e || t('studentinfo.error.orientation'))
    return null
  } finally {
    if (generation === schoolGeneration) orientationLoading.value = false
  }
}

/** 班导师 / 辅导员 KV 行：label 为 i18n key，渲染时取词 */
const personKvRows = (person) => {
  if (!person) return []
  return [
    { labelKey: 'studentinfo.person.name', icon: 'person', value: person.name },
    { labelKey: 'studentinfo.person.staffId', icon: 'badge', value: person.staffId || person.staff_id },
    { labelKey: 'studentinfo.person.college', icon: 'school', value: person.college },
    { labelKey: 'studentinfo.person.phone', icon: 'call', value: person.phone },
    { labelKey: 'studentinfo.person.email', icon: 'mail', value: person.email },
    { labelKey: 'studentinfo.person.office', icon: 'meeting_room', value: person.office },
    { labelKey: 'studentinfo.person.remark', icon: 'notes', value: person.remark }
  ].filter((x) => x.value && String(x.value).trim() && String(x.value).trim() !== '-')
}

const dormKvRows = computed(() => {
  const d = dorm.value || {}
  return [
    { labelKey: 'studentinfo.dorm.campus', icon: 'map', value: d.campus },
    { labelKey: 'studentinfo.dorm.building', icon: 'apartment', value: d.building },
    { labelKey: 'studentinfo.dorm.room', icon: 'door_front', value: d.room },
    { labelKey: 'studentinfo.dorm.bed', icon: 'bed', value: d.bed },
    { labelKey: 'studentinfo.dorm.status', icon: 'verified_user', value: d.status },
    { labelKey: 'studentinfo.dorm.remark', icon: 'notes', value: d.remark }
  ].filter((x) => x.value && String(x.value).trim() && String(x.value).trim() !== '-')
})

const hasOrientationBlocks = computed(
  () =>
    !!mentor.value ||
    !!counselor.value ||
    !!dorm.value ||
    dormKvRows.value.length > 0
)

const refreshData = async (options = {}) => {
  if (!owner.value) return
  const generation = schoolGeneration
  const force = !!options.force
  if (force) {
    refreshing.value = true
  } else {
    loading.value = true
  }
  error.value = ''

  void fetchOrientationBlocks()
  const [basicRes, accessRes] = await Promise.all([
    fetchStudentInfo(force),
    fetchLoginAccess(1, accessPageSize.value, { showLoading: false })
  ])
  if (generation !== schoolGeneration) return

  // 离线判定：仅当数据非缓存回源（本次请求确实失败且无可用缓存）时展示离线横幅，
  // 避免"每次进入都显示离线数据"的误报。
  // 整页离线状态只由学生基本信息（basic）决定；登录访问记录（login_access）由独立的
  // 融合门户会话提供，其失败不应把整页拖入"离线数据"状态（#516）。
  const basicOffline = !!basicRes?.offline && !basicRes?._fromCache && !basicRes?._stale && !basicRes?._noCache
  const accessCached = !!accessRes?.offline
  offline.value = basicOffline
  accessOffline.value = accessCached
  accessSyncTime.value = accessRes?.sync_time || ''

  // sync_time：离线时取离线数据自身的真实更新时间，避免被其他接口的"刚刚"覆盖
  if (offline.value) {
    if (basicOffline && basicRes?.sync_time) {
      syncTime.value = basicRes.sync_time
    } else if (accessCached && accessRes?.sync_time) {
      syncTime.value = accessRes.sync_time
    } else {
      syncTime.value = ''
    }
  } else {
    const timeList = [basicRes?.sync_time, accessRes?.sync_time].filter(Boolean)
    syncTime.value = timeList.length ? timeList.sort().at(-1) : ''
  }

  if (!basicRes && !accessRes && !accessNoCache.value) {
    error.value = t('studentinfo.error.all')
  }

  loading.value = false
  refreshing.value = false
}

const handleManualRefresh = async () => {
  if (refreshing.value) return
  refreshing.value = true
  try {
    await refreshData({ force: true })
  } catch {
    refreshing.value = false
  }
}

const basicRows = computed(() => {
  return fieldLabels.map((item) => ({
    labelKey: item.labelKey,
    icon: item.icon,
    value: normalizeString(info.value?.[item.key])
  }))
})

const currentLogins = computed(() => {
  return Array.isArray(loginAccess.value?.current_logins) ? loginAccess.value.current_logins : []
})

const authInfo = computed(() => normalizeAuthInfo(loginAccess.value?.auth_info || {}))

const appAccessRecords = computed(() => {
  return Array.isArray(loginAccess.value?.app_access_records) ? loginAccess.value.app_access_records : []
})

const accessTotal = computed(() => {
  const total = Number(loginAccess.value?.app_access_pagination?.total)
  if (Number.isFinite(total) && total >= 0) {
    return total
  }
  return appAccessRecords.value.length
})

const accessTotalPages = computed(() => {
  const totalPages = Number(loginAccess.value?.app_access_pagination?.total_pages)
  if (Number.isFinite(totalPages) && totalPages > 0) {
    return Math.max(1, totalPages)
  }
  return Math.max(1, Math.ceil(accessTotal.value / Math.max(accessPageSize.value, 1)))
})

const pagedAppAccessRecords = computed(() => {
  return appAccessRecords.value
})

const visiblePageNumbers = computed(() => {
  const total = accessTotalPages.value
  const current = accessPage.value
  const windowSize = 5

  if (total <= windowSize) {
    return Array.from({ length: total }, (_, i) => i + 1)
  }

  let start = Math.max(1, current - 2)
  let end = Math.min(total, start + windowSize - 1)
  if (end - start + 1 < windowSize) {
    start = Math.max(1, end - windowSize + 1)
  }

  return Array.from({ length: end - start + 1 }, (_, i) => start + i)
})

const canShowContent = computed(() => {
  return hasOrientationBlocks.value || !!info.value || currentLogins.value.length > 0 || appAccessRecords.value.length > 0
})

const authResultClass = (text) => {
  const value = String(text || '').toLowerCase()
  if (value.includes('成功') || value.includes('success') || value.includes('pass') || value === 'ok' || value === t('studentinfo.auth.success').toLowerCase()) return 'success'
  if (value.includes('失败') || value.includes('fail') || value.includes('deny') || value.includes('reject') || value === t('studentinfo.auth.fail').toLowerCase()) return 'fail'
  return 'neutral'
}

const setAccessPage = async (page) => {
  const total = accessTotalPages.value
  const nextPage = Math.min(Math.max(1, page), total)
  if (nextPage === accessPage.value || accessLoading.value || refreshing.value) {
    return
  }
  await fetchLoginAccess(nextPage, accessPageSize.value, { showLoading: true })
}

// 换号时同步清空只读资料。即使切回同一学号，之前的异步结果也不能写回。
watch(owner, () => {
  schoolGeneration++
  schoolStarted = false
  section.value = 'profile'
  activeTab.value = 'basic'
  info.value = mentor.value = counselor.value = dorm.value = null
  loginAccess.value = emptyLoginAccess()
  accessPage.value = 1
  loading.value = true
  refreshing.value = accessLoading.value = orientationLoading.value = false
  offline.value = accessOffline.value = infoNoCache.value = accessNoCache.value = false
  error.value = infoError.value = accessError.value = orientationError.value = ''
  orientationSource.value = orientationNotice.value = syncTime.value = accessSyncTime.value = ''
}, { flush: 'sync' })

watch(section, next => {
  if (next !== 'school' || schoolStarted || !owner.value) return
  schoolStarted = true
  void refreshData()
})
</script>

<template>
  <div class="student-info-view">
    <header class="profile-header">
      <div class="title-row">
        <button type="button" class="header-action" :aria-label="t('common.back')" @click="emit('back')">
          <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
        </button>
        <h1>{{ t('me.profile.studentInfo') }}</h1>
        <button v-if="section === 'school' && owner" type="button" class="header-action"
          :aria-label="t('studentinfo.refresh')" :disabled="loading || refreshing || accessLoading || orientationLoading"
          @click="handleManualRefresh">
          <span class="material-symbols-outlined" aria-hidden="true" :class="{ spinning: refreshing }">refresh</span>
        </button>
      </div>
      <nav v-if="owner" class="section-nav" :aria-label="t('me.profile.studentInfo')">
        <button v-for="item in sections" :key="item.id" type="button"
          :aria-pressed="section === item.id" @click="section = item.id">{{ t(item.label) }}</button>
      </nav>
    </header>

    <main class="profile-body">
      <p v-if="!owner" role="status">{{ t('account.sessionUnavailable') }}</p>
      <AccountPanel v-else :key="[owner, auth.role, auth.sessionVerified, demo].join('-')"
        :section="section" :online="auth.sessionVerified" :teacher="auth.isTeacher" :demo="demo" />

      <template v-if="owner && section === 'school'">
        <div v-if="offline" class="offline-banner">
          {{ t('common.offline.prefix') }} {{ formatRelativeTime(syncTime) }}
        </div>
        <TEmptyState v-if="loading" type="loading" :message="t('studentinfo.loading')" />

        <TEmptyState v-else-if="error && !canShowContent" type="error" :message="error">
          <button class="retry-btn" type="button" @click="refreshData()">{{ t('studentinfo.retry') }}</button>
        </TEmptyState>

        <div v-else class="panel-stack">
          <section v-if="info" class="school-heading">
            <span class="school-avatar" aria-hidden="true">{{ info.name?.charAt(0) || '—' }}</span>
            <div>
              <h2>{{ normalizeString(info.name) }}</h2>
              <p>{{ normalizeString(info.student_id) }} · {{ t('studentinfo.badge.undergrad') }}</p>
            </div>
          </section>
          <nav class="school-tabs" :aria-label="t('account.schoolProfile')">
            <button v-for="tab in schoolTabs" :key="tab" type="button" :aria-pressed="activeTab === tab"
              @click="activeTab = tab">{{ t('studentinfo.tab.' + tab) }}</button>
          </nav>

          <!-- Basic Info Tab -->
          <section v-show="activeTab === 'basic'" class="info-card">
            <h3 class="card-section-title">{{ t('studentinfo.section.details') }}</h3>
            <div v-if="infoNoCache" class="offline-banner">{{ t('common.offline.noCache') }}</div>
            <div v-else-if="infoError" class="inline-error" role="alert">{{ infoError }}</div>
            <div v-if="info" class="info-grid">
              <article v-for="row in basicRows" :key="row.labelKey" class="info-field" :class="{ 'full-width': row.labelKey === 'studentinfo.field.college' }">
                <span class="field-label">
                  <span class="material-symbols-outlined field-icon" aria-hidden="true">{{ row.icon }}</span>
                  {{ t(row.labelKey) }}
                </span>
                <span class="field-value">{{ row.value }}</span>
              </article>
            </div>

            <!-- #485 班导师 / 辅导员 / 宿舍（智慧迎新只读，非阻断） -->
            <div class="orientation-blocks">
              <div class="orientation-head">
                <h3 class="card-section-title orientation-title">{{ t('studentinfo.orientation.title') }}</h3>
                <span v-if="orientationSource" class="orientation-pill">{{ orientationSource }}</span>
                <span v-if="orientationLoading" class="orientation-pill muted">{{ t('studentinfo.orientation.syncing') }}</span>
              </div>
              <p v-if="orientationNotice" class="orientation-hint">{{ orientationNotice }}</p>
              <p v-if="orientationError && !hasOrientationBlocks" class="inline-error" role="alert">{{ orientationError }}</p>

              <template v-if="mentor && personKvRows(mentor).length">
                <h4 class="orientation-sub">{{ t('studentinfo.orientation.mentor') }}</h4>
                <div class="info-grid">
                  <article v-for="(row, i) in personKvRows(mentor)" :key="'mt-' + i" class="info-field">
                    <span class="field-label">
                      <span class="material-symbols-outlined field-icon" aria-hidden="true">{{ row.icon }}</span>
                      {{ t(row.labelKey) }}
                    </span>
                    <span class="field-value">{{ row.value }}</span>
                  </article>
                </div>
              </template>

              <template v-if="counselor && personKvRows(counselor).length">
                <h4 class="orientation-sub">{{ t('studentinfo.orientation.counselor') }}</h4>
                <div class="info-grid">
                  <article v-for="(row, i) in personKvRows(counselor)" :key="'cs-' + i" class="info-field">
                    <span class="field-label">
                      <span class="material-symbols-outlined field-icon" aria-hidden="true">{{ row.icon }}</span>
                      {{ t(row.labelKey) }}
                    </span>
                    <span class="field-value">{{ row.value }}</span>
                  </article>
                </div>
              </template>

              <template v-if="dormKvRows.length">
                <h4 class="orientation-sub">{{ t('studentinfo.orientation.dorm') }}</h4>
                <div class="info-grid">
                  <article v-for="(row, i) in dormKvRows" :key="'dm-' + i" class="info-field">
                    <span class="field-label">
                      <span class="material-symbols-outlined field-icon" aria-hidden="true">{{ row.icon }}</span>
                      {{ t(row.labelKey) }}
                    </span>
                    <span class="field-value">{{ row.value }}</span>
                  </article>
                </div>
              </template>

              <p
                v-if="!orientationLoading && !hasOrientationBlocks && !orientationError"
                class="orientation-hint"
              >
                {{ t('studentinfo.orientation.empty') }}
              </p>
            </div>
          </section>

          <!-- Login Tab -->
          <section v-show="activeTab === 'login'" class="info-card">
            <h3 class="card-section-title">{{ t('studentinfo.tab.login') }} & {{ t('studentinfo.tab.access') }}</h3>
            <div v-if="accessNoCache" class="offline-banner">{{ t('common.offline.noCache') }}</div>
            <div v-else-if="accessError" class="inline-error" role="alert">{{ accessError }}</div>
            <div v-if="accessOffline && !accessError" class="cache-hint">
              {{ t('studentinfo.error.cacheHintPrefix') }} {{ formatRelativeTime(accessSyncTime) }}{{ t('studentinfo.error.cacheHintSuffix') }}
            </div>

            <div v-if="!accessNoCache && !accessError" class="contact-list">
              <div class="contact-row">
                <div class="contact-info">
                  <span class="field-label">
                    <span class="material-symbols-outlined field-icon" aria-hidden="true">smartphone</span> {{ t('studentinfo.contact.phone') }}
                  </span>
                  <span class="field-value">{{ authInfo.phone }}</span>
                </div>
                <span class="auth-pill" :class="authInfo.phone_verified ? 'verified' : 'unverified'">
                  {{ authInfo.phone_verified ? t('studentinfo.contact.verified') : t('studentinfo.contact.unverified') }}
                </span>
              </div>
              <div class="contact-row">
                <div class="contact-info">
                  <span class="field-label">
                    <span class="material-symbols-outlined field-icon" aria-hidden="true">mail</span> {{ t('studentinfo.contact.email') }}
                  </span>
                  <span class="field-value">{{ authInfo.email }}</span>
                </div>
                <span class="auth-pill" :class="authInfo.email_verified ? 'verified' : 'unverified'">
                  {{ authInfo.email_verified ? t('studentinfo.contact.verified') : t('studentinfo.contact.unverified') }}
                </span>
              </div>
            </div>

            <TEmptyState v-if="!accessError && !accessNoCache && currentLogins.length === 0" type="empty" :message="t('studentinfo.login.empty')" />

            <template v-else-if="currentLogins.length">
              <h3 class="card-section-title">{{ t('studentinfo.login.devices') }}</h3>
              <div class="login-list">
                <article v-for="(item, index) in currentLogins" :key="`login-${index}`" class="login-card">
                  <div class="login-row"><span class="login-label">{{ t('studentinfo.login.clientIp') }}</span><span class="login-value">{{ item.client_ip }}</span></div>
                  <div class="login-row"><span class="login-label">{{ t('studentinfo.login.ipLocation') }}</span><span class="login-value">{{ item.ip_location }}</span></div>
                  <div class="login-row"><span class="login-label">{{ t('studentinfo.login.time') }}</span><span class="login-value">{{ item.login_time }}</span></div>
                  <div class="login-row"><span class="login-label">{{ t('studentinfo.login.browser') }}</span><span class="login-value">{{ item.browser }}</span></div>
                </article>
              </div>
            </template>
          </section>

          <!-- Access Tab -->
          <section v-show="activeTab === 'access'" class="info-card">
            <div v-if="accessNoCache" class="offline-banner">{{ t('common.offline.noCache') }}</div>
            <div v-else-if="accessError" class="inline-error" role="alert">{{ accessError }}</div>
            <div v-else-if="accessOffline && !accessLoading" class="cache-hint">
              {{ t('studentinfo.error.cacheHintPrefix') }} {{ formatRelativeTime(accessSyncTime) }}{{ t('studentinfo.error.cacheHintSuffix') }}
            </div>
            <div v-if="accessLoading" class="inline-loading" role="status">
              <span class="material-symbols-outlined spinning" aria-hidden="true">refresh</span>
              <span>{{ t('studentinfo.access.loading') }}</span>
            </div>

            <TEmptyState v-if="!accessLoading && !accessError && !accessNoCache && appAccessRecords.length === 0" type="empty" :message="t('studentinfo.access.empty')" />

            <template v-else-if="appAccessRecords.length > 0">
              <div class="access-list">
                <article v-for="record in pagedAppAccessRecords" :key="record.id" class="access-card">
                  <div class="access-head">
                    <h4 class="access-app-name">{{ record.app_name }}</h4>
                    <span class="auth-badge" :class="authResultClass(record.auth_result)">{{ record.auth_result }}</span>
                  </div>
                  <div class="access-meta">
                    <span class="access-time">{{ record.access_time }}</span>
                  </div>
                </article>
              </div>

              <div class="pagination-bar">
                <span class="total-text">{{ tParams('studentinfo.access.total', { n: accessTotal }) }}</span>
                <div class="pager-controls">
                  <button class="pager-btn" :disabled="accessPage <= 1 || accessLoading" @click="setAccessPage(accessPage - 1)">{{ t('studentinfo.access.prev') }}</button>
                  <button
                    v-for="page in visiblePageNumbers"
                    :key="page"
                    class="pager-btn"
                    :disabled="accessLoading"
                    :class="{ active: page === accessPage }"
                    :aria-current="page === accessPage ? 'page' : undefined"
                    @click="setAccessPage(page)"
                  >{{ page }}</button>
                  <button class="pager-btn" :disabled="accessPage >= accessTotalPages || accessLoading" @click="setAccessPage(accessPage + 1)">{{ t('studentinfo.access.next') }}</button>
                </div>
              </div>
            </template>
          </section>
        </div>
      </template>
    </main>
  </div>
</template>

<style scoped src="./StudentInfoView.scoped.css"></style>
