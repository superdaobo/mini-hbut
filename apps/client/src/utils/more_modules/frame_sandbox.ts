// src/utils/more_modules/frame_sandbox.ts
//
// #1165 T04 + #1251：MoreModuleHostView 的 iframe sandbox 硬化策略（纯函数，无副作用）。
//
// 修正要点（取代旧 PR #1276）：
// - 本机模块内容（独立端口 4398，已通过 Ed25519 验签解包）保持 `SANDBOX_LOCAL` 不变；
// - 经审核/白名单允许的远端模块使用 `SANDBOX_REMOTE_APPROVED`：**明确去掉 `allow-same-origin`**
//   （防止与宿主同源或逃逸 sandbox），并严禁 `allow-top-navigation*`、`allow-modals`、
//   `allow-popups-to-escape-sandbox`；
// - 未审核/不在白名单/非法的远端 URL 在强制模式下落到 `SANDBOX_REMOTE_DENIED`（空串 `''`，连脚本也不给）；
// - 远端沙箱强制策略由 `VITE_ENFORCE_REMOTE_MODULE_SANDBOX === '1'` 灰度控制，默认关闭以保证旧 11 个游戏零回归。

/** 本机模块内容服务（独立端口 4398）使用的 iframe sandbox（保持 T04 既有行为不变） */
export const SANDBOX_LOCAL =
  'allow-scripts allow-same-origin allow-forms allow-popups allow-pointer-lock allow-downloads'

/**
 * 经审核/白名单允许的远端 iframe 硬化 sandbox：
 * - 明确不含 `allow-same-origin`（强制 opaque origin，防止沙箱逃逸）；
 * - 严禁 `allow-top-navigation*`、`allow-modals`、`allow-popups-to-escape-sandbox`。
 */
export const SANDBOX_REMOTE_APPROVED =
  'allow-scripts allow-forms allow-popups allow-pointer-lock allow-downloads'

/** 未审核远端 iframe 的最严格 sandbox：空串（禁止脚本、表单、弹窗与一切特权） */
export const SANDBOX_REMOTE_DENIED = ''

export interface RemoteSandboxEnvLike {
  readonly VITE_ENFORCE_REMOTE_MODULE_SANDBOX?: unknown
}

export interface FrameSandboxDecisionInput {
  /** iframe 实际加载地址（frameSrc） */
  src: unknown
  /** 判定 origin 是否为本机模块内容服务（由调用方注入 `isLocalModuleContentOrigin`，避免重复硬编码端口） */
  isLocalContentOrigin: (origin: string) => boolean
  /** 经审核/白名单允许的远端 origin（仅裸 `https://host[:port]`；通配符/非 https/带路径/带 userinfo 自动忽略） */
  approvedRemoteOrigins?: readonly unknown[]
  /** 是否强制启用远端 iframe 沙箱（缺省读取 `isRemoteSandboxEnforced()`） */
  enforced?: boolean
}

const hasControlChars = (value: string): boolean => /[\u0000-\u001F\u007F]/.test(value)

const rawAuthorityContainsAt = (rawUrl: string): boolean => {
  const schemeSep = rawUrl.indexOf('://')
  if (schemeSep < 0) return false
  const rest = rawUrl.slice(schemeSep + 3)
  const endIdx = rest.search(/[/?#]/)
  const authority = endIdx >= 0 ? rest.slice(0, endIdx) : rest
  return authority.includes('@')
}

/** 归一单个裸 HTTPS origin；任何通配符、非 https、大写 host、路径、query、hash、userinfo 一律丢弃 */
const normalizeApprovedRemoteOrigin = (raw: unknown): string => {
  if (typeof raw !== 'string' || !raw) return ''
  if (raw !== raw.trim() || hasControlChars(raw) || /[*?#@\\\s]/.test(raw)) return ''
  if (!raw.startsWith('https://')) return ''

  const authority = raw.slice('https://'.length)
  if (!authority || authority.includes('/')) return ''

  const rawHost = authority.startsWith('[')
    ? authority.slice(0, authority.indexOf(']') + 1)
    : authority.split(':', 1)[0]
  if (!rawHost || rawHost !== rawHost.toLowerCase()) return ''

  try {
    const parsed = new URL(raw)
    if (
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.pathname !== '/' ||
      parsed.search !== '' ||
      parsed.hash !== '' ||
      parsed.hostname !== rawHost
    ) {
      return ''
    }
    return parsed.origin
  } catch {
    return ''
  }
}

/**
 * 是否开启远端 iframe 沙箱硬化（灰度开关）：
 * 仅当 `VITE_ENFORCE_REMOTE_MODULE_SANDBOX === '1'` 时返回 `true`；默认 `false` 保持旧 11 个游戏零回归。
 */
export const isRemoteSandboxEnforced = (
  env: RemoteSandboxEnvLike | undefined = import.meta.env
): boolean => env?.VITE_ENFORCE_REMOTE_MODULE_SANDBOX === '1'

/**
 * 统一判定 `MoreModuleHostView` iframe 的 `sandbox` 属性值：
 * 1. 空 `src` → `undefined`；
 * 2. 本机模块内容 origin → 始终返回 `SANDBOX_LOCAL`；
 * 3. 非本机 URL 且未开灰度开关 → 返回 `undefined`（保持既有远端游戏行为不变）；
 * 4. 非本机 URL 且已开灰度开关：
 *    - 合法 `https://`（无 userinfo）且 origin 精确命中白名单 → `SANDBOX_REMOTE_APPROVED`（无 `allow-same-origin`）；
 *    - 其余一切（未审核、空白名单、通配符、`http://`、危险 scheme、畸形 URL）→ `SANDBOX_REMOTE_DENIED`（`''`）。
 */
export const decideFrameSandbox = (input: FrameSandboxDecisionInput): string | undefined => {
  const rawSrc = typeof input.src === 'string' ? input.src.trim() : ''
  if (!rawSrc) return undefined

  const enforced = input.enforced ?? isRemoteSandboxEnforced()

  if (hasControlChars(rawSrc)) {
    return enforced ? SANDBOX_REMOTE_DENIED : undefined
  }

  let parsed: URL
  try {
    parsed = new URL(rawSrc)
  } catch {
    return enforced ? SANDBOX_REMOTE_DENIED : undefined
  }

  if (input.isLocalContentOrigin(parsed.origin)) {
    return SANDBOX_LOCAL
  }

  if (!enforced) {
    return undefined
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    rawAuthorityContainsAt(rawSrc)
  ) {
    return SANDBOX_REMOTE_DENIED
  }

  const approvedSet = new Set<string>()
  const candidates = Array.isArray(input.approvedRemoteOrigins) ? input.approvedRemoteOrigins : []
  for (const item of candidates) {
    const normalized = normalizeApprovedRemoteOrigin(item)
    if (normalized) approvedSet.add(normalized)
  }

  return approvedSet.has(parsed.origin) ? SANDBOX_REMOTE_APPROVED : SANDBOX_REMOTE_DENIED
}
