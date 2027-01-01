export type Scope = 'openid' | 'display_profile' | 'profile_bio'
export interface Profile {
  nickname?: string
  avatar_url?: string
  bio?: string
}

interface SessionTimes {
  session_expires_at?: string
  idle_expires_at?: string
  max_expires_at?: string
}

export interface AuthenticatedSession extends SessionTimes {
  authenticated: true
  open_id?: string
  verification?: { status?: 'verified', verified_at?: string, approved_at?: string }
  heartbeat_interval_ms?: number
  /** 旧服务端可能省略。缺失等同于没有可用的资料授权。 */
  granted_scopes?: Scope[]
  profile?: Profile
  user?: Profile & { sub?: string, open_id?: string }
}

export type Session = AuthenticatedSession | { authenticated: false }
export type LoginResult = Session | { authorization_url: string } | { pending: true }
export type HeartbeatResult = Session | { skipped: true } | ({ ok: boolean } & SessionTimes)
export interface ClientError extends Error {
  code?: string
  status?: number
}

export type InitResult =
  | { status: 'authenticated', session: AuthenticatedSession }
  | { status: 'redirecting', authorization_url: string }
  | { status: 'confirmation_required' | 'logged_out' }
  | { status: 'expired' | 'network_error' | 'cancelled' | 'failed', error?: ClientError }

export interface LoginOptions {
  scopes?: readonly Scope[]
  /** 站内根相对地址，默认保留当前路径、查询及锚点。 */
  returnTo?: string
  return_to?: string
  autoRetry?: boolean
}
export interface InitOptions extends Omit<LoginOptions, 'autoRetry'> {
  /** 仅首次未登录时尝试登录，默认关闭。 */
  autoLogin?: boolean
}

export interface BridgeRequest {
  protocol_version: 1
  type: 'mini-hbut:container:auth'
  action: 'session' | 'heartbeat' | 'login' | 'logout'
  request_id: string
  scopes?: Scope[]
  return_to?: string
}
export interface BridgeResult {
  protocol_version: 1
  type: 'mini-hbut:container:auth-result'
  request_id: string
  ok: boolean
  status?: number
  error?: string
  data?: object
}
export interface NativeBridge {
  send(request: BridgeRequest): BridgeResult | Promise<BridgeResult>
}
export interface ClientOptions {
  appPath?: string
  autoRetry?: boolean
  /** 确认登录后自动启动，后台暂停请求。 */
  autoHeartbeat?: boolean
  heartbeatPath?: string
  /** 实际周期不超过 30 秒和服务端指定周期。 */
  heartbeatIntervalMs?: number
  heartbeatMaxFailures?: number
  pollIntervalMs?: readonly number[]
  httpTimeoutMs?: number
  bridgeTimeoutMs?: number
  expectedOrigin?: string
  nativeBridge?: NativeBridge
  onSessionInvalid?: (error: ClientError) => void
  navigate?: (url: string) => void
  fetcher?: (path: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>
  windowObject?: Partial<Pick<Window, 'addEventListener' | 'removeEventListener'>> & {
    location?: Partial<Pick<Location, 'origin' | 'href' | 'search' | 'hash'>>
    navigator?: Pick<Navigator, 'userAgent'>
    sessionStorage?: Pick<Storage, 'getItem' | 'setItem'>
    miniHbutNative?: NativeBridge
  }
  documentObject?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>
}
export interface MiniHbutClient {
  init(options?: InitOptions): Promise<InitResult>
  login(options?: LoginOptions): Promise<LoginResult>
  /** 可用独立信号取消查询，不影响其他调用方。 */
  getSession(signal?: AbortSignal): Promise<Session>
  logout(): Promise<{ authenticated: false }>
  heartbeat(): Promise<HeartbeatResult>
  startHeartbeat(): void
  stopHeartbeat(): void
  pollLogin(options?: { timeoutMs?: number }): Promise<AuthenticatedSession>
  destroy(): void
}
export function createMiniHbutClient(options?: ClientOptions): MiniHbutClient
