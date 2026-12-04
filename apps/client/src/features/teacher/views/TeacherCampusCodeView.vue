<script setup lang="ts">
// 教师端「一码通校园码」只读展示视图（#1360）。
//
// 安全红线：
//   - 仅展示校园码只读状态、虚拟卡启用状态、刷新周期与票据只读信息；
//   - 严禁渲染付款二维码或提供任何支付/消费/扣款交互入口；
//   - 当 `hasCard === false`（或未知）时，明确隐藏任何实体卡务入口；
//   - 对无权限、会话过期与未开通虚拟卡提供友好提示与重试按钮。
import { computed, onMounted } from 'vue'
import { TEmptyState, TPageHeader } from '../../../components/templates'
import { useI18n, tf } from '../../../utils/app_i18n'
import { useAuthStore } from '../../../stores/auth'
import { useTeacherCampusCode } from '../composables/useTeacherCampusCode'
import { resolveTeacherAccountId } from '../utils/teacher_scope'
import TeacherSyncBar from '../components/TeacherSyncBar.vue'

const emit = defineEmits<{ back: [] }>()
const { t } = useI18n()
const auth = useAuthStore()

const {
  data,
  hasData,
  virtualCardUnactivated,
  showPhysicalCardSection,
  isLoading,
  isError,
  errorKind,
  errorKey,
  lastSuccessfulSyncAt,
  syncStatus,
  load,
  retry
} = useTeacherCampusCode({
  accountId: () => resolveTeacherAccountId(auth.studentId)
})

/** 已展示过的票据结构化字段键，避免在扩展元数据里重复渲染。 */
const DEDUPED_TICKET_KEYS = new Set([
  'status',
  'state',
  'statusDesc',
  'statusName',
  'ticketStatus',
  'ticketType',
  'ticketTypeName',
  'typeName',
  'cardType',
  'name',
  'title',
  'expireTime',
  'validUntil',
  'validTime',
  'endTime',
  'expireAt',
  'remainingCount',
  'remainCount',
  'leftCount',
  'count'
])

/** 错误标题 i18n key：区分无权限、会话过期与通用失败。 */
const errorTitleKey = computed(() => {
  if (errorKind.value === 'unauthorized') return 'teacher.campusCode.error.unauthorizedTitle'
  if (errorKind.value === 'expired') return 'teacher.campusCode.error.expiredTitle'
  return 'teacher.campusCode.error.title'
})

/** 错误说明 i18n key。 */
const errorDescKey = computed(() => {
  if (errorKind.value === 'unauthorized') return 'teacher.campusCode.error.unauthorizedHint'
  if (errorKind.value === 'expired') return 'teacher.campusCode.error.expiredHint'
  return errorKey.value || 'teacher.error.unknown'
})

/** 虚拟卡状态文本。 */
const virtualCardStatusText = computed(() => {
  const flag = data.value?.hasVirCard
  if (flag === true) return t('teacher.campusCode.status.enabled')
  if (flag === false) return t('teacher.campusCode.status.notActivated')
  return '—'
})

/** 校园码状态文本（优先语义态，未识别则回退原始非空状态码）。 */
const qrcodeStatusText = computed(() => {
  const current = data.value
  if (!current) return '—'
  if (current.qrcodeEnabled === true) return t('teacher.campusCode.status.normal')
  if (current.qrcodeEnabled === false) return t('teacher.campusCode.status.disabled')
  return current.qrcodeStatus || '—'
})

/** 刷新周期文案（如「每 60 秒」；缺失显示「—」）。 */
const refreshCycleText = computed(() => {
  const sec = data.value?.refreshSecond
  if (sec === null || sec === undefined) return '—'
  return tf('teacher.campusCode.refresh.seconds', { n: sec })
})

/** 离线/高能模式支持状态文本。 */
const offlineModeText = computed(() => {
  const flag = data.value?.enableOffline
  if (flag === true) return t('teacher.campusCode.status.supported')
  if (flag === false) return t('teacher.campusCode.status.unsupported')
  return '—'
})

/** 票据只读信息展示行。 */
const ticketRows = computed(() => {
  const current = data.value
  if (!current || !current.ticketAvailable) return []
  const rows: Array<{ key: string; label: string; value: string }> = []
  if (current.ticketStatus) {
    rows.push({
      key: 'ticketStatus',
      label: t('teacher.campusCode.ticket.field.status'),
      value: current.ticketStatus
    })
  }
  if (current.ticketType) {
    rows.push({
      key: 'ticketType',
      label: t('teacher.campusCode.ticket.field.type'),
      value: current.ticketType
    })
  }
  if (current.expireTime) {
    rows.push({
      key: 'expireTime',
      label: t('teacher.campusCode.ticket.field.expireTime'),
      value: current.expireTime
    })
  }
  if (current.remainingCount !== null) {
    rows.push({
      key: 'remainingCount',
      label: t('teacher.campusCode.ticket.field.remainingCount'),
      value: String(current.remainingCount)
    })
  }
  for (const item of current.ticketMeta) {
    if (DEDUPED_TICKET_KEYS.has(item.key)) continue
    rows.push({
      key: `meta-${item.key}`,
      label: item.key,
      value: item.value
    })
  }
  return rows
})

const reload = async (): Promise<void> => {
  await retry()
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="min-h-screen bg-surface-canvas text-on-surface max-w-[448px] mx-auto pb-24 tch-cc">
    <TPageHeader :title="t('teacher.campusCode.title')" icon="qr_code_2" @back="emit('back')">
      <template #actions>
        <button
          type="button"
          class="w-10 h-10 rounded-full flex items-center justify-center text-on-surface active:bg-surface-container-highest"
          :aria-label="t('teacher.campusCode.action.refresh')"
          :disabled="isLoading"
          @click="reload"
        >
          <span class="material-symbols-outlined" :class="{ 'animate-spin': isLoading }">
            refresh
          </span>
        </button>
      </template>
    </TPageHeader>

    <main class="px-4 pt-3 space-y-3">
      <TEmptyState
        v-if="isLoading && !hasData"
        type="loading"
        :message="t('teacher.campusCode.loading')"
      />

      <!-- 无权限 / 会话过期 / 网络异常：整页错误态 + 重试 -->
      <TEmptyState
        v-else-if="isError && !hasData"
        type="error"
        :message="t(errorTitleKey)"
      >
        <p class="mt-1.5 text-xs text-on-surface-variant">{{ t(errorDescKey) }}</p>
        <button
          type="button"
          class="mt-3 text-primary font-semibold"
          data-testid="retry-button"
          @click="reload"
        >
          {{ t('teacher.campusCode.action.retry') }}
        </button>
      </TEmptyState>

      <TEmptyState v-else-if="!hasData" :message="t('teacher.campusCode.empty')">
        <button
          type="button"
          class="mt-3 text-primary font-semibold"
          data-testid="retry-button"
          @click="reload"
        >
          {{ t('teacher.campusCode.action.retry') }}
        </button>
      </TEmptyState>

      <template v-else>
        <!-- 只读安全声明横幅：明确告知不含付款码生成及任何支付能力 -->
        <section class="tch-cc-banner px-3.5 py-3 flex items-start gap-2.5" data-testid="readonly-banner">
          <span
            class="material-symbols-outlined text-primary text-[20px] shrink-0 mt-0.5"
            aria-hidden="true"
          >
            verified_user
          </span>
          <div class="min-w-0">
            <p class="text-xs font-bold text-primary">{{ t('teacher.campusCode.readonly.title') }}</p>
            <p class="tch-label-caption text-on-surface-variant mt-0.5">
              {{ t('teacher.campusCode.readonly.desc') }}
            </p>
          </div>
        </section>

        <!-- 未开通虚拟校园卡友好空态 -->
        <section
          v-if="virtualCardUnactivated"
          class="tch-cc-card p-5"
          data-testid="unactivated-virtual-card"
        >
          <TEmptyState :message="t('teacher.campusCode.unactivated.title')">
            <p class="mt-1.5 text-xs text-on-surface-variant">
              {{ t('teacher.campusCode.unactivated.desc') }}
            </p>
            <p
              v-if="data?.positionName"
              class="mt-2 tch-label-caption text-on-surface-variant"
            >
              {{ tf('teacher.campusCode.field.positionValue', { value: data.positionName }) }}
            </p>
            <button
              type="button"
              class="mt-3 text-primary font-semibold"
              data-testid="retry-button"
              @click="reload"
            >
              {{ t('teacher.campusCode.action.retry') }}
            </button>
          </TEmptyState>
        </section>

        <template v-else>
          <!-- 主状态卡：虚拟卡状态、校园码状态、身份岗位、刷新周期与离线能力 -->
          <section class="tch-cc-card p-4 space-y-3.5" aria-live="polite" data-testid="status-card">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2 min-w-0">
                <span
                  class="w-9 h-9 rounded-2xl bg-surface-highlight text-primary flex items-center justify-center shrink-0"
                >
                  <span class="material-symbols-outlined text-[20px]" aria-hidden="true">
                    qr_code_2
                  </span>
                </span>
                <div class="min-w-0">
                  <h2 class="text-sm font-bold text-on-surface truncate">
                    {{ t('teacher.campusCode.card.title') }}
                  </h2>
                  <p class="tch-label-caption text-on-surface-variant truncate">
                    {{ tf('teacher.campusCode.field.positionValue', { value: data?.positionName || '—' }) }}
                  </p>
                </div>
              </div>
              <span class="tch-cc-pill tch-cc-pill--readonly shrink-0">
                {{ t('teacher.campusCode.badge.readOnly') }}
              </span>
            </div>

            <!-- 核心状态列表 -->
            <ul class="divide-y divide-surface-muted">
              <li class="flex items-center justify-between py-2.5 gap-2">
                <span class="text-sm text-on-surface-variant">
                  {{ t('teacher.campusCode.field.virtualCard') }}
                </span>
                <span
                  class="tch-cc-pill"
                  :class="data?.hasVirCard === true ? 'tch-cc-pill--active' : 'tch-cc-pill--muted'"
                >
                  {{ virtualCardStatusText }}
                </span>
              </li>
              <li class="flex items-center justify-between py-2.5 gap-2">
                <span class="text-sm text-on-surface-variant">
                  {{ t('teacher.campusCode.field.qrcodeStatus') }}
                </span>
                <span
                  class="tch-cc-pill"
                  :class="data?.qrcodeEnabled === true ? 'tch-cc-pill--active' : 'tch-cc-pill--muted'"
                >
                  {{ qrcodeStatusText }}
                </span>
              </li>
            </ul>

            <!-- 配置指标卡：刷新周期 + 离线/高能模式 -->
            <div class="grid grid-cols-2 gap-2.5">
              <div class="tch-cc-metric bg-surface-canvas px-3 py-2.5">
                <span class="tch-label-micro text-outline block">
                  {{ t('teacher.campusCode.field.refreshCycle') }}
                </span>
                <span class="text-sm font-bold text-on-surface block mt-1" data-testid="refresh-cycle">
                  {{ refreshCycleText }}
                </span>
              </div>
              <div class="tch-cc-metric bg-surface-canvas px-3 py-2.5">
                <span class="tch-label-micro text-outline block">
                  {{ t('teacher.campusCode.field.offlineMode') }}
                </span>
                <span class="text-sm font-bold text-on-surface block mt-1" data-testid="offline-mode">
                  {{ offlineModeText }}
                </span>
              </div>
            </div>
          </section>

          <!-- 票据/校园码只读状态信息（来自 getTicketInfo，零支付/码值渲染） -->
          <section class="tch-cc-card p-4" data-testid="ticket-info-card">
            <h2 class="text-sm font-bold text-on-surface">
              {{ t('teacher.campusCode.ticket.title') }}
            </h2>
            <p class="tch-label-caption text-on-surface-variant mt-0.5">
              {{ t('teacher.campusCode.ticket.subtitle') }}
            </p>
            <ul v-if="ticketRows.length > 0" class="mt-2 divide-y divide-surface-muted">
              <li
                v-for="row in ticketRows"
                :key="row.key"
                class="flex items-center justify-between py-2.5 gap-3"
              >
                <span class="text-sm text-on-surface-variant shrink-0">{{ row.label }}</span>
                <span class="text-sm font-semibold text-on-surface text-right break-all">
                  {{ row.value }}
                </span>
              </li>
            </ul>
            <div
              v-else
              class="mt-3 flex items-center gap-2 p-2.5 rounded-lg bg-surface-canvas tch-cc-empty-note"
            >
              <span class="material-symbols-outlined text-[18px] text-outline" aria-hidden="true">
                confirmation_number
              </span>
              <span class="text-sm text-on-surface-variant">
                {{ t('teacher.campusCode.ticket.empty') }}
              </span>
            </div>
          </section>
        </template>

        <!-- 实体卡务区块：仅当 hasCard === true 时展示；hasCard === false 时严格隐藏 -->
        <section
          v-if="showPhysicalCardSection"
          class="tch-cc-card p-4"
          data-testid="physical-card-section"
        >
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-on-surface">
              {{ t('teacher.campusCode.physicalCard.title') }}
            </h2>
            <span class="tch-cc-pill tch-cc-pill--active">
              {{ t('teacher.campusCode.physicalCard.bound') }}
            </span>
          </div>
          <p class="tch-label-caption text-on-surface-variant mt-1.5">
            {{ t('teacher.campusCode.physicalCard.desc') }}
          </p>
        </section>
      </template>

      <TeacherSyncBar
        :status="syncStatus"
        :last-successful-sync-at="lastSuccessfulSyncAt"
        :error-key="isError ? errorKey : ''"
      />
    </main>
  </div>
</template>

<style src="../../../styles/views/TeacherCampusCode.scoped.css" scoped></style>
