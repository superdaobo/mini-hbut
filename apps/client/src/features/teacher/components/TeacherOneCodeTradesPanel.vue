<script setup lang="ts">
// 教师端一码通：本人交易流水面板（#1358）。
//
// 支持余额明细（balanceTradeList）与消费流水（tradeList）切换、
// 快捷/自定义日期区间筛选以及 `tradeListConfig` 动态类型筛选。

import { computed, ref, watch } from 'vue'
import { TEmptyState } from '../../../components/templates'
import { useI18n, tf } from '../../../utils/app_i18n'
import type {
  TeacherOneCodeDatePreset,
  TeacherOneCodeTradeDomain,
  TeacherOneCodeTradesData,
  TeacherOneCodeTradeTypeOption
} from '../utils/teacherOneCodeNormalize'

const props = defineProps<{
  domain: TeacherOneCodeTradeDomain
  datePreset: TeacherOneCodeDatePreset
  startDate: string
  endDate: string
  selectedTradeType: string
  typeOptions: TeacherOneCodeTradeTypeOption[]
  tradesData: TeacherOneCodeTradesData | null
  loading: boolean
  errorKey: string
  configDegraded?: boolean
}>()

const emit = defineEmits<{
  'change-domain': [domain: TeacherOneCodeTradeDomain]
  'change-preset': [preset: TeacherOneCodeDatePreset]
  'apply-custom-range': [startDate: string, endDate: string]
  'change-type': [tradeType: string]
  retry: []
}>()

const { t } = useI18n()

const customStart = ref(props.startDate)
const customEnd = ref(props.endDate)

watch(
  () => [props.startDate, props.endDate],
  ([nextStart, nextEnd]) => {
    customStart.value = nextStart
    customEnd.value = nextEnd
  }
)

const presetOptions = computed<Array<{ id: TeacherOneCodeDatePreset; label: string }>>(() => [
  { id: '30d', label: t('teacher.oneCode.trades.range30d') },
  { id: '90d', label: t('teacher.oneCode.trades.range90d') },
  { id: '365d', label: t('teacher.oneCode.trades.range365d') },
  { id: 'custom', label: t('teacher.oneCode.trades.rangeCustom') }
])

const items = computed(() => props.tradesData?.items ?? [])
const hasItems = computed(() => items.value.length > 0)

const applyCustomRange = (): void => {
  if (!customStart.value || !customEnd.value) return
  emit('apply-custom-range', customStart.value, customEnd.value)
}
</script>

<template>
  <section class="tch-oc-card p-4 space-y-3" aria-live="polite">
    <!-- 流水域切换：余额明细 / 消费流水 -->
    <div class="tch-oc-tabs grid grid-cols-2 gap-1" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="domain === 'balance'"
        class="tch-oc-tab py-1.5 px-2 text-center"
        :class="domain === 'balance' ? 'tch-oc-tab-active' : 'text-on-surface-variant'"
        :disabled="loading"
        @click="emit('change-domain', 'balance')"
      >
        {{ t('teacher.oneCode.trades.domainBalance') }}
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="domain === 'consume'"
        class="tch-oc-tab py-1.5 px-2 text-center"
        :class="domain === 'consume' ? 'tch-oc-tab-active' : 'text-on-surface-variant'"
        :disabled="loading"
        @click="emit('change-domain', 'consume')"
      >
        {{ t('teacher.oneCode.trades.domainConsume') }}
      </button>
    </div>

    <!-- 日期范围快捷预设 -->
    <div class="flex flex-wrap items-center gap-1.5">
      <button
        v-for="preset in presetOptions"
        :key="preset.id"
        type="button"
        class="tch-oc-chip"
        :class="datePreset === preset.id ? 'tch-oc-chip-active' : 'text-on-surface-variant'"
        :disabled="loading"
        @click="emit('change-preset', preset.id)"
      >
        {{ preset.label }}
      </button>
    </div>

    <!-- 自定义起止日期 -->
    <div v-if="datePreset === 'custom'" class="grid grid-cols-2 gap-2 items-end">
      <label class="block space-y-1">
        <span class="tch-label-micro text-on-surface-variant block">
          {{ t('teacher.oneCode.trades.startDate') }}
        </span>
        <input v-model="customStart" type="date" class="tch-oc-date-input w-full" />
      </label>
      <label class="block space-y-1">
        <span class="tch-label-micro text-on-surface-variant block">
          {{ t('teacher.oneCode.trades.endDate') }}
        </span>
        <input v-model="customEnd" type="date" class="tch-oc-date-input w-full" />
      </label>
      <button
        type="button"
        class="col-span-2 rounded-xl bg-primary text-white text-xs font-semibold py-2 disabled:opacity-50"
        :disabled="loading || !customStart || !customEnd"
        @click="applyCustomRange"
      >
        {{ t('teacher.oneCode.trades.applyFilter') }}
      </button>
    </div>

    <!-- 交易类型筛选（来自 tradeListConfig） -->
    <div v-if="typeOptions.length > 0" class="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        class="tch-oc-chip"
        :class="selectedTradeType === '' ? 'tch-oc-chip-active' : 'text-on-surface-variant'"
        :disabled="loading"
        @click="emit('change-type', '')"
      >
        {{ t('teacher.oneCode.trades.typeAll') }}
      </button>
      <button
        v-for="opt in typeOptions"
        :key="opt.value"
        type="button"
        class="tch-oc-chip"
        :class="selectedTradeType === opt.value ? 'tch-oc-chip-active' : 'text-on-surface-variant'"
        :disabled="loading"
        @click="emit('change-type', opt.value)"
      >
        {{ opt.label }}
      </button>
    </div>

    <div
      v-if="configDegraded"
      class="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-surface-canvas text-on-surface-variant"
    >
      <span class="material-symbols-outlined text-[15px]" aria-hidden="true">info</span>
      <span class="tch-label-caption">{{ t('teacher.oneCode.sectionDegraded') }}</span>
    </div>

    <!-- 收支汇总栏 -->
    <div v-if="tradesData" class="grid grid-cols-3 gap-2">
      <div class="bg-surface-canvas rounded-xl px-2.5 py-2 text-center">
        <span class="tch-label-micro text-outline block">
          {{ t('teacher.oneCode.trades.summaryIncome') }}
        </span>
        <span class="text-xs font-bold text-emerald-600 dark:text-emerald-400 tch-oc-num block mt-0.5">
          +{{ tradesData.summary.incomeText }}
        </span>
      </div>
      <div class="bg-surface-canvas rounded-xl px-2.5 py-2 text-center">
        <span class="tch-label-micro text-outline block">
          {{ t('teacher.oneCode.trades.summaryExpense') }}
        </span>
        <span class="text-xs font-bold text-on-surface tch-oc-num block mt-0.5">
          -{{ tradesData.summary.expenseText }}
        </span>
      </div>
      <div class="bg-surface-canvas rounded-xl px-2.5 py-2 text-center">
        <span class="tch-label-micro text-outline block">{{ startDate.slice(5) }} ~ {{ endDate.slice(5) }}</span>
        <span class="text-xs font-bold text-on-surface-variant tch-oc-num block mt-0.5">
          {{ tf('teacher.oneCode.trades.summaryCount', { n: tradesData.total }) }}
        </span>
      </div>
    </div>

    <!-- 流水列表 / 加载 / 错误 / 空态 -->
    <TEmptyState
      v-if="loading && !hasItems"
      type="loading"
      :message="t('teacher.oneCode.trades.loading')"
    />
    <TEmptyState
      v-else-if="errorKey && !hasItems"
      type="error"
      :message="t(errorKey)"
    >
      <button type="button" class="mt-2 text-primary text-sm font-semibold" @click="emit('retry')">
        {{ t('teacher.oneCode.action.retry') }}
      </button>
    </TEmptyState>
    <div
      v-else-if="!hasItems"
      class="tch-oc-note flex items-center gap-2 p-3 bg-surface-canvas text-on-surface-variant"
    >
      <span class="material-symbols-outlined text-[18px] text-outline" aria-hidden="true">calendar_month</span>
      <span class="text-xs">{{ t('teacher.oneCode.trades.empty') }}</span>
    </div>
    <ul v-else class="divide-y divide-surface-muted">
      <li v-for="item in items" :key="item.id" class="py-2.5 flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold text-on-surface truncate">
            {{ item.merchantName || item.summary || t('teacher.oneCode.trades.untitled') }}
          </p>
          <p
            v-if="item.merchantName && item.summary && item.summary !== item.merchantName"
            class="tch-label-caption text-on-surface-variant truncate mt-0.5"
          >
            {{ item.summary }}
          </p>
          <div class="flex flex-wrap items-center gap-1.5 mt-1">
            <span class="tch-label-micro text-outline tch-oc-num">{{ item.date }}</span>
            <span
              v-if="item.walletName"
              class="tch-label-micro px-1.5 py-0.5 rounded bg-surface-canvas text-on-surface-variant"
            >
              {{ item.walletName }}
            </span>
          </div>
        </div>
        <div class="text-right shrink-0">
          <span
            class="text-sm font-bold tch-oc-num block"
            :class="item.isIncome ? 'text-emerald-600 dark:text-emerald-400' : 'text-on-surface'"
          >
            {{ item.amountText }}
          </span>
          <span
            v-if="item.balanceAfter"
            class="tch-label-micro text-outline tch-oc-num block mt-0.5"
          >
            {{ tf('teacher.oneCode.trades.balanceAfter', { amount: item.balanceAfter }) }}
          </span>
        </div>
      </li>
    </ul>
  </section>
</template>

<style src="../../../styles/views/TeacherOneCode.scoped.css" scoped></style>
