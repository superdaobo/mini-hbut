<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import axios from 'axios'
import { fetchWithCache } from '../utils/api.js'
import { formatRelativeTime } from '../utils/time.js'
import { normalizeSemesterList, resolveCurrentSemester } from '../utils/semester.js'
import { invokeNative as invoke, isTauriRuntime, isHarmonyRuntime, isCapacitorRuntime } from '../platform/native'
import { saveNativeExportFile } from '../features/exportCenter/nativeExportBridge'
import { blobToDataUrl, waitForCaptureReady, renderElementToCanvas } from '../utils/capture_service'
import { useI18n, tf } from '../utils/app_i18n'
import { resolveSemesterDateRange } from '../features/schedule/utils/calendarEvents'
import {
  collectExportCenterPersonalEvents
} from '../features/schedule/utils/exportCenterSchedule'
import { buildEffectiveSchedule } from '../utils/schedule_visibility'
import { normalizeCustomCourse } from '../features/schedule/utils/course'
import { TPageHeader } from './templates'
import ExportCenterPreview from '../features/exportCenter/ExportCenterPreview.vue'

// i18n（#794 批次 I）：响应式取词用于模板/computed，tf 用于整句插值
const { t } = useI18n()

const props = defineProps({
  studentId: { type: String, default: '' }
})

const emit = defineEmits(['back', 'logout'])

const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const isNative = isTauriRuntime() || (typeof isHarmonyRuntime === 'function' && isHarmonyRuntime())
const isCapacitor = isCapacitorRuntime()

// 模块分组配置：名称走 i18n（getter 保证语言切换即时生效）
const moduleGroups = computed(() => [
  {
    id: 'academic',
    title: t('export.group.academic'),
    modules: [
      { id: 'grades', name: t('export.module.grades'), icon: '📊', semesterAware: true },
      { id: 'ranking', name: t('export.module.ranking'), icon: '🏆', semesterAware: true },
      { id: 'schedule', name: t('export.module.schedule'), icon: '📅', semesterAware: true },
      { id: 'exams', name: t('export.module.exams'), icon: '📝', semesterAware: true },
      { id: 'calendar', name: t('export.module.calendar'), icon: '📘', semesterAware: true },
      { id: 'academic_progress', name: t('export.module.academic_progress'), icon: '🎓', semesterAware: false },
      { id: 'training_plan', name: t('export.module.training_plan'), icon: '📚', semesterAware: false }
    ]
  },
  {
    id: 'basic',
    title: t('export.group.basic'),
    modules: [
      { id: 'student_info', name: t('export.module.student_info'), icon: '👤', semesterAware: false }
    ]
  },
  {
    id: 'life',
    title: t('export.group.life'),
    modules: [
      { id: 'classroom', name: t('export.module.classroom'), icon: '🏫', semesterAware: false },
      { id: 'electricity', name: t('export.module.electricity'), icon: '⚡', semesterAware: false },
      { id: 'transactions', name: t('export.module.transactions'), icon: '💰', semesterAware: false },
      { id: 'campus_map', name: t('export.module.campus_map'), icon: '🗺️', semesterAware: false }
    ]
  }
])

const moduleMap = computed(() => {
  const out = new Map()
  moduleGroups.value.forEach((group) => {
    group.modules.forEach((mod) => out.set(mod.id, mod))
  })
  return out
})

const defaultSelected = ['grades', 'ranking', 'schedule', 'calendar', 'student_info']
const selectedModules = ref([...defaultSelected])
const semesters = ref([])
const currentSemester = ref('')
const selectedSemesters = ref([])
const rankingIncludeAll = ref(true)
const selectedTransactionMonths = ref([])

const loadingSemesters = ref(false)
const preparing = ref(false)
const exporting = ref(false)
const exportError = ref('')
const exportSuccess = ref('')
const exportSuccessPath = ref('')
const exportSuccessHint = ref('')

const previewRef = ref(null)
const exportPayload = ref(null)
const lastSyncTime = ref('')

const requiresSemester = computed(() =>
  selectedModules.value.some((id) => moduleMap.value.get(id)?.semesterAware)
)

const effectiveSemesters = computed(() => {
  const normalized = normalizeSemesterList(selectedSemesters.value)
  if (normalized.length) return normalized
  if (currentSemester.value) return [currentSemester.value]
  if (semesters.value.length) return [semesters.value[0]]
  return []
})

const selectedModuleMetas = computed(() =>
  selectedModules.value
    .map((id) => moduleMap.value.get(id))
    .filter(Boolean)
)

const transactionMonthOptions = computed(() => {
  const now = new Date()
  const list = []
  for (let i = 0; i < 12; i += 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    list.push({
      value: `${year}-${month}`,
      label: `${year}/${month}`
    })
  }
  return list
})

const readCacheEntry = (matcher) => {
  let latest = null
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i)
    if (!key || !key.startsWith('cache:')) continue
    if (!matcher(key)) continue
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '{}')
      const timestamp = Number(parsed?.timestamp || 0)
      if (!latest || timestamp > latest.timestamp) {
        latest = { key, timestamp, data: parsed?.data }
      }
    } catch {
      // ignore broken cache entry
    }
  }
  return latest
}

const clearExportSuccess = () => {
  exportSuccess.value = ''
  exportSuccessPath.value = ''
  exportSuccessHint.value = ''
}

const setExportSuccess = (message, { path = '', hint = '' } = {}) => {
  exportSuccess.value = String(message || '').trim()
  exportSuccessPath.value = String(path || '').trim()
  exportSuccessHint.value = String(hint || '').trim()
}

// 预览属于当前账号和导出条件。条件变化时立即撤销旧预览和进行中的取数结果。
let exportRevision = 0
watch(
  () => [
    props.studentId,
    [...selectedModules.value],
    effectiveSemesters.value,
    rankingIncludeAll.value,
    [...selectedTransactionMonths.value]
  ],
  () => {
    exportRevision += 1
    exportPayload.value = null
    lastSyncTime.value = ''
    clearExportSuccess()
  },
  { flush: 'sync' }
)

const safeText = (value) => {
  if (value === null || value === undefined || value === '') return '-'
  return String(value)
}

const toggleModule = (moduleId) => {
  const idx = selectedModules.value.indexOf(moduleId)
  if (idx >= 0) {
    selectedModules.value.splice(idx, 1)
  } else {
    selectedModules.value.push(moduleId)
  }
}

const toggleSemester = (semester) => {
  const idx = selectedSemesters.value.indexOf(semester)
  if (idx >= 0) {
    selectedSemesters.value.splice(idx, 1)
  } else {
    selectedSemesters.value.push(semester)
  }
  selectedSemesters.value = normalizeSemesterList(selectedSemesters.value)
}

const semesterChecked = (semester) => selectedSemesters.value.includes(semester)

const toggleTransactionMonth = (monthValue) => {
  const idx = selectedTransactionMonths.value.indexOf(monthValue)
  if (idx >= 0) {
    selectedTransactionMonths.value.splice(idx, 1)
  } else {
    selectedTransactionMonths.value.push(monthValue)
  }
  if (selectedTransactionMonths.value.length === 0 && transactionMonthOptions.value.length) {
    selectedTransactionMonths.value = [transactionMonthOptions.value[0].value]
  }
}

const monthChecked = (monthValue) => selectedTransactionMonths.value.includes(monthValue)

const semesterHint = computed(() => {
  if (!requiresSemester.value) return t('export.semester.notRequired')
  if (!effectiveSemesters.value.length) return t('export.semester.none')
  return tf('export.semester.selected', { n: effectiveSemesters.value.length })
})

const transactionHint = computed(() => {
  if (!selectedModules.value.includes('transactions')) return t('export.transactions.noneSelected')
  return tf('export.transactions.selected', { n: selectedTransactionMonths.value.length })
})

const sortCourses = (list) => {
  const arr = Array.isArray(list) ? [...list] : []
  arr.sort((a, b) => {
    const dayDiff = Number(a.weekday || 0) - Number(b.weekday || 0)
    if (dayDiff !== 0) return dayDiff
    return Number(a.period || 0) - Number(b.period || 0)
  })
  return arr
}

const monthRange = (monthValue) => {
  const [yearText, monthText] = String(monthValue || '').split('-')
  const year = Number(yearText)
  const month = Number(monthText)
  if (!year || !month) return null
  const start = new Date(year, month - 1, 1)
  const end = new Date(year, month, 0)
  const format = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return {
    start: format(start),
    end: format(end)
  }
}

const loadSemesters = async () => {
  loadingSemesters.value = true
  try {
    const { data } = await fetchWithCache('semesters', async () => {
      const res = await axios.get(`${API_BASE}/v2/semesters`)
      return res.data
    })
    if (data?.success) {
      const sorted = normalizeSemesterList(data.semesters || [])
      semesters.value = sorted
      currentSemester.value = resolveCurrentSemester(sorted, data.current || '')
      if (!selectedSemesters.value.length && currentSemester.value) {
        selectedSemesters.value = [currentSemester.value]
      }
    }
  } catch (e) {
    exportError.value = tf('export.error.semesters', { msg: e?.message || e })
  } finally {
    loadingSemesters.value = false
  }
}

const fetchGradesData = async (selected) => {
  const res = await axios.post(`${API_BASE}/v2/quick_fetch`, { student_id: props.studentId })
  const payload = res.data || {}
  if (!payload.success) throw new Error(payload.error || t('export.error.grades'))
  const allGrades = Array.isArray(payload.data) ? payload.data : []
  const sourceSemesters = normalizeSemesterList(
    allGrades.map((item) => String(item.term || '').trim()).filter(Boolean)
  )
  const targetSemesters = selected.length ? selected : sourceSemesters
  const grouped = targetSemesters.map((semester) => ({
    semester,
    list: allGrades
      .filter((item) => String(item.term || '').trim() === semester)
      .sort((a, b) => String(a.course_name || '').localeCompare(String(b.course_name || ''), 'zh-Hans-CN'))
  }))
  const noTerm = allGrades.filter((item) => !String(item.term || '').trim())
  return {
    total: allGrades.length,
    grouped,
    noTerm,
    offline: !!payload.offline,
    syncTime: payload.sync_time || ''
  }
}

const fetchRankingData = async (selected) => {
  const semesterSet = new Set()
  if (rankingIncludeAll.value) semesterSet.add('')
  ;(selected.length ? selected : []).forEach((value) => semesterSet.add(value))
  if (semesterSet.size === 0) semesterSet.add('')

  const rows = []
  for (const sem of semesterSet) {
    const res = await axios.post(`${API_BASE}/v2/ranking`, {
      student_id: props.studentId,
      semester: sem
    })
    const payload = res.data || {}
    if (!payload.success) {
      rows.push({
        semester: sem || t('export.semester.all'),
        error: payload.error || t('export.error.fetchFailed')
      })
      continue
    }
    rows.push({
      semester: sem || t('export.semester.all'),
      data: payload.data || {},
      offline: !!payload.offline,
      syncTime: payload.sync_time || ''
    })
  }
  return rows
}

const fetchScheduleData = async (selected) => {
  const requestedSemesters = selected.length ? selected : ['']
  const grouped = []
  const seenEventIds = new Set()
  let latestMeta = {}
  let offline = false
  let syncTime = ''

  for (const requestedSemester of requestedSemesters) {
    const res = await axios.post(`${API_BASE}/v2/schedule/query`, {
      student_id: props.studentId,
      semester: requestedSemester || undefined
    })
    const payload = res.data || {}
    if (!payload.success) throw new Error(payload.error || t('export.error.schedule'))

    const meta = payload.meta || {}
    const semester = String(meta.semester || requestedSemester || '').trim() || t('export.semester.current')
    // #871：导出中心（图片/JSON 数据导出）与课表页消费同一份有效课表，
    // 已移除的教务课程不进入导出结果；可见性按导出目标学期严格匹配。
    const semesterForVisibility = String(meta.semester || requestedSemester || '').trim()
    const customRes = await axios.post(`${API_BASE}/v2/schedule/custom/list`, {
      student_id: props.studentId,
      semester: semesterForVisibility
    })
    const customPayload = customRes.data || {}
    if (!customPayload.success || !Array.isArray(customPayload.data)) {
      throw new Error(customPayload.error || t('export.error.schedule'))
    }
    const customCourses = customPayload.data.map(item => normalizeCustomCourse(item, semesterForVisibility))
      .filter(course => course?.name && course.weekday >= 1 && course.weekday <= 7 && course.period >= 1 && course.period <= 11)
    const courses = sortCourses(buildEffectiveSchedule(
      props.studentId,
      semesterForVisibility,
      Array.isArray(payload.data) ? payload.data : [],
      customCourses
    ))
    const range = resolveSemesterDateRange(String(meta.start_date || '').trim(), courses)
    if (!range) {
      throw new Error(tf('export.error.scheduleEventRange', { semester }))
    }

    const eventRes = await axios.post(`${API_BASE}/v2/schedule/event/list-range`, {
      student_id: props.studentId,
      start_date: range.startDate,
      end_date: range.endDate
    })
    const eventPayload = eventRes.data || {}
    if (!eventPayload.success) {
      throw new Error(eventPayload.error || tf('export.error.scheduleEvents', { semester }))
    }
    const events = collectExportCenterPersonalEvents({
      events: eventPayload.data,
      range,
      seenIds: seenEventIds
    })
    grouped.push({ semester, list: courses, events, range })
    latestMeta = meta
    offline = offline || !!payload.offline
    if (payload.sync_time && payload.sync_time > syncTime) syncTime = payload.sync_time
  }

  return {
    grouped,
    meta: latestMeta,
    offline,
    syncTime
  }
}

const fetchExamsData = async (selected) => {
  const targetSemesters = selected.length ? selected : ['']
  const grouped = []
  for (const sem of targetSemesters) {
    const res = await axios.post(`${API_BASE}/v2/exams`, { semester: sem })
    const payload = res.data || {}
    if (!payload.success) {
      grouped.push({
        semester: sem || t('export.semester.allSemesters'),
        error: payload.error || t('export.error.fetchFailed'),
        list: []
      })
      continue
    }
    grouped.push({
      semester: sem || t('export.semester.allSemesters'),
      list: Array.isArray(payload.data) ? payload.data : [],
      offline: !!payload.offline,
      syncTime: payload.sync_time || ''
    })
  }
  return grouped
}

const fetchCalendarData = async (selected) => {
  const targetSemesters = selected.length ? selected : ['']
  const grouped = []
  for (const sem of targetSemesters) {
    const res = await axios.post(`${API_BASE}/v2/calendar`, {
      student_id: props.studentId,
      semester: sem
    })
    const payload = res.data || {}
    if (!payload.success) {
      grouped.push({
        semester: sem || t('export.semester.current'),
        error: payload.error || t('export.error.fetchFailed'),
        list: [],
        meta: {}
      })
      continue
    }
    grouped.push({
      semester: payload?.meta?.semester || sem || t('export.semester.current'),
      list: Array.isArray(payload.data) ? payload.data : [],
      meta: payload.meta || {},
      offline: !!payload.offline,
      syncTime: payload.sync_time || ''
    })
  }
  return grouped
}

const fetchStudentInfoData = async () => {
  const res = await axios.post(`${API_BASE}/v2/student_info`, { student_id: props.studentId })
  const payload = res.data || {}
  if (!payload.success) throw new Error(payload.error || t('export.error.studentInfo'))
  return {
    data: payload.data || {},
    offline: !!payload.offline,
    syncTime: payload.sync_time || ''
  }
}

const fetchAcademicProgressData = async () => {
  const res = await axios.post(`${API_BASE}/v2/academic_progress`, {
    student_id: props.studentId,
    fasz: 1
  })
  const payload = res.data || {}
  if (!payload.success) throw new Error(payload.error || t('export.error.academicProgress'))
  return {
    data: payload.data || {},
    offline: !!payload.offline,
    syncTime: payload.sync_time || ''
  }
}

const fetchTrainingPlanData = async () => {
  let defaults = {}
  try {
    const optionRes = await axios.post(`${API_BASE}/v2/training_plan/options`, {
      student_id: props.studentId
    })
    const optionPayload = optionRes.data || {}
    if (optionPayload.success) {
      defaults = optionPayload.defaults || {}
    }
  } catch {
    // ignore and fallback
  }

  const payload = {
    grade: defaults.grade || '',
    kkxq: defaults.kkxq || '',
    kkyx: defaults.kkyx || '',
    kkjys: '',
    kcxz: '',
    kcgs: '',
    kcbh: '',
    kcmc: '',
    page_size: 500
  }

  const list = []
  let total = 0
  let totalPages = 1
  let offline = false
  let syncTime = ''
  for (let page = 1; page <= totalPages; page += 1) {
    const res = await axios.post(`${API_BASE}/v2/training_plan`, { ...payload, page })
    const data = res.data || {}
    if (!data.success || !Array.isArray(data.data) || (data.page && Number(data.page) !== page)) {
      throw new Error(data.error || t('export.error.trainingPlan'))
    }
    if (page === 1) {
      total = Number(data.total) || 0
      const reportedPages = Number(data.totalPages)
      if (Number.isSafeInteger(reportedPages) && reportedPages > 0) {
        totalPages = reportedPages
      } else if (data.data.length) {
        totalPages = Math.max(1, Math.ceil(total / data.data.length))
      }
    }
    if (page > 1 && data.data.length === 0) throw new Error(t('export.error.trainingPlan'))
    list.push(...data.data)
    offline ||= Boolean(data.offline)
    if (data.sync_time && (!syncTime || data.sync_time < syncTime)) syncTime = data.sync_time
  }
  if (list.length < total) throw new Error(t('export.error.trainingPlan'))
  return {
    list,
    total: list.length,
    filters: payload,
    offline,
    syncTime
  }
}

const fetchCachedOnlyData = (id) => {
  if (id === 'classroom') {
    const latest = readCacheEntry((key) => key.includes('classroom:'))
    return latest
      ? { found: true, timestamp: latest.timestamp, data: latest.data }
      : { found: false, message: t('export.cache.classroomMiss') }
  }
  if (id === 'electricity') {
    const latest = readCacheEntry((key) => key.includes('electricity:'))
    return latest
      ? { found: true, timestamp: latest.timestamp, data: latest.data }
      : { found: false, message: t('export.cache.electricityMiss') }
  }
  if (id === 'campus_map') {
    const latest = readCacheEntry((key) => key.includes('campus_map') || key.includes('maps:'))
    return latest
      ? { found: true, timestamp: latest.timestamp, data: latest.data }
      : { found: false, message: t('export.cache.campusMapMiss') }
  }
  return { found: false, message: t('export.cache.none') }
}

const parseTransactionPayload = (payload) => {
  if (!payload || typeof payload !== 'object') return { ok: false, list: [], message: t('export.error.emptyResponse') }
  const list = Array.isArray(payload.resultData)
    ? payload.resultData
    : (Array.isArray(payload.data) ? payload.data : [])
  const ok = payload.success === true || payload.code === '' || list.length > 0
  return {
    ok,
    list,
    message: payload.message || payload.error || ''
  }
}

const fetchTransactionsData = async () => {
  if (!isNative) {
    return { grouped: [], total: 0, error: t('export.transactions.notSupported') }
  }

  const selected = Array.isArray(selectedTransactionMonths.value) && selectedTransactionMonths.value.length
    ? selectedTransactionMonths.value
    : (transactionMonthOptions.value.length ? [transactionMonthOptions.value[0].value] : [])

  const grouped = []
  for (const month of selected) {
    const range = monthRange(month)
    if (!range) continue
    try {
      const payload = await invoke('fetch_transaction_history', {
        startDate: range.start,
        endDate: range.end,
        pageNo: 1,
        pageSize: 1200
      })
      const parsed = parseTransactionPayload(payload)
      grouped.push({
        month,
        label: transactionMonthOptions.value.find((item) => item.value === month)?.label || month,
        list: parsed.list,
        error: parsed.ok ? '' : (parsed.message || t('export.error.queryFailed'))
      })
    } catch (e) {
      grouped.push({
        month,
        label: transactionMonthOptions.value.find((item) => item.value === month)?.label || month,
        list: [],
        error: e?.message || String(e)
      })
    }
  }

  return {
    grouped,
    total: grouped.reduce((sum, item) => sum + (item.list?.length || 0), 0)
  }
}

const fetchByModule = async (moduleId, semesterList) => {
  if (moduleId === 'grades') return fetchGradesData(semesterList)
  if (moduleId === 'ranking') return fetchRankingData(semesterList)
  if (moduleId === 'schedule') return fetchScheduleData(semesterList)
  if (moduleId === 'exams') return fetchExamsData(semesterList)
  if (moduleId === 'calendar') return fetchCalendarData(semesterList)
  if (moduleId === 'student_info') return fetchStudentInfoData()
  if (moduleId === 'academic_progress') return fetchAcademicProgressData()
  if (moduleId === 'training_plan') return fetchTrainingPlanData()
  if (moduleId === 'classroom') return fetchCachedOnlyData('classroom')
  if (moduleId === 'electricity') return fetchCachedOnlyData('electricity')
  if (moduleId === 'transactions') return fetchTransactionsData()
  if (moduleId === 'campus_map') return fetchCachedOnlyData('campus_map')
  return { error: t('export.error.unimplemented') }
}

const collectExportData = async () => {
  if (preparing.value || exporting.value || !selectedModules.value.length) return
  const revision = exportRevision
  const moduleIds = [...selectedModules.value]
  exportError.value = ''
  clearExportSuccess()
  preparing.value = true
  try {
    const payload = {
      studentId: props.studentId,
      generatedAt: new Date().toISOString(),
      semesters: [...effectiveSemesters.value],
      ranking_include_all: rankingIncludeAll.value,
      transaction_months: [...selectedTransactionMonths.value],
      modules: {}
    }

    let newestSync = ''
    for (const moduleId of moduleIds) {
      if (revision !== exportRevision) return
      try {
        const data = await fetchByModule(moduleId, payload.semesters)
        payload.modules[moduleId] = { success: true, data }
        const syncTime = data?.syncTime || ''
        if (syncTime && syncTime > newestSync) newestSync = syncTime
      } catch (e) {
        payload.modules[moduleId] = {
          success: false,
          error: e?.message || String(e)
        }
      }
    }

    if (revision !== exportRevision) return
    exportPayload.value = payload
    lastSyncTime.value = newestSync
    setExportSuccess(t('export.result.prepared'))
  } catch (e) {
    exportError.value = tf('export.error.prepare', { msg: e?.message || e })
  } finally {
    preparing.value = false
  }
}

const saveByTauri = async (fileName, mimeType, base64Content, preferMedia = false) =>
  typeof saveNativeExportFile === 'function'
    ? saveNativeExportFile(fileName, mimeType, base64Content, preferMedia)
    : invoke('save_export_file', { req: { fileName, mimeType, contentBase64: base64Content, preferMedia } })

const saveByBrowser = (fileName, mimeType, content) => {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType })
  const link = document.createElement('a')
  const href = URL.createObjectURL(blob)
  link.href = href
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(href)
}

const saveByCapacitor = async (fileName, blob) => {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const dataUrl = await blobToDataUrl(blob)
  const base64 = dataUrl.split(',')[1] || ''

  // 写入缓存目录
  const written = await Filesystem.writeFile({
    path: fileName,
    data: base64,
    directory: Directory.Cache
  })
  const fileUri = written.uri

  // 通过系统分享面板让用户保存到相册
  const { Share } = await import('@capacitor/share')
  await Share.share({
    title: fileName,
    text: t('export.result.imageShareText'),
    url: fileUri,
    dialogTitle: t('export.result.imageShareTitle')
  })
  return fileUri
}

const exportJson = async () => {
  if (exporting.value || preparing.value) return
  if (!exportPayload.value) {
    await collectExportData()
  }
  if (!exportPayload.value) return

  exporting.value = true
  exportError.value = ''
  clearExportSuccess()
  try {
    const fileName = `Mini-HBUT_Export_${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}.json`
    const jsonText = JSON.stringify(exportPayload.value, null, 2)

    if (isNative) {
      const base64 = btoa(unescape(encodeURIComponent(jsonText)))
      const saved = await saveByTauri(fileName, 'application/json', base64, false)
      setExportSuccess(t('export.result.jsonSaved'), { path: saved.path })
    } else if (isCapacitor) {
      const { Filesystem, Directory } = await import('@capacitor/filesystem')
      const base64 = btoa(unescape(encodeURIComponent(jsonText)))
      await Filesystem.writeFile({ path: fileName, data: base64, directory: Directory.Cache })
      const { Share } = await import('@capacitor/share')
      const written = await Filesystem.getUri({ path: fileName, directory: Directory.Cache })
      await Share.share({ title: fileName, url: written.uri, dialogTitle: t('export.result.jsonShareTitle') })
      setExportSuccess(t('export.result.jsonShare'))
    } else {
      saveByBrowser(fileName, 'application/json', jsonText)
      setExportSuccess(t('export.result.jsonBrowser'))
    }
  } catch (e) {
    exportError.value = tf('export.error.json', { msg: e?.message || e })
  } finally {
    exporting.value = false
  }
}

const renderWideCanvas = async () => {
  if (!previewRef.value) throw new Error(t('export.error.canvasNotReady'))

  const exportWidth = Math.max(1280, Math.ceil(previewRef.value.scrollWidth || 0))
  const wrapper = document.createElement('div')
  wrapper.style.position = 'fixed'
  wrapper.style.left = '-99999px'
  wrapper.style.top = '0'
  wrapper.style.width = `${exportWidth}px`
  wrapper.style.background = '#f4f7ff'
  wrapper.style.padding = '16px'
  wrapper.style.opacity = '0'
  wrapper.style.pointerEvents = 'none'
  wrapper.style.zIndex = '0'
  wrapper.style.overflow = 'visible'

  const clone = previewRef.value.cloneNode(true)
  clone.classList.add('capture-mode')
  clone.style.width = `${exportWidth}px`
  clone.style.minWidth = `${exportWidth}px`
  clone.style.maxWidth = `${exportWidth}px`
  clone.style.boxSizing = 'border-box'
  wrapper.appendChild(clone)
  document.body.appendChild(wrapper)

  try {
    await nextTick()
    await waitForCaptureReady(clone)
    return await renderElementToCanvas(clone, {
      exportWidth,
      backgroundColor: '#f4f7ff',
      scale: 2
    })
  } finally {
    if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper)
  }
}

const exportImage = async () => {
  if (exporting.value || preparing.value) return
  if (!exportPayload.value) {
    await collectExportData()
  }
  if (!exportPayload.value) return

  const revision = exportRevision
  exporting.value = true
  exportError.value = ''
  clearExportSuccess()
  try {
    await nextTick()
    if (revision !== exportRevision) return
    const canvas = await renderWideCanvas()
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((value) => {
        if (value) resolve(value)
        else reject(new Error(t('export.error.imageFailed')))
      }, 'image/png', 0.98)
    })
    if (revision !== exportRevision) return
    const fileName = `Mini-HBUT_Export_${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}.png`

    if (isNative) {
      const dataUrl = await blobToDataUrl(blob)
      if (revision !== exportRevision) return
      const base64 = dataUrl.split(',')[1] || ''
      const saved = await saveByTauri(fileName, 'image/png', base64, true)
      setExportSuccess(t('export.result.imageSaved'), {
        path: saved.path,
        hint: saved.needs_manual_import ? t('export.result.imageImportHint') : ''
      })
    } else if (isCapacitor) {
      await saveByCapacitor(fileName, blob)
      setExportSuccess(t('export.result.imageShare'))
    } else {
      saveByBrowser(fileName, 'image/png', blob)
      setExportSuccess(t('export.result.imageBrowser'))
    }
  } catch (e) {
    exportError.value = tf('export.error.image', { msg: e?.message || e })
  } finally {
    exporting.value = false
  }
}

const getModuleResult = (moduleId) => exportPayload.value?.modules?.[moduleId]
const hasPreparedData = computed(() => !!exportPayload.value)

const prettySyncText = computed(() => {
  if (!lastSyncTime.value) return ''
  return formatRelativeTime(lastSyncTime.value)
})

const topSummary = computed(() => {
  const modules = selectedModuleMetas.value.map((item) => `${item.icon} ${item.name}`)
  return modules.join(' · ')
})

onMounted(async () => {
  await loadSemesters()
  if (transactionMonthOptions.value.length) {
    selectedTransactionMonths.value = [transactionMonthOptions.value[0].value]
  }
})
</script>

<template>
  <div class="export-view">
    <!-- Header -->
    <header class="export-page-header">
      <button class="header-icon-btn" @click="emit('back')">
        <span class="material-symbols-outlined">arrow_back</span>
      </button>
      <h1 class="header-title-center">{{ t('export.title') }}</h1>
      <div class="header-spacer"></div>
    </header>

    <!-- Hero Section -->
    <main class="export-main">
    <section class="export-hero">
      <div class="hero-bg-icon">
        <span class="material-symbols-outlined">cloud_download</span>
      </div>
      <h2 class="hero-title">{{ t('export.hero.title') }}</h2>
      <p class="hero-desc">{{ t('export.hero.desc') }}</p>
    </section>

    <section class="intro-card">
      <h2>{{ t('export.intro.title') }}</h2>
      <p>{{ t('export.intro.desc') }}</p>
    </section>

    <section class="config-card">
      <div class="card-title-row">
        <h3>{{ t('export.semester.title') }}</h3>
        <span class="semester-hint">{{ semesterHint }}</span>
      </div>
      <div v-if="loadingSemesters" class="hint-line">{{ t('export.semester.loading') }}</div>
      <div v-else-if="semesters.length === 0" class="hint-line warn">{{ t('export.semester.missing') }}</div>
      <div v-else class="semester-grid">
        <label
          v-for="sem in semesters"
          :key="sem"
          class="semester-chip"
          :class="{ active: semesterChecked(sem), disabled: !requiresSemester }"
        >
          <input
            type="checkbox"
            :disabled="!requiresSemester || exporting"
            :checked="semesterChecked(sem)"
            @change="toggleSemester(sem)"
          />
          <span>{{ sem }}</span>
        </label>
      </div>
    </section>

    <section v-if="selectedModules.includes('ranking')" class="config-card">
      <h3>{{ t('export.ranking.title') }}</h3>
      <label class="inline-switch">
        <input v-model="rankingIncludeAll" type="checkbox" :disabled="exporting" />
        <span>{{ t('export.ranking.includeAll') }}</span>
      </label>
    </section>

    <section v-if="selectedModules.includes('transactions')" class="config-card">
      <div class="card-title-row">
        <h3>{{ t('export.transactions.title') }}</h3>
        <span class="semester-hint">{{ transactionHint }}</span>
      </div>
      <div class="month-grid">
        <label
          v-for="item in transactionMonthOptions"
          :key="item.value"
          class="month-chip"
          :class="{ active: monthChecked(item.value) }"
        >
          <input
            type="checkbox"
            :checked="monthChecked(item.value)"
            :disabled="exporting"
            @change="toggleTransactionMonth(item.value)"
          />
          <span>{{ item.label }}</span>
        </label>
      </div>
    </section>

    <section v-for="group in moduleGroups" :key="group.id" class="config-card">
      <h3>{{ group.title }}</h3>
      <div class="export-module-grid">
        <label
          v-for="mod in group.modules"
          :key="mod.id"
          class="export-module-item"
          :class="{ active: selectedModules.includes(mod.id) }"
        >
          <input
            type="checkbox"
            :checked="selectedModules.includes(mod.id)"
            :disabled="exporting"
            @change="toggleModule(mod.id)"
          />
          <span class="export-module-icon">{{ mod.icon }}</span>
          <span class="export-module-name">{{ mod.name }}</span>
          <span v-if="mod.semesterAware" class="export-semester-tag">{{ t('export.tag.semester') }}</span>
        </label>
      </div>
    </section>

    <section class="actions-card">
      <button class="export-btn outline" :disabled="preparing || exporting || !selectedModules.length" @click="exportJson">
        <span class="material-symbols-outlined">data_object</span>
        {{ exporting ? t('export.action.processing') : t('export.action.json') }}
      </button>
      <button class="export-btn primary" :disabled="preparing || exporting || !selectedModules.length" @click="exportImage">
        <span class="material-symbols-outlined">image</span>
        {{ exporting ? t('export.action.processing') : t('export.action.image') }}
      </button>
      <button class="export-btn outline" :disabled="preparing || exporting || !selectedModules.length" @click="collectExportData">
        {{ preparing ? t('export.action.preparing') : t('export.action.preview') }}
      </button>
    </section>

    <div v-if="exportError" class="export-feedback export-feedback--error">
      <div class="export-feedback__title">{{ exportError }}</div>
    </div>
    <div v-if="exportSuccess" class="export-feedback export-feedback--success">
      <div class="export-feedback__title">{{ exportSuccess }}</div>
      <div v-if="exportSuccessPath" class="export-feedback__path">
        <span>{{ t('export.result.saveLocation') }}</span>
        <strong>{{ exportSuccessPath }}</strong>
      </div>
      <div v-if="exportSuccessHint" class="export-feedback__hint">{{ exportSuccessHint }}</div>
    </div>

    <section v-if="hasPreparedData" class="preview-wrap">
      <div ref="previewRef" class="preview-content">
        <ExportCenterPreview
          :student-id="studentId"
          :export-payload="exportPayload"
          :pretty-sync-text="prettySyncText"
          :top-summary="topSummary"
          :selected-module-metas="selectedModuleMetas"
        />
      </div>
    </section>
    </main>
  </div>
</template>

<style src="../styles/views/ExportCenterView.scoped.css" scoped></style>

