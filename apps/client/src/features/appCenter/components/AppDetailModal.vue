<!--
  统一应用详情二级弹窗（Issue #1408）：
  首页「推荐应用」、首页顶栏搜索结果与「应用中心」完整列表页共用。
  - 窄屏（<768px）：底部抽屉感（圆角上沿 + 底部安全区内边距）；
  - 宽屏（>=768px）：居中卡片（max-width: 420px）；
  - 自适应操作栏：远端审核应用提供浏览器打开 / 复制链接 / 桌面端清缓存重登 / 取消记住；
    内置「湖工游乐场」隐藏所有无意义的外部链接与缓存选项，保持极致克制。
-->
<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch, type PropType } from 'vue'
import { retainOverlayBack } from '../../../platform/overlayBack'
import { isModuleAllowed, isViewAllowed } from '../../../config/app_store_policy'
import { isAppCenterEntryAllowedForRole } from '../../../config/role_capabilities'
import { isTauriDesktopRuntime } from '../../../platform/native'
import { useLocale } from '../../../utils/app_i18n'
import { openExternal } from '../../../utils/external_link'
import { showToast } from '../../../utils/toast'
import { canLaunchApp, type RecommendedAppEntry } from '../appCatalog'
import { extractDisplayHost } from '../appCenterController'
import {
  REMEMBERED_APPS_CHANGED_EVENT,
  forgetAppLogin,
  isAppLoginRemembered,
  type RememberedAppsStorageLike
} from '../rememberedApps'
import {
  BUILTIN_PLAYGROUND_APP_ID,
  launchRecommendedApp,
  type AppCenterSessionHint,
  type LaunchRecommendedAppDeps,
  type RecommendedAppLaunchOutcome
} from '../useAppCenterCatalog'
import {
  clearApprovedAppProfileData,
  type ClearApprovedAppProfileResult
} from '../windowBridge'

const props = defineProps({
  visible: {
    type: Boolean,
    default: false
  },
  entry: {
    type: Object as PropType<RecommendedAppEntry | null>,
    default: null
  },
  studentId: {
    type: String,
    default: ''
  },
  role: {
    type: String,
    default: 'student'
  },
  session: {
    type: Object as PropType<AppCenterSessionHint | undefined>,
    default: undefined
  },
  onlineVerificationRequired: {
    type: Boolean,
    default: false
  },
  isDesktopTauri: {
    type: Function as PropType<(() => boolean) | undefined>,
    default: undefined
  },
  storage: {
    type: Object as PropType<RememberedAppsStorageLike | undefined>,
    default: undefined
  },
  openWindow: {
    type: Function as PropType<LaunchRecommendedAppDeps['openWindow'] | undefined>,
    default: undefined
  },
  openExternalUrl: {
    type: Function as PropType<((url: string) => Promise<boolean>) | undefined>,
    default: undefined
  },
  clearProfileData: {
    type: Function as PropType<
      ((studentId?: string) => Promise<ClearApprovedAppProfileResult>) | undefined
    >,
    default: undefined
  },
  copyText: {
    type: Function as PropType<((text: string) => Promise<void>) | undefined>,
    default: undefined
  },
  notify: {
    type: Function as PropType<
      ((message: string, type?: 'info' | 'success' | 'warning' | 'error') => void) | undefined
    >,
    default: undefined
  },
  teleportDisabled: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'navigate', view: string): void
  (e: 'launched', outcome: RecommendedAppLaunchOutcome): void
  (e: 'remember-revoked', appId: string): void
  (e: 'cache-cleared', result: ClearApprovedAppProfileResult): void
}>()

const { t } = useLocale()

const failedIconIds = ref<Set<string>>(new Set())
const remembered = ref(false)
const launching = ref(false)
const clearingCache = ref(false)

const notifyFn = (
  message: string,
  type: 'info' | 'success' | 'warning' | 'error' = 'info'
): void => {
  if (props.notify) {
    props.notify(message, type)
    return
  }
  showToast(message, type)
}

const checkDesktopTauri = (): boolean =>
  props.isDesktopTauri ? props.isDesktopTauri() : isTauriDesktopRuntime()

const isBuiltinEntry = computed<boolean>(() => {
  const entry = props.entry
  if (!entry) return false
  return Boolean(entry.isBuiltin) || entry.appId === BUILTIN_PLAYGROUND_APP_ID
})

const isRoleAllowed = computed<boolean>(() => {
  if (!props.entry) return false
  return isAppCenterEntryAllowedForRole(props.entry, props.role)
})

const isOpen = computed<boolean>(() =>
  Boolean(props.visible && props.entry && isRoleAllowed.value)
)

const isTeleportDisabled = computed<boolean>(
  () => props.teleportDisabled || typeof document === 'undefined'
)

const desktopTauriAvailable = computed<boolean>(() => checkDesktopTauri())

const sourceSubtitle = computed<string>(() => {
  const entry = props.entry
  if (!entry) return ''
  if (isBuiltinEntry.value) {
    return t('appCenter.detail.builtinSource')
  }
  return extractDisplayHost(entry.launchUrl)
})

const descriptionText = computed<string>(() => {
  const desc = String(props.entry?.description || '').trim()
  return desc || t('appCenter.noDesc')
})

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

const interpolateName = (template: string, name: string): string =>
  template.split('{name}').join(name)

const syncRemembered = (): void => {
  const entry = props.entry
  const sid = String(props.studentId || '').trim()
  if (!entry || isBuiltinEntry.value || !sid) {
    remembered.value = false
    return
  }
  remembered.value = isAppLoginRemembered(sid, entry.appId, props.storage)
}

const handleClose = (): void => {
  emit('close')
}

const handleEnterApp = async (): Promise<RecommendedAppLaunchOutcome> => {
  const entry = props.entry
  if (!entry) return 'invalid'

  // 纵深防御：即使外部直接传入教师不可用的 Casdoor 应用，启动时同样强制拦截
  if (!isAppCenterEntryAllowedForRole(entry, props.role)) {
    notifyFn(t('appCenter.toast.roleRestricted'), 'warning')
    emit('close')
    return 'invalid'
  }

  if (isBuiltinEntry.value) {
    const targetView = entry.builtinTargetView || 'more'
    const allowedByPolicy =
      props.session !== undefined
        ? isViewAllowed(targetView, props.session) && isModuleAllowed(targetView, props.session)
        : isViewAllowed(targetView) && isModuleAllowed(targetView)
    if (!allowedByPolicy) {
      notifyFn(
        props.onlineVerificationRequired
          ? t('home.common.onlineVerificationRequired')
          : t('home.common.featureUnavailable'),
        'warning'
      )
      return 'invalid'
    }
    emit('close')
    emit('navigate', targetView)
    emit('launched', 'builtin')
    return 'builtin'
  }

  const remoteAllowedByPolicy =
    props.session !== undefined
      ? isViewAllowed('app_center', props.session)
      : isViewAllowed('app_center')
  if (!remoteAllowedByPolicy) {
    notifyFn(
      props.onlineVerificationRequired
        ? t('home.common.onlineVerificationRequired')
        : t('home.common.featureUnavailable'),
      'warning'
    )
    return 'invalid'
  }

  if (launching.value) return 'window'
  launching.value = true
  try {
    const outcome = await launchRecommendedApp(entry, {
      navigate: (view) => emit('navigate', view),
      studentId: props.studentId,
      role: props.role,
      t,
      isDesktopTauri: checkDesktopTauri,
      openWindow: props.openWindow,
      openExternalUrl: props.openExternalUrl,
      notify: notifyFn
    })
    emit('launched', outcome)
    if (outcome === 'window' || outcome === 'external' || outcome === 'builtin') {
      emit('close')
    }
    return outcome
  } finally {
    launching.value = false
  }
}

const handleOpenInBrowser = async (): Promise<boolean> => {
  const entry = props.entry
  if (!entry || isBuiltinEntry.value) return false
  if (!isAppCenterEntryAllowedForRole(entry, props.role)) {
    notifyFn(t('appCenter.toast.roleRestricted'), 'warning')
    return false
  }
  if (!canLaunchApp(entry)) {
    notifyFn(t('appCenter.toast.invalidUrl'), 'error')
    return false
  }
  const openFn = props.openExternalUrl ?? openExternal
  try {
    const ok = await openFn(entry.launchUrl)
    if (ok) {
      notifyFn(t('appCenter.toast.openedBrowser'), 'info')
      emit('close')
      return true
    }
  } catch {
    // 统一在下方提示打开失败
  }
  notifyFn(interpolateName(t('appCenter.toast.openFailed'), entry.name), 'error')
  return false
}

const handleCopyLink = async (): Promise<boolean> => {
  const entry = props.entry
  if (!entry || isBuiltinEntry.value) return false
  if (!canLaunchApp(entry)) {
    notifyFn(t('appCenter.toast.invalidUrl'), 'error')
    return false
  }
  const writeClipboard =
    props.copyText ??
    (async (text: string) => {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('clipboard_unavailable')
      }
      await navigator.clipboard.writeText(text)
    })
  try {
    await writeClipboard(entry.launchUrl)
    notifyFn(t('appCenter.toast.linkCopied'), 'success')
    return true
  } catch {
    notifyFn(t('appCenter.toast.copyFailed'), 'error')
    return false
  }
}

const handleClearCacheRelogin = async (): Promise<ClearApprovedAppProfileResult | null> => {
  const entry = props.entry
  if (!entry || isBuiltinEntry.value || !checkDesktopTauri()) return null
  if (clearingCache.value) return null
  clearingCache.value = true
  const clearFn = props.clearProfileData ?? clearApprovedAppProfileData
  try {
    const result = await clearFn(props.studentId)
    if (result.ok) {
      notifyFn(t('appCenter.toast.cacheCleared'), 'success')
      emit('cache-cleared', result)
      return result
    }
    notifyFn(t('appCenter.toast.cacheClearFailed'), 'error')
    return result
  } catch {
    notifyFn(t('appCenter.toast.cacheClearFailed'), 'error')
    return null
  } finally {
    clearingCache.value = false
  }
}

const handleRevokeRemember = (): boolean => {
  const entry = props.entry
  const sid = String(props.studentId || '').trim()
  if (!entry || isBuiltinEntry.value || !sid) return false
  const removed = forgetAppLogin(sid, entry.appId, props.storage)
  syncRemembered()
  if (removed) {
    notifyFn(interpolateName(t('appCenter.toast.revokedRemember'), entry.name), 'success')
    emit('remember-revoked', entry.appId)
  }
  return removed
}

const handleKeydown = (event: KeyboardEvent): void => {
  if (!isOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopImmediatePropagation?.()
  handleClose()
}

const handleOverlayBack = (event: Event): void => {
  if (event.defaultPrevented || !isOpen.value) return
  event.preventDefault()
  handleClose()
}

watch(
  () => [props.visible, props.entry?.appId, props.studentId],
  () => {
    syncRemembered()
  },
  { immediate: true }
)

let cleanupWindowListeners: (() => void) | null = null

const attachWindowListeners = () => {
  cleanupWindowListeners?.()
  cleanupWindowListeners = null
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onRememberedChanged = () => syncRemembered()
    window.addEventListener('keydown', handleKeydown, true)
    window.addEventListener('hbu-overlay-back', handleOverlayBack)
    const stopBack = watch(isOpen, (open, _, cleanup) => {
      if (open) cleanup(retainOverlayBack())
    }, { immediate: true, flush: 'sync' })
    window.addEventListener(REMEMBERED_APPS_CHANGED_EVENT, onRememberedChanged)
    cleanupWindowListeners = () => {
      stopBack()
      window.removeEventListener('keydown', handleKeydown, true)
      window.removeEventListener('hbu-overlay-back', handleOverlayBack)
      window.removeEventListener(REMEMBERED_APPS_CHANGED_EVENT, onRememberedChanged)
    }
  }
}

const detachWindowListeners = () => {
  cleanupWindowListeners?.()
  cleanupWindowListeners = null
}

onMounted(attachWindowListeners)
onActivated(attachWindowListeners)
onDeactivated(() => {
  if (isOpen.value) handleClose()
  detachWindowListeners()
})
onBeforeUnmount(detachWindowListeners)

defineExpose({
  handleClose,
  handleEnterApp,
  handleOpenInBrowser,
  handleCopyLink,
  handleClearCacheRelogin,
  handleRevokeRemember,
  markIconFailed,
  syncRemembered
})
</script>

<template>
  <Teleport to="body" :disabled="isTeleportDisabled">
    <Transition name="app-detail-fade">
      <div
        v-if="isOpen && entry"
        class="app-detail-modal"
        data-testid="app-detail-modal"
        @click.self="handleClose"
      >
        <section
          class="app-detail-modal__sheet"
          role="dialog"
          aria-modal="true"
          :aria-label="entry.name"
          @click.stop
        >
          <div class="app-detail-modal__grabber" aria-hidden="true"></div>

          <button
            type="button"
            class="app-detail-modal__close"
            data-action="close"
            :aria-label="t('common.close')"
            @click="handleClose"
          >
            <span class="material-symbols-outlined" aria-hidden="true">close</span>
          </button>

          <header class="app-detail-modal__header">
            <div
              v-if="isBuiltinEntry"
              class="app-detail-modal__avatar app-detail-modal__avatar--playground"
            >
              <i class="fas fa-gamepad" aria-hidden="true"></i>
            </div>
            <div
              v-else
              class="app-detail-modal__avatar app-detail-modal__avatar--remote"
            >
              <img
                v-if="entry.iconUrl && !hasFailedIcon(entry.appId)"
                :src="entry.iconUrl"
                :alt="entry.name"
                referrerpolicy="no-referrer"
                class="app-detail-modal__img"
                @error="markIconFailed(entry.appId)"
              />
              <span v-else class="app-detail-modal__initial" aria-hidden="true">
                {{ appInitial(entry.name) }}
              </span>
            </div>

            <div class="app-detail-modal__heading">
              <h3 class="app-detail-modal__title">{{ entry.name }}</h3>
              <p v-if="sourceSubtitle" class="app-detail-modal__source">
                {{ sourceSubtitle }}
              </p>
            </div>
          </header>

          <div class="app-detail-modal__body">
            <p class="app-detail-modal__desc">{{ descriptionText }}</p>

            <div
              v-if="!isBuiltinEntry && remembered"
              class="app-detail-modal__remembered"
              data-testid="app-detail-remembered"
            >
              <span aria-hidden="true">✓</span>
              <span>{{ t('appCenter.badge.remembered') }}</span>
            </div>
          </div>

          <div class="app-detail-modal__primary">
            <button
              type="button"
              class="app-detail-modal__cta"
              data-action="enter-app"
              :disabled="launching"
              @click="handleEnterApp"
            >
              {{ launching ? t('appCenter.action.opening') : t('appCenter.detail.enterApp') }}
            </button>
          </div>

          <div
            v-if="!isBuiltinEntry"
            class="app-detail-modal__secondary"
            data-testid="app-detail-secondary-actions"
          >
            <button
              type="button"
              class="app-detail-modal__action"
              data-action="open-browser"
              @click="handleOpenInBrowser"
            >
              <span class="material-symbols-outlined app-detail-modal__action-icon" aria-hidden="true">
                open_in_new
              </span>
              <span>{{ t('appCenter.detail.openInBrowser') }}</span>
            </button>

            <button
              type="button"
              class="app-detail-modal__action"
              data-action="copy-link"
              @click="handleCopyLink"
            >
              <span class="material-symbols-outlined app-detail-modal__action-icon" aria-hidden="true">
                link
              </span>
              <span>{{ t('appCenter.detail.copyLink') }}</span>
            </button>

            <button
              v-if="desktopTauriAvailable"
              type="button"
              class="app-detail-modal__action"
              data-action="clear-cache"
              :disabled="clearingCache"
              @click="handleClearCacheRelogin"
            >
              <span class="material-symbols-outlined app-detail-modal__action-icon" aria-hidden="true">
                refresh
              </span>
              <span>{{ t('appCenter.detail.clearCacheRelogin') }}</span>
            </button>

            <button
              v-if="remembered"
              type="button"
              class="app-detail-modal__action app-detail-modal__action--warn"
              data-action="revoke-remember"
              @click="handleRevokeRemember"
            >
              <span class="material-symbols-outlined app-detail-modal__action-icon" aria-hidden="true">
                cancel
              </span>
              <span>{{ t('appCenter.action.revokeRemember') }}</span>
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.app-detail-modal {
  position: fixed;
  inset: 0;
  z-index: 240;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(15, 23, 42, 0.45);
  backdrop-filter: blur(4px);
}

.app-detail-modal__sheet {
  position: relative;
  width: 100%;
  max-width: 520px;
  max-height: 86vh;
  overflow-y: auto;
  border-radius: 24px 24px 0 0;
  padding: 16px 20px calc(env(safe-area-inset-bottom, 0px) + 20px);
  background: var(--ui-surface, #ffffff);
  color: var(--ui-text, #0f172a);
  box-shadow: 0 -10px 36px rgba(15, 23, 42, 0.18);
  animation: app-detail-slide-up 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.app-detail-modal__grabber {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  margin: 0 auto 12px;
  background: rgba(148, 163, 184, 0.4);
}

@media (min-width: 768px) {
  .app-detail-modal {
    align-items: center;
    padding: 20px;
  }

  .app-detail-modal__sheet {
    max-width: 420px;
    border-radius: 24px;
    padding: 24px;
    border: 1px solid var(--ui-surface-border, rgba(148, 163, 184, 0.22));
    box-shadow: 0 24px 56px rgba(15, 23, 42, 0.22);
    animation: app-detail-pop-in 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .app-detail-modal__grabber {
    display: none;
  }
}

.app-detail-modal__close {
  position: absolute;
  top: 16px;
  right: 16px;
  width: 32px;
  height: 32px;
  border-radius: 999px;
  border: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--ui-surface-muted, #f1f5f9);
  color: var(--ui-muted, #64748b);
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.app-detail-modal__close:hover {
  background: rgba(148, 163, 184, 0.24);
  color: var(--ui-text, #0f172a);
}

.app-detail-modal__close .material-symbols-outlined {
  font-size: 18px;
}

.app-detail-modal__header {
  display: flex;
  align-items: center;
  gap: 14px;
  padding-right: 36px;
}

.app-detail-modal__avatar {
  width: 60px;
  height: 60px;
  border-radius: 16px;
  flex: 0 0 auto;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  box-shadow: 0 6px 16px rgba(37, 99, 235, 0.18);
}

.app-detail-modal__avatar--playground {
  background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
  font-size: 24px;
}

.app-detail-modal__avatar--remote {
  background: linear-gradient(135deg, #3b82f6 0%, #4f46e5 100%);
}

.app-detail-modal__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.app-detail-modal__initial {
  font-size: 24px;
  font-weight: 700;
  line-height: 1;
}

.app-detail-modal__heading {
  min-width: 0;
  flex: 1;
}

.app-detail-modal__title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.35;
  color: var(--ui-text, #0f172a);
  word-break: break-word;
}

.app-detail-modal__source {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--ui-muted, #64748b);
  word-break: break-all;
}

.app-detail-modal__body {
  margin-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.app-detail-modal__desc {
  margin: 0;
  font-size: 14px;
  line-height: 1.65;
  color: var(--ui-muted, #475569);
  word-break: break-word;
}

.app-detail-modal__remembered {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: rgba(22, 163, 74, 0.1);
  color: #15803d;
}

.app-detail-modal__primary {
  margin-top: 20px;
}

.app-detail-modal__cta {
  width: 100%;
  min-height: 44px;
  padding: 11px 18px;
  border: 0;
  border-radius: 14px;
  font-size: 15px;
  font-weight: 700;
  color: #ffffff;
  background: var(--ui-primary, #2563eb);
  box-shadow: 0 8px 20px rgba(37, 99, 235, 0.24);
  cursor: pointer;
  transition: opacity 0.16s ease, transform 0.14s ease;
}

.app-detail-modal__cta:active {
  transform: scale(0.985);
}

.app-detail-modal__cta:disabled {
  opacity: 0.65;
  cursor: default;
}

.app-detail-modal__secondary {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--ui-surface-border, rgba(148, 163, 184, 0.2));
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px 10px;
}

.app-detail-modal__action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 34px;
  padding: 6px 10px;
  border-radius: 10px;
  border: 0;
  background: transparent;
  color: var(--ui-muted, #64748b);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.app-detail-modal__action:hover {
  background: rgba(148, 163, 184, 0.14);
  color: var(--ui-text, #1e293b);
}

.app-detail-modal__action:disabled {
  opacity: 0.55;
  cursor: default;
}

.app-detail-modal__action--warn {
  color: #d97706;
}

.app-detail-modal__action--warn:hover {
  background: rgba(245, 158, 11, 0.12);
  color: #b45309;
}

.app-detail-modal__action-icon {
  font-size: 15px;
}

.app-detail-fade-enter-active,
.app-detail-fade-leave-active {
  transition: opacity 0.18s ease;
}

.app-detail-fade-enter-from,
.app-detail-fade-leave-to {
  opacity: 0;
}

@keyframes app-detail-slide-up {
  from {
    transform: translate3d(0, 24px, 0);
  }
  to {
    transform: translate3d(0, 0, 0);
  }
}

@keyframes app-detail-pop-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .app-detail-modal__sheet,
  .app-detail-fade-enter-active,
  .app-detail-fade-leave-active {
    animation: none;
    transition: none;
  }
}
</style>

<style>
html.dark .app-detail-modal .app-detail-modal__sheet,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__sheet {
  background: #1e293b;
  color: #f1f5f9;
  border-color: rgba(148, 163, 184, 0.18);
  box-shadow: 0 24px 56px rgba(0, 0, 0, 0.52);
}

html.dark .app-detail-modal .app-detail-modal__title,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__title {
  color: #f8fafc;
}

html.dark .app-detail-modal .app-detail-modal__source,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__source {
  color: #94a3b8;
}

html.dark .app-detail-modal .app-detail-modal__desc,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__desc {
  color: #cbd5e1;
}

html.dark .app-detail-modal .app-detail-modal__close,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__close {
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

html.dark .app-detail-modal .app-detail-modal__close:hover,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__close:hover {
  background: rgba(148, 163, 184, 0.28);
  color: #f8fafc;
}

html.dark .app-detail-modal .app-detail-modal__remembered,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__remembered {
  background: rgba(34, 197, 94, 0.16);
  color: #4ade80;
}

html.dark .app-detail-modal .app-detail-modal__secondary,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__secondary {
  border-top-color: rgba(148, 163, 184, 0.16);
}

html.dark .app-detail-modal .app-detail-modal__action,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__action {
  color: #94a3b8;
}

html.dark .app-detail-modal .app-detail-modal__action:hover,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__action:hover {
  background: rgba(148, 163, 184, 0.14);
  color: #f1f5f9;
}

html.dark .app-detail-modal .app-detail-modal__action--warn,
html[data-theme='graphite_night'] .app-detail-modal .app-detail-modal__action--warn {
  color: #fbbf24;
}
</style>
