/**
 * App 应用壳运行时契约（Phase 5：#574）
 *
 * 定义 coordinator 之间的显式接口，避免 App.vue 内部闭包相互引用。
 * 各 coordinator 通过 AppRuntime 互访；共享响应式状态集中在 AppState。
 */
import type {
  useAuthStore,
  useGradeStore,
  useLifecycleStore,
  useNavigationStore,
  useUpdateStore
} from '../../stores'
import type {
  IdentityEnqueueResult,
  IdentityIntent,
  IdentityIntentPhase,
  IdentityIntentSnapshot
} from '../../features/identity/identityIntentStore'
import type { AppState } from '../state/appState'
import type { DeepLinkDelivery } from '../../platform/deep_link'

export type AuthStore = ReturnType<typeof useAuthStore>
export type NavigationStore = ReturnType<typeof useNavigationStore>
export type LifecycleStore = ReturnType<typeof useLifecycleStore>
export type GradeStore = ReturnType<typeof useGradeStore>
export type UpdateStore = ReturnType<typeof useUpdateStore>

export interface AppStores {
  auth: AuthStore
  navigation: NavigationStore
  lifecycle: LifecycleStore
  grade: GradeStore
  update: UpdateStore
}

export interface GoToViewOptions {
  push?: boolean
  restoreScroll?: boolean
  scrollToTop?: boolean
  direction?: 'forward' | 'back' | 'none'
}

export interface NavigationCoordinator {
  goToView(view: string, options?: GoToViewOptions): boolean
  goToViewInternal(
    view: string,
    options?: GoToViewOptions & { scrollToTop?: boolean }
  ): void
  applyViewState(view: string): void
  replaceHistorySnapshot(view?: string): void
  pushHistorySnapshot(view?: string): void
  goToParentView(): boolean
  handleNavigate(target: unknown): Promise<void>
  handleBackToDashboard(): void
  handleBackToMe(): void
  handleBackToMoreCenter(): void
  handleBackFromAppCenter(): void
  handleBackFromPlayground(): void
  handleTabChange(tab: string): void
  handleOpenOfficial(): void
  handleOpenFeedback(): void
  handleOpenConfig(): void
  handleOpenSettings(): void
  handlePopState(): Promise<void>
  installCloseInterceptor(): Promise<void>
  cancelExitDialog(): void
  confirmExitDialog(): Promise<void>
  closeDailyAccessDialog(): void
  handleDailyAccessInput(event: unknown): void
  submitDailyAccessKey(): void
  syncFromHash(): Promise<void>
  restoreViewFromSnapshot(
    snapshot: Record<string, unknown> | null,
    options?: { softRemount?: boolean; allowHardReload?: boolean; idleMs?: number; source?: string }
  ): Promise<void>
  forceScrollTop(): void
  ensureLoginRequiredViewAccess(view: string): boolean
  ensureProtectedViewAccess(
    view: string,
    options?: { push?: boolean; redirectToFallback?: boolean; fallbackView?: string }
  ): boolean
  // ── bootstrap / boot 辅助（由 createAppRuntime 编排时调用） ──────────
  readWindowRouteSnapshot(): Record<string, unknown> | null
  prefetchViewComponent(view: string): void
  persistModuleHostSession(payload: Record<string, unknown>): Promise<Record<string, unknown>>
  repairModuleHostSession(payload: Record<string, unknown>): Promise<Record<string, unknown>>
  readModuleHostSession(): Promise<Record<string, unknown>>
  collectCurrentViewSnapshot(): Record<string, unknown>
  handleViewChanged(view: string, prev: string): void
  restoreHomeScrollPosition(): void
  resetBootMetrics(context?: Record<string, unknown>): void
  hasBootMetric(name: string): boolean
  markBootMetric(name: string, detail?: Record<string, unknown>): void
  readStartupSnapshot(): StartupSnapshot
  clearScheduleSnapshot(sid: string): void
  scheduleKeys: { SCHEDULE_POPUP_PENDING_KEY: string; SCHEDULE_SWITCH_PENDING_KEY: string }
}

export interface StartupSnapshot {
  snapshot: Record<string, unknown> | null
  startupPageSetting: string
  initialView: string
  initialTab: string
  initialModule: string
  bootStudentIdHint: string
  bootScheduleSnapshot: Record<string, unknown> | null
  skipSplashForFastScheduleBoot: boolean
}

export interface SessionCoordinator {
  restoreCachedIdentityFromLocal(): Promise<boolean>
  tryRestoreSession(): Promise<boolean>
  tryRestoreLatestSession(): Promise<boolean>
  attemptAutoRelogin(): Promise<boolean>
  attemptOnlineRecovery(options?: { silent?: boolean }): Promise<boolean>
  refreshSessionSilently(options?: { quiet?: boolean }): Promise<void>
  /** #623：敏感 scope 授权前在线刷新本地学校 session，返回是否验证成功（不触发自动重登风暴） */
  refreshSessionVerified(options?: { quiet?: boolean }): Promise<boolean>
  persistSessionCookies(): Promise<void>
  startSessionKeepAlive(): void
  stopSessionKeepAlive(): void
  startElectricityKeepAlive(): void
  stopElectricityKeepAlive(): void
  markLoginSessionToken(): void
  isTemporaryLoginSession(): boolean
  isManualLogout(): boolean
  restoreTestAccountSession(): boolean
  ensureConfigAccess(): void
  startJwxtRecoveryPolling(): void
  stopJwxtRecoveryPolling(): void
  /** #1146 E1：安装 window online/offline 监听（幂等；useAppRuntime onMounted 调用） */
  installNetworkStateListeners(): void
  /** #1146 E1：移除 window online/offline 监听（useAppRuntime onBeforeUnmount 调用） */
  removeNetworkStateListeners(): void
  markJwxtMaintenance(hint?: string, options?: Record<string, unknown>): void
  clearJwxtMaintenance(): void
  syncJwxtMaintenanceFromStorage(): void
  handleJwxtMaintenanceEvent(event: unknown): void
  handleRetrySessionRecovery(): Promise<void>
  notifySessionOnline(source?: string): void
  formatSessionError(err: unknown): string
}

/**
 * #1061：在线切号结果契约（身份真值来自 Rust `switch_active_account_online`）。
 *
 * 四态语义：本地账号激活（Cookie 注入）→ 目标角色与账号在线验证 → 目标账号专属
 * 自动恢复 → 在线就绪。`onlineReady` 之前不得开放在线业务，也不得虚报成功。
 */
export interface AccountSwitchOutcome {
  /** Rust 确认的目标账号（学号 / 8 位工号） */
  studentId: string
  /** Rust 确认的目标角色（`student` / `teacher`） */
  role: string
  /** 目标身份已由服务端在线确认（含必要时用该账号凭据真实重登并复验） */
  onlineReady?: boolean
  /** 目标账号需要用户重新登录（凭据缺失 / 失效 / 身份不一致） */
  needsLogin?: boolean
  /** 脱敏失败原因（不含凭据），供 UI 提示 */
  failureReason?: string
}

export interface AuthCoordinator {
  handleLoginSuccess(data: unknown): void
  handleLogout(options?: Record<string, unknown>): Promise<void>
  handleSwitchLoginMode(mode: string): void
  handleRequireLogin(): void
  /** #1048 / #1061：按 Rust 在线切号四态结果切换身份，仅在线确认后派发在线刷新。 */
  handleAccountSwitch(account: AccountSwitchOutcome): void
}

export interface LifecycleCoordinator {
  handleAppResume(source?: string): void
  handleVisibilityChange(): void
  handlePageShow(): void
  handleWindowFocus(): void
  handleViewportResize(): void
  scheduleViewportUpdate(): void
  recoverViewportAfterTransition(options?: { scrollToTop?: boolean; blurActive?: boolean }): void
  isCurrentViewDomHealthy(view?: string, options?: { strict?: boolean }): boolean
  nudgeWebViewPaint(
    view?: string,
    options?: { verify?: boolean; allowReload?: boolean; idleMs?: number }
  ): void
  installResumeListeners(): void
  installCapacitorStateListener(): void
  dispose(): void
}

export interface UpdateCoordinator {
  autoCheckUpdate(): Promise<void>
  handleCheckUpdate(): void
  handleForceUpdate(): Promise<void>
}

export interface RemoteConfigCoordinator {
  applyRemoteConfig(): Promise<void>
  startRemoteConfigRefresh(): void
  stopRemoteConfigRefresh(): void
  handleRemoteConfigModeChanged(): void
  handleRemoteConfigUpdated(): void
  primeOcrEndpointFromCache(): Promise<void>
  openAnnouncement(item: unknown): void
  closeAnnouncement(): void
  confirmBlockingAnnouncement(): void
  findNextBlockingAnnouncement(): void
  handleContentClick(e: unknown): Promise<void>
  handleExternalOpen(url: string, e?: unknown): Promise<void>
}

export interface NotificationCoordinator {
  installNotificationActionListener(): Promise<void>
  installWidgetDeeplinkListeners(): void
  scheduleWidgetCrossDayTimer(): void
  stopWidgetCrossDayTimer(): void
  handleWidgetDeeplinkPayload(payload: Record<string, unknown>): void
}

// #621 + #623：Identity 授权请求调度与审批流程契约。
// IdentityIntent 仅内存（request_id + handoff 不持久化、不打印）。
export interface IdentityCoordinator {
  /**
   * 稳定入口：提交外部授权意图（minihbut://identity 深链 / 后续二维码扫描）。
   * delivery 标记投递时机（#739）：cold-start=进程启动参数带入，warm=运行中收到
   * （缺省按 warm）；冷启动死信（过期/不存在/handoff 失效）静默丢弃，不弹阻塞结果页。
   */
  submitIntent(intent: IdentityIntent, delivery?: DeepLinkDelivery): IdentityEnqueueResult | null
  /**
   * 【检查 5】G7 最小入口：identity-confirm 深链（auth /authorize → minihbut://student-auth?request_id=..&nonce=..）
   * 不再被 NotificationCoordinator 静默丢弃。本任务只要求深链可解析且被接收；
   * UI 接线（展示确认页并调 auth /authorize/confirm）在后续任务。
   * 安全红线：requestId/nonce 为短期 opaque 值，不得写 console/存储/日志。
   */
  submitConfirmIntent?(
    intent: { requestId: string; nonce: string; arrivedAt: number },
    delivery?: DeepLinkDelivery
  ): void
  /** App shell bootstrap 完成后冲刷冷启动缓冲（由 useAppRuntime 调用） */
  flushPendingIntents(): void
  /** 完成/拒绝/过期当前请求：终态（done/error）后自动推进队列中的下一个 */
  completeIntent(requestId: string, status: 'done' | 'error', error?: string): void
  /** 丢弃指定请求（队列内或活跃） */
  dismissIntent(requestId: string): void
  /** 推进活跃请求状态（#622 GET request detail 后调用） */
  setPhase(
    requestId: string,
    phase: Exclude<IdentityIntentPhase, 'done' | 'error'> | 'error',
    options?: { detail?: unknown; error?: string }
  ): void
  /** 重置（登出/测试） */
  reset(): void
  /** 当前调度快照（#623 overlay 用） */
  getSnapshot(): IdentityIntentSnapshot
  /** 订阅调度变化（返回退订函数） */
  subscribe(listener: () => void): () => void
  /** 释放内部 timer */
  dispose(): void
  // ── #623 扩展：审批流程（私钥不进 JS；成功后不建立任何常连） ────────────
  /** 允许当前请求：Rust 签名 + Core approve */
  approveActive(): Promise<void>
  /** 拒绝当前请求（best-effort 通知 Core；本地终态不悬空） */
  denyActive(): Promise<void>
  /** 取消当前请求（关闭按钮/Escape 等价语义） */
  cancelActive(): Promise<void>
  /** 登录成功 resume hook（AuthCoordinator 派发事件后调用） */
  resumeAfterLogin(): Promise<void>
  /** 前往现有登录流程（Me 视图）：隐藏 Overlay，意图保留在内存 */
  goLogin(): void
  /** 结果页确认：清结果页并推进队列（若上一请求尚未 complete） */
  confirmResult(): void
}

export interface GradeCoordinator {
  loadGradesForCurrentView(options?: Record<string, unknown>): Promise<boolean>
  fetchGradesFromAPI(
    sid: string,
    options?: { force?: boolean; teacherCurrentOnly?: boolean; silent?: boolean }
  ): Promise<boolean>
  handleRefreshGrades(): Promise<void>
  refreshGradeTeacherCache(options?: { currentOnly?: boolean }): Promise<unknown>
  scheduleGradeRealtimeRetry(): void
  clearGradeRealtimeRetry(): void
}

/** 模板事件处理器集合（App.vue / shell 组件统一取用） */
export interface AppHandlers {
  handleNavigate: (target: unknown) => Promise<void>
  handleLogout: (options?: Record<string, unknown>) => Promise<void>
  handleRequireLogin: () => void
  handleRetrySessionRecovery: () => Promise<void>
  handleLoginSuccess: (data: unknown) => void
  handleSwitchLoginMode: (mode: string) => void
  /** #1048 / #1061：按 Rust 在线切号四态结果切号，未在线确认保持缓存离线/需重登态。 */
  handleAccountSwitch: (account: AccountSwitchOutcome) => void
  handleCheckUpdate: () => void
  handleOpenOfficial: () => void
  handleOpenFeedback: () => void
  handleOpenConfig: () => void
  handleOpenSettings: () => void
  handleBackToDashboard: () => void
  handleBackToMe: () => void
  handleBackToMoreCenter: () => void
  handleBackFromAppCenter: () => void
  handleBackFromPlayground: () => void
  handleRefreshGrades: () => Promise<void>
  handleTabChange: (tab: string) => void
  handleSplashDismissed: () => void
  handleForceUpdate: () => Promise<void>
  openAnnouncement: (item: unknown) => void
  openWorkspaceLayoutEditor: (tab?: string) => void
  closeWorkspaceLayoutEditor: () => void
  closeAnnouncement: () => void
  confirmBlockingAnnouncement: () => void
  handleContentClick: (e: unknown) => Promise<void>
  handleExternalOpen: (url: string, e?: unknown) => Promise<void>
  hideHomeLayoutDebug: () => void
  copyHomeLayoutDebugReport: () => Promise<void>
  toggleHomeLayoutDebugReport: () => void
  closeDailyAccessDialog: () => void
  handleDailyAccessInput: (event: unknown) => void
  submitDailyAccessKey: () => void
  cancelExitDialog: () => void
  confirmExitDialog: () => Promise<void>
}

export interface AppRuntime {
  state: AppState
  stores: AppStores
  navigation: NavigationCoordinator
  session: SessionCoordinator
  auth: AuthCoordinator
  lifecycle: LifecycleCoordinator
  update: UpdateCoordinator
  remoteConfig: RemoteConfigCoordinator
  notification: NotificationCoordinator
  identity: IdentityCoordinator
  grade: GradeCoordinator
  handlers: AppHandlers
}
