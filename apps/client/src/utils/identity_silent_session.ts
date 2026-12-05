/**
 * src/utils/identity_silent_session.ts —— #1442：无感静默 Casdoor 会话引导。
 *
 * 职责与红线：
 * 1. 绝对零按钮、零浏览器跳转、零授权弹窗：学生完成既有教务登录、切号在线确认或冷启恢复后，
 *    后台 fire-and-forget 调用 Rust `identity_silent_bootstrap`，静默完成 B1 学籍核验 + Casdoor 建号/换票；
 * 2. 严格单飞 + 代际防竞态：同号并发复用同一个 `inFlight` Promise；登出/切号立刻递增 `generation`
 *    并清空状态，迟到的旧账号结果绝不污染新会话、绝不误发就绪事件；
 * 3. 与登出清理序列化：发起 `identity_silent_bootstrap` 前等待任何在途 `identity_oidc_logout` 完成，
 *    彻底杜绝「登录/切号时的旧清理后落地，把新建好的 keyring 会话误删」的竞态；
 * 4. 零泄露与零阻塞：事件 detail 严禁包含任何 token；任何超时/5xx/断网/不支持平台/演示账号均静默降级，
 *    绝不抛错、绝不阻塞教务主流程。
 */
import { invokeNative, isTauriRuntime } from '../platform/native'
import { getIdentityAccessToken } from './identity_access_token'
import { getRememberedUsername } from './remembered_username'
import { isTestAccountSession } from './test_account.js'

/** 静默 Casdoor 会话就绪事件（供游乐场等业务面板监听；detail 严禁含任何 token） */
export const IDENTITY_SESSION_READY_EVENT = 'hbu-identity-session-ready'

const SESSION_ONLINE_EVENT = 'hbu-session-online'
const SESSION_LOGOUT_EVENT = 'hbu-session-logout'
const STUDENT_ID_10_RE = /^\d{10}$/

/** Rust `identity_silent_bootstrap` 脱敏返回体（不含 AT/RT/id_token） */
export interface SilentBootstrapPayload {
  ok: boolean
  status: 'cached' | 'refreshed' | 'issued' | 'unsupported' | 'session_missing' | 'failed' | string
  reason?: string | null
  student_id?: string | null
  exp?: number | null
}

/** 依赖注入（便于 Vitest 单测；生产环境使用默认实现） */
export interface SilentIdentityBootstrapDeps {
  isTauri?: () => boolean
  isTestAccount?: () => boolean
  invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown>
  warmAccessToken?: () => Promise<string | null>
  dispatchEvent?: (event: Event) => void
}

export interface InstallSilentBootstrapOptions {
  /** 当 `hbu-session-online` detail 未携带学号时的回退读取器 */
  readStudentId?: () => string
  deps?: SilentIdentityBootstrapDeps
}

/** 单调递增代际计数器：登出/切号/重置立即递增，拦截一切迟到结果 */
let generation = 0
let inFlight: Promise<boolean> | null = null
let inFlightStudentId = ''
let readyStudentId = ''

/** 追踪在途的 OIDC keyring 清理尾指针，保证新建号不会与旧登出清理竞争 keyring */
let pendingClearTail: Promise<void> = Promise.resolve()

/** 由 `session_credentials.ts` 登记在途 `identity_oidc_logout` Promise（单向依赖，零循环） */
export const trackPendingIdentityClear = (task: Promise<unknown>): void => {
  const settled = Promise.resolve(task).then(
    () => undefined,
    () => undefined
  )
  pendingClearTail = pendingClearTail.then(
    () => settled,
    () => settled
  )
}

/** 等待所有已发起的 OIDC keyring 清理完成（绝不抛错） */
export const waitForPendingIdentityClear = async (): Promise<void> => {
  const tail = pendingClearTail
  try {
    await tail
  } catch {
    // best-effort：清理失败不阻断后续建号
  }
}

const normalizeTenDigitStudentId = (value: unknown): string => {
  const sid = String(value ?? '').trim()
  return STUDENT_ID_10_RE.test(sid) ? sid : ''
}

const dispatchReadyEventSafely = (
  detail: { studentId: string; reason: string },
  customDispatch?: (event: Event) => void
): void => {
  try {
    const event = new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail })
    if (customDispatch) {
      customDispatch(event)
      return
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(event)
    }
  } catch {
    // 非浏览器环境或事件派发异常一律静默忽略
  }
}

/**
 * 同步重置静默建号状态：递增代际（使在途请求失效）、清空单飞与就绪学号。
 * 必须在登出与切换账号时第一时间同步调用。
 */
export const resetSilentIdentityBootstrapState = (): void => {
  generation += 1
  inFlight = null
  inFlightStudentId = ''
  readyStudentId = ''
}

/** 只读诊断：返回最近一次静默就绪的学号（仅用于测试/状态检查） */
export const getSilentIdentityReadyStudentId = (): string => readyStudentId

/**
 * 若当前正有静默建号任务在途，短暂等待其完成（默认上限 4000ms），供游乐场面板打开瞬间避免闪现 auth_unavailable。
 * 绝不抛错、超时自动释放定时器。
 */
export const waitForSilentIdentityBootstrap = async (timeoutMs = 4000): Promise<void> => {
  const current = inFlight
  if (!current) return
  const clampedMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.trunc(timeoutMs) : 0
  if (clampedMs === 0) return
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    await Promise.race([
      current.then(
        () => undefined,
        () => undefined
      ),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, clampedMs)
      })
    ])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

/**
 * 后台触发一次静默 Casdoor 建号/换票（同号单飞、全异常吞错、绝不阻塞核心教务）。
 */
export const triggerSilentIdentityBootstrap = (
  studentId: string,
  reason: string,
  deps: SilentIdentityBootstrapDeps = {}
): Promise<boolean> => {
  const isTauri = deps.isTauri ?? isTauriRuntime
  const isTestAccount = deps.isTestAccount ?? isTestAccountSession
  if (!isTauri() || isTestAccount()) return Promise.resolve(false)

  const sid = normalizeTenDigitStudentId(studentId)
  if (!sid) return Promise.resolve(false)

  // 同号并发调用复用单飞任务
  if (inFlight && inFlightStudentId === sid) return inFlight

  // 异号新触发：先递增代际使旧号在途任务失效
  if (inFlight && inFlightStudentId !== sid) {
    generation += 1
  }

  const runGen = generation
  const invoke =
    deps.invoke ?? ((cmd: string) => invokeNative<unknown>(cmd))
  const warmAccessToken = deps.warmAccessToken ?? (() => getIdentityAccessToken(false))

  let task: Promise<boolean> | null = null
  task = (async (): Promise<boolean> => {
    try {
      // 等前序登出/切号的 keyring 清理完成，防止并发把新建会话误删
      await waitForPendingIdentityClear()
      if (generation !== runGen) return false

      const raw = await invoke('identity_silent_bootstrap')
      if (generation !== runGen) return false

      const payload = (raw ?? null) as Partial<SilentBootstrapPayload> | null
      if (payload?.ok !== true) return false

      const returnedSid = typeof payload.student_id === 'string' ? payload.student_id.trim() : ''
      if (returnedSid && returnedSid !== sid) return false

      readyStudentId = sid
      // 预热内存 AT（异步不阻塞；不把任何 token 放进事件 detail）
      void Promise.resolve(warmAccessToken()).catch(() => {})
      dispatchReadyEventSafely({ studentId: sid, reason }, deps.dispatchEvent)
      return true
    } catch {
      // 超时 / 5xx / 断网 / 不支持平台均静默降级
      return false
    } finally {
      if (inFlight === task) {
        inFlight = null
        inFlightStudentId = ''
      }
    }
  })()

  inFlight = task
  inFlightStudentId = sid
  return task
}

let activeDispose: (() => void) | null = null

/**
 * 安装全局会话生命周期监听（挂在 `hbu-session-online` / `hbu-session-logout`，零侵入 `SessionCoordinator.ts`）。
 * 幂等：重复调用会先卸载旧监听，避免 HMR 叠加。
 */
export const installSilentIdentityBootstrapListener = (
  options: InstallSilentBootstrapOptions = {}
): { dispose: () => void } => {
  activeDispose?.()

  const onSessionOnline = (event: Event): void => {
    const detail = (event as CustomEvent<{ studentId?: unknown; source?: unknown }>)?.detail
    const sid = normalizeTenDigitStudentId(
      detail?.studentId || options.readStudentId?.() || getRememberedUsername()
    )
    if (!sid) return
    const source =
      typeof detail?.source === 'string' && detail.source.trim()
        ? detail.source.trim()
        : 'session-online'
    void triggerSilentIdentityBootstrap(sid, source, options.deps)
  }

  const onSessionLogout = (): void => {
    resetSilentIdentityBootstrapState()
  }

  const hasWindow =
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function' &&
    typeof window.removeEventListener === 'function'

  if (hasWindow) {
    window.addEventListener(SESSION_ONLINE_EVENT, onSessionOnline)
    window.addEventListener(SESSION_LOGOUT_EVENT, onSessionLogout)
  }

  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    if (hasWindow) {
      window.removeEventListener(SESSION_ONLINE_EVENT, onSessionOnline)
      window.removeEventListener(SESSION_LOGOUT_EVENT, onSessionLogout)
    }
    if (activeDispose === dispose) {
      activeDispose = null
    }
  }
  activeDispose = dispose
  return { dispose }
}
