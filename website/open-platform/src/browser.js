const PROTOCOL_VERSION = 1
const REQUEST_TYPE = 'mini-hbut:container:auth'
const RESULT_TYPE = 'mini-hbut:container:auth-result'

function createRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return `req-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

function createError(message, code = 'SERVICE_UNAVAILABLE', status) {
  const error = new Error(message)
  error.code = code
  if (status !== undefined) error.status = status
  return error
}

const scopes = ['openid', 'display_profile', 'profile_bio']
const cancelled = new Set(['cancelled', 'canceled', 'denied', 'access_denied', 'user_cancelled', 'login_cancelled'])
const invalid = new Set(['expired', 'session_expired', 'session_invalid'])

function outcome(value) {
  const code = typeof value === 'string' ? value.toLowerCase() : ''
  if (cancelled.has(code)) return 'cancelled'
  if (invalid.has(code)) return 'expired'
  if (['ok', 'success', 'authenticated', 'confirmation_required', 'pending'].includes(code)) return undefined
  if (code === 'network_error') return 'network_error'
  if (code) return 'failed'
}

function errorStatus(error) {
  const status = outcome(error.code)
  if (status === 'cancelled' || status === 'network_error') return status
  if (status === 'expired' || [401, 403].includes(error.status)) return 'expired'
  if (['NETWORK_ERROR', 'HTTP_TIMEOUT', 'BRIDGE_TIMEOUT'].includes(error.code)) return 'network_error'
  return 'failed'
}

function readOutcome(data) {
  const result = outcome(data?.error || data?.auth || data?.result || data?.status)
  if (data?.cancelled === true || result === 'cancelled') throw createError('Login cancelled', 'LOGIN_CANCELLED')
  if (result === 'expired') throw createError('Session expired', 'SESSION_INVALID')
  if (result === 'network_error') throw createError('Request failed', 'NETWORK_ERROR')
  if (data?.error || data?.ok === false || result === 'failed') throw createError('Login failed', 'LOGIN_FAILED')
}

function pick(data, keys) {
  return Object.fromEntries(keys.filter(key => typeof data?.[key] === 'string').map(key => [key, data[key]]))
}

// 老会话可继续使用应用编号和有效期，但不能据此推断任何资料授权。
function publicSession(data) {
  readOutcome(data)
  if (typeof data?.authenticated !== 'boolean') throw createError('Invalid session response', 'INVALID_RESPONSE')
  if (!data.authenticated) return { authenticated: false }
  const granted = scopes.filter(scope => Array.isArray(data.granted_scopes) && data.granted_scopes.includes(scope))
  const result = {
    authenticated: true,
    ...pick(data, ['open_id', 'session_expires_at', 'idle_expires_at', 'max_expires_at'])
  }
  if (data.action === 'session' || data.action === 'login' || data.action === 'heartbeat') result.action = data.action
  if (typeof data.heartbeat_interval_ms === 'number') result.heartbeat_interval_ms = data.heartbeat_interval_ms
  if (data.verification) {
    result.verification = pick(data.verification, ['verified_at', 'approved_at'])
    if (data.verification.status === 'verified') result.verification.status = 'verified'
  }
  if (Array.isArray(data.granted_scopes)) result.granted_scopes = granted
  if (granted.includes('openid') && !result.open_id && typeof data.sub === 'string') result.open_id = data.sub
  const fields = []
  if (granted.includes('display_profile')) fields.push('nickname', 'avatar_url')
  if (granted.includes('profile_bio')) fields.push('bio')
  for (const key of ['profile', 'user']) {
    if (!data[key]) continue
    const profile = pick(data[key], fields)
    if (key === 'user' && granted.includes('openid')) {
      const id = result.open_id ?? data.user.open_id ?? data.user.sub
      if (typeof id === 'string') {
        result.open_id = id
        profile.sub = id
        profile.open_id = id
      }
    }
    if (Object.keys(profile).length) result[key] = profile
  }
  return result
}

// 仅接受站内根相对地址。拒绝解析前后可能改变路径边界的编码、反斜线和点段。
function returnPath(value, base) {
  const bad = () => createError('Invalid return path', 'INVALID_RETURN_TO')
  if (typeof value !== 'string' || !value.startsWith('/') || /[\\\x00-\x1f\x7f]/.test(value)) throw bad()
  const path = value.split(/[?#]/, 1)[0]
  if (/\/\/|%(?:2f|5c|25|0[ad])|(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) throw bad()
  const url = new URL(value, 'https://app.invalid')
  if (url.pathname !== base && !url.pathname.startsWith(base === '/' ? '/' : base + '/')) throw bad()
  for (const key of ['auth', 'code', 'state', 'error', 'error_description']) {
    if (url.searchParams.has(key)) url.searchParams.delete(key)
  }
  if (url.hash.startsWith('#auth=')) url.hash = ''
  return url.pathname + url.search + url.hash
}

function loginParameters(params, location, base) {
  const requested = params.scopes ?? []
  if (!Array.isArray(requested) || requested.some(scope => !scopes.includes(scope))) {
    throw createError('Invalid scopes', 'INVALID_SCOPES')
  }
  const current = location?.href && new URL(location.href)
  const target = params.returnTo ?? params.return_to ?? (current
    ? current.pathname + current.search + current.hash : base)
  return { scopes: [...new Set(requested)], return_to: returnPath(target, base) }
}

/** 仅用于浏览器的轻量客户端：不持有任何应用密钥或平台令牌。 */
export function createMiniHbutClient(options = {}) {
  const {
    fetcher = globalThis.fetch,
    navigate = url => globalThis.location?.assign(url),
    windowObject = globalThis.window,
    documentObject = globalThis.document,
    expectedOrigin,
    bridgeTimeoutMs = 10000,
    httpTimeoutMs = 8000,
    heartbeatPath = '/auth/heartbeat',
    heartbeatIntervalMs = 60000,
    heartbeatMaxFailures = 3,
    onSessionInvalid,
    autoHeartbeat = false,
    pollIntervalMs = [1000, 2000, 3000]
  } = options

  const appPath = returnPath(options.appPath ?? '/', '/').replace(/\/$/, '') || '/'
  if (/[?#]/.test(appPath)) throw createError('Invalid app path', 'INVALID_RETURN_TO')
  const marker = 'mini-hbut:session:' + appPath
  let lastState
  let storage
  try {
    storage = windowObject?.sessionStorage
    lastState = storage?.getItem(marker)
  } catch { storage = undefined }

  function remember(state) {
    lastState = state
    try { storage?.setItem(marker, state) } catch { storage = undefined }
  }

  const inflight = new Map()
  let lifetime = new AbortController()
  let heartbeatTimer
  let heartbeatFailures = 0
  let destroyed = false
  let listening = false
  let pendingLogin
  let callbackConsumed = false

  function listen() {
    if (listening) return
    // 从缓存恢复的旧页面也要识别同标签页内的主动退出。
    try { lastState = storage?.getItem(marker) ?? lastState } catch { storage = undefined }
    windowObject?.addEventListener?.('pagehide', leave)
    listening = true
  }

  function unlistenIfIdle() {
    if (inflight.size || heartbeatTimer != null || pendingLogin || !listening) return
    windowObject?.removeEventListener?.('pagehide', leave)
    listening = false
  }

  function leave() {
    stopHeartbeat()
    windowObject?.removeEventListener?.('pagehide', leave)
    listening = false
    pendingLogin = undefined
    inflight.clear()
    lifetime.abort(createError('Operation stopped', destroyed ? 'CLIENT_DESTROYED' : 'CLIENT_STOPPED'))
    lifetime = new AbortController()
  }

  // 退出、离页或销毁后，即使底层桥或自定义 fetch 忽略取消，也要结束等待并丢弃迟到结果。
  function singleFlight(key, task) {
    if (destroyed) return Promise.reject(createError('Client has been destroyed', 'CLIENT_DESTROYED'))
    if (inflight.has(key)) return inflight.get(key)
    listen()
    const { signal } = lifetime
    const promise = Promise.resolve().then(() => {
      signal.throwIfAborted()
      return task(signal)
    }).finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key)
      unlistenIfIdle()
    })
    inflight.set(key, promise)
    return promise
  }

  async function waitFor(signal, ms, code, task) {
    let timeout
    const controller = new AbortController()
    const abort = () => controller.abort(signal.reason)
    signal.throwIfAborted()
    signal.addEventListener('abort', abort, { once: true })
    try {
      const timer = new Promise((resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
        timeout = setTimeout(() => {
          if (task) controller.abort(createError('Request timed out', code))
          else resolve()
        }, ms)
      })
      return await (task ? Promise.race([timer, task(controller.signal)]) : timer)
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
  }

  function isVisible() {
    return !documentObject || documentObject.visibilityState === 'visible'
  }

  // 原生桥仅在精确同源页面且注入接口符合约定时启用，避免把页面跳转到外部伪造桥。
  function getNativeBridge() {
    const bridge = windowObject?.miniHbutNative ?? options.nativeBridge
    if (!bridge || typeof bridge.send !== 'function') return null
    const pageOrigin = windowObject?.location?.origin ?? globalThis.location?.origin
    if (expectedOrigin && pageOrigin !== expectedOrigin) {
      throw createError('Native bridge origin mismatch', 'BRIDGE_ORIGIN_MISMATCH')
    }
    if (!pageOrigin || !/^https?:\/\//.test(pageOrigin)) {
      throw createError('Native bridge requires an HTTP(S) page origin', 'BRIDGE_ORIGIN_MISMATCH')
    }
    return bridge
  }

  function validateBridgeResult(message, requestId) {
    return Boolean(message && typeof message === 'object' &&
      message.protocol_version === PROTOCOL_VERSION && message.type === RESULT_TYPE &&
      message.request_id === requestId)
  }

  async function request(signal, action, path, body) {
    const bridge = getNativeBridge()
    if (bridge) {
      const requestId = createRequestId()
      const request = { protocol_version: PROTOCOL_VERSION, type: REQUEST_TYPE, action, request_id: requestId, ...body }
      const result = await waitFor(signal, bridgeTimeoutMs, 'BRIDGE_TIMEOUT', () => bridge.send(request))
      signal.throwIfAborted()
      if (!validateBridgeResult(result, requestId)) {
        throw createError('Invalid native bridge response', 'BRIDGE_PROTOCOL_ERROR')
      }
      if (!result.ok) {
        throw createError('Native bridge request failed', result.data?.error || result.error || 'BRIDGE_REQUEST_FAILED', result.status)
      }
      return result.data ?? {}
    }
    const data = await waitFor(signal, httpTimeoutMs, 'HTTP_TIMEOUT', async requestSignal => {
      let response
      try {
        response = await fetcher(path, {
          method: action === 'session' ? 'GET' : 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
          ...(body && { body: JSON.stringify(body) }),
          signal: requestSignal
        })
      } catch {
        throw createError('Request failed', 'NETWORK_ERROR')
      }
      const json = await response.json().catch(() => null)
      if (!response.ok) throw createError('Request rejected', json?.error || 'SERVICE_UNAVAILABLE', response.status)
      if (!json || typeof json !== 'object') throw createError('Invalid response', 'INVALID_RESPONSE')
      return json
    })
    signal.throwIfAborted()
    return data
  }

  function notifyInvalid(error) {
    stopHeartbeat()
    if (errorStatus(error) === 'expired') remember('expired')
    try { onSessionInvalid?.(error) } catch { /* 业务回调异常不阻断清理 */ }
  }

  function acceptSession(data) {
    const session = publicSession(data)
    if (session.authenticated) {
      if (Date.parse(session.session_expires_at) <= Date.now()) {
        throw createError('Session expired', 'SESSION_INVALID')
      }
      pendingLogin = undefined
      remember('authenticated')
      if (autoHeartbeat) startHeartbeat()
    } else if (lastState === 'authenticated') {
      notifyInvalid(createError('Session expired', 'SESSION_INVALID'))
    }
    return session
  }

  function getSession() {
    return singleFlight('session', async signal => {
      if (lastState === 'logged_out') return { authenticated: false }
      try {
        const data = await request(signal, 'session', '/auth/session')
        signal.throwIfAborted()
        return acceptSession(data)
      } catch (error) {
        if (!signal.aborted && errorStatus(error) === 'expired') notifyInvalid(error)
        throw error
      }
    })
  }

  function heartbeat() {
    return singleFlight('heartbeat', async signal => {
      if (!isVisible() || lastState === 'logged_out') return { skipped: true }
      try {
        const data = await request(signal, 'heartbeat', heartbeatPath)
        signal.throwIfAborted()
        heartbeatFailures = 0
        readOutcome(data)
        if (data.authenticated === false) notifyInvalid(createError('Session expired', 'SESSION_INVALID'))
        if (typeof data.authenticated === 'boolean') return publicSession(data)
        return { ok: data.ok === true, ...pick(data, ['session_expires_at', 'idle_expires_at', 'max_expires_at']) }
      } catch (error) {
        if (!signal.aborted && (errorStatus(error) === 'expired' || ++heartbeatFailures >= heartbeatMaxFailures)) {
          notifyInvalid(error)
        }
        throw error
      }
    })
  }

  function beat() {
    void heartbeat().catch(() => {})
  }

  function startHeartbeat() {
    if (destroyed || heartbeatTimer != null || lastState === 'logged_out') return
    listen()
    heartbeatTimer = setInterval(beat, heartbeatIntervalMs)
    documentObject?.addEventListener?.('visibilitychange', beat)
  }

  function stopHeartbeat() {
    clearInterval(heartbeatTimer)
    heartbeatTimer = undefined
    heartbeatFailures = 0
    documentObject?.removeEventListener?.('visibilitychange', beat)
    unlistenIfIdle()
  }

  function login(params = {}) {
    return singleFlight('login', async signal => {
      const body = loginParameters(params, windowObject?.location, appPath)
      const auto = params.autoRetry ?? options.autoRetry ?? false
      if (auto && lastState === 'logged_out') throw createError('Logged out', 'LOGGED_OUT')
      if (inflight.has('logout')) throw createError('Logout in progress', 'LOGGED_OUT')
      const native = getNativeBridge()
      const container = new URLSearchParams(windowObject?.location?.search).get('container') === 'miniapp' ||
        /MiniHBUT-AppCenter\//.test(windowObject?.navigator?.userAgent ?? globalThis.navigator?.userAgent ?? '')
      const query = new URLSearchParams()
      if (container) query.set('container', 'miniapp')
      if (auto) query.set('reuse', '1')
      let data
      try {
        data = await request(signal, 'login', '/auth/login' + (query.size ? '?' + query : ''), body)
        signal.throwIfAborted()
        readOutcome(data)
      } catch (error) {
        if (!signal.aborted) pendingLogin = { status: errorStatus(error), error }
        throw error
      }
      callbackConsumed = true
      if (native) {
        if (data.authenticated === true) return acceptSession(data)
        if (lastState !== 'authenticated') remember('pending')
        pendingLogin = { status: 'confirmation_required' }
        return data.authenticated === false ? { authenticated: false } : { pending: true }
      }
      if (typeof data.authorization_url !== 'string' || !data.authorization_url.trim()) {
        throw createError('Missing authorization endpoint', 'INVALID_RESPONSE')
      }
      const url = new URL(data.authorization_url, windowObject?.location?.href)
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
        throw createError('Invalid authorization endpoint', 'INVALID_RESPONSE')
      }
      if (lastState !== 'authenticated') remember('pending')
      navigate(url.href)
      if (!signal.aborted) pendingLogin = { status: 'redirecting', authorization_url: url.href }
      return { authorization_url: url.href }
    })
  }

  // 初始化只恢复有效会话。显式选择自动登录时，拒绝、失效和退出均不会再次跳转。
  function init(params = {}) {
    return singleFlight('init', async signal => {
      if (lastState === 'logged_out') return { status: 'logged_out' }
      const location = windowObject?.location
      const auth = new URLSearchParams(location?.search).get('auth') ||
        new URLSearchParams(location?.hash?.slice(1)).get('auth')
      const callback = !callbackConsumed && outcome(auth)
      if (callback) return { status: callback }
      try {
        const session = await getSession()
        signal.throwIfAborted()
        if (session.authenticated) return { status: 'authenticated', session }
        if (lastState === 'expired') return { status: 'expired' }
        if (pendingLogin) return { ...pendingLogin }
        if (!params.autoLogin) return { status: 'confirmation_required' }
        const result = await login({ ...params, autoRetry: true })
        signal.throwIfAborted()
        if (result.authenticated) return { status: 'authenticated', session: result }
        if (result.authorization_url) return { status: 'redirecting', ...result }
        return { status: 'confirmation_required' }
      } catch (error) {
        signal.throwIfAborted()
        return { status: errorStatus(error), error }
      }
    })
  }

  function pollLogin({ timeoutMs = 120000 } = {}) {
    return singleFlight('poll', async signal => {
      return waitFor(signal, timeoutMs, 'LOGIN_POLL_TIMEOUT', async pollSignal => {
        let attempt = 0
        while (true) {
          if (lastState === 'logged_out') throw createError('Logged out', 'LOGGED_OUT')
          if (isVisible()) {
            const session = await getSession()
            pollSignal.throwIfAborted()
            if (session.authenticated) return session
            if (lastState === 'expired') throw createError('Session expired', 'SESSION_INVALID')
          }
          const delay = pollIntervalMs[Math.min(attempt++, pollIntervalMs.length - 1)] ?? 3000
          await waitFor(pollSignal, delay)
        }
      })
    })
  }

  function logout() {
    if (inflight.has('logout')) return inflight.get('logout')
    if (!destroyed) {
      leave()
      remember('logged_out')
    }
    return singleFlight('logout', async signal => {
      const result = await request(signal, 'logout', '/auth/logout')
      readOutcome(result)
      if (result.authenticated === true) throw createError('Logout failed', 'LOGOUT_FAILED')
      return { authenticated: false }
    })
  }

  function destroy() {
    destroyed = true
    leave()
  }

  if (autoHeartbeat) startHeartbeat()

  return { init, login, getSession, logout, heartbeat, startHeartbeat, stopHeartbeat, pollLogin, destroy }
}
