/**
 * 无类型 JS 工具模块的本地声明（Phase 5：#574）
 *
 * 这些模块尚未迁移到 TypeScript，为让 src/app/** 的 coordinator
 * 通过 typecheck，声明其实际使用的导出签名。签名取自各自模块源码。
 */

/**
 * vite alias 将 'axios' 指向 src/utils/axios_adapter.ts（本地 HTTP 适配器），
 * 不安装 npm 依赖。此处声明其实际使用的导出形态（default export）。
 */
declare module 'axios' {
  export interface AxiosRequestConfig {
    [key: string]: unknown
  }
  export interface AxiosResponse<T = any> {
    data: T
    status: number
    statusText: string
    headers: Record<string, unknown>
    config: Record<string, unknown>
  }
  export interface AxiosInstance {
    get<T = any>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>>
    post<T = any>(
      url: string,
      data?: unknown,
      config?: AxiosRequestConfig
    ): Promise<AxiosResponse<T>>
    create(config?: AxiosRequestConfig): AxiosInstance
    interceptors: {
      request: { use: (fn: unknown) => void; eject: (fn: unknown) => void }
      response: { use: (fn: unknown) => void; eject: (fn: unknown) => void }
    }
    defaults: Record<string, unknown>
  }
  const axios: AxiosInstance
  export default axios
}

declare module '*/time.js' {
  export function formatRelativeTime(value?: string | number | Date | null): string
  export function formatDateTime(value?: string | number | Date | null): string
}

declare module '*/daily_access_key.js' {
  export const PROTECTED_VIEWS: readonly string[]
  export function getDailyDateStamp(value?: Date): string
  export function generateDailyAccessKey(value?: Date): string
  export function sanitizeDailyAccessInput(value?: string): string
  export function verifyDailyAccessKey(value: unknown, date?: Date): boolean
  export function isProtectedView(view: unknown): boolean
  export function getProtectedViewLabel(view: unknown): string
  export function hasDailyAccessGrant(date?: Date): boolean
  export function markDailyAccessGranted(date?: Date): void
  export function clearDailyAccessGrant(): void
}

declare module '*/schedule_prefetch.js' {
  export const SCHEDULE_POPUP_PENDING_KEY: string
  export const SCHEDULE_SWITCH_PENDING_KEY: string
  export const SCHEDULE_CALENDAR_FIX_VERSION: string
  export function migrateLegacyCalendarStartDateCaches(studentId?: string): {
    migrated: boolean
    clearedKeys: string[]
  }
  export function readScheduleRenderSnapshot(
    studentId: string,
    semester?: string
  ): Record<string, unknown> | null
  export function clearScheduleRenderSnapshot(studentId?: string): void
  export function updateStoredScheduleMeta(
    meta: Record<string, unknown>,
    fallbackSemester?: string,
    options?: { fromCache?: boolean }
  ): string
  export function buildScheduleCacheKey(studentId: string, semester?: string): string
  export function hasScheduleRenderSnapshot(studentId: string, semester?: string): boolean
  export function writeScheduleRenderSnapshot(
    studentId: string,
    snapshot: Record<string, unknown>
  ): { semester?: string; [key: string]: any } | null
  export function writeScheduleRenderSnapshotWeek(
    studentId: string,
    semester: string,
    revision: string,
    selectedWeek: number
  ): boolean
  export function isAutoScheduleLockReason(reason?: string): boolean
  export function readScheduleLockDetail(studentId?: string): {
    student_id?: string
    semester?: string
    reason?: string
    at?: number
  } | null
  export function readScheduleLock(studentId?: string): string
  export function clearScheduleLock(studentId?: string): void
  export function writeScheduleLock(
    studentId: string,
    semester: string,
    reason?: string
  ): void
  export function markScheduleSwitchPending(
    studentId: string,
    semester: string,
    reason?: string
  ): void
  export function consumeScheduleSwitchPending(studentId?: string): string
  export function queueScheduleSemesterPopup(
    studentId: string,
    semester: string,
    reason?: string
  ): void
  export function getCachedScheduleSnapshot(
    studentId: string,
    semester?: string
  ): { data?: any; timestamp?: string | number; [key: string]: any } | null
  export function warmupScheduleForStudent(
    studentId: string,
    options?: Record<string, unknown>
  ): Promise<{
    success: boolean
    semester?: string
    payload?: any
    error?: string
    need_login?: boolean
    [key: string]: any
  }>
}

declare module '*/usage_tracker.js' {
  export function setUsageTrackingStudentId(studentId: string): void
  export function trackViewNavigation(fromView: string, toView: string): Promise<unknown>
  export function trackModuleOpen(input: Record<string, unknown>): Promise<unknown>
  export function trackAppLaunch(): Promise<unknown>
  export function trackAppForeground(): Promise<unknown>
  export function trackAppBackground(): Promise<unknown>
  export function initUsageTracker(options?: { studentId?: string }): void
  export function getWebUsagePendingQueues(): Record<string, unknown>
  export function clearWebUsagePendingQueues(input: Record<string, unknown>): void
  export function fetchPersonalUsageSummary(studentId: string): Promise<unknown>
  export function getUsageStatsRuntimeConfig(): Record<string, unknown>
  export function runUsageStatsUpload(input: Record<string, unknown>): Promise<unknown>
  export function fetchRemotePersonalUsageSummary(studentId: string): Promise<unknown>
  export function scheduleUsageUpload(input: {
    studentId: string
    reason?: string
    force?: boolean
  }): unknown
}

declare module '*/usage_uploader.js' {
  export function fetchRemotePersonalUsageSummary(studentId: string): Promise<unknown>
  export function runUsageStatsUpload(input?: {
    studentId?: string
    reason?: string
    force?: boolean
  }): Promise<{ success: boolean; error?: string; [key: string]: unknown }>
  export function sendUsageHeartbeat(input: {
    studentId: string
    event: Record<string, unknown>
    deviceProfile?: Record<string, unknown> | null
  }): Promise<{ success: boolean; error?: string; [key: string]: unknown }>
  export function scheduleUsageUpload(input: {
    studentId: string
    reason?: string
    force?: boolean
  }): unknown
  export function startUsageUploadScheduler(getStudentId: () => string): unknown
  export function stopUsageUploadScheduler(): void
}

declare module '*/useSessionCredentials.js' {
  export function loadPortalStoredPassword(): Promise<Record<string, unknown> | null>
  export function loadChaoxingStoredPassword(): Promise<Record<string, unknown> | null>
}

declare module '*/chat-model.js' {
  export const AI_BRIDGE_CANDIDATES: string[]
  export const AI_BRIDGE_PATHS: Record<string, string>
  export const AI_POST_TIMEOUT_MS: number
  export const AI_PROBE_TIMEOUT_MS: number
  export const AI_RETRY_DELAYS_MS: number[]
  export const AI_ALLOWED_FILE_EXTENSIONS: string[]
  export const AI_CONVERTIBLE_TEXT_EXTENSIONS: string[]
  export const AI_OFFICE_EXTRACT_EXTENSIONS: string[]
  export const AI_IMAGE_EXTENSIONS: string[]
  export const AI_UPLOAD_ACCEPT: string
  export const AI_MAX_UPLOAD_BYTES: number
  export const AI_AUTO_FILE_THRESHOLD: number
  export const AI_SAFE_MAX_CHARS: number
  export const AI_CONTEXT_WINDOW_TURNS: number
  export const AI_MIME_BY_EXT: Record<string, string>
  export const MODEL_DISPLAY_MAP: Record<string, string>
  export const MODEL_DESC_MAP: Record<string, string>
  export const MODEL_ALIAS_MAP: Record<string, string[]>
  export const MODEL_ID_DEEPSEEK: string
  export const MODEL_ID_DOUBAO: string
  export const defaultModelOptions: Array<{ label: string; value: string }>
  export const DEFAULT_WELCOME: string
  export const hasTauriRuntime: boolean
  export function makeMessage(role: string, content: string, extra?: Record<string, unknown>): any
  export function makeSession(initial?: Record<string, unknown>): any
  export function appendDeepSeekChunk(msg: any, text: string, enqueue: (chunk: string) => void): void
  export function compactDisplayText(text: string): string
  export function isDeepSeekModel(model: unknown): boolean
  export function isNoiseMessage(text: unknown): boolean
  export function normalizeMathText(text: string): string
  export function normalizeStreamIncrement(snapshot: string, incoming: string): string
  export function parseAiResponseText(raw: unknown): string
  export function parseStreamEvents(raw: unknown): any[]
  export function sanitizeStreamText(text: string): string
  export function decodeHtmlEntities(value?: string): string
  export function stripLegacyAiPrefix(value?: string): string
  export function formatSessionTime(ts?: number): string
  export function groupSessionsByTime(
    sessions?: any[],
    labels?: Record<string, string>
  ): Array<{ key: string; label: string; items: any[] }>
  export function countConversationTurns(messages?: any[]): number
  export function extractFileExtension(fileName?: string): string
  export function readFileAsBase64(file: File): Promise<string>
  export function modelDisplayName(value: unknown): string
  export function renderMessage(msg: any): string
}

declare module '*/layout_drag.js' {
  export function captureLayoutSlotAnchors(root: HTMLElement | null, section: string): any[]
  export function moveLayoutItemToIndex(list: string[], activeKey: string, targetIndex: number): string[]
  export function resolveLayoutSlotTarget(anchors: any[], point: { x: number; y: number }): any
}

declare module '*/layout_collision_fx.js' {
  export function advanceLayoutCollisionFx(items: any[], dt: number): any[]
  export function createLayoutCollisionBurst(options: Record<string, unknown>): any[]
  export function resolveCollisionPalette(a: unknown, b: unknown, fallback: string): string[]
  export function resolveRelativeCollisionPoint(options: Record<string, unknown>): { x: number; y: number }
}

declare module '*/dashboardSearchHelpers.js' {
  export function buildHomeSearchSuggestionItems(quickEntries: any[], t: (key: string) => string): any[]
  export function buildHourlyForecastEntries(weather: any, nowLabel: string): any[]
  export function resolveHomeSearchIconClass(item: any, quickEntryMeta: Record<string, any>): string
  export function resolveHomeSearchItemIcon(
    item: any,
    featureIcons: Record<string, any>,
    quickEntryMeta: Record<string, any>
  ): any
  export function resolveWeatherModalTheme(condition: string): {
    gradient: string
    text: string
    glow: string
    temp: string
    pillText: string
  }
}
