// 两个入口共用同一标签页的登录意图。只保存结果和游戏路由，不保存回调参数或身份。
const key = 'mhbut_playground_login'
const messages = {
  cancelled: '已取消授权，可手动登录。',
  failed: '授权失败，请重新登录。',
  pending: '授权未完成，请手动登录。',
  timeout: '登录超时，请手动重试。',
  network: '网络连接失败，请检查网络后重试。',
  service: '暂时无法确认登录状态，请稍后重试。',
  expired: '会话已失效，请重新登录。',
  logout: '已退出登录。',
  unconfirmed: '退出请求未确认，已清除本地展示。请检查网络后重试退出。'
}

function remember(result) {
  try {
    if (result) sessionStorage.setItem(key, result)
    else {
      sessionStorage.removeItem(key)
      sessionStorage.removeItem(key + '_route')
    }
    if (history.state?.[key]) history.replaceState({ ...history.state, [key]: null }, '')
  } catch {
    // 部分 WebView 可读但禁写 sessionStorage，仍需让刷新记住用户的取消或退出。
    history.replaceState({ ...history.state, [key]: result }, '')
  }
}

function previousResult() {
  if (history.state?.[key]) return history.state[key]
  try { return sessionStorage.getItem(key) } catch { return '' }
}

function readReturn(mini) {
  const url = new URL(location.href)
  const query = url.searchParams
  const fragment = new URLSearchParams(url.hash.slice(1))
  const callback = url.pathname === '/auth/callback'
  const keys = ['auth', 'code', 'state', 'error', 'error_description', 'error_uri', 'iss']
  const returned = callback || keys.some(k => query.has(k) || fragment.has(k))
  const result = query.get('auth') ?? fragment.get('auth') ?? query.get('error') ?? fragment.get('error')
  if (returned) {
    for (const k of keys) query.delete(k)
    if (keys.some(k => fragment.has(k))) url.hash = ''
    if (callback) url.pathname = '/'
    if (mini || callback) query.set('container', 'miniapp')
  }
  try {
    const route = sessionStorage.getItem(key + '_route')
    sessionStorage.removeItem(key + '_route')
    if (!url.hash && /^#\/play\/[a-z0-9_]+$/.test(route)) url.hash = route
  } catch {}
  if (url.href !== location.href) history.replaceState(history.state, '', url.href)
  if (!returned) return ''
  if (/^(access_denied|denied|deny|cancel|cancelled|canceled|closed)$/i.test(result)) return 'cancelled'
  return result === 'timeout' ? 'timeout' : 'failed'
}

function failure(error) {
  if (['TimeoutError', 'AbortError'].includes(error?.name) ||
      ['HTTP_TIMEOUT', 'BRIDGE_TIMEOUT', 'LOGIN_POLL_TIMEOUT'].includes(error?.code)) return 'timeout'
  if (error?.code === 'NETWORK_ERROR' || error instanceof TypeError || !navigator.onLine) return 'network'
  if (/^(denied|closed|cancelled|canceled|access_denied|login_cancelled|user_cancelled)$/i.test(error?.code)) return 'cancelled'
  if (error?.code === 'SESSION_INVALID') return 'expired'
  if (error?.code === 'LOGGED_OUT') return 'logout'
  return 'service'
}

export function createLoginFlow({ mini, getSession, login, logout, pending, guest, ready }) {
  let phase = 'idle'
  let attempt, pollTimer, timeoutTimer, deadline

  // 取消、退出或离开页面后，迟到的响应既不能跳转，也不能重新填充账号数据。
  function stop(next) {
    phase = next
    clearTimeout(pollTimer)
    clearTimeout(timeoutTimer)
    attempt?.abort()
  }

  function finish(reason) {
    stop('guest')
    remember(reason)
    guest(messages[reason] || '', reason)
  }

  async function check(mode) {
    const signal = attempt.signal
    phase = 'checking'
    try {
      const state = await getSession(signal)
      if (signal.aborted) return
      if (mode === 'poll' && Date.now() >= deadline) return finish('timeout')
      if (state?.success === false) return finish('service')
      if (state?.authenticated === true) {
        stop('ready')
        remember('')
        return ready(state)
      }
      // 断网、非预期响应和未完成的回调都不能当成首次未登录。
      if (state?.authenticated !== false) return finish('service')
      if (mode === 'initial') {
        const prior = previousResult()
        if (!mini || prior) return finish(prior)
      }
      if (mode !== 'poll') {
        phase = 'starting'
        remember('pending')
        try {
          if (/^#\/play\/[a-z0-9_]+$/.test(location.hash)) sessionStorage.setItem(key + '_route', location.hash)
        } catch {}
        pending('正在唤起 Mini-HBUT', '请在授权页面确认登录')
        await login({ auto: mode === 'initial', signal })
        if (signal.aborted) return
        deadline = Date.now() + 60000
        timeoutTimer = setTimeout(() => finish('timeout'), 60000)
        pending('等待授权确认', '确认后将自动进入游乐场')
      }
      phase = 'waiting'
      pollTimer = setTimeout(wake, 1200)
    } catch (error) {
      if (!signal.aborted) finish(failure(error))
    }
  }

  // 仅等待确认时轮询。切到后台停发，恢复时多个唤醒事件共用一次查询。
  function wake() {
    if (phase !== 'waiting') return
    clearTimeout(pollTimer)
    if (Date.now() >= deadline) return finish('timeout')
    if (document.visibilityState === 'visible') void check('poll')
  }

  function start(manual = false) {
    if (manual ? phase !== 'guest' : phase !== 'idle') return
    const result = readReturn(mini)
    if (previousResult() === 'unconfirmed') {
      if (manual) return signOut()
      return finish('unconfirmed')
    }
    if (result) remember(result)
    attempt = new AbortController()
    pending('正在核验校园身份', '请稍候…')
    return check(manual ? 'manual' : 'initial')
  }

  async function signOut() {
    if (phase !== 'ready' && !(phase === 'guest' && previousResult() === 'unconfirmed')) return
    stop('leaving')
    remember('unconfirmed')
    guest('正在退出登录…', 'leaving')
    try {
      await logout()
      if (phase === 'leaving') finish('logout')
    } catch {
      if (phase === 'leaving') finish('unconfirmed')
    }
  }

  window.addEventListener('minihbut:poll-now', wake)
  window.addEventListener('hashchange', () => {
    if (!/^#(?:auth|error)=/.test(location.hash)) return
    const approved = /^#auth=(?:approved|success|ok)(?:&|$)/i.test(location.hash)
    const result = readReturn(mini)
    if (phase === 'ready' || phase === 'leaving' || previousResult() === 'unconfirmed') return
    if (approved) wake()
    else finish(result)
  })
  window.addEventListener('focus', wake)
  document.addEventListener('visibilitychange', wake)
  window.addEventListener('pagehide', () => {
    stop('idle')
    guest('')
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted) void start()
  })
  return {
    start, signOut,
    signIn: () => start(true),
    cancel: () => { if (['checking', 'starting', 'waiting'].includes(phase)) finish('cancelled') },
    expire: () => finish('expired')
  }
}
