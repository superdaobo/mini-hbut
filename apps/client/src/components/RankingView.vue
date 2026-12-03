<script setup>
import { ref, onMounted, onBeforeUnmount, computed } from 'vue'
import axios from 'axios'
import { fetchWithCache, getStaleCachedData, setCachedData } from '../utils/api.js'
import { formatRelativeTime } from '../utils/time.js'
import { normalizeSemesterList, resolveCurrentSemester } from '../utils/semester.js'
import { useI18n, tf } from '../utils/app_i18n'
import { TPageHeader, TEmptyState } from './templates'

const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const RANKING_CACHE_REFRESH_RETRY_MS = 8000

const props = defineProps({
  studentId: { type: String, required: true }
})

const emit = defineEmits(['back', 'logout'])

// i18n（#794 批次 I）
const { t } = useI18n()

const loading = ref(false)
const refreshing = ref(false)
const error = ref('')
const ranking = ref(null)
const semesters = ref([])
const selectedSemester = ref('')
const currentSemester = ref('')
const offline = ref(false)
const syncTime = ref('')
const offlineNoCache = ref(false)
const displayedRankingCacheKey = ref('')
const retryCount = ref(0)

const MAX_RETRIES = 2
let rankingRealtimeRetryTimer = null
let rankingRequestSeq = 0

// P0-2（#1158）：设备是否离线（无 navigator 的环境视为在线）。
const isDeviceOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

const resolveRankingSyncTime = (data) => {
  const explicit = String(data?.sync_time || data?.updated_at || data?.timestamp || '').trim()
  if (explicit) return explicit
  if (data?.offline) return syncTime.value || ''
  return new Date().toISOString()
}

const lastUpdatedAt = computed(() => syncTime.value ? formatRelativeTime(syncTime.value) : t('exam.notUpdated'))
const isInitialLoading = computed(() => loading.value && !ranking.value)

const applyRankingPayload = (data, cacheKey = '') => {
  if (!data?.success) return false
  ranking.value = data.data || {}
  offline.value = !!data.offline
  syncTime.value = resolveRankingSyncTime(data)
  displayedRankingCacheKey.value = cacheKey || displayedRankingCacheKey.value
  return true
}

const applyStaleRankingSnapshot = (cacheKey) => {
  const stale = getStaleCachedData(cacheKey)
  const data = stale?.data
  if (!data?.success || !data.data || typeof data.data !== 'object') {
    return false
  }
  return applyRankingPayload(data, cacheKey)
}

const clearRankingRealtimeRetry = () => {
  if (rankingRealtimeRetryTimer) {
    clearTimeout(rankingRealtimeRetryTimer)
    rankingRealtimeRetryTimer = null
  }
}

const scheduleRankingRealtimeRetry = () => {
  clearRankingRealtimeRetry()
  rankingRealtimeRetryTimer = setTimeout(() => {
    rankingRealtimeRetryTimer = null
    if (offline.value) {
      fetchRanking({ keepOfflineBanner: true }).catch(() => {})
    }
  }, RANKING_CACHE_REFRESH_RETRY_MS)
}

// 获取学期列表
const fetchSemesters = async () => {
  try {
    const { data } = await fetchWithCache('semesters', async () => {
      const res = await axios.get(`${API_BASE}/v2/semesters`)
      return res.data
    }, undefined, { staleWhileRevalidate: true, priority: 'foreground' })
    if (data?.success) {
      const sorted = normalizeSemesterList(data.semesters || [])
      semesters.value = sorted
      currentSemester.value = resolveCurrentSemester(sorted, data.current || '')
      if (!selectedSemester.value) {
        selectedSemester.value = ''
      }
    }
  } catch (e) {
    console.error('failed to load semesters:', e)
  }
}

// 获取排名（缓存只做占位，前台请求负责替换为实时数据）
const fetchRanking = async (options = {}) => {
  const requestSeq = ++rankingRequestSeq
  if (!options.forceRetry) retryCount.value = 0
  const studentId = props.studentId
  const semester = selectedSemester.value
  const cacheKey = `ranking:${studentId}:${semester || 'all'}`
  const staleApplied = applyStaleRankingSnapshot(cacheKey)
  if (!staleApplied && displayedRankingCacheKey.value && displayedRankingCacheKey.value !== cacheKey) {
    ranking.value = null
    displayedRankingCacheKey.value = ''
  }
  loading.value = !ranking.value
  refreshing.value = true
  error.value = ''
  clearRankingRealtimeRetry()
  if (!staleApplied || !options.keepOfflineBanner) {
    offline.value = false
    syncTime.value = ''
    offlineNoCache.value = false
  }

  const doFetch = async (attempt) => {
    if (requestSeq !== rankingRequestSeq) return
    try {
      const { data } = await fetchWithCache(cacheKey, async () => {
        const res = await axios.post(`${API_BASE}/v2/ranking`, {
          student_id: studentId,
          semester
        })
        return res.data
      }, undefined, { forceRemote: true, priority: 'foreground' })

      if (requestSeq !== rankingRequestSeq) return
      // P0-1 标准离线空态（离线且无缓存）：渲染可读态，不进入重试与原始错误分支。
      if (data?.noCache) {
        ranking.value = null
        offlineNoCache.value = true
        error.value = ''
        return
      }
      if (data?.success) {
        applyRankingPayload(data, cacheKey)
        if (!data.offline) {
          setCachedData(cacheKey, data)
          clearRankingRealtimeRetry()
        } else {
          scheduleRankingRealtimeRetry()
        }
        return
      }

      // 若返回"会话已过期"尝试重试
      const errMsg = data?.error || ''
      if (attempt < MAX_RETRIES && (errMsg.includes('\u4f1a\u8bdd\u5df2\u8fc7\u671f') || errMsg.includes('\u767b\u5f55'))) {
        console.warn(`[Ranking] session expired, retry #${attempt + 1}...`)
        await new Promise(r => setTimeout(r, 800))
        return doFetch(attempt + 1)
      }
      error.value = errMsg || t('ranking.error.fetchFailed')
    } catch (e) {
      if (requestSeq !== rankingRequestSeq) return
      // P0-2（#1158）：离线时的抛出（如被 10s 超时打断）不重试、不显示原始错误，直接渲染可读离线态。
      if (isDeviceOffline()) {
        ranking.value = null
        offlineNoCache.value = true
        error.value = ''
        return
      }
      if (attempt < MAX_RETRIES) {
        console.warn(`[Ranking] network error, retry #${attempt + 1}:`, e)
        await new Promise(r => setTimeout(r, 1000))
        return doFetch(attempt + 1)
      }
      error.value = e.response?.data?.error || e.message || t('ranking.error.network')
    }
  }

  await doFetch(0)
  if (requestSeq === rankingRequestSeq) {
    loading.value = false
    refreshing.value = false
  }
}

// 切换学期（清空重试计数）
const handleSemesterChange = () => {
  retryCount.value = 0
  fetchRanking()
}

onMounted(async () => {
  fetchRanking()
  fetchSemesters()
})

onBeforeUnmount(() => {
  rankingRequestSeq += 1
  clearRankingRealtimeRetry()
})
</script>

<template>
  <div class="ranking-page min-h-screen bg-surface text-on-surface flex flex-col mx-auto max-w-[448px] relative pb-20">
    <!-- Header -->
    <TPageHeader :title="t('ranking.title')" icon="emoji_events" @back="emit('back')">
      <template #actions>
        <button class="ranking-refresh-btn" type="button" :aria-busy="refreshing || loading" :aria-label="t('ranking.refreshAria')" @click="fetchRanking">
          <span class="material-symbols-outlined" :class="{ spinning: refreshing || loading || offline }">refresh</span>
        </button>
      </template>
    </TPageHeader>

    <!-- Offline Banner -->
    <div v-if="offline" class="mx-4 mt-2 px-3 py-2 rounded-xl bg-error-container/60 text-on-error-container text-xs font-medium">
      {{ tf('ranking.offlineBanner', { time: formatRelativeTime(syncTime) }) }}
    </div>

    <main class="flex-1 w-full px-4 pt-5 flex flex-col gap-5">
      <!-- Semester Select -->
      <section class="flex flex-col gap-3">
        <div class="relative">
          <IOSSelect
            v-model="selectedSemester"
            @change="handleSemesterChange"
            class="w-full appearance-none bg-surface-container-lowest border-none shadow-[0_4px_15px_rgba(0,0,0,0.03)] rounded-xl py-3 px-4 text-base font-medium text-on-surface pr-10 focus:ring-2 focus:ring-primary focus:outline-none"
          >
            <option value="">{{ t('ranking.allSemesters') }}</option>
            <option v-for="sem in semesters" :key="sem" :value="sem">{{ sem }}</option>
          </IOSSelect>
          <span class="material-symbols-outlined absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none">expand_more</span>
        </div>
      </section>

      <!-- Loading / Error / Empty -->
      <TEmptyState v-if="isInitialLoading" type="loading" :message="t('ranking.loading')" />
      <!-- P0-2（#1158）离线且无缓存：复用离线横幅配色，渲染可读离线态（非原始错误） -->
      <div v-else-if="offlineNoCache" class="mx-4 mt-2 px-4 py-8 rounded-xl bg-error-container/60 text-on-error-container flex flex-col items-center gap-2 text-center">
        <span class="material-symbols-outlined text-4xl">cloud_off</span>
        <p class="text-sm font-medium leading-relaxed">{{ t('common.offline.noCache') }}</p>
        <button class="mt-1 px-5 py-2 bg-primary text-on-primary rounded-lg font-semibold text-sm" @click="fetchRanking">{{ t('common.retry') }}</button>
      </div>
      <TEmptyState v-else-if="error" type="error" :message="error">
        <button class="mt-3 px-5 py-2 bg-primary text-on-primary rounded-lg font-semibold text-sm" @click="fetchRanking">{{ t('common.retry') }}</button>
      </TEmptyState>
      <TEmptyState v-else-if="!ranking || !ranking.gpa" type="empty" :message="t('ranking.empty')">
        <p class="text-on-surface-variant text-xs mt-1">{{ t('ranking.emptyHint') }}</p>
      </TEmptyState>

      <!-- Ranking Content -->
      <template v-else>
        <!-- Student Info Hero Card -->
        <section class="bg-gradient-to-br from-accent-gradient-start to-accent-gradient-end rounded-[24px] p-5 text-on-primary shadow-[0_10px_20px_rgba(54,209,220,0.3)] relative overflow-hidden">
          <div class="absolute inset-0 opacity-30 mix-blend-overlay" style="background-image: url('data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNjAiIGhlaWdodD0iNjAiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PHBhdGggZD0iTTU0LjYyNyAwTDYwIDUuMzczLjM3MyA2MEwwIDU0LjYyN1oiIGZpbGw9InJnYmEoMjU1LDI1NSwyNTUsMC4wNSkiIGZpbGwtcnVsZT0iZXZlbm9kZCIvPjwvc3ZnPg==')"></div>
          <div class="relative z-10 flex justify-between items-start mb-6">
            <div>
              <h2 class="text-3xl font-bold leading-tight mb-1">{{ ranking.name || '-' }}</h2>
              <p class="text-sm text-on-primary/80">{{ tf('ranking.studentId', { id: ranking.student_id || studentId }) }}</p>
            </div>
            <div class="bg-on-primary/20 backdrop-blur-sm rounded-lg px-3 py-1 text-xs font-medium border border-on-primary/30">
              {{ ranking.major || '-' }}
            </div>
          </div>
          <div class="relative z-10 grid grid-cols-2 gap-4">
            <div class="flex flex-col">
              <span class="text-[10px] font-semibold text-on-primary/70 mb-1">{{ t('ranking.gpaLabel') }}</span>
              <div class="flex items-baseline gap-2">
                <span class="text-3xl font-bold leading-tight">{{ ranking.gpa || '-' }}</span>
                <span class="text-sm text-on-primary/80">/ 5.0</span>
              </div>
            </div>
            <div class="flex flex-col pl-4 border-l border-on-primary/20">
              <span class="text-[10px] font-semibold text-on-primary/70 mb-1">{{ t('ranking.avgScoreLabel') }}</span>
              <span class="text-xl font-bold mt-1">{{ ranking.avg_score || '-' }}</span>
            </div>
          </div>
        </section>

        <!-- Ranking Tables -->
        <section class="grid grid-cols-1 gap-5">
          <h3 class="text-lg font-bold text-on-surface">{{ t('ranking.overview') }}</h3>

          <!-- GPA Ranking Card -->
          <div class="bg-surface-container-lowest rounded-[24px] p-5 shadow-[0_4px_15px_rgba(0,0,0,0.03)] flex flex-col gap-4 border border-outline-variant/20">
            <div class="flex items-center gap-2 mb-2">
              <div class="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                <span class="material-symbols-outlined text-[18px]">trending_up</span>
              </div>
              <h4 class="text-base font-semibold text-on-surface">{{ t('ranking.gpaRank') }}</h4>
            </div>
            <div class="grid grid-cols-3 gap-3">
              <div class="bg-surface rounded-xl p-3 flex flex-col items-center justify-center text-center">
                <span class="text-[10px] font-semibold text-on-surface-variant mb-1">{{ t('ranking.class') }}</span>
                <span class="text-xl font-bold text-primary">
                  <template v-if="ranking.gpa_class_rank">{{ ranking.gpa_class_rank }}<span class="text-[12px] text-on-surface-variant ml-1 font-normal">/{{ ranking.gpa_class_total }}</span></template>
                  <template v-else>-</template>
                </span>
              </div>
              <div class="bg-surface rounded-xl p-3 flex flex-col items-center justify-center text-center">
                <span class="text-[10px] font-semibold text-on-surface-variant mb-1">{{ t('ranking.major') }}</span>
                <span class="text-xl font-bold text-primary">
                  <template v-if="ranking.gpa_major_rank">{{ ranking.gpa_major_rank }}<span class="text-[12px] text-on-surface-variant ml-1 font-normal">/{{ ranking.gpa_major_total }}</span></template>
                  <template v-else>-</template>
                </span>
              </div>
              <div class="bg-surface rounded-xl p-3 flex flex-col items-center justify-center text-center">
                <span class="text-[10px] font-semibold text-on-surface-variant mb-1">{{ t('ranking.college') }}</span>
                <span class="text-xl font-bold text-primary">
                  <template v-if="ranking.gpa_college_rank">{{ ranking.gpa_college_rank }}<span class="text-[12px] text-on-surface-variant ml-1 font-normal">/{{ ranking.gpa_college_total }}</span></template>
                  <template v-else>-</template>
                </span>
              </div>
            </div>
          </div>

          <!-- Average Score Ranking Card -->
          <div class="bg-surface-container-lowest rounded-[24px] p-5 shadow-[0_4px_15px_rgba(0,0,0,0.03)] flex flex-col gap-4 border border-outline-variant/20">
            <div class="flex items-center gap-2 mb-2">
              <div class="w-8 h-8 rounded-full bg-success-teal/10 flex items-center justify-center text-success-teal">
                <span class="material-symbols-outlined text-[18px]">bar_chart</span>
              </div>
              <h4 class="text-base font-semibold text-on-surface">{{ t('ranking.avgRank') }}</h4>
            </div>
            <div class="grid grid-cols-3 gap-3">
              <div class="bg-surface rounded-xl p-3 flex flex-col items-center justify-center text-center">
                <span class="text-[10px] font-semibold text-on-surface-variant mb-1">{{ t('ranking.class') }}</span>
                <span class="text-xl font-bold text-success-teal">
                  <template v-if="ranking.avg_class_rank">{{ ranking.avg_class_rank }}<span class="text-[12px] text-on-surface-variant ml-1 font-normal">/{{ ranking.avg_class_total }}</span></template>
                  <template v-else>-</template>
                </span>
              </div>
              <div class="bg-surface rounded-xl p-3 flex flex-col items-center justify-center text-center">
                <span class="text-[10px] font-semibold text-on-surface-variant mb-1">{{ t('ranking.major') }}</span>
                <span class="text-xl font-bold text-success-teal">
                  <template v-if="ranking.avg_major_rank">{{ ranking.avg_major_rank }}<span class="text-[12px] text-on-surface-variant ml-1 font-normal">/{{ ranking.avg_major_total }}</span></template>
                  <template v-else>-</template>
                </span>
              </div>
              <div class="bg-surface rounded-xl p-3 flex flex-col items-center justify-center text-center">
                <span class="text-[10px] font-semibold text-on-surface-variant mb-1">{{ t('ranking.college') }}</span>
                <span class="text-xl font-bold text-success-teal">
                  <template v-if="ranking.avg_college_rank">{{ ranking.avg_college_rank }}<span class="text-[12px] text-on-surface-variant ml-1 font-normal">/{{ ranking.avg_college_total }}</span></template>
                  <template v-else>-</template>
                </span>
              </div>
            </div>
          </div>

          <!-- Update Time -->
          <div v-if="syncTime" class="mt-4 text-center">
            <p class="text-xs font-medium text-on-surface-variant">{{ tf('ranking.lastUpdated', { time: lastUpdatedAt }) }}</p>
          </div>
        </section>
      </template>
    </main>
  </div>
</template>

<style scoped>
.ranking-refresh-btn {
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

.ranking-refresh-btn .material-symbols-outlined {
  font-size: 22px;
}

.spinning {
  animation: rankingRefreshSpin 0.8s linear infinite;
}

@keyframes rankingRefreshSpin {
  to {
    transform: rotate(360deg);
  }
}
</style>
