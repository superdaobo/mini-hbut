import { invokeNative, isNativeHostRuntime } from '../../platform/native'
import { isTestAccountSession } from '../../utils/test_account.js'
import { readCampusProbeConfigFromStorage, shouldReportCampusSession } from '../../utils/campus_probe'
import { maybeVerifyCampusIdentity, readSchoolVerifyConfigFromStorage } from '../../utils/school_verify'
import {
  LOGIN_SESSION_TOKEN_KEY, SESSION_COOKIE_KEY, SESSION_COOKIE_TIME_KEY, SESSION_NATIVE_OWNER_KEY
} from '../state/constants'

export function nativeSessionOwner(): string | undefined {
  return localStorage.getItem(SESSION_NATIVE_OWNER_KEY)?.trim() || undefined
}

export function clearSessionReference(): void {
  for (const key of [SESSION_NATIVE_OWNER_KEY, SESSION_COOKIE_KEY, SESSION_COOKIE_TIME_KEY]) {
    try { localStorage.removeItem(key) } catch { /* Restricted storage must not block logout. */ }
  }
}

/** Keep only a routing hint in the WebView. Never use it as proof of login. */
export function createSessionCheckpoint(currentId: () => string | undefined, loggedOut: () => boolean) {
  const captureSession = () => {
    const studentId = currentId()
    const epoch = localStorage.getItem(LOGIN_SESSION_TOKEN_KEY)
    return () => !loggedOut() && !isTestAccountSession() && currentId() === studentId
      && epoch === localStorage.getItem(LOGIN_SESSION_TOKEN_KEY)
  }

  // A temporarily unavailable vault must not disable keep-alive in this process.
  // The closure only retains the account and login generation, never a cookie.
  let liveSession: (() => boolean) | undefined
  const hasSessionSource = () => {
    if (loggedOut()) return false
    if (liveSession?.()) return true
    const owner = nativeSessionOwner()
    return owner ? owner === currentId() : Boolean(localStorage.getItem(SESSION_COOKIE_KEY))
  }

  const persistSessionCookies = async (): Promise<void> => {
    try {
      const studentId = currentId()
      if (!studentId || !isNativeHostRuntime() || isTestAccountSession() || loggedOut()) return
      const stillCurrent = captureSession()
      const legacy = localStorage.getItem(SESSION_COOKIE_KEY)

      const verified = await invokeNative<boolean>('checkpoint_session', { studentId })
      if (!stillCurrent() || localStorage.getItem(SESSION_COOKIE_KEY) !== legacy) return
      if (typeof verified !== 'boolean') return
      liveSession = stillCurrent
      if (verified === true) {
        localStorage.setItem(SESSION_NATIVE_OWNER_KEY, studentId)
        localStorage.setItem(SESSION_COOKIE_TIME_KEY, Date.now().toString())
        if (legacy !== null) localStorage.removeItem(SESSION_COOKIE_KEY)
      }

      // The existing opt-in probe is the only path that still needs a header.
      // In the default configuration no login cookie crosses the native bridge.
      const sampled = shouldReportCampusSession(studentId, readCampusProbeConfigFromStorage())
      if (!sampled && !readSchoolVerifyConfigFromStorage().enabled) return
      const cookies = sampled ? await invokeNative<string>('get_cookies', { studentId }) : ''
      if (stillCurrent()) maybeVerifyCampusIdentity(studentId, cookies)
    } catch {
      // An unavailable vault must neither erase a legacy login nor create a plaintext fallback.
    }
  }

  return { captureSession, hasSessionSource, persistSessionCookies }
}
