<!--
  应用中心完整列表页（Issue #1253 / #1408 改版）：
  - 接入共享动态目录 useAppCenterCatalog（100% 云端已审核应用 + 断网保留上次云端缓存）；
  - 宽屏多列网格（max-width: 960px，grid-cols-4 sm:grid-cols-5 md:grid-cols-6）；
  - 顶部支持按应用名称/简介/域名实时搜索与手动刷新；
  - 点击应用直接进入，更多按钮打开 AppDetailModal。
-->
<script setup lang="ts">
import { computed, ref, watch, type PropType } from 'vue'
import { TEmptyState, TPageHeader } from '../../components/templates'
import { isAppCenterEntryAllowedForRole } from '../../config/role_capabilities'
import { isViewAllowed } from '../../config/app_store_policy'
import { useAuthStore } from '../../stores'
import { useLocale } from '../../utils/app_i18n'
import { showToast } from '../../utils/toast'
import type { AppCenterCatalogStatus, RecommendedAppEntry } from './appCatalog'
import { filterAppsBySearchQuery } from './appCenterController'
import AppDetailModal from './components/AppDetailModal.vue'
import SchoolLoginEntry from '../school_login/SchoolLoginEntry.vue'
import { launchRecommendedApp, useAppCenterCatalog, type AppCenterSessionHint } from './useAppCenterCatalog'

const props = defineProps({
  studentId: { type: String, default: '' },
  role: { type: String as PropType<string | undefined>, default: undefined },
  session: {
    type: Object as PropType<AppCenterSessionHint | undefined>,
    default: undefined
  },
  apps: {
    type: Array as PropType<RecommendedAppEntry[] | undefined>,
    default: undefined
  },
  catalogStatus: {
    type: String as PropType<'idle' | 'loading' | AppCenterCatalogStatus | undefined>,
    default: undefined
  },
  catalogLoading: {
    type: Boolean as PropType<boolean | undefined>,
    default: undefined
  },
  updatedAtMs: {
    type: Number as PropType<number | undefined>,
    default: undefined
  }
})

const emit = defineEmits<{
  (e: 'back'): void
  (e: 'navigate', view: string): void
}>()

const { t } = useLocale()

const resolveActiveRole = (): string => {
  if (typeof props.role === 'string' && props.role.trim()) {
    return props.role.trim()
  }
  try {
    const authStore = useAuthStore()
    return authStore.isTeacher ? 'teacher' : 'student'
  } catch {
    return 'student'
  }
}

const activeRole = computed<string>(() => resolveActiveRole())

const sharedCatalog =
  props.apps === undefined
    ? useAppCenterCatalog({
        role: activeRole,
        session: () => props.session,
        t
      })
    : null

const searchQuery = ref('')
const selectedApp = ref<RecommendedAppEntry | null>(null)
const failedIconIds = ref<Set<string>>(new Set())
const manualRefreshing = ref(false)
const launching = ref('')

const enterApp = async (appId: string): Promise<void> => {
  if (launching.value) return
  const entry = visibleCatalogApps.value.find(item => item.appId === appId)
  if (!entry || !isViewAllowed('app_center', props.session)) {
    showToast(t('home.common.featureUnavailable'), 'warning')
    return
  }
  launching.value = appId
  try {
    await launchRecommendedApp(entry, { studentId: props.studentId, role: activeRole.value, t })
  } finally {
    launching.value = ''
  }
}

const visibleCatalogApps = computed<RecommendedAppEntry[]>(() => {
  const rawList = Array.isArray(props.apps)
    ? props.apps
    : sharedCatalog
      ? sharedCatalog.visibleApps.value
      : []
  return rawList.filter((entry) => isAppCenterEntryAllowedForRole(entry, activeRole.value))
})

const filteredApps = computed<RecommendedAppEntry[]>(() =>
  filterAppsBySearchQuery(visibleCatalogApps.value, searchQuery.value)
)

const effectiveLoading = computed<boolean>(() => {
  if (typeof props.catalogLoading === 'boolean') return props.catalogLoading
  return Boolean(sharedCatalog?.loading.value) || manualRefreshing.value
})

const effectiveStatus = computed<'idle' | 'loading' | AppCenterCatalogStatus>(() => {
  if (props.catalogStatus) return props.catalogStatus
  return sharedCatalog ? sharedCatalog.status.value : 'remote'
})

const effectiveUpdatedAtMs = computed<number>(() => {
  if (typeof props.updatedAtMs === 'number') return props.updatedAtMs
  return sharedCatalog ? sharedCatalog.updatedAtMs.value : 0
})

const formattedSyncedAt = computed<string>(() => {
  const ts = effectiveUpdatedAtMs.value
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return t('appCenter.syncedAt').split('{time}').join(`${hh}:${mm}`)
})

const showInitialLoading = computed<boolean>(
  () =>
    visibleCatalogApps.value.length === 0 &&
    (effectiveStatus.value === 'loading' ||
      (effectiveLoading.value && effectiveStatus.value !== 'error'))
)

const showFullError = computed<boolean>(
  () => visibleCatalogApps.value.length === 0 && effectiveStatus.value === 'error'
)

const showEmptyCatalog = computed<boolean>(
  () =>
    !showInitialLoading.value &&
    !showFullError.value &&
    visibleCatalogApps.value.length === 0
)

const showInlineRemoteError = computed<boolean>(
  () => visibleCatalogApps.value.length > 0 && effectiveStatus.value === 'error'
)

const hasFailedIcon = (appId: string): boolean => failedIconIds.value.has(appId)

const markIconFailed = (appId: string): void => {
  if (!appId || failedIconIds.value.has(appId)) return
  const next = new Set(failedIconIds.value)
  next.add(appId)
  failedIconIds.value = next
}

const appInitial = (name: string): string => {
  const trimmed = String(name || '').trim()
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : 'A'
}

const openAppDetail = (entry: RecommendedAppEntry): void => {
  if (!entry || !isAppCenterEntryAllowedForRole(entry, activeRole.value)) return
  selectedApp.value = entry
}

const closeAppDetail = (): void => {
  selectedApp.value = null
}

// 云端下架后立即关闭已打开的详情弹窗，避免用户点击「进入应用」启动已下架应用
watch(visibleCatalogApps, (list) => {
  const current = selectedApp.value
  if (current && !list.some((item) => item.appId === current.appId)) {
    selectedApp.value = null
  }
})

const clearSearch = (): void => {
  searchQuery.value = ''
}

const handleDetailNavigate = (view: string): void => {
  selectedApp.value = null
  emit('navigate', view)
}

const triggerCatalogRefresh = async (showRefreshedToast: boolean): Promise<void> => {
  if (!sharedCatalog || manualRefreshing.value) return
  manualRefreshing.value = true
  try {
    const result = await sharedCatalog.refresh({ force: true })
    if (showRefreshedToast && result && result.status !== 'error') {
      showToast(t('appCenter.toast.refreshed'), 'success')
    }
  } finally {
    manualRefreshing.value = false
  }
}

const handleRefresh = (): void => {
  void triggerCatalogRefresh(true)
}

const handleRetry = (): void => {
  void triggerCatalogRefresh(false)
}

defineExpose({
  enterApp,
  searchQuery,
  selectedApp,
  openAppDetail,
  closeAppDetail,
  clearSearch,
  handleRefresh,
  handleRetry,
  markIconFailed
})
</script>

<template>
  <div class="app-center-view">
    <TPageHeader :title="t('appCenter.title')" icon="apps" show-back @back="emit('back')">
      <template #actions>
        <span v-if="formattedSyncedAt" class="ac-synced-hint">
          {{ formattedSyncedAt }}
        </span>
        <button
          type="button"
          class="ac-refresh-btn"
          data-action="refresh-catalog"
          :aria-label="t('appCenter.refreshAria')"
          :disabled="effectiveLoading"
          @click="handleRefresh"
        >
          <span class="material-symbols-outlined" :class="{ spinning: effectiveLoading }">
            refresh
          </span>
        </button>
      </template>
    </TPageHeader>

    <div class="ac-container">
      <SchoolLoginEntry />
      <!-- 顶部轻量搜索栏 -->
      <div class="ac-search-bar">
        <i class="fas fa-search ac-search-icon" aria-hidden="true"></i>
        <input
          v-model="searchQuery"
          type="search"
          class="ac-search-input"
          data-testid="app-center-search"
          :placeholder="t('appCenter.searchPlaceholder')"
          :aria-label="t('appCenter.searchPlaceholder')"
        />
        <button
          v-if="searchQuery"
          type="button"
          class="ac-search-clear"
          data-action="clear-search"
          :aria-label="t('appCenter.searchClearAria')"
          @click="clearSearch"
        >
          <span class="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </div>

      <!-- 状态 1：首次加载中（无缓存应用可展示时） -->
      <section v-if="showInitialLoading" class="ac-state-card" aria-live="polite">
        <div class="ac-spinner" aria-hidden="true"></div>
        <p class="ac-state-desc">{{ t('appCenter.loading') }}</p>
      </section>

      <!-- 状态 2：完全无可用应用且远端加载失败 -->
      <section v-else-if="showFullError" class="ac-state-card" role="alert">
        <span class="material-symbols-outlined ac-state-icon ac-state-icon--error" aria-hidden="true">
          error
        </span>
        <h2 class="ac-state-title">{{ t('appCenter.error.title') }}</h2>
        <p class="ac-state-desc">{{ t('appCenter.error.desc') }}</p>
        <button type="button" class="ac-retry-btn" :disabled="effectiveLoading" @click="handleRetry">
          {{ t('appCenter.error.retry') }}
        </button>
      </section>

      <!-- 状态 3：完全无可用应用 -->
      <section v-else-if="showEmptyCatalog" class="ac-empty-wrap">
        <TEmptyState icon="📦" :message="t('appCenter.empty.title')">
          <p class="ac-empty-sub">{{ t('appCenter.empty.desc') }}</p>
        </TEmptyState>
      </section>

      <!-- 状态 4：多列纯净图标 + 名称网格 -->
      <template v-else>
        <!-- 存在云端缓存应用但远端目录刷新失败时，展示克制的行内重试条 -->
        <div v-if="showInlineRemoteError" class="ac-inline-error" role="status">
          <span class="ac-inline-error__text">{{ t('appCenter.remoteErrorInline') }}</span>
          <button
            type="button"
            class="ac-inline-error__retry"
            :disabled="effectiveLoading"
            @click="handleRetry"
          >
            {{ t('appCenter.error.retry') }}
          </button>
        </div>

        <section v-if="filteredApps.length === 0" class="ac-empty-wrap">
          <TEmptyState icon="🔍" :message="t('appCenter.searchEmpty')" />
        </section>

        <section v-else class="ac-grid-surface" :aria-label="t('appCenter.title')">
          <div class="ac-grid grid grid-cols-4 sm:grid-cols-5 md:grid-cols-6">
            <div v-for="entry in filteredApps" :key="entry.appId" class="ac-cell">
              <button
                type="button"
                class="ac-tile group"
                :data-app-id="entry.appId"
                :aria-label="entry.name"
                :aria-busy="launching === entry.appId"
                :aria-disabled="!!launching"
                @click="enterApp(entry.appId)"
              >
                <span class="ac-tile__icon ac-tile__icon--remote">
                  <img
                    v-if="entry.iconUrl && !hasFailedIcon(entry.appId)"
                    :src="entry.iconUrl"
                    :alt="entry.name"
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    class="ac-tile__img"
                    @error="markIconFailed(entry.appId)"
                  />
                  <span v-else class="ac-tile__initial" aria-hidden="true">
                    {{ appInitial(entry.name) }}
                  </span>
                </span>

                <span class="ac-tile__label" aria-live="polite">{{ launching === entry.appId ? t('appCenter.action.opening') : entry.name }}</span>
              </button>
              <button
                type="button"
                class="ac-more"
                :disabled="!!launching"
                :aria-label="entry.name + ' · ' + t('home.module.more')"
                aria-haspopup="dialog"
                @click="openAppDetail(entry)"
              >
                <span class="material-symbols-outlined" aria-hidden="true">more_horiz</span>
              </button>
            </div>
          </div>
        </section>
      </template>
    </div>

    <AppDetailModal
      :visible="Boolean(selectedApp)"
      :entry="selectedApp"
      :student-id="studentId"
      :role="activeRole"
      :session="session"
      @close="closeAppDetail"
      @navigate="handleDetailNavigate"
    />
  </div>
</template>

<style scoped>
.app-center-view {
  min-height: 100vh;
  width: 100%;
  background: var(--md-sys-color-background, var(--ui-bg, #f6fafe));
  color: var(--ui-text, #1e293b);
  padding-bottom: 96px;
}

.ac-container {
  max-width: 960px;
  margin: 0 auto;
  padding: 14px 16px 28px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ac-synced-hint {
  font-size: 11px;
  color: var(--ui-muted, #64748b);
  white-space: nowrap;
}

.ac-refresh-btn {
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--ui-muted, #475569);
  cursor: pointer;
  transition: background 0.2s ease;
}

.ac-refresh-btn:active {
  background: var(--ui-primary-soft, #eff6ff);
}

.ac-refresh-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.ac-refresh-btn .material-symbols-outlined {
  font-size: 22px;
}

.ac-refresh-btn .spinning {
  animation: ac-spin 0.8s linear infinite;
}

@keyframes ac-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 搜索栏 */
.ac-search-bar {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 16px;
  background: var(--ui-surface, #ffffff);
  border: 1px solid var(--ui-surface-border, rgba(148, 163, 184, 0.22));
  box-shadow: var(--ui-shadow-soft, 0 2px 10px rgba(15, 23, 42, 0.04));
  padding: 0 12px;
  min-height: 44px;
}

.ac-search-icon {
  font-size: 14px;
  color: var(--ui-muted, #94a3b8);
  margin-right: 8px;
  flex: 0 0 auto;
}

.ac-search-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--ui-text, #1e293b);
  font-size: 14px;
  padding: 10px 0;
  outline: none;
}

.ac-search-input::placeholder {
  color: var(--ui-muted, #94a3b8);
}

.ac-search-clear {
  width: 28px;
  height: 28px;
  border-radius: 999px;
  border: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--ui-muted, #94a3b8);
  cursor: pointer;
}

.ac-search-clear:hover {
  background: rgba(148, 163, 184, 0.14);
  color: var(--ui-text, #334155);
}

.ac-search-clear .material-symbols-outlined {
  font-size: 16px;
}

/* 行内远端错误提示 */
.ac-inline-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 14px;
  background: rgba(245, 158, 11, 0.1);
  border: 1px solid rgba(245, 158, 11, 0.24);
  font-size: 12px;
  color: #b45309;
}

.ac-inline-error__retry {
  border: 0;
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(245, 158, 11, 0.18);
  color: #92400e;
  cursor: pointer;
  flex: 0 0 auto;
}

/* 加载 / 错误 / 空状态卡片 */
.ac-state-card {
  padding: 32px 20px;
  border-radius: 20px;
  background: var(--ui-surface, #ffffff);
  border: 1px solid var(--ui-surface-border, rgba(148, 163, 184, 0.22));
  box-shadow: var(--ui-shadow-soft, 0 2px 12px rgba(0, 0, 0, 0.06));
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
}

.ac-spinner {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 3px solid color-mix(in oklab, var(--ui-primary, #2563eb) 22%, transparent 78%);
  border-top-color: var(--ui-primary, #2563eb);
  animation: ac-spin 0.85s linear infinite;
}

.ac-state-icon {
  font-size: 36px;
}

.ac-state-icon--error {
  color: var(--ui-danger, #ef4444);
}

.ac-state-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ui-text, #1e293b);
}

.ac-state-desc {
  margin: 0;
  max-width: 320px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ui-muted, #64748b);
}

.ac-retry-btn {
  margin-top: 6px;
  min-height: 38px;
  padding: 8px 24px;
  border: none;
  border-radius: 9999px;
  background: var(--ui-primary, #2563eb);
  color: #ffffff;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.ac-empty-wrap {
  border-radius: 20px;
  background: var(--ui-surface, #ffffff);
  border: 1px solid var(--ui-surface-border, rgba(148, 163, 184, 0.22));
}

.ac-empty-sub {
  margin: 8px 0 0;
  max-width: 300px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--ui-muted, #64748b);
}

/* 纯净多列网格容器 */
.ac-grid-surface {
  padding: 20px 14px;
  border-radius: 22px;
  background: var(--ui-surface, #ffffff);
  border: 1px solid var(--ui-surface-border, rgba(148, 163, 184, 0.2));
  box-shadow: var(--ui-shadow-soft, 0 2px 12px rgba(15, 23, 42, 0.04));
}

.ac-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 20px 10px;
}

@media (min-width: 640px) {
  .ac-grid {
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 22px 14px;
  }
}

@media (min-width: 768px) {
  .ac-grid-surface {
    padding: 24px 20px;
  }

  .ac-grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 24px 16px;
  }
}

.ac-cell {
  display: grid;
  grid-template-rows: 1fr auto;
  min-width: 0;
}

.ac-more {
  justify-self: center;
  display: grid;
  place-items: center;
  width: 44px;
  min-height: 44px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ui-muted, #64748b);
  cursor: pointer;
}

.ac-more:hover {
  background: rgba(148, 163, 184, 0.12);
}

.ac-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  padding: 6px 4px;
  border: 0;
  border-radius: 16px;
  background: transparent;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: transform 0.15s ease, background 0.15s ease;
}

.ac-tile:hover {
  background: rgba(148, 163, 184, 0.08);
}

.ac-tile[aria-busy="true"] .ac-tile__icon {
  opacity: .65;
  transform: scale(.92);
}

.ac-tile:active {
  transform: scale(0.96);
}

.ac-tile__icon {
  width: 52px;
  height: 52px;
  border-radius: 15px;
  flex: 0 0 auto;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 8px;
  color: #ffffff;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
  transition: transform 0.16s ease;
}

.ac-tile:hover .ac-tile__icon {
  transform: scale(1.04);
}

.ac-tile__icon--playground {
  background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
  font-size: 21px;
}

.ac-tile__icon--remote {
  background: linear-gradient(135deg, #3b82f6 0%, #4f46e5 100%);
}

.ac-tile__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ac-tile__initial {
  font-size: 20px;
  font-weight: 700;
  line-height: 1;
}

.ac-tile__label {
  width: 100%;
  padding: 0 2px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--ui-text, #334155);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .ac-refresh-btn .spinning,
  .ac-spinner,
  .ac-tile,
  .ac-tile__icon {
    animation: none;
    transition: none;
  }
}
</style>

<style>
html.dark .app-center-view .ac-search-bar,
html.dark .app-center-view .ac-grid-surface,
html.dark .app-center-view .ac-state-card,
html.dark .app-center-view .ac-empty-wrap,
html[data-theme='graphite_night'] .app-center-view .ac-search-bar,
html[data-theme='graphite_night'] .app-center-view .ac-grid-surface,
html[data-theme='graphite_night'] .app-center-view .ac-state-card,
html[data-theme='graphite_night'] .app-center-view .ac-empty-wrap {
  background: #1e293b;
  border-color: rgba(148, 163, 184, 0.18);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.28);
}

html.dark .app-center-view .ac-search-input,
html.dark .app-center-view .ac-tile__label,
html[data-theme='graphite_night'] .app-center-view .ac-search-input,
html[data-theme='graphite_night'] .app-center-view .ac-tile__label {
  color: #e2e8f0;
}

html.dark .app-center-view .ac-tile:hover,
html[data-theme='graphite_night'] .app-center-view .ac-tile:hover {
  background: rgba(148, 163, 184, 0.12);
}

html.dark .app-center-view .ac-inline-error,
html[data-theme='graphite_night'] .app-center-view .ac-inline-error {
  background: rgba(245, 158, 11, 0.14);
  border-color: rgba(251, 191, 36, 0.26);
  color: #fbbf24;
}

html.dark .app-center-view .ac-inline-error__retry,
html[data-theme='graphite_night'] .app-center-view .ac-inline-error__retry {
  background: rgba(251, 191, 36, 0.2);
  color: #fde68a;
}
</style>
