<script setup lang="ts">
// 教师端「一码通」视图（#1358）。
//
// 硬约束（对照 #1358 实测事实）：
//   1. 余额按钱包分项聚合展示（总余额 + 各钱包分项；主账户 0.00 且补助钱包有余额时显式提示）；
//   2. `hasCard === false` 时绝不展示任何实体卡管理或挂失入口；
//   3. 展示本人交易流水（支持余额明细/消费流水、日期、类型筛选）、校园通知（含未读角标，
//      已读仅本地记录）与水电网费状态（教师水电未绑定明确说明，仅开放已绑定网费入口）；
//   4. 复刻 TeacherWorkloadView 的 Academic Minimalist Blue / 暗色 / 返回 / 同步栏风格。

import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { TEmptyState, TModal, TPageHeader } from '../../../components/templates'
import { useAuthStore } from '../../../stores/auth'
import { useI18n, tf } from '../../../utils/app_i18n'
import TeacherSyncBar from '../components/TeacherSyncBar.vue'
import TeacherOneCodeTradesPanel from '../components/TeacherOneCodeTradesPanel.vue'
import TeacherOneCodeUtilitiesPanel from '../components/TeacherOneCodeUtilitiesPanel.vue'
import { useTeacherOneCode } from '../composables/useTeacherOneCode'
import type { TeacherOneCodeNotice } from '../utils/teacherOneCodeNormalize'
import { resolveTeacherAccountId } from '../utils/teacher_scope'

const emit = defineEmits<{ back: [] }>()
const { t } = useI18n()
const auth = useAuthStore()

const {
  profile,
  balance,
  utilities,
  showSubsidyHint,
  sectionErrors,
  notices,
  unreadNoticeCount,
  isLoading,
  isError,
  hasOverviewData,
  errorKey,
  lastSuccessfulSyncAt,
  syncStatus,
  tradeDomain,
  datePreset,
  startDate,
  endDate,
  selectedTradeType,
  currentTradeTypeOptions,
  tradesData,
  tradesLoading,
  tradesErrorKey,
  loadInitial,
  refreshAll,
  loadTrades,
  setTradeDomain,
  setDatePreset,
  applyCustomDateRange,
  setTradeType,
  markNoticeLocalRead,
  isNoticeRead
} = useTeacherOneCode({
  accountId: () => resolveTeacherAccountId(auth.studentId)
})

type ActiveTab = 'trades' | 'notices' | 'utilities'
const activeTab = ref<ActiveTab>('trades')
const selectedNotice = ref<TeacherOneCodeNotice | null>(null)

const selectedNoticeRead = computed(() =>
  selectedNotice.value ? isNoticeRead(selectedNotice.value) : true
)

const unreadBadgeLabel = computed(() =>
  unreadNoticeCount.value > 99 ? '99+' : String(unreadNoticeCount.value)
)

const openNotice = (item: TeacherOneCodeNotice): void => {
  selectedNotice.value = item
}

const closeNotice = (): void => {
  selectedNotice.value = null
}

const markSelectedNoticeRead = (): void => {
  if (!selectedNotice.value || selectedNoticeRead.value) return
  markNoticeLocalRead(selectedNotice.value.id)
}

const onKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Escape' && selectedNotice.value) closeNotice()
}

const handleBack = (): void => {
  if (selectedNotice.value) {
    closeNotice()
    return
  }
  emit('back')
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void loadInitial()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="min-h-screen bg-surface-canvas text-on-surface max-w-[448px] mx-auto pb-24 tch-onecode">
    <TPageHeader :title="t('teacher.oneCode.title')" icon="account_balance_wallet" @back="handleBack">
      <template #actions>
        <button
          type="button"
          class="w-10 h-10 rounded-full flex items-center justify-center text-on-surface active:bg-surface-container-highest"
          :aria-label="t('teacher.oneCode.action.refresh')"
          :disabled="isLoading || tradesLoading"
          @click="refreshAll"
        >
          <span class="material-symbols-outlined" :class="{ 'animate-spin': isLoading || tradesLoading }">
            refresh
          </span>
        </button>
      </template>
    </TPageHeader>

    <main class="px-4 pt-3 space-y-3">
      <TEmptyState
        v-if="isLoading && !hasOverviewData"
        type="loading"
        :message="t('teacher.oneCode.loading')"
      />
      <TEmptyState
        v-else-if="isError && !hasOverviewData"
        type="error"
        :message="t(errorKey)"
      >
        <button type="button" class="mt-3 text-primary font-semibold" @click="refreshAll">
          {{ t('teacher.oneCode.action.retry') }}
        </button>
      </TEmptyState>
      <TEmptyState
        v-else-if="!hasOverviewData"
        :message="t('teacher.oneCode.empty')"
      />

      <template v-else>
        <!-- 总览主卡：身份卡态 + 钱包聚合总余额 + 钱包分项 -->
        <section class="tch-oc-card p-4 space-y-3" aria-live="polite">
          <!-- 教师身份与卡状态胶囊（hasCard=false 时严禁出现任何实体卡/挂失入口） -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0">
              <p v-if="profile.userName" class="text-sm font-bold text-on-surface truncate">
                {{ profile.userName }}
                <span v-if="profile.idSerial" class="tch-label-caption font-medium text-on-surface-variant ml-1 tch-oc-num">
                  {{ profile.idSerial }}
                </span>
              </p>
              <p v-if="profile.deptName || profile.identityName" class="tch-label-caption text-on-surface-variant truncate">
                {{ [profile.deptName, profile.identityName].filter(Boolean).join(' · ') }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-if="profile.hasVirCard"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary tch-label-micro"
              >
                <span class="material-symbols-outlined text-[13px]" aria-hidden="true">badge</span>
                <span>{{ t('teacher.oneCode.card.virtualActive') }}</span>
              </span>
              <span
                v-if="profile.showPhysicalCard && profile.hasCard"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 tch-label-micro"
              >
                <span>{{ t('teacher.oneCode.card.physicalBound') }}</span>
              </span>
              <span
                v-else
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-canvas text-on-surface-variant tch-label-micro"
              >
                <span>{{ t('teacher.oneCode.card.noPhysicalCard') }}</span>
              </span>
            </div>
          </div>

          <!-- 聚合总余额 KPI -->
          <div>
            <p class="tch-label-caption text-on-surface-variant">
              {{ t('teacher.oneCode.hero.totalBalance') }}
            </p>
            <div class="flex items-baseline gap-1.5 mt-1">
              <span class="tch-oc-kpi" :class="balance.available ? 'text-primary' : 'text-on-surface-variant'">
                {{ balance.totalText }}
              </span>
              <span v-if="balance.available" class="text-base font-bold text-primary">
                {{ t('teacher.oneCode.hero.currencyUnit') }}
              </span>
            </div>
            <p v-if="!balance.available" class="tch-label-caption text-on-surface-variant mt-1">
              {{ t('teacher.oneCode.hero.unavailable') }}
            </p>
          </div>

          <!-- 主账户 / 补助钱包双摘要 -->
          <div v-if="balance.available" class="grid grid-cols-2 gap-2">
            <div class="bg-surface-canvas rounded-xl px-3 py-2">
              <span class="tch-label-micro text-outline block">
                {{ t('teacher.oneCode.hero.mainWallet') }}
              </span>
              <span class="text-sm font-bold text-on-surface tch-oc-num block mt-0.5">
                {{ balance.mainBalanceText }}
              </span>
            </div>
            <div class="bg-surface-canvas rounded-xl px-3 py-2">
              <span class="tch-label-micro text-outline block">
                {{ t('teacher.oneCode.hero.subsidyWallet') }}
              </span>
              <span
                class="text-sm font-bold tch-oc-num block mt-0.5"
                :class="balance.hasSubsidyWallet ? 'text-primary' : 'text-on-surface-variant'"
              >
                {{ balance.subsidyBalanceText }}
              </span>
            </div>
          </div>

          <!-- 主账户 0.00 + 补助钱包有余额说明 -->
          <div v-if="showSubsidyHint" class="tch-oc-subsidy-hint px-3 py-2 flex items-start gap-2">
            <span class="material-symbols-outlined text-[16px] text-primary shrink-0 mt-0.5" aria-hidden="true">info</span>
            <p class="tch-label-caption text-on-surface leading-relaxed">
              {{ t('teacher.oneCode.hero.subsidyHint') }}
            </p>
          </div>

          <!-- 各钱包分项明细 -->
          <div v-if="balance.wallets.length > 0" class="space-y-1.5 pt-1">
            <div class="flex items-center justify-between">
              <span class="tch-label-micro text-on-surface-variant">
                {{ t('teacher.oneCode.hero.walletsTitle') }}
              </span>
              <span class="tch-label-micro text-outline tch-oc-num">
                {{ tf('teacher.oneCode.hero.walletsCount', { n: balance.wallets.length }) }}
              </span>
            </div>
            <ul class="space-y-1.5">
              <li
                v-for="wallet in balance.wallets"
                :key="wallet.code"
                class="tch-oc-wallet-row px-3 py-2 flex items-center justify-between gap-2"
                :class="{ 'tch-oc-wallet-subsidy': wallet.isSubsidy }"
              >
                <div class="flex items-center gap-1.5 min-w-0">
                  <span class="text-xs font-semibold text-on-surface truncate">{{ wallet.name }}</span>
                  <span
                    v-if="wallet.isPrimary"
                    class="tch-label-micro px-1.5 py-0.5 rounded bg-surface-canvas text-on-surface-variant shrink-0"
                  >
                    {{ t('teacher.oneCode.hero.primaryBadge') }}
                  </span>
                  <span
                    v-if="wallet.isSubsidy"
                    class="tch-label-micro px-1.5 py-0.5 rounded bg-primary/15 text-primary shrink-0"
                  >
                    {{ t('teacher.oneCode.hero.subsidyBadge') }}
                  </span>
                </div>
                <span class="text-sm font-bold text-on-surface tch-oc-num shrink-0">
                  {{ wallet.balanceText }}
                </span>
              </li>
            </ul>
          </div>
        </section>

        <!-- 三大子功能切换：交易流水 / 校园通知（未读角标） / 缴费服务 -->
        <nav class="tch-oc-tabs grid grid-cols-3 gap-1" role="tablist">
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'trades'"
            class="tch-oc-tab py-2 px-2 text-center"
            :class="activeTab === 'trades' ? 'tch-oc-tab-active' : 'text-on-surface-variant'"
            @click="activeTab = 'trades'"
          >
            {{ t('teacher.oneCode.tab.trades') }}
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'notices'"
            class="tch-oc-tab py-2 px-2 flex items-center justify-center gap-1.5"
            :class="activeTab === 'notices' ? 'tch-oc-tab-active' : 'text-on-surface-variant'"
            @click="activeTab = 'notices'"
          >
            <span>{{ t('teacher.oneCode.tab.notices') }}</span>
            <span v-if="unreadNoticeCount > 0" class="tch-oc-badge-unread tch-oc-num">
              {{ unreadBadgeLabel }}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'utilities'"
            class="tch-oc-tab py-2 px-2 text-center"
            :class="activeTab === 'utilities' ? 'tch-oc-tab-active' : 'text-on-surface-variant'"
            @click="activeTab = 'utilities'"
          >
            {{ t('teacher.oneCode.tab.utilities') }}
          </button>
        </nav>

        <!-- 1. 本人交易流水 -->
        <TeacherOneCodeTradesPanel
          v-if="activeTab === 'trades'"
          :domain="tradeDomain"
          :date-preset="datePreset"
          :start-date="startDate"
          :end-date="endDate"
          :selected-trade-type="selectedTradeType"
          :type-options="currentTradeTypeOptions"
          :trades-data="tradesData"
          :loading="tradesLoading"
          :error-key="tradesErrorKey"
          :config-degraded="Boolean(sectionErrors.tradeConfig)"
          @change-domain="setTradeDomain"
          @change-preset="setDatePreset"
          @apply-custom-range="applyCustomDateRange"
          @change-type="setTradeType"
          @retry="loadTrades"
        />

        <!-- 2. 校园通知与未读角标 -->
        <section v-else-if="activeTab === 'notices'" class="tch-oc-card p-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[18px] text-primary" aria-hidden="true">campaign</span>
              <h2 class="text-sm font-bold text-on-surface">{{ t('teacher.oneCode.notices.title') }}</h2>
            </div>
            <span
              class="tch-label-micro px-2 py-0.5 rounded-full"
              :class="unreadNoticeCount > 0 ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400' : 'bg-surface-canvas text-on-surface-variant'"
            >
              {{
                unreadNoticeCount > 0
                  ? tf('teacher.oneCode.notices.unreadBadge', { n: unreadNoticeCount })
                  : t('teacher.oneCode.notices.allRead')
              }}
            </span>
          </div>

          <div
            v-if="sectionErrors.notices"
            class="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-surface-canvas text-on-surface-variant"
          >
            <span class="material-symbols-outlined text-[15px]" aria-hidden="true">info</span>
            <span class="tch-label-caption">{{ t('teacher.oneCode.sectionDegraded') }}</span>
          </div>

          <div
            v-if="notices.length === 0"
            class="tch-oc-note p-3 bg-surface-canvas flex items-center gap-2 text-on-surface-variant"
          >
            <span class="material-symbols-outlined text-[18px] text-outline" aria-hidden="true">campaign</span>
            <span class="text-xs">{{ t('teacher.oneCode.notices.empty') }}</span>
          </div>

          <ul v-else class="divide-y divide-surface-muted">
            <li v-for="notice in notices" :key="notice.id">
              <button
                type="button"
                class="w-full py-2.5 text-left flex items-center gap-2.5 min-w-0"
                @click="openNotice(notice)"
              >
                <span
                  class="w-2 h-2 rounded-full shrink-0"
                  :class="notice.isRead ? 'bg-outline/30' : 'bg-primary'"
                  aria-hidden="true"
                />
                <span class="flex-1 min-w-0">
                  <span class="block text-sm font-semibold text-on-surface truncate">
                    {{ notice.title || t('teacher.oneCode.notices.untitled') }}
                  </span>
                  <span v-if="notice.summary" class="block tch-label-caption text-on-surface-variant line-clamp-2 mt-0.5">
                    {{ notice.summary }}
                  </span>
                  <span class="block tch-label-micro text-outline mt-1 tch-oc-num">
                    {{ notice.publishTime || t('teacher.oneCode.notices.unknownTime') }}
                  </span>
                </span>
                <span class="material-symbols-outlined text-[18px] text-outline shrink-0" aria-hidden="true">
                  chevron_right
                </span>
              </button>
            </li>
          </ul>
        </section>

        <!-- 3. 缴费服务（水电未绑定明确说明，仅开放已绑定网费） -->
        <TeacherOneCodeUtilitiesPanel
          v-else
          :utilities="utilities"
          :degraded="Boolean(sectionErrors.utilities)"
        />
      </template>

      <TeacherSyncBar
        :status="syncStatus"
        :last-successful-sync-at="lastSuccessfulSyncAt"
        :error-key="isError ? errorKey : ''"
      />
    </main>

    <!-- 校园通知详情弹层（纯文本渲染 + 仅本地标记已读） -->
    <TModal
      :visible="Boolean(selectedNotice)"
      :title="t('teacher.oneCode.notices.detailTitle')"
      width="440px"
      @close="closeNotice"
    >
      <article v-if="selectedNotice" class="space-y-3">
        <h3 class="text-base font-bold text-on-surface break-words">
          {{ selectedNotice.title || t('teacher.oneCode.notices.untitled') }}
        </h3>
        <p class="tch-label-caption text-on-surface-variant tch-oc-num">
          {{ selectedNotice.publishTime || t('teacher.oneCode.notices.unknownTime') }}
        </p>
        <p class="text-sm text-on-surface whitespace-pre-wrap leading-relaxed break-words">
          {{ selectedNotice.content || selectedNotice.summary }}
        </p>
        <button
          v-if="!selectedNoticeRead"
          type="button"
          class="rounded-xl px-3 py-2 text-xs font-semibold bg-primary/10 text-primary"
          @click="markSelectedNoticeRead"
        >
          {{ t('teacher.oneCode.notices.markLocalRead') }}
        </button>
        <p class="tch-label-caption text-on-surface-variant">
          {{ t('teacher.oneCode.notices.localReadHint') }}
        </p>
      </article>
    </TModal>
  </div>
</template>

<style src="../../../styles/views/TeacherOneCode.scoped.css" scoped></style>
