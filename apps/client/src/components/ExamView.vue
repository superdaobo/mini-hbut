<script setup>
import { ref, onMounted, onBeforeUnmount, computed } from 'vue'
import { createAcademicRequests } from '../features/academic/academicRequests'
import { createVisibleRetry } from '../features/academic/visibleRetry'
import axios from 'axios'
import { daysToExam, examWindow } from '../domain/examTime'
import { fetchWithCache, getStaleCachedData } from '../utils/api.js'
import { formatRelativeTime } from '../utils/time.js'
import {
  getPreferredSemesterFast,
  mergeSemesterOptions,
  normalizeSemesterList,
  resolveCurrentSemester
} from '../utils/semester.js'
import { writeExamToWidget } from '../utils/widget_bridge'
import { useI18n, tf } from '../utils/app_i18n'
import { TPageHeader, TEmptyState } from './templates'

const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const EXAM_CACHE_REFRESH_RETRY_MS = 8000

const props = defineProps({
  studentId: { type: String, required: true }
})

const emit = defineEmits(['back', 'logout'])

// i18n（#794 批次 I）
const { t } = useI18n()

const loading = ref(false)
const refreshing = ref(false)
const error = ref('')
const exams = ref([])
const displayedExamCacheKey = ref('')
const semesters = ref([])
const selectedSemester = ref('')
const currentSemester = ref('')
const offline = ref(false)
const syncTime = ref('')
const offlineNoCache = ref(false)
// P0-2（#1158）：设备是否离线（无 navigator 的环境视为在线）。
const isDeviceOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false
const resolveExamSyncTime = (data) => {
  const explicit = String(data?.sync_time || data?.updated_at || data?.timestamp || '').trim()
  if (explicit) return explicit
  if (data?.offline) return syncTime.value || ''
  return new Date().toISOString()
}
const lastUpdatedAt = computed(() => syncTime.value ? formatRelativeTime(syncTime.value) : t('exam.notUpdated'))
const isInitialLoading = computed(() => loading.value && exams.value.length === 0)
const requests = createAcademicRequests(() => props.studentId)

const applyStaleExamSnapshot = (cacheKey) => {
  const stale = getStaleCachedData(cacheKey)
  const data = stale?.data
  if (!data?.success || !Array.isArray(data.data)) {
    return false
  }
  exams.value = Array.isArray(data.data) ? data.data.filter(exam => exam && typeof exam === 'object') : []
  offline.value = true
  syncTime.value = resolveExamSyncTime(data)
  displayedExamCacheKey.value = cacheKey
  return true
}

const { clear: clearExamRealtimeRetry, schedule: scheduleExamRealtimeRetry } = createVisibleRetry(
  EXAM_CACHE_REFRESH_RETRY_MS, () => {
    if (offline.value || offlineNoCache.value) {
      fetchExams({ keepOfflineBanner: true }).catch(() => {})
    }
  }
)

const initializeFastSemester = () => {
  const preferred = getPreferredSemesterFast()
  if (preferred && !selectedSemester.value) {
    selectedSemester.value = preferred
  }
  semesters.value = mergeSemesterOptions(semesters.value, selectedSemester.value)
}

// 与首页直答共用教务日历口径，时钟只驱动本地排序，不触发请求。
const now = ref(Date.now())
let examClock
const timing = computed(() => new Map(exams.value.map(exam => [exam, examWindow(exam.exam_date, exam.exam_time)])))
const isPassed = (exam) => (timing.value.get(exam)?.end ?? Infinity) <= now.value
const byStart = (a, b) => (timing.value.get(a)?.start ?? Infinity) - (timing.value.get(b)?.start ?? Infinity)

// 格式化考试时间：只保留时间部分（如 "10:00~12:00"），去掉重复的日期
const formatExamTime = (timeStr) => {
  if (!timeStr) return ''
  const text = String(timeStr).trim()
  // 匹配 "YYYY-MM-DD HH:mm~HH:mm" 或 "MM-DD HH:mm~HH:mm" 格式，只取时间部分
  const match = text.match(/(\d{1,2}:\d{2})\s*[~～-]\s*(\d{1,2}:\d{2})/)
  if (match) return `${match[1]}~${match[2]}`
  // 如果只有时间
  const timeOnly = text.match(/^\d{1,2}:\d{2}/)
  if (timeOnly) return text
  return text
}

// 格式化考试日期：YYYY-MM-DD
const formatExamDate = (dateStr) => {
  if (!dateStr) return ''
  const text = String(dateStr).trim()
  const match = text.match(/(\d{4})-(\d{2})-(\d{2})/)
  if (match) return `${match[1]}-${match[2]}-${match[3]}`
  return text
}

// 计算距离考试的天数
const daysUntilExam = (examDate) => daysToExam(examDate, new Date(now.value))

// 获取倒计时标签
const getCountdownLabel = (examDate) => {
  const days = daysUntilExam(examDate)
  if (days === null) return ''
  if (days === 0) return t('exam.countdown.today')
  if (days === 1) return t('exam.countdown.tomorrow')
  if (days < 0) return ''
  if (days <= 7) return tf('exam.countdown.daysLater', { n: days })
  return ''
}

// 处理后的考试列表
const processedExams = computed(() => {
  if (!exams.value) return []
  
  const future = []
  const passed = []
  
  exams.value.forEach(exam => {
    if (isPassed(exam)) {
      passed.push(exam)
    } else {
      future.push(exam)
    }
  })
  
  future.sort(byStart)
  passed.sort((a, b) => byStart(b, a))
  
  return [...future, ...passed]
})

const futureCount = computed(() => processedExams.value.filter(e => !isPassed(e)).length)
const passedCount = computed(() => processedExams.value.filter(e => isPassed(e)).length)

// 获取学期列表
const fetchSemesters = async () => {
  const request = requests.begin('terms')
  if (!request.current()) return
  const previousSemester = selectedSemester.value
  try {
    const { data } = await fetchWithCache('semesters', async () => {
      const res = await axios.get(`${API_BASE}/v2/semesters`, { signal: request.signal })
      return res.data
    }, undefined, { staleWhileRevalidate: true, priority: 'foreground', signal: request.signal })
    if (!request.current()) return
    if (data?.success) {
      const sorted = normalizeSemesterList(data.semesters || [])
      semesters.value = mergeSemesterOptions(sorted, selectedSemester.value)
      currentSemester.value = resolveCurrentSemester(sorted, data.current || '')
      if (!selectedSemester.value) {
        selectedSemester.value = currentSemester.value || sorted[0] || ''
        semesters.value = mergeSemesterOptions(semesters.value, selectedSemester.value)
      }
      const shouldRefetchResolvedSemester = !previousSemester && selectedSemester.value
      if (shouldRefetchResolvedSemester) {
        fetchExams({ keepOfflineBanner: true }).catch(() => {})
      }
    }
  } catch (e) {
    if (request.current()) console.error('failed to load semesters:', e)
  }
}

// 获取考试安排
const fetchExams = async (options = {}) => {
  const request = requests.begin('data')
  if (!request.current()) return
  const sid = props.studentId
  const term = selectedSemester.value
  const cacheKey = `exams:${props.studentId}:${selectedSemester.value || 'current'}`
  const staleApplied = applyStaleExamSnapshot(cacheKey)
  if (!staleApplied && displayedExamCacheKey.value && displayedExamCacheKey.value !== cacheKey) {
    exams.value = []
    displayedExamCacheKey.value = ''
  }
  loading.value = exams.value.length === 0
  refreshing.value = true
  error.value = ''
  clearExamRealtimeRetry(!options.keepOfflineBanner)
  if (!staleApplied || !options.keepOfflineBanner) {
    offline.value = false
    syncTime.value = ''
    offlineNoCache.value = false
  }
  
  try {
    const { data } = await fetchWithCache(cacheKey, async () => {
      const res = await axios.post(`${API_BASE}/v2/exams`, {
        student_id: sid,
        semester: term
      }, { signal: request.signal })
      return res.data
    }, undefined, { forceRemote: true, priority: 'foreground', signal: request.signal })
    
    if (!request.current()) return
    // P0-1 标准离线空态（离线且无缓存）：渲染可读态，不进入原始错误分支。
    if (data?.noCache) {
      exams.value = []
      offlineNoCache.value = true
      scheduleExamRealtimeRetry()
      error.value = ''
      return
    }
    if (data?.success) {
      exams.value = Array.isArray(data.data) ? data.data.filter(exam => exam && typeof exam === 'object') : []
      offline.value = !!data.offline
      syncTime.value = resolveExamSyncTime(data)
      displayedExamCacheKey.value = cacheKey
      // fetchWithCache 已负责写入成功结果，不在页面重复序列化和落盘。
      if (data.offline) scheduleExamRealtimeRetry()
      else clearExamRealtimeRetry()
      // 成功查询本学期考试后，空列表也必须同步，避免永久留下上学期考场。
      // 用户手动查看旧学期、离线旧缓存时不应污染首页 Widget。
      if (!data.offline && (!currentSemester.value || selectedSemester.value === currentSemester.value)) {
        const futureExams = exams.value
          .filter(e => !isPassed(e))
          .sort(byStart)
        const daysLeft = futureExams.length ? daysUntilExam(futureExams[0].exam_date) : -1
        writeExamToWidget({
          exams: futureExams.slice(0, 3).map(e => ({
            course_name: e.course_name || '',
            exam_date: e.exam_date || '',
            exam_time: e.exam_time || '',
            location: e.location || '',
            seat_no: e.seat_no || ''
          })),
          days_left: daysLeft ?? -1,
          updated_at: new Date().toISOString()
        }).catch(() => {})
      }
    } else {
      error.value = data?.error || t('exam.error.fetchFailed')
    }
  } catch (e) {
    if (!request.current()) return
    // P0-2（#1158）：离线时的抛出 → 可读离线态（不显示原始错误）。
    if (isDeviceOffline()) {
      exams.value = []
      offlineNoCache.value = true
      scheduleExamRealtimeRetry()
      error.value = ''
      return
    }
    error.value = e.response?.data?.error || t('exam.error.network')
  } finally {
    if (request.current()) {
      loading.value = false
      refreshing.value = false
    }
  }
}

const handleSemesterChange = () => {
  fetchExams()
}

onMounted(() => {
  examClock = window.setInterval(() => { now.value = Date.now() }, 60000)
  initializeFastSemester()
  fetchExams()
  fetchSemesters()
})

onBeforeUnmount(() => {
  requests.dispose()
  window.clearInterval(examClock)
  clearExamRealtimeRetry()
})
</script>

<template>
  <div class="exam-page min-h-screen bg-surface text-on-surface flex flex-col mx-auto max-w-[448px] relative pb-24">
    <!-- Header -->
    <TPageHeader :title="t('exam.title')" icon="edit_document" @back="emit('back')">
      <template #actions>
        <button class="exam-refresh-btn" type="button" :aria-busy="refreshing || loading" :aria-label="t('exam.refreshAria')" @click="fetchExams">
          <span class="material-symbols-outlined" :class="{ spinning: refreshing || loading || offline }">refresh</span>
        </button>
      </template>
    </TPageHeader>

    <!-- Offline Banner -->
    <div v-if="offline" class="mx-4 mt-2 px-3 py-2 rounded-xl bg-error-container/60 text-on-error-container text-xs font-medium">
      {{ tf('exam.offlineBanner', { time: formatRelativeTime(syncTime) }) }}
    </div>

    <main class="flex-1 flex flex-col gap-5 p-4">
      <!-- Semester Selector & Stats -->
      <section class="flex flex-col gap-3">
        <!-- Semester Dropdown -->
        <div class="flex items-center justify-between">
          <div class="relative bg-surface-container-lowest rounded-lg border border-outline-variant shadow-sm px-3 py-2 flex items-center gap-2 cursor-pointer active:scale-95 transition-transform">
            <IOSSelect v-model="selectedSemester" @change="handleSemesterChange" class="appearance-none bg-transparent border-none text-sm text-on-surface font-medium pr-6 focus:outline-none">
              <option v-for="sem in semesters" :key="sem" :value="sem">{{ sem }}</option>
            </IOSSelect>
            <span class="material-symbols-outlined text-outline absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none text-base">arrow_drop_down</span>
          </div>
        </div>

        <!-- Stats Bento Grid -->
        <div v-if="!isInitialLoading && exams.length > 0" class="grid grid-cols-2 gap-3">
          <div class="bg-primary-container rounded-2xl p-4 flex flex-col justify-center items-start shadow-sm">
            <span class="text-xs font-medium text-on-primary-container/80 mb-1">{{ t('exam.upcoming') }}</span>
            <div class="flex items-baseline gap-1">
              <span class="text-3xl font-bold text-on-primary-container leading-tight">{{ futureCount }}</span>
              <span class="text-[10px] font-semibold text-on-primary-container/80">{{ t('exam.countUnit') }}</span>
            </div>
          </div>
          <div class="bg-surface-container-lowest rounded-2xl p-4 flex flex-col justify-center items-start border border-surface-container-highest shadow-sm">
            <span class="text-xs font-medium text-on-surface-variant mb-1">{{ t('exam.passed') }}</span>
            <div class="flex items-baseline gap-1">
              <span class="text-3xl font-bold text-on-surface leading-tight">{{ passedCount }}</span>
              <span class="text-[10px] font-semibold text-on-surface-variant">{{ t('exam.countUnit') }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Content Area -->
      <section class="flex flex-col gap-4">
        <TEmptyState v-if="isInitialLoading" type="loading" :message="t('exam.loading')" />
        <!-- P0-2（#1158）离线且无缓存：复用离线横幅配色，渲染可读离线态（非原始错误） -->
        <div v-else-if="offlineNoCache" class="mx-4 mt-2 px-4 py-8 rounded-xl bg-error-container/60 text-on-error-container flex flex-col items-center gap-2 text-center">
          <span class="material-symbols-outlined text-4xl">cloud_off</span>
          <p class="text-sm font-medium leading-relaxed">{{ t('common.offline.noCache') }}</p>
          <button class="mt-1 px-5 py-2 bg-primary text-on-primary rounded-lg font-semibold text-sm" @click="fetchExams">{{ t('common.retry') }}</button>
        </div>
        <TEmptyState v-else-if="error" type="error" :message="error">
          <button class="mt-3 px-5 py-2 bg-primary text-on-primary rounded-lg font-semibold text-sm" @click="fetchExams">{{ t('common.retry') }}</button>
        </TEmptyState>
        <TEmptyState v-else-if="exams.length === 0" type="empty" :message="t('exam.empty')" />

        <!-- Exam Cards -->
        <template v-else>
          <article
            v-for="(exam, index) in processedExams"
            :key="index"
            :class="[
              'bg-surface-container-lowest rounded-2xl overflow-hidden shadow-[0_4px_15px_rgba(0,0,0,0.03)] border relative',
              isPassed(exam)
                ? 'border-surface-container-highest opacity-70'
                : getCountdownLabel(exam.exam_date)
                  ? 'border-primary/10'
                  : 'border-surface-container-highest'
            ]"
          >
            <!-- Top Accent Line (upcoming with countdown only) -->
            <div v-if="!isPassed(exam) && getCountdownLabel(exam.exam_date)" class="h-1 w-full bg-gradient-to-r from-accent-gradient-start to-accent-gradient-end"></div>

            <div class="p-4 flex flex-col gap-3">
              <!-- Header Row -->
              <div class="flex justify-between items-start">
                <div>
                  <h2 :class="[
                    'text-lg font-bold mb-1',
                    isPassed(exam) ? 'text-on-surface line-through decoration-outline-variant' : 'text-on-surface'
                  ]">{{ exam.course_name }}</h2>
                  <span v-if="exam.exam_type" :class="[
                    'inline-block text-[10px] font-semibold px-2 py-0.5 rounded',
                    isPassed(exam)
                      ? 'bg-surface-container text-on-surface-variant'
                      : 'bg-primary-fixed text-on-primary-fixed'
                  ]">{{ exam.exam_type }}</span>
                </div>
                <!-- Countdown / Status Badge -->
                <div v-if="isPassed(exam)" class="bg-surface-container-high text-on-surface-variant text-xs font-medium px-2 py-1 rounded-full flex items-center gap-1">
                  <span class="material-symbols-outlined text-[14px]">check_circle</span>
                  {{ t('exam.status.finished') }}
                </div>
                <div v-else-if="getCountdownLabel(exam.exam_date)" class="bg-error-container text-on-error-container text-xs font-medium px-2 py-1 rounded-full flex items-center gap-1">
                  <span class="material-symbols-outlined text-[14px]">timer</span>
                  {{ getCountdownLabel(exam.exam_date) }}
                </div>
              </div>

              <!-- Detail Rows -->
              <div class="grid grid-cols-1 gap-2 mt-1">
                <div v-if="exam.exam_date" class="flex items-center gap-2 text-on-surface-variant text-sm">
                  <span class="material-symbols-outlined text-[18px] text-primary">calendar_clock</span>
                  <span>{{ formatExamDate(exam.exam_date) }} {{ formatExamTime(exam.exam_time) }}</span>
                </div>
                <div v-if="exam.location" class="flex items-center gap-2 text-on-surface-variant text-sm">
                  <span class="material-symbols-outlined text-[18px] text-primary">location_on</span>
                  <span>{{ exam.location }}</span>
                </div>
                <div v-if="exam.seat_no" class="flex items-center gap-2 text-on-surface-variant text-sm">
                  <span class="material-symbols-outlined text-[18px] text-primary">chair_alt</span>
                  <span>{{ tf('exam.seatLabel', { seat: exam.seat_no }) }}</span>
                </div>
              </div>
            </div>
          </article>
        </template>
      </section>

      <p class="exam-updated-at">{{ tf('exam.lastUpdated', { time: lastUpdatedAt }) }}</p>
    </main>
  </div>
</template>

<style scoped>
.exam-refresh-btn {
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ui-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.exam-refresh-btn:disabled {
  cursor: wait;
  opacity: 0.72;
}

.exam-refresh-btn .material-symbols-outlined {
  font-size: 22px;
}

.spinning {
  animation: examRefreshSpin 0.8s linear infinite;
}

.exam-updated-at {
  margin: 4px 0 0;
  color: var(--ui-muted);
  font-size: 12px;
  text-align: center;
}

@keyframes examRefreshSpin {
  to {
    transform: rotate(360deg);
  }
}
</style>
