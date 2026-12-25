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

  const timers = new Set()
  const inflight = new Map()
  let heartbeatTimer = null
  let heartbeatRunning = false
  let heartbeatFailures = 0
  let destroyed = false
  let listeningVisibility = false

  function schedule(callback, delay, repeat = false) {
    const id = (repeat ? globalThis.setInterval : globalThis.setTimeout)(() => {
      if (!repeat) timers.delete(id)
      callback()
    }, delay)
    timers.add(id)
    return id
  }

  function clearTrackedTimer(id) {
    if (id == null) return
    globalThis.clearTimeout(id)
    globalThis.clearInterval(id)
    timers.delete(id)
  }

  function clearTimers() {
    for (const id of timers) {
      globalThis.clearTimeout(id)
      globalThis.clearInterval(id)
    }
    timers.clear()
    heartbeatTimer = null
    heartbeatRunning = false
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

  async function callBridge(action) {
    const bridge = getNativeBridge()
    if (!bridge) return null
    const requestId = createRequestId()
    const request = { protocol_version: PROTOCOL_VERSION, type: REQUEST_TYPE, action, request_id: requestId }
    let timeoutId
    let settled = false
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => bridge.send(request)).then(value => {
          if (!settled) return value
          throw createError('Native bridge response arrived after timeout', 'BRIDGE_TIMEOUT')
        }),
        new Promise((_, reject) => {
          timeoutId = schedule(() => {
            settled = true
            reject(createError('Native bridge request timed out', 'BRIDGE_TIMEOUT'))
          }, bridgeTimeoutMs)
        })
      ])
      if (!validateBridgeResult(result, requestId)) {
        throw createError('Invalid native bridge response', 'BRIDGE_PROTOCOL_ERROR')
      }
      if (!result.ok) {
        throw createError(result.error || 'Native bridge request failed', result.data?.error || 'BRIDGE_REQUEST_FAILED', result.status)
      }
      return result.data ?? {}
    } finally {
      settled = true
      clearTrackedTimer(timeoutId)
    }
  }

  async function callHttp(path, method = 'GET') {
    const timeoutMs = Number(httpTimeoutMs) > 0 ? Number(httpTimeoutMs) : 8000
    const controller = typeof AbortController === 'function' ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
    try {
      const response = await fetcher(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {})
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        const error = createError('Mini-HBUT service rejected the request', data.error || 'SERVICE_UNAVAILABLE', response.status)
        if (response.status === 401 || response.status === 403) notifyInvalid(error)
        throw error
      }
      return data
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  // 相同查询合并为一个在途 Promise，请求完成后立即释放。
  function singleFlight(key, task) {
    if (inflight.has(key)) return inflight.get(key)
    const promise = Promise.resolve().then(task).finally(() => inflight.delete(key))
    inflight.set(key, promise)
    return promise
  }

  function notifyInvalid(reason) {
    if (typeof onSessionInvalid === 'function') {
      try { onSessionInvalid(reason) } catch { /* 业务回调异常不阻断心跳清理 */ }
    }
  }

  function stopHeartbeat() {
    clearTimers()
    removeListeners()
    heartbeatFailures = 0
  }

  function handleVisibilityChange() {
    if (destroyed) return
    if (isVisible() && heartbeatRunning) void heartbeat().catch(() => {})
  }

  async function getSession() {
    return singleFlight('session', async () => {
      const bridge = getNativeBridge()
      return bridge ? callBridge('session') : callHttp('/auth/session')
    })
  }

  async function heartbeat() {
    if (destroyed) throw createError('Client has been destroyed', 'CLIENT_DESTROYED')
    if (!isVisible()) return { skipped: true }
    return singleFlight('heartbeat', async () => {
      try {
        const bridge = getNativeBridge()
        const session = bridge
          ? await callBridge('heartbeat')
          : await callHttp(heartbeatPath, 'POST')
        heartbeatFailures = 0
        if (session?.authenticated === false) {
          stopHeartbeat()
          notifyInvalid(createError('Session is no longer authenticated', 'SESSION_INVALID'))
        }
        return session
      } catch (error) {
        heartbeatFailures += 1
        if (error?.status === 401 || error?.status === 403 || heartbeatFailures >= heartbeatMaxFailures) {
          stopHeartbeat()
          notifyInvalid(error)
        }
        throw error
      }
    })
  }

  function startHeartbeat() {
    if (destroyed || heartbeatRunning) return
    heartbeatRunning = true
    heartbeatTimer = schedule(() => { void heartbeat().catch(() => {}) }, heartbeatIntervalMs, true)
    if (!listeningVisibility && typeof documentObject?.addEventListener === 'function') {
      documentObject.addEventListener('visibilitychange', handleVisibilityChange)
      listeningVisibility = true
    }
  }

  function removeListeners() {
    if (listeningVisibility && typeof documentObject?.removeEventListener === 'function') {
      documentObject.removeEventListener('visibilitychange', handleVisibilityChange)
    }
    listeningVisibility = false
  }

  async function login() {
    const bridge = getNativeBridge()
    if (bridge) {
      const result = await callBridge('login')
      startHeartbeatIfEnabled()
      return result
    }
    const inContainer = (() => {
      try {
        return new URLSearchParams(windowObject?.location?.search || '').get('container') === 'miniapp' ||
          /MiniHBUT-AppCenter\/1\.0/.test(globalThis.navigator?.userAgent || '')
      } catch { return false }
    })()
    const reuseQuery = options.autoRetry === true ? '&reuse=1' : ''
    const { authorization_url } = await callHttp(inContainer ? '/auth/login?container=miniapp' + reuseQuery : '/auth/login' + (reuseQuery ? '?reuse=1' : ''), 'POST')
    if (typeof authorization_url !== 'string') throw new Error('Missing authorization endpoint')
    const url = new URL(authorization_url, windowObject?.location?.href)
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid authorization endpoint')
    navigate(url.href)
    return { authorization_url: url.href }
  }

  function startHeartbeatIfEnabled() {
    if (autoHeartbeat) startHeartbeat()
  }

  // 有界退避轮询（1s -> 2s -> 3s 封顶），后台标签页暂停请求。
  async function pollLogin({ timeoutMs = 120000 } = {}) {
    const startedAt = Date.now()
    let attempt = 0
    while (!destroyed && Date.now() - startedAt < timeoutMs) {
      if (isVisible()) {
        const session = await getSession()
        if (session?.authenticated) {
          startHeartbeatIfEnabled()
          return session
        }
      }
      const delays = Array.isArray(pollIntervalMs) ? pollIntervalMs : [1000, 2000, 3000]
      const delay = delays[Math.min(attempt, delays.length - 1)]
      attempt += 1
      await new Promise(resolve => schedule(resolve, delay))
    }
    throw createError(destroyed ? 'Client has been destroyed' : 'Login polling timed out', destroyed ? 'CLIENT_DESTROYED' : 'LOGIN_POLL_TIMEOUT')
  }

  async function logout() {
    stopHeartbeat()
    removeListeners()
    const bridge = getNativeBridge()
    return bridge ? callBridge('logout') : callHttp('/auth/logout', 'POST')
  }

  function destroy() {
    destroyed = true
    stopHeartbeat()
    removeListeners()
    inflight.clear()
  }

  if (autoHeartbeat) startHeartbeat()

  return { login, getSession, logout, heartbeat, startHeartbeat, stopHeartbeat, pollLogin, destroy }
}
