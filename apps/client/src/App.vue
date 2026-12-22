<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useLiquidGlassState, useUiSettings } from './utils/ui_settings'
import UpdateDialog from './components/UpdateDialog.vue'
import AnnouncementDetailModal from './components/AnnouncementDetailModal.vue'
import { useAnnouncementModalNavigation } from './app/composables/useAnnouncementModalNavigation'
import Toast from './components/Toast.vue'
import SplashScreen from './components/SplashScreen.vue'
import DemoModeBanner from './components/DemoModeBanner.vue'
import WorkspaceLayoutEditor from './components/WorkspaceLayoutEditor.vue'
import ViewErrorBoundary from './components/ViewErrorBoundary.vue'
import AppShell from './shell/AppShell.vue'
import AppViewHost from './app/AppViewHost.vue'
import IdentityApprovalOverlay from './features/identity/components/IdentityApprovalOverlay.vue'
import PrivacyConsentModal from './components/PrivacyConsentModal.vue'
import { acceptPrivacyConsent, hasPrivacyConsent, requiresStartupPrivacyConsent } from './utils/privacy_consent'
import { getAppDisplayName } from './config/app_store_policy'
import { useAppRuntime } from './app/useAppRuntime'
// #773：底部公共导航文案接入轻量多语言（默认简体中文 + English）
import { useLocale } from './utils/app_i18n'
import { provideSearchShortcut } from './features/home/useSearchShortcut'
import { attachLiquidGlassPerfGuard } from './composables/useLiquidGlassPerf'
import { useLiquidDockPhysics } from './composables/useLiquidDockPhysics'
import { attachPressLight } from './features/appearance/pressLight'
import { isHarmonyLike } from './platform/runtime'
import { mountLiquidGlassLensFilters, syncLiquidGlassLensFilters, unmountLiquidGlassLensFilters } from './utils/liquid_glass_lens'

// #773：响应式 locale + t，供底部 TabBar 标签使用（语言切换即时生效）
const { t: tLocale } = useLocale()

// #623 / #1445：App.vue 仅保留顶层壳、导航栏与全局弹层；主视图调度与 KeepAlive 收敛至 src/app/AppViewHost.vue。
const { state, handlers, runtime, isIOSLike, isTestAccountSession } = useAppRuntime()

// #681：装配全应用唯一滚动容器的 DOM 引用（切页回顶 / 首页滚动恢复均依赖）。
// 必须经函数式 ref 写入 state.appShellRef，直接 :ref="ref 对象" 会被模板自动解包导致类型与语义双输。
const bindAppShellRef = (el: unknown) => {
  state.appShellRef.value = (el as HTMLElement | null) ?? null
}

const {
  currentView,
  activeTab,
  studentId,
  isLoggedIn,
  showUpdateDialog,
  showForceUpdate,
  forceUpdateInfo,
  forceUpdateResolvedUrl,
  forceUpdateDisplayUrl,
  showSplash,
  splashStatus,
  splashStatusText,
  viewRenderNonce,
  showLoginPrompt,
  showExitDialog,
  exitingApp,
  showDailyAccessDialog,
  dailyAccessInput,
  dailyAccessError,
  activeAnnouncement,
  showAnnouncementModal,
  blockingAnnouncement,
  showBlockingAnnouncement,
  activeAnnouncementHtml,
  blockingAnnouncementHtml,
  showWorkspaceLayoutEditor,
  workspaceLayoutEditorTab,
  homeLayoutDebugExpanded,
  homeLayoutDebugReport,
  protectedViewPromptTitle,
  showTabBar,
  showHomeLayoutDebug
} = state

const {
  handleBackToDashboard,
  handleTabChange,
  handleSplashDismissed,
  handleForceUpdate,
  openAnnouncement,
  closeWorkspaceLayoutEditor,
  closeAnnouncement,
  confirmBlockingAnnouncement,
  handleContentClick,
  handleExternalOpen,
  hideHomeLayoutDebug,
  copyHomeLayoutDebugReport,
  toggleHomeLayoutDebugReport,
  closeDailyAccessDialog,
  handleDailyAccessInput,
  submitDailyAccessKey,
  cancelExitDialog,
  confirmExitDialog
} = handlers

const {
  announcementFromHomePanel,
  handleDashboardAnnouncementOpen,
  handleAnnouncementBack,
  handleAnnouncementDismiss
} = useAnnouncementModalNavigation({ showAnnouncementModal, openAnnouncement, closeAnnouncement })

const tabBarRef = ref<HTMLElement | null>(null)
const showPrivacyConsentModal = ref(requiresStartupPrivacyConsent() && !hasPrivacyConsent())
const appDisplayName = computed(() => getAppDisplayName())
const handleAcceptPrivacyConsent = () => {
  acceptPrivacyConsent()
  showPrivacyConsentModal.value = false
}
const liquidGlass = useLiquidGlassState()
const preferences = useUiSettings()
const homeSurface = computed(() => currentView.value === 'home' && isLoggedIn.value
  ? preferences.homeLayout : undefined)

const {
  isLiquidEngaged: tabLiquidEngaged,
  isDragging: tabLiquidDragging,
  hoveredTabIndex: tabLiquidHoverIndex,
  onPointerDown: onTabBarPointerDown,
  onPointerMove: onTabBarPointerMove,
  onPointerUp: onTabBarPointerUp,
  onPointerCancel: onTabBarPointerCancel,
  onClickCapture: onTabBarClickCapture,
  syncInitial: syncLiquidDockInitial,
  dispose: disposeLiquidDock
} = useLiquidDockPhysics({
  tabBarRef,
  activeTab,
  onSelectTab: (tab) => handleTabChange(tab)
})

provideSearchShortcut(currentView, () =>
  showSplash.value || showUpdateDialog.value || showForceUpdate.value || showLoginPrompt.value ||
  showExitDialog.value || showDailyAccessDialog.value || showAnnouncementModal.value ||
  showBlockingAnnouncement.value || showWorkspaceLayoutEditor.value,
  () => handleTabChange('home')
)

// The sheet filters are also used on detail pages where the dock is hidden.
// Keep them for the enabled session and resize only for an actual dock.
watch(() => liquidGlass.active, (active, _, cleanup) => {
  if (!active) return
  const detach = attachLiquidGlassPerfGuard()
  const releaseLight = attachPressLight()
  cleanup(() => {
    releaseLight()
    detach()
    unmountLiquidGlassLensFilters()
    document.documentElement.removeAttribute('data-ui-liquid-perf')
  })
}, { immediate: true, flush: 'post' })

onMounted(() => {
  if (!tabBarRef.value && liquidGlass.active && !isHarmonyLike()) mountLiquidGlassLensFilters()
})

watch([tabBarRef, () => liquidGlass.active], ([el, active], _, cleanup) => {
  if (!active) return
  if (isHarmonyLike()) {
    unmountLiquidGlassLensFilters()
  }
  if (!el) {
    if (!isHarmonyLike()) mountLiquidGlassLensFilters()
    return
  }
  let pendingResize = 0
  const resize = () => {
    if (el !== tabBarRef.value || !liquidGlass.active || isHarmonyLike()) return
    const { clientWidth, clientHeight } = el
    if (clientWidth > 0 && clientHeight > 0) syncLiquidGlassLensFilters(clientWidth, clientHeight)
  }
  syncLiquidDockInitial()
  // 使用原生捕获，避免给同一事件的按钮监听器重复打时间戳。键盘和辅助功能仍由按钮处理。
  el.addEventListener('click', onTabBarClickCapture, true)
  resize()
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    // 拖动桌面窗口时先让矢量滤镜按比例铺开，尺寸稳定后再生成纹理。
    window.clearTimeout(pendingResize)
    pendingResize = window.setTimeout(resize, 120)
  })
  observer?.observe(el)
  cleanup(() => {
    window.clearTimeout(pendingResize)
    observer?.disconnect()
    el.removeEventListener('click', onTabBarClickCapture, true)
    disposeLiquidDock()
  })
}, { flush: 'post' })
</script>

<template>
  <AppShell :view="currentView" :student-id="studentId" :logged-in="isLoggedIn">
  <!-- 启动画面 -->
  <SplashScreen
    v-if="showSplash"
    :status="splashStatus"
    :status-text="splashStatusText"
    @dismiss="handleSplashDismissed"
  />

  <!-- #681：全应用唯一滚动容器，切页回顶依赖此 ref；缺失会导致滚动位置跨 Tab 串扰 -->
  <!-- #810：.app-viewport = 顶部安全区占位条 + .app-shell。
       占位条在滚动容器之外，滚动内容永远到不了状态栏区域；
       吸顶 header（sticky; top: 0）吸附基准变为 .app-shell 顶边 = 安全区下沿，自动正确 -->
  <div class="app-viewport">
    <div class="safe-area-spacer" aria-hidden="true"></div>
    <main
      :ref="bindAppShellRef"
      class="app-shell"
      :data-home-surface="homeSurface"
      :class="{
        'no-scroll': currentView === 'ai',
        'ai-full': currentView === 'ai',
        'schedule-full': currentView === 'schedule',
        'module-host-full': currentView === 'more_module_host',
        'map-full': currentView === 'towergo' || currentView === 'campus_guide',
        'ios-safe': isIOSLike
      }"
    >
    <DemoModeBanner v-if="isLoggedIn && isTestAccountSession()" />
    <ViewErrorBoundary
      :view-key="`${currentView}:${studentId || 'guest'}:${isLoggedIn ? 1 : 0}:${viewRenderNonce}`"
      :view-name="currentView"
      @retry="viewRenderNonce += 1"
      @back-home="handleBackToDashboard"
    >
      <AppViewHost
        :state="state"
        :handlers="handlers"
        :runtime="runtime"
        :on-dashboard-announcement-open="handleDashboardAnnouncementOpen"
      />
    </ViewErrorBoundary>
    </main>
  </div>

  <nav
    v-if="showTabBar"
    ref="tabBarRef"
    class="bottom-tab-bar glass-card lg-lens-bar"
    :data-home-surface="homeSurface"
    :class="{
      'is-liquid-engaged': tabLiquidEngaged,
      'is-liquid-dragging': tabLiquidDragging,
      'is-liquid-pressing': tabLiquidHoverIndex !== null
    }"
    @pointerdown="onTabBarPointerDown"
    @pointermove="onTabBarPointerMove"
    @pointerup="onTabBarPointerUp"
    @pointercancel="onTabBarPointerCancel"
    @lostpointercapture="onTabBarPointerCancel"
  >
      <span class="lg-rim-layer tab-liquid-rim-layer" aria-hidden="true" />
      <span class="lg-frost-layer tab-liquid-frost-layer" aria-hidden="true" />
      <span class="tab-liquid-pill" aria-hidden="true">
        <span class="tab-liquid-pill-body" />
      </span>
      <button class="tab-item btn-ripple" :class="{ active: activeTab === 'home', 'is-lens-hover': tabLiquidHoverIndex === 0 }" :aria-current="activeTab === 'home' ? 'page' : undefined" @click="handleTabChange('home')">
        <span class="tab-icon" aria-hidden="true">
          <svg class="tab-icon-svg" viewBox="0 0 24 24" fill="none">
            <path d="M3 10.8L12 3l9 7.8V21a1 1 0 0 1-1 1h-5.3a1 1 0 0 1-1-1v-5h-3.4v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V10.8z" />
          </svg>
        </span>
        <span class="tab-label">{{ tLocale('tab.home') }}</span>
      </button>
      <button class="tab-item btn-ripple" :class="{ active: activeTab === 'schedule', 'is-lens-hover': tabLiquidHoverIndex === 1 }" :aria-current="activeTab === 'schedule' ? 'page' : undefined" @click="handleTabChange('schedule')">
        <span class="tab-icon" aria-hidden="true">
          <svg class="tab-icon-svg" viewBox="0 0 24 24" fill="none">
            <rect x="3.2" y="4.5" width="17.6" height="16.3" rx="3.1" />
            <path d="M7 2.8v3.5M17 2.8v3.5M3.2 9.3h17.6" />
          </svg>
        </span>
        <span class="tab-label">{{ tLocale('tab.schedule') }}</span>
      </button>
      <button class="tab-item btn-ripple" :class="{ active: activeTab === 'notifications', 'is-lens-hover': tabLiquidHoverIndex === 2 }" :aria-current="activeTab === 'notifications' ? 'page' : undefined" @click="handleTabChange('notifications')">
        <span class="tab-icon" aria-hidden="true">
          <svg class="tab-icon-svg" viewBox="0 0 24 24" fill="none">
            <path d="M12 3.5a5.8 5.8 0 0 0-5.8 5.8v3.2c0 .8-.2 1.6-.6 2.3L4.3 17a1.3 1.3 0 0 0 1.1 2h13.2a1.3 1.3 0 0 0 1.1-2l-1.3-2.2a4.7 4.7 0 0 1-.6-2.3V9.3A5.8 5.8 0 0 0 12 3.5z" />
            <path d="M9.3 19a2.7 2.7 0 0 0 5.4 0" />
          </svg>
        </span>
        <span class="tab-label">{{ tLocale('tab.notifications') }}</span>
      </button>
      <button class="tab-item btn-ripple" :class="{ active: activeTab === 'me', 'is-lens-hover': tabLiquidHoverIndex === 3 }" :aria-current="activeTab === 'me' ? 'page' : undefined" @click="handleTabChange('me')">
        <span class="tab-icon" aria-hidden="true">
          <svg class="tab-icon-svg" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="8" r="4.1" />
            <path d="M4 20c1.8-3.6 4.7-5.5 8-5.5s6.2 1.9 8 5.5" />
          </svg>
        </span>
        <span class="tab-label">{{ tLocale('tab.me') }}</span>
      </button>
      <span class="tab-liquid-lens-cap" aria-hidden="true">
        <span class="tab-liquid-lens-body" />
      </span>
  </nav>

  <section v-if="showHomeLayoutDebug" class="home-layout-debug-panel" aria-label="当前首页布局调试">
    <div class="home-layout-debug-head">
      <div>
        <p class="home-layout-debug-kicker">当前首页布局调试</p>
        <p class="home-layout-debug-copy">复制后发回，用于定位 iOS 安全区和底栏位置。</p>
      </div>
      <button class="home-layout-debug-close" type="button" @click="hideHomeLayoutDebug">隐藏</button>
    </div>
    <div class="home-layout-debug-actions">
      <button class="home-layout-debug-primary" type="button" @click="copyHomeLayoutDebugReport">复制调试信息</button>
      <button class="home-layout-debug-secondary" type="button" @click="toggleHomeLayoutDebugReport">
        {{ homeLayoutDebugExpanded ? '收起' : '显示' }}
      </button>
    </div>
    <textarea
      v-if="homeLayoutDebugExpanded"
      class="home-layout-debug-output"
      :value="homeLayoutDebugReport"
      readonly
      rows="12"
    />
  </section>

  <Transition name="modal-pop">
  <div v-if="showLoginPrompt" class="login-mask">
    <div class="login-mask-card modal-pop-card">请先在个人中心登录</div>
  </div>
  </Transition>

  <Transition name="modal-pop">
  <div v-if="showDailyAccessDialog" class="daily-access-overlay">
    <div class="daily-access-card modal-pop-card">
      <h3>输入今日秘钥</h3>
      <p class="daily-access-desc">
        {{ protectedViewPromptTitle }} 已启用访问门禁，请输入根据当天日期生成的秘钥后再进入。
      </p>
      <p class="daily-access-tip">详情请询问管理员。</p>
      <form class="daily-access-form" @submit.prevent="submitDailyAccessKey">
        <input
          class="daily-access-input"
          :value="dailyAccessInput"
          type="text"
          placeholder="例如 ABCDE-FGHIJ"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          maxlength="11"
          autofocus
          @input="handleDailyAccessInput"
        />
        <p v-if="dailyAccessError" class="daily-access-error">{{ dailyAccessError }}</p>
        <div class="daily-access-actions">
          <button type="button" class="btn-secondary" @click="closeDailyAccessDialog">取消</button>
          <button type="submit" class="btn-primary">验证并进入</button>
        </div>
      </form>
    </div>
  </div>
  </Transition>

  <Transition name="modal-pop">
  <div v-if="showExitDialog" class="exit-dialog-overlay">
    <div class="exit-dialog-card modal-pop-card">
      <h3>退出应用</h3>
      <p>是否退出 {{ appDisplayName }}？</p>
      <div class="exit-dialog-actions">
        <button class="btn-secondary" :disabled="exitingApp" @click="cancelExitDialog">取消</button>
        <button class="btn-danger" :disabled="exitingApp" @click="confirmExitDialog">
          {{ exitingApp ? '退出中...' : '退出' }}
        </button>
      </div>
    </div>
  </div>
  </Transition>

  <!-- 版本更新对话框 -->
  <UpdateDialog
    v-if="showUpdateDialog"
    @close="showUpdateDialog = false"
  />

  <!-- 强制更新覆盖层 -->
  <Transition name="modal-pop">
  <div v-if="showForceUpdate" class="force-update-overlay">
    <div class="force-update-card modal-pop-card">
      <h3>需要更新</h3>
      <p class="force-update-message">
        {{ forceUpdateInfo?.message || '当前版本过低，请更新后继续使用。' }}
      </p>
      <p class="force-update-meta">最低版本：v{{ forceUpdateInfo?.min_version }}</p>
      <div v-if="forceUpdateResolvedUrl" class="force-update-download">
        <span class="force-update-label">下载地址</span>
        <button class="force-update-link" @click="handleForceUpdate">{{ forceUpdateDisplayUrl }}</button>
      </div>
      <div class="force-update-actions">
        <button class="btn-primary force-update-btn" @click="handleForceUpdate">立即更新</button>
      </div>
    </div>
  </div>
  </Transition>

  <!-- #1089：独立全屏公告阅读器，详情层级高于首页通知列表。 -->
  <AnnouncementDetailModal
    :visible="showAnnouncementModal"
    :announcement="activeAnnouncement"
    :html="activeAnnouncementHtml"
    :from-home-panel="announcementFromHomePanel"
    @back="handleAnnouncementBack"
    @dismiss="handleAnnouncementDismiss"
    @content-click="handleContentClick"
    @external-open="handleExternalOpen"
  />

  <!-- 确认公告弹窗 -->
  <Transition name="modal-pop">
  <div v-if="showBlockingAnnouncement && !showAnnouncementModal" class="notice-confirm-overlay">
    <div class="notice-confirm-card modal-pop-card">
      <h3>重要公告</h3>
      <p class="notice-confirm-title">{{ blockingAnnouncement?.title }}</p>
      <div class="notice-confirm-content" v-html="blockingAnnouncementHtml"></div>
      <div class="notice-confirm-actions">
        <button class="btn-secondary" @click="openAnnouncement(blockingAnnouncement)">查看详情</button>
        <button class="btn-primary" @click="confirmBlockingAnnouncement">我已知晓</button>
      </div>
    </div>
  </div>
  </Transition>

  <!-- 全局提示 -->
  <WorkspaceLayoutEditor
    :visible="showWorkspaceLayoutEditor"
    :initial-tab="workspaceLayoutEditorTab"
    @close="closeWorkspaceLayoutEditor"
  />
  <Toast />
  <!-- #1498：华为应用市场首启隐私协议弹窗（用户明确同意前阻断非必要网络请求） -->
  <PrivacyConsentModal
    :visible="showPrivacyConsentModal"
    @accept="handleAcceptPrivacyConsent"
  />
  <!-- #623：Identity 授权确认 Overlay（顶层安全交互；force update/blocking 公告优先） -->
  <IdentityApprovalOverlay
    :identity="runtime.identity"
    :student-id="studentId"
    :is-logged-in="isLoggedIn"
    :force-update-visible="showForceUpdate"
    :blocking-announcement-visible="showBlockingAnnouncement"
  />
  </AppShell>
</template>

<style src="./styles/views/App.scoped.css" scoped></style>
