// #1165、#1251、#1455。任何已加载的文档都应受沙箱约束。
// 独立的本机内容端口和需要 ESM、按来源握手的旧模块保留自身来源。
// 远端严格模式使用不透明来源。两种模式均禁止弹窗、下载、顶层导航和表单提交。
export const SANDBOX_LOCAL = 'allow-scripts allow-same-origin'
export const SANDBOX_REMOTE_APPROVED = 'allow-scripts'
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
  /** 宿主的真实来源。与宿主同源的兼容文件绝不能同时持有脚本和同源能力。 */
  hostOrigin?: string
  capacitorFile?: boolean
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

/** 只决定是否对已审核的远端内容启用不透明来源，不能关闭沙箱。 */
export const isRemoteSandboxEnforced = (
  env: RemoteSandboxEnvLike | undefined = import.meta.env
): boolean => env?.VITE_ENFORCE_REMOTE_MODULE_SANDBOX === '1'

export const decideFrameSandbox = (input: FrameSandboxDecisionInput): string | undefined => {
  const rawSrc = typeof input.src === 'string' ? input.src.trim() : ''
  if (!rawSrc) return undefined
  if (hasControlChars(rawSrc) || rawAuthorityContainsAt(rawSrc) || rawSrc.includes('\\')) {
    return SANDBOX_REMOTE_DENIED
  }

  let parsed: URL
  try {
    parsed = new URL(rawSrc)
  } catch {
    return SANDBOX_REMOTE_DENIED
  }
  if (parsed.username || parsed.password) return SANDBOX_REMOTE_DENIED
  if (input.capacitorFile && ['https:', 'http:', 'capacitor:'].includes(parsed.protocol) &&
    parsed.hostname === 'localhost' && !parsed.port && parsed.pathname.startsWith('/_capacitor_file_/')) {
    return SANDBOX_REMOTE_APPROVED
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return SANDBOX_REMOTE_DENIED
  if (parsed.origin === input.hostOrigin) return SANDBOX_REMOTE_DENIED
  if (input.isLocalContentOrigin(parsed.origin)) return SANDBOX_LOCAL
  if (parsed.protocol !== 'https:') return SANDBOX_REMOTE_DENIED

  const candidates = Array.isArray(input.approvedRemoteOrigins) ? input.approvedRemoteOrigins : []
  if (!candidates.some(item => normalizeApprovedRemoteOrigin(item) === parsed.origin)) {
    return SANDBOX_REMOTE_DENIED
  }
  // 旧版默认不设 sandbox。兼容模式仍需可信来源和独立 origin，严格模式沿用 #1276。
  const opaque = input.enforced ?? isRemoteSandboxEnforced()
  return opaque || !input.hostOrigin ? SANDBOX_REMOTE_APPROVED : SANDBOX_LOCAL
}
