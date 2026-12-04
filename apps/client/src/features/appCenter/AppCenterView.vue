<!--
  应用中心独立页面（Issue #1253）：
  展示经管理员审核上架的校园应用目录，点击在独立隔离窗口打开，
  并通过主 App 的「首次确认 / 可选记住此应用」弹窗完成 Casdoor OIDC 登录授权。
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { TPageHeader, TEmptyState } from '../../components/templates'
import { useI18n } from '../../utils/app_i18n'
import {
  createAppCenterController,
  extractDisplayHost,
  isCasdoorApp
} from './appCenterController'

const props = defineProps({
  studentId: { type: String, default: '' }
})

const emit = defineEmits(['back'])
const { t } = useI18n()

const controller = createAppCenterController({
  getStudentId: () => String(props.studentId || '').trim(),
  t
})

const {
  loading,
  status,
  apps,
  openingAppId,
  isRemembered,
  hasFailedIcon,
  markIconFailed,
  syncRemembered,
  refreshCatalog,
  launchApp,
  revokeRemember
} = controller

const appInitial = (name: string): string => {
  const trimmed = String(name || '').trim()
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : 'A'
}

const handleRefresh = (): void => {
  void refreshCatalog(true)
}

const handleRetry = (): void => {
  void refreshCatalog(false)
}

watch(
  () => props.studentId,
  () => {
    syncRemembered()
  }
)

onMounted(() => {
  void controller.mount()
})

onBeforeUnmount(() => {
  controller.unmount()
})
</script>

<template>
  <div class="app-center-view">
    <TPageHeader :title="t('appCenter.title')" icon="apps" show-back @back="emit('back')">
      <template #actions>
        <button
          type="button"
          class="ac-refresh-btn"
          :aria-label="t('appCenter.refreshAria')"
          :disabled="loading"
          @click="handleRefresh"
        >
          <span class="material-symbols-outlined" :class="{ spinning: loading }">refresh</span>
        </button>
      </template>
    </TPageHeader>

    <div class="ac-container">
      <!-- 顶部审核与隔离说明 -->
      <section class="ac-intro-banner">
        <span class="material-symbols-outlined ac-intro-icon" aria-hidden="true">verified_user</span>
        <p class="ac-intro-text">{{ t('appCenter.intro') }}</p>
      </section>

      <!-- 状态 1：首次加载中 -->
      <section v-if="status === 'loading'" class="ac-state-card" aria-live="polite">
        <div class="ac-spinner" aria-hidden="true"></div>
        <p class="ac-state-desc">{{ t('appCenter.loading') }}</p>
      </section>

      <!-- 状态 2：加载失败（网络/非2xx/畸形响应）带重试按钮 -->
      <section v-else-if="status === 'error'" class="ac-state-card" role="alert">
        <span class="material-symbols-outlined ac-state-icon ac-state-icon--error" aria-hidden="true">
          error
        </span>
        <h2 class="ac-state-title">{{ t('appCenter.error.title') }}</h2>
        <p class="ac-state-desc">{{ t('appCenter.error.desc') }}</p>
        <button type="button" class="ac-retry-btn" :disabled="loading" @click="handleRetry">
          {{ t('appCenter.error.retry') }}
        </button>
      </section>

      <!-- 状态 3：暂无已审核应用（ok: true 且 apps: []） -->
      <section v-else-if="status === 'empty'" class="ac-empty-wrap">
        <TEmptyState icon="📦" :message="t('appCenter.empty.title')">
          <p class="ac-empty-sub">{{ t('appCenter.empty.desc') }}</p>
        </TEmptyState>
      </section>

      <!-- 状态 4：已审核应用卡片列表 -->
      <section v-else class="ac-list" :aria-label="t('appCenter.title')">
        <article v-for="entry in apps" :key="entry.appId" class="ac-card">
          <div class="ac-card-head">
            <div class="ac-app-avatar">
              <img
                v-if="entry.iconUrl && !hasFailedIcon(entry.appId)"
                :src="entry.iconUrl"
                :alt="entry.name"
                loading="lazy"
                referrerpolicy="no-referrer"
                @error="markIconFailed(entry.appId)"
              />
              <span v-else class="ac-app-initial" aria-hidden="true">
                {{ appInitial(entry.name) }}
              </span>
            </div>

            <div class="ac-card-meta">
              <div class="ac-title-row">
                <h2 class="ac-app-name">{{ entry.name }}</h2>
                <span
                  class="ac-badge"
                  :class="isCasdoorApp(entry) ? 'ac-badge--casdoor' : 'ac-badge--external'"
                >
                  {{ isCasdoorApp(entry) ? t('appCenter.badge.casdoor') : t('appCenter.badge.external') }}
                </span>
              </div>
              <p class="ac-app-desc">{{ entry.description || t('appCenter.noDesc') }}</p>
              <span v-if="extractDisplayHost(entry.launchUrl)" class="ac-app-host">
                {{ extractDisplayHost(entry.launchUrl) }}
              </span>
            </div>
          </div>

          <div v-if="isRemembered(entry.appId)" class="ac-remembered-row">
            <span class="ac-remembered-badge">
              <span class="material-symbols-outlined ac-remembered-icon" aria-hidden="true">
                check_circle
              </span>
              <span>{{ t('appCenter.badge.remembered') }}</span>
            </span>
          </div>

          <div class="ac-card-actions">
            <button
              type="button"
              class="ac-btn ac-btn--primary"
              :disabled="openingAppId === entry.appId"
              @click="launchApp(entry)"
            >
              <span class="material-symbols-outlined ac-btn-icon" aria-hidden="true">open_in_new</span>
              <span>
                {{
                  openingAppId === entry.appId
                    ? t('appCenter.action.opening')
                    : t('appCenter.action.open')
                }}
              </span>
            </button>
            <button
              v-if="isRemembered(entry.appId)"
              type="button"
              class="ac-btn ac-btn--ghost"
              @click="revokeRemember(entry)"
            >
              {{ t('appCenter.action.revokeRemember') }}
            </button>
          </div>
        </article>
      </section>
    </div>
  </div>
</template>

<style scoped>
.app-center-view {
  min-height: 100vh;
  max-width: 560px;
  margin: 0 auto;
  background: var(--md-sys-color-background, var(--ui-bg, #f6fafe));
  color: var(--ui-text, #1e293b);
  padding-bottom: 96px;
}

.ac-container {
  padding: 12px 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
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

/* 说明横幅 */
.ac-intro-banner {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 16px;
  background: color-mix(in oklab, var(--ui-primary, #2563eb) 10%, var(--ui-surface, #ffffff) 90%);
  border: 1px solid color-mix(in oklab, var(--ui-primary, #2563eb) 22%, transparent 78%);
}

.ac-intro-icon {
  font-size: 20px;
  color: var(--ui-primary, #2563eb);
  flex: 0 0 auto;
  margin-top: 1px;
}

.ac-intro-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--ui-text, #334155);
}

/* 加载 / 错误状态卡片 */
.ac-state-card {
  padding: 28px 20px;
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
  margin-top: 8px;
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

/* 应用列表与卡片 */
.ac-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ac-card {
  padding: 16px;
  border-radius: 20px;
  background: var(--ui-surface, #ffffff);
  border: 1px solid var(--ui-surface-border, rgba(148, 163, 184, 0.22));
  box-shadow: var(--ui-shadow-soft, 0 2px 12px rgba(0, 0, 0, 0.06));
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ac-card-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.ac-app-avatar {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  flex: 0 0 auto;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%);
  color: #ffffff;
}

.ac-app-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ac-app-initial {
  font-size: 20px;
  font-weight: 700;
  line-height: 1;
}

.ac-card-meta {
  flex: 1;
  min-width: 0;
}

.ac-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ac-app-name {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ui-text, #1e293b);
}

.ac-badge {
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
}

.ac-badge--casdoor {
  background: color-mix(in oklab, var(--ui-primary, #2563eb) 14%, var(--ui-surface, #ffffff) 86%);
  color: var(--ui-primary, #2563eb);
}

.ac-badge--external {
  background: color-mix(in oklab, var(--ui-muted, #64748b) 16%, var(--ui-surface, #ffffff) 84%);
  color: var(--ui-muted, #64748b);
}

.ac-app-desc {
  margin: 4px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ui-muted, #64748b);
}

.ac-app-host {
  display: inline-block;
  margin-top: 4px;
  font-size: 11px;
  color: color-mix(in oklab, var(--ui-muted, #64748b) 85%, transparent 15%);
  word-break: break-all;
}

.ac-remembered-row {
  display: flex;
  align-items: center;
}

.ac-remembered-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 10px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  background: color-mix(in oklab, #16a34a 14%, var(--ui-surface, #ffffff) 86%);
  color: #16a34a;
}

.ac-remembered-icon {
  font-size: 14px;
}

.ac-card-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.ac-btn {
  min-height: 38px;
  padding: 8px 16px;
  border-radius: 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid transparent;
  transition: opacity 0.16s ease, transform 0.14s ease;
}

.ac-btn:active {
  transform: scale(0.98);
}

.ac-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.ac-btn--primary {
  background: var(--ui-primary, #2563eb);
  color: #ffffff;
}

.ac-btn--ghost {
  background: transparent;
  border-color: var(--ui-surface-border, rgba(148, 163, 184, 0.36));
  color: var(--ui-muted, #64748b);
}

.ac-btn-icon {
  font-size: 16px;
}

@media (prefers-reduced-motion: reduce) {
  .ac-refresh-btn .spinning,
  .ac-spinner {
    animation: none;
  }
}
</style>

<style>
html.dark .app-center-view .ac-card,
html.dark .app-center-view .ac-state-card,
html.dark .app-center-view .ac-empty-wrap {
  border-color: rgba(148, 163, 184, 0.18);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.28);
}

html.dark .app-center-view .ac-remembered-badge {
  background: rgba(34, 197, 94, 0.16);
  color: #4ade80;
}
</style>
