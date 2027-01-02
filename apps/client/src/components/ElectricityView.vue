<script setup>
import { dormLayers, meterText } from '../domain/electricity'
import { dailyUsage } from '../domain/meterUsage'
import { isNativeHostRuntime } from '../platform/native'
import GlassChoices from '../features/appearance/glass/GlassChoices.vue'
import { useLiquidGlassState } from '../utils/ui_settings'
import { useMeterBalances } from '../features/electricity/useMeterBalances'
import { useUsageBars } from '../features/electricity/useUsageBars'
import ElectricityMeterCard from '../features/electricity/ElectricityMeterCard.vue'
import { captureAcademicSession } from '../features/academic/academicSession'
import { demoDormPath, dormNodes, dormTree } from '../features/electricity/dormTree'
import { normalizeDormPathValue, readDorm, saveDorm } from '../utils/dorm_selection'
import { shallowRef, ref, onMounted, onBeforeUnmount, computed, watch } from 'vue'
import { useElectricityPayment } from '../features/electricity/useElectricityPayment'
import { formatRelativeTime } from '../utils/time.js'
import { fetchDormitoryDataset } from '../utils/static_resource_cache.js'
import { useMeterTrends } from '../features/electricity/useMeterTrends'
// #791：t 为 JS 逻辑内取词 / tf 整句插值（模板响应式取词用下方 useI18n 的 t）
import { t, tf } from '../utils/app_i18n'
import { normalizeMonthSeries } from '../utils/electricity_month_series'
import {
  isUsageSnapshotOnly,
  resolveUsageEmptyText
} from '../utils/electricity_usage_ui'
import { TPageHeader } from './templates'
import { useI18n } from '../utils/app_i18n'
import { isTestAccountSession, isTestAccountStudentId } from '../utils/test_account.js'

const props = defineProps({
  studentId: { type: String, default: '' }
})

const emit = defineEmits(['back', 'logout'])

// 状态
const dormData = shallowRef([])
const selectedPath = ref([]) // [area_id, building_id, level_id, room_id]

// #791：响应式 t —— 语言切换后模板即时生效
const { t: tLocale } = useI18n()

// 缴费演示提示：专名「i 湖工」经字典两侧同值保留中文（tf 在 computed 内随语言刷新）
const tfPayDemoHint = computed(() =>
  tf('electricity.pay.demoHint', { app: t('electricity.iHubut.name') })
)

const nodes = computed(() => dormNodes(dormData.value, selectedPath.value))
const currentArea = computed(() => nodes.value.area)
const currentBuilding = computed(() => nodes.value.building)
const currentLevel = computed(() => nodes.value.level)
const currentRoom = computed(() => nodes.value.room)
const isDualBilling = computed(() => !!currentLevel.value?.dual)

const meterTargets = computed(() => {
  const [area, building, layer, room] = selectedPath.value
  if (!room || !currentRoom.value) return []
  const { lightLayerId, acLayerId } = dormLayers(layer)
  if (!lightLayerId) return []
  const targets = [{ area, building, layer: lightLayerId, room }]
  if (acLayerId && currentRoom.value.acRoom) {
    targets.push({ area, building, layer: acLayerId, room: currentRoom.value.acRoom })
  }
  return targets
})

const {
  fetchBalance, balanceData, acBalanceData, primary, secondary, loading, acLoading, offline, syncTime, errorMsg
} = useMeterBalances(() => props.studentId, meterTargets, () => [
  currentArea.value?.label, currentBuilding.value?.label, currentLevel.value?.label, currentRoom.value?.label
].filter(Boolean).join(' / '))

const tfOfflineLastUpdate = computed(() => syncTime.value
  ? tf('electricity.offlineBanner.lastUpdate', { time: formatRelativeTime(syncTime.value) })
  : '')

const persistSelection = () => {
  if (!currentRoom.value) return
  saveDorm(props.studentId, selectedPath.value, roomLabelText(), currentRoom.value.acRoom, isTestAccountSession())
}

let datasetRequest = 0
const restoreDorm = async () => {
  const request = ++datasetRequest
  const studentId = props.studentId
  const demo = isTestAccountSession()
  const session = captureAcademicSession(studentId)
  const isCurrent = () => request === datasetRequest && session.current() && demo === isTestAccountSession()
  selectedPath.value = []
  dormData.value = []
  if (!isCurrent()) return
  try {
    const { data } = await fetchDormitoryDataset()
    if (!isCurrent()) return
    dormData.value = dormTree(data?.data, n => tf('electricity.unit.floorN', { n }))
    const saved = readDorm(studentId, demo)?.path ?? []
    const path = dormNodes(dormData.value, saved).room ? saved : demo ? demoDormPath(dormData.value) : []
    if (path.length === 4) {
      selectedPath.value = path
      persistSelection()
      void fetchBalance()
    }
  } catch {
    if (!isCurrent()) return
    errorMsg.value = t('electricity.error.loadDorm')
  }
  // Opening the page looks up the saved (or already bound) room once.
  if (isCurrent()) void loadUsageStats()
}

onMounted(restoreDorm)
watch(() => props.studentId, restoreDorm, { flush: 'sync' })
onBeforeUnmount(() => { datasetRequest += 1 })

const selectedAreaValue = computed({
  get: () => selectedPath.value[0] ?? '',
  set: (value) => handleSelect(0, value)
})

const selectedBuildingValue = computed({
  get: () => selectedPath.value[1] ?? '',
  set: (value) => handleSelect(1, value)
})

const selectedLevelValue = computed({
  get: () => selectedPath.value[2] ?? '',
  set: (value) => handleSelect(2, value)
})

const selectedRoomValue = computed({
  get: () => selectedPath.value[3] ?? '',
  set: (value) => handleSelect(3, value)
})

const handleSelect = (level, value) => {
  const id = normalizeDormPathValue(value)
  if (id === selectedPath.value[level]) return
  const path = selectedPath.value.slice(0, level)
  if (id && path.length === level) path.push(id)
  selectedPath.value = path
  if (level === 3 && path.length === 4 && currentRoom.value) {
    persistSelection()
    void fetchBalance()
    void loadUsageStats({ updateBinding: true })
  }
}

const handleBack = () => emit('back')

const { payLoading, payDisabled, showPayQr, payQr, openElectricityPay, togglePayQr } =
  useElectricityPayment(() => props.studentId, () => selectedPath.value)
const demoMode = computed(() => isTestAccountStudentId(props.studentId) || isTestAccountSession())
const roomLabelText = (kind = 'light') => {
  if (!currentRoom.value) return ''
  const room = kind === 'ac' && currentRoom.value.acLabel
    ? { label: currentRoom.value.acLabel } : currentRoom.value
  return [currentArea.value, currentBuilding.value, currentLevel.value, room]
    .map(node => node?.label).filter(Boolean).join(' ')
}
const {
  usageStats, usageLoading, usageError, activeMeter, forecast, bindingUnconfirmed, switchMeter, loadUsageStats
} = useMeterTrends(() => props.studentId, meterTargets, roomLabelText, primary, secondary)
const forecastLabel = computed(() => {
  if (!forecast.value) return ''
  if (forecast.value.days < 1) return tLocale('electricity.usage.underDay')
  return tf('electricity.usage.daysLeft', { n: Number(forecast.value.days.toFixed(1)) })
})
const forecastRate = computed(() => forecast.value ? tf('electricity.usage.average', {
  count: forecast.value.count, average: forecast.value.average.toFixed(2)
}) : '')
/** 趋势视图：week | month */
const preferredTab = ref('week')
const canLoadTrend = computed(() => isNativeHostRuntime() || demoMode.value)
const weekPoints = computed(() =>
  dailyUsage(usageStats.value?.points, new Date(), tLocale('electricity.usage.kwh'))
)

// #1310：月序列按月解析/去重/升序；「本月」只认当前自然月
const monthSeries = computed(() =>
  normalizeMonthSeries(usageStats.value?.month_points || usageStats.value?.monthPoints)
)
const monthPoints = computed(() => monthSeries.value.points.map(point => ({
  ...point, unit: tLocale('electricity.usage.kwh')
})))
// A room can have only one kind of history. Keep a deliberate preference
// for the next meter, but never select an empty tab over usable readings.
const usageTab = computed(() => {
  if (!weekPoints.value.length && monthPoints.value.length) return 'month'
  if (!monthPoints.value.length && weekPoints.value.length) return 'week'
  return preferredTab.value
})
const availablePeriod = computed(() => {
  if (Boolean(weekPoints.value.length) === Boolean(monthPoints.value.length)) return ''
  return weekPoints.value.length ? tLocale('electricity.usage.onlyDay') : tLocale('electricity.usage.onlyMonth')
})

const liquid = useLiquidGlassState()
const periods = computed(() => [
  { value: 'week', label: tLocale('electricity.usage.tabDay'), disabled: !weekPoints.value.length },
  { value: 'month', label: tLocale('electricity.usage.tabMonth'), disabled: !monthPoints.value.length }
])
const meters = computed(() => [
  { value: 'light', label: tLocale('electricity.card.lighting') },
  { value: 'ac', label: tLocale('electricity.card.ac') }
])
const monthMissingCurrent = computed(
  () =>
    usageTab.value === 'month' &&
    monthPoints.value.length > 0 &&
    !monthSeries.value.currentMonthPoint
)

const activePoints = computed(() =>
  usageTab.value === 'month' ? monthPoints.value : weekPoints.value
)

const { chart: ibarRef, selected: selectedBarIdx, start, move, end, navigate } = useUsageBars(activePoints)

const chartMax = computed(() => {
  const vals = activePoints.value.map((p) => p.value)
  const m = Math.max(0, ...vals)
  return m > 0 ? m : 1
})

const activePointIndex = computed(() => {
  const pts = activePoints.value
  if (!pts.length) return -1
  if (selectedBarIdx.value >= 0 && selectedBarIdx.value < pts.length) {
    return selectedBarIdx.value
  }
  if (usageTab.value === 'month') {
    const currentIdx = pts.findIndex((p) => p.isCurrentMonth)
    if (currentIdx >= 0) return currentIdx
  }
  return pts.length - 1
})

const selectedPoint = computed(() => {
  const pts = activePoints.value
  const i = activePointIndex.value
  if (!pts.length || i < 0) return null
  return { ...pts[i], index: i }
})

const periodSum = computed(() =>
  activePoints.value.reduce((s, p) => s + (Number(p.value) || 0), 0)
)

const todayUse = computed(() => meterText(usageStats.value?.today_use ?? usageStats.value?.todayUse))
const selectedRoomLabel = computed(() => roomLabelText())

const displayRoomName = computed(() => {
  // 优先展示「当前选择器」房间，避免仍显示绑定 101 造成误解
  if (selectedRoomLabel.value) return selectedRoomLabel.value
  return usageStats.value?.room_name || usageStats.value?.roomName || ''
})

const usageSourceHint = computed(() => {
  const src = usageStats.value?.source || ''
  const hint = usageStats.value?.hint || ''
  if (hint) return hint
  if (src === 'selected' && !selectedRoomLabel.value) return tLocale('electricity.usage.sourceSelected')
  if (src === 'bound') return tLocale('electricity.usage.sourceBound')
  return ''
})

/** 四级宿舍已齐（换房后趋势以所选房为准） */
const hasSelectedRoom = computed(() => selectedPath.value.length === 4)

/**
 * 换房后智能水电常只回快照（余额/余量、无分日曲线）。
 * 必须与「未选房」空态区分，避免误导文案「请先选择宿舍」。
 */
const usageSnapshotOnly = computed(() => isUsageSnapshotOnly(usageStats.value))

const usageEmptyText = computed(() =>
  resolveUsageEmptyText({
    hasSelectedRoom: hasSelectedRoom.value,
    stats: usageStats.value
  })
)

const usageSnapshotQuantity = computed(() => meterText(usageStats.value?.quantity))
const usageSnapshotBalance = computed(() => meterText(usageStats.value?.balance))

const switchUsageTab = (tab) => {
  if (tab === 'week' ? weekPoints.value.length : tab === 'month' && monthPoints.value.length) {
    preferredTab.value = tab
  }
}

const refreshReadings = () => {
  void fetchBalance({ forceNetwork: true })
  void loadUsageStats()
}

</script>

<template>
  <div class="electricity-page text-on-surface min-h-screen flex flex-col font-body-md max-w-[448px] mx-auto relative overflow-x-hidden">
    <!-- Header -->
    <TPageHeader floating icon="bolt" :title="tLocale('electricity.title')" @back="handleBack" />

    <main class="flex-1 px-container-padding pb-4 flex flex-col gap-5 mt-4">
      <!-- Offline Banner -->
      <div v-if="offline" class="bg-surface-container-high rounded-lg p-3 flex items-start gap-3">
        <span class="material-symbols-outlined text-secondary mt-0.5" style="font-variation-settings: 'FILL' 0;">cloud_off</span>
        <div>
          <p class="font-body-md text-on-surface-variant text-body-md">{{ tLocale('electricity.offlineBanner.text') }}</p>
          <p class="font-label-md text-outline text-label-md mt-1">{{ tfOfflineLastUpdate }}</p>
        </div>
      </div>

      <!-- Dormitory Selector Card -->
      <section class="glass-card rounded-2xl p-5">
        <h2 class="font-headline-sm text-headline-sm text-on-surface mb-4 flex items-center gap-2">
          <span class="material-symbols-outlined text-primary" style="font-variation-settings: 'FILL' 0;">apartment</span>
          {{ tLocale('electricity.selector.title') }}
        </h2>
        <div class="grid grid-cols-2 gap-3">
          <!-- 校区 -->
          <div class="relative">
            <label class="block font-label-sm text-label-sm text-outline mb-1 pl-1">{{ tLocale('electricity.selector.area') }}</label>
            <IOSSelect glass :title="tLocale('electricity.selector.area')" v-model="selectedAreaValue" :placeholder="tLocale('electricity.selector.placeholder.area')" class="w-full bg-surface-container-low rounded-xl text-sm">
              <option value="" disabled>{{ tLocale('electricity.selector.placeholder.area') }}</option>
              <option v-for="area in dormData" :key="area.value" :value="area.value">{{ area.label }}</option>
            </IOSSelect>
          </div>
          <!-- 楼栋 -->
          <div class="relative">
            <label class="block font-label-sm text-label-sm text-outline mb-1 pl-1">{{ tLocale('electricity.selector.building') }}</label>
            <IOSSelect glass :title="tLocale('electricity.selector.building')" v-model="selectedBuildingValue" :disabled="!selectedPath[0]" :placeholder="tLocale('electricity.selector.placeholder.building')" class="w-full bg-surface-container-low rounded-xl text-sm">
              <option value="" disabled>{{ tLocale('electricity.selector.placeholder.building') }}</option>
              <template v-if="currentArea">
                <option v-for="b in currentArea.children" :key="b.value" :value="b.value">{{ b.label }}</option>
              </template>
            </IOSSelect>
          </div>
          <!-- 楼层 -->
          <div class="relative">
            <label class="block font-label-sm text-label-sm text-outline mb-1 pl-1">{{ tLocale('electricity.selector.level') }}</label>
            <IOSSelect glass :title="tLocale('electricity.selector.level')" v-model="selectedLevelValue" :disabled="!selectedPath[1]" :placeholder="tLocale('electricity.selector.placeholder.level')" class="w-full bg-surface-container-low rounded-xl text-sm">
              <option value="" disabled>{{ tLocale('electricity.selector.placeholder.level') }}</option>
              <template v-if="currentBuilding">
                <option v-for="l in currentBuilding.children" :key="l.value" :value="l.value">{{ l.label }}</option>
              </template>
            </IOSSelect>
          </div>
          <!-- 房间 -->
          <div class="relative">
            <label class="block font-label-sm text-label-sm text-outline mb-1 pl-1">{{ tLocale('electricity.selector.room') }}</label>
            <IOSSelect glass :title="tLocale('electricity.selector.room')" v-model="selectedRoomValue" :disabled="!selectedPath[2]" :placeholder="tLocale('electricity.selector.placeholder.room')" class="w-full bg-surface-container-low rounded-xl text-sm">
              <option value="" disabled>{{ tLocale('electricity.selector.placeholder.room') }}</option>
              <template v-if="currentLevel">
                <option v-for="r in currentLevel.children" :key="r.value" :value="r.value">{{ r.label }}</option>
              </template>
            </IOSSelect>
          </div>
        </div>
        <p v-if="!demoMode" class="mt-3 text-label-md text-on-surface-variant">
          {{ tLocale('electricity.binding.selectHint') }}
        </p>
        <p v-if="bindingUnconfirmed" role="status" class="mt-2 text-label-md text-error">
          {{ tLocale('electricity.binding.unconfirmed') }}
        </p>
      </section>

      <!-- Loading State -->
      <div v-if="loading" class="glass-card rounded-2xl p-8 flex flex-col items-center justify-center gap-3">
        <div class="animate-spin">
          <span class="material-symbols-outlined text-primary text-3xl" style="font-variation-settings: 'FILL' 0;">progress_activity</span>
        </div>
        <p class="font-body-md text-body-md text-on-surface-variant">{{ tLocale('electricity.loading') }}</p>
      </div>

      <template v-else-if="balanceData || acBalanceData">
        <ElectricityMeterCard
          :kind="isDualBilling ? 'lighting' : 'balance'"
          :reading="balanceData || {}"
          :pay-disabled="payDisabled"
          :pay-loading="payLoading"
          @pay="openElectricityPay"
          @refresh="refreshReadings"
        />
        <ElectricityMeterCard
          v-if="isDualBilling && acBalanceData"
          kind="ac"
          :reading="acBalanceData"
          :pay-disabled="payDisabled"
          :pay-loading="payLoading"
          @pay="openElectricityPay"
          @refresh="refreshReadings"
        />
        <section v-else-if="isDualBilling && currentRoom?.acRoom && !acLoading" class="glass-card rounded-2xl p-5 flex items-center gap-3">
          <span class="material-symbols-outlined text-outline" style="font-variation-settings: 'FILL' 0;">ac_unit</span>
          <p class="font-body-md text-body-md text-on-surface-variant">{{ tLocale('electricity.acQueryFailed') }}</p>
        </section>
      </template>

      <!-- Error State -->
      <div v-else-if="errorMsg" class="glass-card-warning rounded-2xl p-5 flex items-center gap-3">
        <span class="material-symbols-outlined text-error" style="font-variation-settings: 'FILL' 0;">error</span>
        <p class="font-body-md text-body-md text-error">{{ errorMsg }}</p>
      </div>

      <!-- Empty State -->
      <div v-else class="glass-card rounded-2xl p-8 flex flex-col items-center justify-center gap-3 text-center">
        <span class="material-symbols-outlined text-4xl text-outline" style="font-variation-settings: 'FILL' 0;">electric_meter</span>
        <p class="font-body-md text-body-md text-on-surface-variant">{{ tLocale('electricity.empty') }}</p>
      </div>

      <!-- 用电趋势：跟随所选房间 + 日/月动画柱图 -->
      <section class="util-card usage-card">
        <div class="util-card-head">
          <div>
            <h3>{{ tLocale('electricity.usage.title') }}</h3>
            <p v-if="displayRoomName" class="bound-tag">{{ displayRoomName }}</p>
            <p v-if="usageSourceHint" class="bound-tag soft">{{ usageSourceHint }}</p>
          </div>
          <GlassChoices v-if="liquid.controls" class="glass-segments seg period-switch"
                        :label="tLocale('electricity.usage.title')" :choices="periods"
                        :model-value="usageTab" @update:model-value="switchUsageTab" />
          <div v-else class="seg">
            <button type="button" :disabled="!weekPoints.length" :aria-pressed="usageTab === 'week'" :class="{ on: usageTab === 'week' }" @click="switchUsageTab('week')">{{ tLocale('electricity.usage.tabDay') }}</button>
            <button type="button" :disabled="!monthPoints.length" :aria-pressed="usageTab === 'month'" :class="{ on: usageTab === 'month' }" @click="switchUsageTab('month')">{{ tLocale('electricity.usage.tabMonth') }}</button>
          </div>
        </div>
        <GlassChoices v-if="liquid.controls && meterTargets.length === 2" class="glass-segments seg meter-switch"
                      :label="tLocale('electricity.usage.meter')" :choices="meters"
                      :model-value="activeMeter" @update:model-value="switchMeter" />
        <div v-else-if="meterTargets.length === 2" class="seg meter-switch" role="group" :aria-label="tLocale('electricity.usage.meter')">
          <button type="button" :aria-pressed="activeMeter === 'light'" :class="{ on: activeMeter === 'light' }" @click="switchMeter('light')">
            <span class="material-symbols-outlined" aria-hidden="true">lightbulb</span>
            {{ tLocale('electricity.card.lighting') }}
          </button>
          <button type="button" :aria-pressed="activeMeter === 'ac'" :class="{ on: activeMeter === 'ac' }" @click="switchMeter('ac')">
            <span class="material-symbols-outlined" aria-hidden="true">ac_unit</span>
            {{ tLocale('electricity.card.ac') }}
          </button>
        </div>
        <div v-if="forecast" role="status" class="meter-forecast">
          <strong>{{ forecastLabel }}</strong>
          <span>{{ forecastRate }}</span>
        </div>
        <div v-if="!canLoadTrend" class="util-muted">{{ tLocale('electricity.usage.nativeOnly') }}</div>
        <div v-else-if="usageLoading" class="util-muted pulse" role="status">{{ tLocale('electricity.usage.loadingSmart') }}</div>
        <div v-else-if="usageError" class="util-err-row" role="status">
          <span>{{ usageError }}</span>
          <button type="button" data-lg-touch class="link-btn" @click="loadUsageStats()">{{ tLocale('electricity.usage.retry') }}</button>
        </div>

        <template v-if="activePoints.length">
          <p v-if="availablePeriod" class="util-muted">{{ availablePeriod }}</p>
          <div class="kpi-row">
            <div class="kpi pop">
              <span>{{ tLocale('electricity.usage.today') }}</span>
              <strong>{{ todayUse ?? '—' }}<small>{{ tLocale('electricity.usage.kwh') }}</small></strong>
            </div>
            <div class="kpi focus pop" v-if="selectedPoint">
              <span>{{ selectedPoint.fullLabel }}</span>
              <strong>{{ selectedPoint.value }}<small>{{ selectedPoint.unit }}</small></strong>
            </div>
            <div class="kpi pop">
              <span>{{ tLocale('electricity.usage.total') }}</span>
              <strong>{{ periodSum.toFixed(1) }}<small>{{ tLocale('electricity.usage.kwh') }}</small></strong>
            </div>
          </div>

          <div v-if="monthMissingCurrent" class="util-muted" data-testid="month-missing-current">
            {{ tLocale('electricity.usage.monthMissingCurrent') }}
          </div>

          <div
            class="ibar ready"
            :class="{ 'ibar-week': usageTab === 'week' && activePoints.length <= 7 }"
            role="listbox"
            aria-orientation="horizontal"
            :aria-label="tLocale('electricity.usage.chartAria')"
            ref="ibarRef"
            @pointerdown="start" @pointermove="move" @pointerup="end" @pointercancel="end" @lostpointercapture="end"
          >
            <button
              v-for="(p, i) in activePoints"
              :key="`${activeMeter}-${usageTab}-${p.fullLabel}-${i}`"
              type="button"
              data-lg-touch="segment" class="ibar-col"
              :tabindex="i === activePointIndex ? 0 : -1"
              @keydown="navigate($event, i)"
              role="option"
              :style="{ '--i': Math.min(i, 6) }"
              :aria-selected="i === activePointIndex"
              :aria-label="`${p.fullLabel} · ${p.value} ${p.unit}`"
              :class="{ active: i === activePointIndex }"
              @click="selectedBarIdx = i"
            >
              <div class="ibar-track">
                <div
                  class="ibar-fill"
                  :style="{
                    '--h': (p.value / chartMax) * 100 + '%'
                  }"
                />
              </div>
              <span class="ibar-val">{{ p.value }}</span>
              <span class="ibar-lab">{{ p.label }}</span>
            </button>
          </div>
        </template>

        <!-- 已选房但无曲线：展示快照说明，禁止「请先选择宿舍」 -->
        <div v-else-if="!usageLoading && !usageError && usageSnapshotOnly" class="usage-snapshot">
          <p class="util-muted">
            {{
              usageStats?.message ||
              usageStats?.summary ||
              tLocale('electricity.usage.snapshotNoCurve')
            }}
          </p>
          <div v-if="usageSnapshotQuantity || usageSnapshotBalance" class="kpi-row snapshot-kpi">
            <div v-if="usageSnapshotQuantity" class="kpi pop">
              <span>{{ tLocale('electricity.usage.snapshotQuantity') }}</span>
              <strong>{{ usageSnapshotQuantity }}<small>{{ tLocale('electricity.usage.kwh') }}</small></strong>
            </div>
            <div v-if="usageSnapshotBalance" class="kpi pop">
              <span>{{ tLocale('electricity.usage.snapshotBalance') }}</span>
              <strong>{{ usageSnapshotBalance }}<small>{{ tLocale('electricity.usage.snapshotYuan') }}</small></strong>
            </div>
          </div>
        </div>

        <div v-else-if="canLoadTrend && !usageLoading && !usageError" class="util-muted">{{ usageEmptyText }}</div>
        <button v-if="canLoadTrend && !usageLoading && !usageError && (hasSelectedRoom || usageStats)"
                type="button" data-lg-touch class="link-btn refresh-trend" @click="loadUsageStats()">
          {{ tLocale('electricity.usage.refreshTrend') }}
        </button>
      </section>

      <!-- 充值：直给，无废话 -->
      <section class="util-card pay-card">
        <div class="pay-actions">
          <button
            type="button"
            data-lg-touch class="pay-main"
            :disabled="payDisabled"
            @click="openElectricityPay"
          >
            <span class="material-symbols-outlined">bolt</span>
            {{ payLoading ? tLocale('electricity.pay.opening') : tLocale('electricity.pay.main') }}
          </button>
          <button
            type="button"
            data-lg-touch="round" class="pay-side"
            :disabled="payDisabled"
            :aria-label="tLocale('electricity.pay.qrAlt')"
            :aria-pressed="showPayQr"
            @click="togglePayQr"
          >
            <span class="material-symbols-outlined">qr_code_2</span>
          </button>
        </div>
        <div class="pay-code" :class="{ expanded: showPayQr && payQr }">
          <div class="pay-qr">
            <img v-if="showPayQr && payQr" :src="payQr" :alt="tLocale('electricity.pay.qrAlt')" width="180" height="180" />
          </div>
        </div>
        <!-- 提醒：本页仅查询演示，缴费需前往官方 i 湖工（专名经字典两侧同值保留） -->
        <p class="pay-demo-hint">
          <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 0;">info</span>
          <span>{{ tfPayDemoHint }}</span>
        </p>
      </section>
    </main>
  </div>
</template>

<style src="../styles/views/ElectricityView.scoped.css" scoped></style>
