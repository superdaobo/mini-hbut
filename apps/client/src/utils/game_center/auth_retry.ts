/**
 * src/utils/game_center/auth_retry.ts —— #1443 受保护游戏平台接口的认证等待与 401 单飞刷新重试。
 *
 * 职责与约束：
 * 1. **叶子模块**：只依赖 `identity_access_token` 与 `identity_silent_session`，绝不反向 import
 *    `api.ts` / `points.ts` / `drift.ts`，彻底避免循环依赖与模块初始化顺序隐患；
 * 2. **冷启/登录窗等待**：首次取 Identity AT 为空时，短暂等待在途的静默 Casdoor 建号
 *    （`waitForSilentIdentityBootstrap`）后再取一次，消除刚登录进游乐场瞬间的假未授权；
 * 3. **401 单飞刷新重试一次**：请求遇到 HTTP 401 时，调用 `getIdentityAccessToken(true)`
 *    触发单飞强制刷新；拿到非空新令牌后自动重试一次，仍 401 或刷新无果则直接上抛错误；
 * 4. **零泄露**：本模块绝不做任何 console / debug 输出，令牌只经调用方回调进入请求头。
 */

import { getIdentityAccessToken } from '../identity_access_token'
import { waitForSilentIdentityBootstrap } from '../identity_silent_session'

/** 首次取 AT 为空时，等待后台静默 Casdoor 建号的默认超时上限（ms） */
export const SILENT_BOOTSTRAP_WAIT_MS = 4000

const safeToken = (value: unknown): string => String(value ?? '').trim()

/** 安全读取 Identity AT；provider 抛错时降级为空串，避免把底层异常泄漏给 UI */
const readIdentityAccessTokenSafe = async (forceRefresh = false): Promise<string> => {
  try {
    return safeToken(await getIdentityAccessToken(forceRefresh))
  } catch {
    return ''
  }
}

/**
 * 解析当前可用 Identity AT：
 * - 先尝试常规读取；
 * - 为空时等待在途的静默身份引导完成（若无在途任务会立即返回），再尝试读取一次。
 */
export const resolveIdentityAccessTokenWithBootstrapWait = async (
  waitMs = SILENT_BOOTSTRAP_WAIT_MS
): Promise<string> => {
  const initial = await readIdentityAccessTokenSafe(false)
  if (initial) return initial
  try {
    await waitForSilentIdentityBootstrap(waitMs)
  } catch {
    // best-effort：等待异常不阻断降级
  }
  return readIdentityAccessTokenSafe(false)
}

/** 判定是否为服务端 HTTP 401 未授权错误 */
export const isUnauthorizedHttpError = (error: unknown): boolean =>
  Number((error as { httpStatus?: unknown } | null)?.httpStatus || 0) === 401

/**
 * 带 Identity AT 执行请求并在 401 时触发一次单飞强制刷新重试。
 * - 初始令牌为空或错误非 401：原样抛出；
 * - 收到 401：调用 `getIdentityAccessToken(true)` 刷新；若返回有效非空令牌则重试一次；
 * - 刷新失败（返回空）或重试仍失败：抛出对应错误，绝不静默降级为匿名请求。
 */
export const executeWithIdentity401Retry = async <T>(
  initialToken: string,
  execute: (accessToken: string) => Promise<T>
): Promise<T> => {
  const firstToken = safeToken(initialToken)
  try {
    return await execute(firstToken)
  } catch (error) {
    if (!firstToken || !isUnauthorizedHttpError(error)) throw error
    const refreshedToken = await readIdentityAccessTokenSafe(true)
    if (!refreshedToken) throw error
    return execute(refreshedToken)
  }
}
