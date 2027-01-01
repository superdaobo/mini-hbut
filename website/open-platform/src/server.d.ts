import type { Request, RequestHandler, Router } from 'express'

export interface SessionStore {
  read(key: string): Promise<string | null>
  /** 原子比较完整字符串，null 分别表示不存在、删除。写入必须同时设置毫秒 TTL。 */
  compareAndSet(key: string, expected: string | null, next: string | null, ttlMs: number): Promise<boolean>
}
export interface CampusOptions {
  issuer: string
  publicUrl: string
  clientId: string
  clientSecret: string
  allowInsecureLocalhost?: boolean
  env?: Record<string, string | undefined>
  sessionMaxTtlMs?: number
  sessionIdleTtlMs?: number
  heartbeatIntervalMs?: number
}
export interface NodeOptions extends CampusOptions {
  appPath?: string
  store: SessionStore
  playground?: false
}
export interface CampusIdentity {
  open_id: string
  verification: { status: 'verified', verified_at: string, approved_at: string }
}
export interface NodeSession extends CampusIdentity {
  authenticated: true
  granted_scopes: ('openid' | 'display_profile' | 'profile_bio')[]
  profile?: { nickname?: string, avatar_url?: string, bio?: string }
  heartbeat_interval_ms: number
  session_expires_at: string
  idle_expires_at: string
  max_expires_at: string
}
export interface AuthMiddleware {
  origin: string
  router: Router
  requireOrigin: RequestHandler
  requireSession: RequestHandler
}
/** 仅在 createNodeAuth().requireSession 成功后使用。 */
export type NodeRequest = Request & { campus: NodeSession }
export function createNodeAuth(options: NodeOptions): Promise<AuthMiddleware>

interface GameGrant {
  token: string
  expires: number
  studentId: string
  subject: string
  renewHandle?: string
}
interface LegacySession extends CampusIdentity {
  expires: number
  idleExpiresAt: number
  maxExpiresAt: number
  gameGrant?: GameGrant
}
interface Transaction {
  state: string
  nonce: string
  verifier: string
  expires: number
  returnTo?: string
  container?: 'miniapp'
}
interface Provider {
  start(tx: Transaction): Promise<string>
  complete(callback: URL, tx: Transaction): Promise<{ claims: Record<string, unknown>, gameGrant?: GameGrant }>
  renewGameGrant(session: LegacySession): Promise<GameGrant | null>
  revokeGameGrant(handle: string): Promise<void>
}
export interface LegacyOptions extends CampusOptions {
  playground?: boolean
  maxSessions?: number
  maxTransactions?: number
  shellHtmlPath?: string
  renewGameGrant?: Provider['renewGameGrant']
  revokeGameGrant?: Provider['revokeGameGrant']
  cdnBridge?: {
    validTarget(url: string): boolean
    issue(id: string, target: string): string
    revoke(id: string): void
  }
}
export function createProvider(options: LegacyOptions): Promise<Provider>
export function createCampusAuth(options: LegacyOptions,
  provider?: Pick<Provider, 'start' | 'complete'> & Partial<Provider>): Promise<AuthMiddleware & {
    sessionFor(req: Request): LegacySession | undefined
    sessionById(id: string): LegacySession | undefined
    resolveSession(id: string, activity?: boolean | 'force'): Promise<{ session?: LegacySession, unavailable?: boolean }>
    destroySession(id: string): void
  }>
