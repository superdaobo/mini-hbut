// src/platform/deep_link.ts
//
// #621：Mini-HBUT 统一 minihbut:// 深链解析与监听层
//
// 强制单一协议入口 minihbut://（禁止另建 scheme）。覆盖：
//   - 小组件现有链接：minihbut://schedule?date=...&source=widget&period=N、
//     minihbut://electricity、minihbut://exam（解析行为与迁移前一致，保证无回归）；
//   - 身份授权：minihbut://identity?request_id=ar_xxx&handoff=<short-lived-secret>；
//   - 身份确认（【检查 5】G7）：minihbut://student-auth?request_id=<32hex>&nonce=<16..128>
//     （auth /authorize 返回的 deep_link 现有输出形态，host=student-auth、path 空或 /）；
//   - OIDC 回调（P2-4）：minihbut://identity/callback?code=..&state=..（#1208）；
//   - 新认证测试应用（goal-20）：minihbut://school-login?request_id=slr_<22>&code=<22>
//     （student-auth docs/school-login-contract.md §9；与上面的 identity 授权互不影响）；
//   - 无效/恶意链接：只返回通用错误，绝不把 URL 或 secret 回显到 log/UI。
//
// 安全边界：
//   - request_id / handoff 只作为短期 opaque 值透传：不持久化、不打印、不进 URL 历史；
//   - 任何 student_id/name/scope 都不得由 URL 直接决定（由后续 Core GET request detail 获取）。

import { isCapacitorRuntime, isTauriRuntime } from './native'
import { isHarmonyRuntime } from './runtime'

export const MINI_HBUT_SCHEME = 'minihbut'

/** 深链总长度上限：超长输入直接拒绝（防解析放大与日志污染） */
export const MINI_HBUT_DEEPLINK_MAX_LENGTH = 2048

/** request_id 格式：ar_ + base64url(16B)（与 #619 数据模型冻结的 AuthRequest 格式对齐，见 identity-platform/core/docs/contract.md） */
export const IDENTITY_REQUEST_ID_PATTERN = /^ar_[A-Za-z0-9_-]{8,64}$/

/** handoff：opaque short-lived secret，最小熵（长度 >= 32，约 190 bit）与最大长度限制 */
export const IDENTITY_HANDOFF_MIN_LENGTH = 32
export const IDENTITY_HANDOFF_MAX_LENGTH = 128
export const IDENTITY_HANDOFF_PATTERN = /^[A-Za-z0-9._~-]{32,128}$/

// P2-4（#1208）OIDC 回调：minihbut://identity/callback?code=..&state=..
// code：授权码（形状校验 [A-Za-z0-9._~-]{16,512}）；state：32 hex（形状校验 [A-Za-z0-9._~-]{16,128}）。
// 与 handoff 同款纪律：只做形状校验、不区分缺哪个参数、错误不回显任何参数值。
export const IDENTITY_CALLBACK_CODE_PATTERN = /^[A-Za-z0-9._~-]{16,512}$/
export const IDENTITY_CALLBACK_STATE_PATTERN = /^[A-Za-z0-9._~-]{16,128}$/

// 【检查 5】G7：auth /authorize 返回的 confirm 深链 minihbut://student-auth?request_id=<32hex>&nonce=<16..128>。
// request_id = auth 侧 secrets.token_hex(16)（32 hex）；nonce 形状与 auth _STATE_NONCE_RE 同字符集（本侧上限 128）。
// 与 handoff 同款纪律：只做形状校验、不区分缺哪个参数、错误不回显任何参数值。
export const IDENTITY_CONFIRM_REQUEST_ID_PATTERN = /^[0-9a-fA-F]{32}$/
export const IDENTITY_CONFIRM_NONCE_PATTERN = /^[A-Za-z0-9._~-]{16,128}$/

// goal-20：「用 Mini-HBUT 登录」（新认证测试应用）。形状与服务端 login_contract 一致：
// request_id = slr_ + 22 位 base64url（16 字节随机），code = 22 位 base64url。只做形状校验、错误不回显。
export const SCHOOL_LOGIN_REQUEST_ID_PATTERN = /^slr_[A-Za-z0-9_-]{22}$/
export const SCHOOL_LOGIN_CODE_PATTERN = /^[A-Za-z0-9_-]{22}$/

/** 统一深链解析结果（单一入口的全部业务类型） */
export type MiniHbutDeepLink =
  | { kind: 'widget-schedule'; date: string; period: number; source: string }
  | { kind: 'navigate'; view: 'electricity' | 'exams'; source: string }
  | { kind: 'notification'; view: 'grades' | 'exams' | 'school_inbox' }
  | { kind: 'identity'; requestId: string; handoff: string }
  // P2-4（#1208）：OIDC 授权码+PKCE 回调；code/state 仅透传给 identity_oidc_complete，
  // 不得写入 console/存储/URL 历史（与 #621 handoff 同款短期 opaque 纪律）
  | { kind: 'identity-callback'; code: string; state: string }
  // 【检查 5】G7：auth /authorize 返回的 confirm 深链（minihbut://student-auth?request_id=..&nonce=..）；
  // requestId/nonce 仅为短期 opaque 透传，UI 接线（调 auth /authorize/confirm）在后续任务
  | { kind: 'identity-confirm'; requestId: string; nonce: string }
  // goal-20：新认证测试应用的登录请求；requestId/code 只在内存里交给 Rust 命令，不持久化、不打印
  | { kind: 'school-login'; requestId: string; code: string }

/**
 * 深链投递时机（#739）：
 * - cold-start：进程启动参数自带的 URL（getCurrent），用户此刻未必主动发起过任何操作；
 * - warm：运行中收到（onOpenUrl / single-instance 转发 / Capacitor appUrlOpen），用户刚有可感知动作。
 * 消费端（IdentityCoordinator）据此决定死信（过期/不存在）是静默丢弃还是显式报错。
 */
export type DeepLinkDelivery = 'cold-start' | 'warm'

export type MiniHbutDeepLinkErrorCode =
  | 'invalid-url'
  | 'wrong-scheme'
  | 'userinfo-rejected'
  | 'oversized'
  | 'unsupported-host'
  | 'invalid-identity'

export interface MiniHbutDeepLinkError {
  code: MiniHbutDeepLinkErrorCode
  /** 通用安全消息：禁止包含原始 URL / request_id / handoff */
  message: string
}

export type MiniHbutDeepLinkResult =
  | { ok: true; link: MiniHbutDeepLink }
  | { ok: false; error: MiniHbutDeepLinkError }

const fail = (code: MiniHbutDeepLinkErrorCode, message: string): MiniHbutDeepLinkResult => ({
  ok: false,
  error: { code, message }
})

const toWidgetSource = (url: URL): string => url.searchParams.get('source') || 'widget'

/**
 * 统一深链解析器：严格 scheme/host/参数校验，拒绝 userinfo 与超长 URL。
 * - widget 链接保持迁移前行为（date 原样透传，格式校验由消费端负责，避免回归）；
 * - identity 链接做严格 request_id / handoff 校验；
 * - 无效输入只返回通用错误对象（调用方不得把 rawUrl 写入日志/UI）。
 */
export const parseMiniHbutDeepLink = (rawUrl: string): MiniHbutDeepLinkResult => {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return fail('invalid-url', '无效的链接')
  }
  const trimmed = rawUrl.trim()
  if (trimmed.length > MINI_HBUT_DEEPLINK_MAX_LENGTH) {
    return fail('oversized', '链接过长')
  }
  // 前置协议检查：必须以 minihbut: 开头（大小写由 URL 解析归一）
  if (!trimmed.toLowerCase().startsWith(`${MINI_HBUT_SCHEME}:`)) {
    return fail('wrong-scheme', '不支持的链接')
  }
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return fail('invalid-url', '无效的链接')
  }
  if (url.protocol !== `${MINI_HBUT_SCHEME}:`) {
    return fail('wrong-scheme', '不支持的链接')
  }
  // 拒绝 userinfo（username/password），防止凭据/secret 混淆注入
  if (url.username !== '' || url.password !== '') {
    return fail('userinfo-rejected', '不支持的链接')
  }

  const host = url.hostname
  // 后台通知只允许固定的目标页。拒绝额外查询、片段、路径别名和任意跳转。
  if (host === 'notification') {
    const view = url.pathname.slice(1)
    if ((view === 'grades' || view === 'exams' || view === 'school_inbox') &&
        trimmed === `${MINI_HBUT_SCHEME}://notification/${view}`) {
      return { ok: true, link: { kind: 'notification', view } }
    }
    return fail('invalid-url', '不支持的链接')
  }
  if (host === 'schedule') {
    const date = url.searchParams.get('date') || ''
    const periodRaw = url.searchParams.get('period') || ''
    const period = /^\d+$/.test(periodRaw) ? Number(periodRaw) : 0
    return { ok: true, link: { kind: 'widget-schedule', date, period, source: toWidgetSource(url) } }
  }
  if (host === 'electricity') {
    return { ok: true, link: { kind: 'navigate', view: 'electricity', source: toWidgetSource(url) } }
  }
  if (host === 'exam') {
    // 历史兼容：小组件 exam 链接映射到 exams 视图
    return { ok: true, link: { kind: 'navigate', view: 'exams', source: toWidgetSource(url) } }
  }
  if (host === 'identity') {
    // P2-4（#1208）：path 必须恰为 /callback 才走 OIDC 回调解析；
    // 既有 #619 授权意图 minihbut://identity?request_id=..&handoff=..（path 为空）行为不变
    if (url.pathname === '/callback') {
      return parseIdentityCallbackDeepLink(url)
    }
    return parseIdentityDeepLink(url)
  }
  if (host === 'student-auth') {
    // 【检查 5】G7：auth /authorize 返回的 confirm 深链（path 空或 /）
    return parseIdentityConfirmDeepLink(url)
  }
  if (host === 'school-login') {
    return parseSchoolLoginDeepLink(url)
  }
  return fail('unsupported-host', '不支持的链接')
}

const parseIdentityDeepLink = (url: URL): MiniHbutDeepLinkResult => {
  const requestId = url.searchParams.get('request_id') || ''
  const handoff = url.searchParams.get('handoff') || ''
  if (!IDENTITY_REQUEST_ID_PATTERN.test(requestId) || !IDENTITY_HANDOFF_PATTERN.test(handoff)) {
    // 通用错误：不区分“缺哪个参数”，不回显参数值（可能含恶意内容/secret）
    return fail('invalid-identity', '授权请求无效')
  }
  return { ok: true, link: { kind: 'identity', requestId, handoff } }
}

/**
 * P2-4（#1208）：minihbut://identity/callback?code=..&state=..
 * 只做形状校验（code [A-Za-z0-9._~-]{16,512} / state [A-Za-z0-9._~-]{16,128}）；
 * 通用错误：不区分“缺哪个参数”，不回显参数值（code/state 可能含恶意内容/secret）。
 */
const parseIdentityCallbackDeepLink = (url: URL): MiniHbutDeepLinkResult => {
  const code = url.searchParams.get('code') || ''
  const state = url.searchParams.get('state') || ''
  if (!IDENTITY_CALLBACK_CODE_PATTERN.test(code) || !IDENTITY_CALLBACK_STATE_PATTERN.test(state)) {
    return fail('invalid-identity', '登录回调无效')
  }
  return { ok: true, link: { kind: 'identity-callback', code, state } }
}

/**
 * 【检查 5】G7：minihbut://student-auth?request_id=<32hex>&nonce=<16..128 [A-Za-z0-9._~-]>
 * 与 auth 服务 /authorize 返回的 deep_link 现有输出形态一致（host=student-auth、path 空或 /）。
 * 只做形状校验；通用错误：不区分“缺哪个参数”，不回显参数值（request_id/nonce 为短期 opaque 值）。
 */
const parseIdentityConfirmDeepLink = (url: URL): MiniHbutDeepLinkResult => {
  // path 必须为空或 /（与 auth deep_link 输出形态一致；其余 path 视为形状非法）
  if (url.pathname !== '' && url.pathname !== '/') {
    return fail('invalid-identity', '授权确认链接无效')
  }
  const requestId = url.searchParams.get('request_id') || ''
  const nonce = url.searchParams.get('nonce') || ''
  if (
    !IDENTITY_CONFIRM_REQUEST_ID_PATTERN.test(requestId) ||
    !IDENTITY_CONFIRM_NONCE_PATTERN.test(nonce)
  ) {
    return fail('invalid-identity', '授权确认链接无效')
  }
  return { ok: true, link: { kind: 'identity-confirm', requestId, nonce } }
}

/**
 * goal-20：minihbut://school-login?request_id=slr_<22>&code=<22>（path 空或 /）。
 * 只做形状校验；通用错误：不区分缺哪个参数，不回显参数值。
 */
const parseSchoolLoginDeepLink = (url: URL): MiniHbutDeepLinkResult => {
  if (url.pathname !== '' && url.pathname !== '/') {
    return fail('invalid-identity', '登录二维码无效')
  }
  const requestId = url.searchParams.get('request_id') || ''
  const code = url.searchParams.get('code') || ''
  if (!SCHOOL_LOGIN_REQUEST_ID_PATTERN.test(requestId) || !SCHOOL_LOGIN_CODE_PATTERN.test(code)) {
    return fail('invalid-identity', '登录二维码无效')
  }
  return { ok: true, link: { kind: 'school-login', requestId, code } }
}

export type MiniHbutDeepLinkHandler = (link: MiniHbutDeepLink, delivery: DeepLinkDelivery) => void

/**
 * 安装统一深链监听（唯一安装点）：
 * - Tauri desktop/mobile：getCurrent() 处理冷启动 URL + onOpenUrl() 处理热启动 URL；
 * - Capacitor 兼容路径：appUrlOpen 走同一 parser/dispatcher（不维护两套 identity 解析）；
 * - Web：无原生深链，返回空清理函数。
 * 任何平台能力缺失时静默降级（不抛未处理异常）。
 */
export const installMiniHbutDeepLinkListeners = async (
  handler: MiniHbutDeepLinkHandler
): Promise<() => void> => {
  const cleanups: Array<() => void> = []

  const handleUrls = (urls: string[], delivery: DeepLinkDelivery): void => {
    for (const raw of urls) {
      const result = parseMiniHbutDeepLink(raw)
      if (!result.ok) continue // 无效/恶意链接：静默忽略（通用错误不回显，也不落日志）
      try {
        handler(result.link, delivery)
      } catch {
        // 消费者异常不阻断后续 URL 处理
      }
    }
  }

  if (isTauriRuntime()) {
    try {
      const deepLink = await import('@tauri-apps/plugin-deep-link')
      try {
        const startUrls = await deepLink.getCurrent()
        if (Array.isArray(startUrls) && startUrls.length > 0) handleUrls(startUrls, 'cold-start')
      } catch {
        // 冷启动深链读取失败：按无启动 URL 处理（不阻断 onOpenUrl 安装）
      }
      try {
        const unlisten = await deepLink.onOpenUrl((urls) => handleUrls(urls, 'warm'))
        cleanups.push(unlisten)
      } catch {
        // 热启动监听不可用：Windows/Linux 由 single-instance 聚焦兜底，静默降级
      }
    } catch {
      // 插件未接入（如 web 测试环境）：静默降级
    }
  } else if (isHarmonyRuntime()) {
    try {
      const harmony = await import('./adapters/harmony')
      try {
        const pendingUrls = await harmony.consumeHarmonyPendingDeepLinks()
        if (pendingUrls.length > 0) {
          handleUrls(pendingUrls, 'cold-start')
        }
      } catch {
        // 冷启动深链读取失败不阻断热启动事件订阅
      }
      try {
        const unlisten = await harmony.listenHarmonyDeepLinks((url) => handleUrls([url], 'warm'))
        cleanups.push(unlisten)
      } catch {
        // 热启动监听不可用时静默降级
      }
    } catch {
      // 鸿蒙适配器不可用时静默降级
    }
  } else if (isCapacitorRuntime()) {
    try {
      const app = await import('@capacitor/app')
      const listener = await app.App.addListener('appUrlOpen', (event) => {
        const url = event?.url
        if (typeof url === 'string' && url) handleUrls([url], 'warm')
      })
      cleanups.push(() => {
        void listener.remove()
      })
    } catch {
      // Capacitor appUrlOpen 不可用：静默降级
    }
  }

  return () => {
    for (const cleanup of cleanups) {
      try {
        cleanup()
      } catch {
        // 忽略清理异常
      }
    }
  }
}

/**
 * 构造 Widget 点击跳转的 deep link URL（生成逻辑自 utils/widget_snapshot.ts 迁移，行为不变）。
 * 基础：minihbut://schedule?date=YYYY-MM-DD&source=widget；提供 period 时追加 &period=N。
 */
export const buildMiniHbutDeepLink = (params: { date: string; period?: number }): string => {
  let url = `minihbut://schedule?date=${params.date}&source=widget`
  if (typeof params.period === 'number' && Number.isFinite(params.period) && params.period >= 1) {
    url += `&period=${Math.floor(params.period)}`
  }
  return url
}
