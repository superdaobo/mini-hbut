import {
  ONLINE_APP_ID,
  DEFAULT_HF_RELAY_BASE_URL,
  TRYSTERO_NOSTR_URL,
  TRYSTERO_TORRENT_URL,
  ONLINE_STRATEGIES,
  RELAY_REQUEST_RETRY_ATTEMPTS,
  RELAY_REQUEST_RETRY_DELAY_MS,
  RELAY_BINDING_REQUIRED_CODE,
  SEAT_PEER_OWNERSHIP_REQUIRED_CODE,
  RELAY_BINDING_SUSPENDED_CODE,
  RELAY_BINDING_RETRY_DELAY_MS,
  RELAY_BINDING_MAX_REFRESH_ATTEMPTS,
  RELAY_BINDING_REFRESH_BASE_DELAY_MS,
  RELAY_BINDING_REFRESH_MAX_DELAY_MS,
  RELAY_POLL_FAILURE_REPORT_THRESHOLD,
  describeRelayError,
  normalizeRoomCode,
  normalizePeerId,
  normalizeOnlineStrategy,
  getStrategyRelayUrls
} from './online-core.js'

export const loadTrysteroNostr = () => import(/* @vite-ignore */ TRYSTERO_NOSTR_URL)
export const loadTrysteroTorrent = () => import(/* @vite-ignore */ TRYSTERO_TORRENT_URL)

export const loadTrysteroStrategy = (strategy) =>
  normalizeOnlineStrategy(strategy) === ONLINE_STRATEGIES.torrent
    ? loadTrysteroTorrent()
    : loadTrysteroNostr()

const resolveRelayBaseUrl = (baseUrl = DEFAULT_HF_RELAY_BASE_URL) => {
  const url = String(baseUrl || DEFAULT_HF_RELAY_BASE_URL).trim().replace(/\/+$/, '')
  if (!url) throw new Error('HF 中转地址不能为空')
  return url
}

const createRelayPeerId = () => {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? Array.from(crypto.getRandomValues(new Uint8Array(8)))
          .map((value) => value.toString(16).padStart(2, '0'))
          .join('')
      : Math.random().toString(36).slice(2, 14)
  return `web-${Date.now().toString(36)}-${random}`.slice(0, 80)
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * #964：relay 请求 ID 头 —— 服务端 `request_id_of` 优先复用该头的值，
 * 响应头 / `error.request_id` / 客户端错误对象可对齐（仅链路关联，不含身份/凭据）。
 */
const RELAY_REQUEST_ID_HEADER = 'X-Request-Id'

/** 从调用方 headers 里读取已提供的请求 ID（大小写不敏感；无则空串） */
const readProvidedRequestId = (headers) => {
  if (!headers || typeof headers !== 'object') return ''
  for (const key of Object.keys(headers)) {
    if (String(key).toLowerCase() === 'x-request-id') return String(headers[key] ?? '').trim()
  }
  return ''
}

/**
 * 生成 relay 请求 ID：`req_` + 32 位小写 hex（与服务端 `req_<hex>` 形状兼容，
 * 限长 ≤64、字符集安全）。crypto 不可用时回落随机字节（仍保持 hex 字符集）。
 */
const createRelayRequestId = () => {
  const bytes =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? crypto.getRandomValues(new Uint8Array(16))
      : Uint8Array.from({ length: 16 }, () => Math.floor(Math.random() * 256))
  let hex = ''
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return `req_${hex}`
}

const fetchRelayJson = async (fetchImpl, url, options = {}) => {
  // #964：请求 ID —— 调用方已提供则复用同值，否则本次请求生成新值
  const providedRequestId = readProvidedRequestId(options.headers)
  const clientRequestId = providedRequestId || createRelayRequestId()
  let response = null
  try {
    response = await fetchImpl(url, {
      ...options,
      headers: {
        'content-type': 'application/json',
        [RELAY_REQUEST_ID_HEADER]: clientRequestId,
        // 调用方显式传入的同名头（任意大小写）优先，保留原值
        ...(options.headers || {})
      }
    })
  } catch (error) {
    const relayError = new Error(error?.message || 'HF 中转网络请求失败')
    relayError.status = 0
    relayError.requestId = clientRequestId
    relayError.cause = error
    throw relayError
  }
  let body = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (!response.ok || body?.success === false) {
    const code = String(body?.error_code || '').trim()
    const serverText = typeof body?.error === 'string' ? body.error.trim() : ''
    // F3：服务端只回 error_code 时给出可读中文，而不是裸露 "HF 中转请求失败 403"。
    const message =
      serverText || (code ? describeRelayError({ code, status: Number(response.status || 0) }) : '') ||
      `HF 中转请求失败 ${response.status || ''}`.trim()
    const relayError = new Error(message)
    relayError.status = Number(response.status || 0)
    relayError.code = code
    relayError.body = body
    // #964：错误对象携带请求 ID（服务端响应值优先 —— 复用模式下与发送值相同，回退客户端值）
    relayError.requestId = String(body?.request_id || '').trim() || clientRequestId
    throw relayError
  }
  return body || {}
}

const isRetryableRelayError = (error) => {
  const status = Number(error?.status || 0)
  return !status || status === 408 || status === 425 || status === 429 || status >= 500
}

const isMissingRelayPeerError = (error) => {
  const status = Number(error?.status || 0)
  return status === 404 && String(error?.message || '').includes('不存在')
}

const fetchRelayJsonWithRetry = async (
  fetchImpl,
  url,
  options = {},
  { attempts = RELAY_REQUEST_RETRY_ATTEMPTS, delayMs = RELAY_REQUEST_RETRY_DELAY_MS } = {}
) => {
  let lastError = null
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetchRelayJson(fetchImpl, url, options)
    } catch (error) {
      lastError = error
      if (attempt >= attempts || !isRetryableRelayError(error)) throw error
      await wait(delayMs * attempt)
    }
  }
  throw lastError
}

export const createHfRelayGomokuRoom = async ({
  roomCode = '',
  peerId = '',
  baseUrl = DEFAULT_HF_RELAY_BASE_URL,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  pollIntervalMs = 1200,
  relayBinding = '',
  peerSecret = '',
  onBindingRequired = () => {},
  onPeerSecret = () => {},
  onError = () => {},
  onEvent = () => {}
} = {}) => {
  const normalizedRoom = normalizeRoomCode(roomCode)
  if (!normalizedRoom) throw new Error('房间号不能为空')
  if (typeof fetchImpl !== 'function') throw new Error('当前环境不支持 fetch')

  const relayBase = resolveRelayBaseUrl(baseUrl)
  let closed = false
  let polling = false
  let cursor = 0
  let knownPeers = new Set()
  let pollTimer = 0
  // #908：relay 下发服务端比赛标识（additive 字段；服务端开关关闭时为空）。
  let matchId = ''
  // W1：relay 绑定凭证（席位绑定下发；宿主可在重绑后热更新）。
  let bindingToken = String(relayBinding || '').trim()
  /**
   * 冻结字段：join 响应下发的 `peer_secret`（服务端按 `(room_code, peer_id)` 记录校验）。
   * 房间层自己持有副本（不依赖可信层）：本方 join 时带回，服务端匹配当前值才会重签换新。
   * 服务端记录存活期间旧值一直有效，因此**空值不得清空**（见 emitPeerSecret）。
   */
  let heldPeerSecret = String(peerSecret || '').trim()

  const selfPeerId = normalizePeerId(peerId) || createRelayPeerId()
  const setRelayBinding = (value) => {
    bindingToken = String(value || '').trim()
  }
  const withBinding = (payload) =>
    bindingToken ? { ...payload, relay_binding: bindingToken } : payload
  /** 冻结字段：仅持有非空 peer_secret 时随 join 带回（首连不带，保持旧服务端请求形状）。 */
  const withPeerSecret = (payload) =>
    heldPeerSecret ? { ...payload, peer_secret: heldPeerSecret } : payload
  /**
   * 冻结字段：宿主机把已持有的 peer_secret 同步给房间层（可信层就绪晚于 join 的场景）。
   * 空值保留旧值——记录存活期间旧值仍有效，清空只会让下一次绑定被 403。
   */
  const setPeerSecret = (value) => {
    const next = String(value || '').trim()
    if (!next) return
    heldPeerSecret = next
  }
  const isBindingRequiredError = (error) => {
    if (Number(error?.status || 0) !== 403) return false
    const code = String(error?.body?.error_code || error?.code || '')
    return code === RELAY_BINDING_REQUIRED_CODE || code === SEAT_PEER_OWNERSHIP_REQUIRED_CODE
  }
  const notifyRelayError = (payload) => {
    try {
      onError(payload)
    } catch {
      // 宿主回调异常不得影响下棋（与 onEvent 同一铁律）。
    }
  }
  // F5：宿主重绑的有界状态机——指数退避 + 上限；超限停机并给出可判别文案，绝不无限 hammer。
  let bindingRefreshFailures = 0
  let bindingRefreshBlockedUntil = 0
  let bindingRefreshSuspended = false
  let bindingRefreshInFlight = null
  let lastBindingFailureCode = ''
  const summarizeBindingFailure = () => {
    if (lastBindingFailureCode === SEAT_PEER_OWNERSHIP_REQUIRED_CODE) {
      return '席位身份凭证已失效，请重新进入房间'
    }
    if (lastBindingFailureCode === RELAY_BINDING_REQUIRED_CODE) return '身份校验失效，请重新进入房间'
    return '身份校验失败，请重新进入房间'
  }
  const runBindingRefresh = async () => {
    if (bindingRefreshSuspended) return false
    const now = Date.now()
    if (now < bindingRefreshBlockedUntil) return false
    const before = bindingToken
    let result = null
    let callbackFailed = false
    try {
      result = onBindingRequired()
    } catch (error) {
      callbackFailed = true
      lastBindingFailureCode = String(error?.code || 'RELAY_BINDING_REFRESH_FAILED')
    }
    if (result && typeof result.then === 'function') {
      // F2：宿主把席位绑定（含服务端 1200ms 起的退避）的 Promise 交回来，等它完成再判凭证。
      try {
        const settled = await result
        if (settled && typeof settled === 'object' && settled.code) {
          lastBindingFailureCode = String(settled.code)
        }
      } catch (error) {
        callbackFailed = true
        lastBindingFailureCode = String(error?.code || 'RELAY_BINDING_REFRESH_FAILED')
      }
    } else if (!callbackFailed && (!bindingToken || bindingToken === before)) {
      // 旧宿主不返回 Promise 也没抛错：给一个兜底窗口，窗口后再看凭证是否已被 setRelayBinding 更新。
      await wait(RELAY_BINDING_RETRY_DELAY_MS)
    }
    const refreshed = Boolean(bindingToken) && bindingToken !== before
    if (refreshed) {
      bindingRefreshFailures = 0
      bindingRefreshBlockedUntil = 0
      return true
    }
    bindingRefreshFailures += 1
    if (bindingRefreshFailures >= RELAY_BINDING_MAX_REFRESH_ATTEMPTS) {
      bindingRefreshSuspended = true
      notifyRelayError({
        type: 'binding_failed',
        code: RELAY_BINDING_SUSPENDED_CODE,
        causeCode: lastBindingFailureCode,
        failures: bindingRefreshFailures,
        message: `${summarizeBindingFailure()}（已停止自动重绑）`
      })
      return false
    }
    bindingRefreshBlockedUntil =
      Date.now() +
      Math.min(
        RELAY_BINDING_REFRESH_BASE_DELAY_MS * 2 ** (bindingRefreshFailures - 1),
        RELAY_BINDING_REFRESH_MAX_DELAY_MS
      )
    return false
  }
  /** F5/F2：请求宿主重绑；防重入 + 有界退避；返回"是否拿到了新凭证"。 */
  const requestBindingRefresh = async () => {
    if (bindingRefreshInFlight) {
      try {
        return await bindingRefreshInFlight
      } catch {
        return false
      }
    }
    bindingRefreshInFlight = runBindingRefresh()
    try {
      return await bindingRefreshInFlight
    } finally {
      bindingRefreshInFlight = null
    }
  }
  /** 绑定凭证缺失/过期导致 403 → 通知宿主重绑；只有拿到新凭证才重试一次，其它错误原样抛。 */
  const withBindingRetry = async (action) => {
    try {
      return await action()
    } catch (error) {
      if (!isBindingRequiredError(error)) throw error
      const failedToken = bindingToken
      await requestBindingRefresh()
      // F3：凭证未更新时不得重发同一个刚被拒绝的凭证（否则只是重复 403 把自己锁死）。
      if (!bindingToken || bindingToken === failedToken) throw error
      return await action()
    }
  }
  const emitMatchId = (value) => {
    const next = normalizePeerId(value)
    if (!next || next === matchId) return
    matchId = next
    onEvent({ type: 'match', matchId: next, roomCode: normalizedRoom, peerId: selfPeerId })
  }
  /**
   * 冻结字段：join 响应的 `peer_secret`（不透明字符串）。
   * 服务端只在"首次 join"或"出示了匹配的当前值"时重签；响应缺失/为空只表示本次 join
   * 未出示当前值，**记录存活期间旧值仍然有效** → 保留旧值，绝不当作清空。
   * **只交给宿内存持有**：本函数不做落盘 / 广播 / 日志。
   */
  const emitPeerSecret = (value) => {
    const secret = typeof value === 'string' ? value.trim() : ''
    if (!secret) return
    heldPeerSecret = secret
    try {
      onPeerSecret(secret)
    } catch {
      // 宿主回调异常不得影响下棋。
    }
  }
  // F3：poll 连续失败计数——达到阈值才上报一次，恢复后复位（避免抖动刷屏，也避免静默停摆）。
  let pollFailures = 0
  let pollErrorReported = false
  const reportRelayPollFailure = (error) => {
    pollFailures += 1
    if (pollFailures < RELAY_POLL_FAILURE_REPORT_THRESHOLD || pollErrorReported) return
    pollErrorReported = true
    notifyRelayError({
      type: 'poll_failed',
      code: String(error?.code || 'RELAY_POLL_FAILED'),
      failures: pollFailures,
      // #964：透出请求 ID（服务端响应值优先），便于把「联机中断」与服务端日志对齐
      request_id: String(error?.requestId || ''),
      message: `联机中断：${describeRelayError(error)}（已连续失败 ${pollFailures} 次）`
    })
  }
  const reportRelayPollSuccess = () => {
    const wasFailing = pollFailures > 0 || pollErrorReported
    pollFailures = 0
    if (!wasFailing) return
    pollErrorReported = false
    notifyRelayError({ type: 'poll_recovered', code: '', failures: 0, message: '' })
  }
  const emitPeerList = (peers = []) => {
    for (const peer of peers) {
      const normalizedPeer = normalizePeerId(peer)
      if (!normalizedPeer || normalizedPeer === selfPeerId || knownPeers.has(normalizedPeer)) continue
      knownPeers.add(normalizedPeer)
      onEvent({ type: 'peer_join', peerId: normalizedPeer })
    }
  }
  const emitRelayEvent = (event = {}) => {
    const peer = normalizePeerId(event.peer_id || event.peerId)
    if (!peer || peer === selfPeerId) return
    if (event.type === 'peer_join') {
      if (!knownPeers.has(peer)) {
        knownPeers.add(peer)
        onEvent({ type: 'peer_join', peerId: peer })
      }
      return
    }
    if (event.type === 'peer_leave') {
      knownPeers.delete(peer)
      onEvent({ type: 'peer_leave', peerId: peer })
      return
    }
    if (event.type === 'message') {
      onEvent({ type: 'message', message: event.message || {}, peerId: peer })
    }
  }

  const joinRelayRoom = async ({ preserveCursor = false } = {}) => {
    const previousCursor = cursor
    const joinBody = await withBindingRetry(() =>
      fetchRelayJsonWithRetry(fetchImpl, `${relayBase}/join`, {
        method: 'POST',
        body: JSON.stringify(
          // 冻结字段：持有 peer_secret 时随 join 带回（服务端匹配当前值才重签；首连不带）。
          withPeerSecret(withBinding({ room_code: normalizedRoom, peer_id: selfPeerId }))
        )
      })
    )
    const joinedCursor = Number(joinBody.cursor || 0) || 0
    cursor =
      preserveCursor && joinedCursor >= previousCursor ? previousCursor : joinedCursor
    // 冻结字段：先刷新 peer_secret，再下发 match 事件——保证随后的席位绑定用上本次 join 的新值。
    emitPeerSecret(joinBody.peer_secret)
    emitPeerList(joinBody.peers || [])
    emitMatchId(joinBody.match_id)
    return joinBody
  }

  await joinRelayRoom()

  const fetchPollBody = async () => {
    const params = new URLSearchParams({
      room_code: normalizedRoom,
      peer_id: selfPeerId,
      cursor: String(cursor)
    })
    if (bindingToken) params.set('relay_binding', bindingToken)
    return fetchRelayJsonWithRetry(fetchImpl, `${relayBase}/poll?${params.toString()}`)
  }

  const applyPollBody = (body = {}) => {
    cursor = Number(body.cursor || cursor) || cursor
    emitPeerList(body.peers || [])
    emitMatchId(body.match_id)
    for (const event of body.events || []) {
      emitRelayEvent(event)
    }
  }

  const pollOnce = async () => {
    if (closed || polling) return
    polling = true
    try {
      try {
        applyPollBody(await withBindingRetry(fetchPollBody))
      } catch (error) {
        if (!isMissingRelayPeerError(error)) throw error
        await joinRelayRoom({ preserveCursor: true })
        applyPollBody(await withBindingRetry(fetchPollBody))
      }
      reportRelayPollSuccess()
    } catch (error) {
      // F3：轮询错误不再被静默吞掉——连续失败达到阈值后上报宿主持久展示。
      reportRelayPollFailure(error)
      throw error
    } finally {
      polling = false
    }
  }

  if (pollIntervalMs > 0) {
    pollTimer = setInterval(() => {
      void pollOnce().catch(() => {
        // 失败已由 reportRelayPollFailure 上报；这里只避免 unhandled rejection。
      })
    }, pollIntervalMs)
  }

  return {
    roomCode: normalizedRoom,
    selfPeerId,
    strategy: ONLINE_STRATEGIES.hfRelay,
    pollOnce,
    /** 服务端比赛标识（#908；未开启比赛记录或尚未 join 时返回空串）。 */
    getMatchId: () => matchId,
    /** W1：热更新 relay 绑定凭证（席位绑定 / 重绑后由宿主回填）。 */
    setRelayBinding,
    /**
     * 冻结字段：宿主把已持有的 peer_secret 同步给房间层（空值保留旧值）。
     * 用于"可信层就绪晚于房间 join"的方向——房间层不依赖可信层也能在 re-join 时带回。
     */
    setPeerSecret,
    /** 冻结字段：当前持有的 peer_secret（空串 = 尚未持有）。 */
    getPeerSecret: () => heldPeerSecret,
    /**
     * F5：宿主在席位身份凭证失效（SEAT_PEER_OWNERSHIP_REQUIRED）时主动重新 join 一次，
     * 以刷新服务端重签的 peer_secret（join 会带回当前持有的值，服务端匹配才重签）；
     * 失败原样抛出，由调用方的有界策略接管。
     */
    async rejoin() {
      if (closed) return null
      return await joinRelayRoom({ preserveCursor: true })
    },
    async send(message, targetPeerId = '') {
      const sendOnce = () => fetchRelayJsonWithRetry(fetchImpl, `${relayBase}/send`, {
        method: 'POST',
        body: JSON.stringify(
          withBinding({
            room_code: normalizedRoom,
            peer_id: selfPeerId,
            target_peer_id: normalizePeerId(targetPeerId),
            message
          })
        )
      })
      try {
        emitMatchId((await withBindingRetry(sendOnce))?.match_id)
      } catch (error) {
        if (!isMissingRelayPeerError(error)) throw error
        await joinRelayRoom({ preserveCursor: true })
        emitMatchId((await withBindingRetry(sendOnce))?.match_id)
      }
    },
    async close() {
      if (closed) return
      closed = true
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = 0
      try {
        await fetchRelayJson(fetchImpl, `${relayBase}/leave`, {
          method: 'POST',
          body: JSON.stringify(
            withBinding({ room_code: normalizedRoom, peer_id: selfPeerId })
          )
        })
      } catch {
        // 页面关闭或切换模式时忽略离线失败。
      }
    }
  }
}

const resolveTrysteroAction = (action) => {
  // 兼容 Trystero 旧版数组 API 和新版对象 API，避免大厅连接在运行时失败。
  if (Array.isArray(action)) {
    const [send, receive] = action
    if (typeof send !== 'function' || typeof receive !== 'function') {
      return { send: null, receive: null }
    }
    return {
      send(message, targetPeerId) {
        return send(message, targetPeerId)
      },
      receive
    }
  }
  if (action && typeof action === 'object') {
    if (typeof action.send !== 'function') {
      return { send: null, receive: null }
    }
    return {
      send(message, targetPeerId) {
        return action.send(message, targetPeerId ? { target: targetPeerId } : undefined)
      },
      receive(handler) {
        const wrappedHandler = (message, peer) => {
          handler(message, peer?.peerId || peer)
        }
        if (typeof action.onMessage === 'function') {
          action.onMessage(wrappedHandler)
          return
        }
        try {
          action.onMessage = wrappedHandler
        } catch {
          throw new Error('Trystero 消息通道不可用')
        }
      }
    }
  }
  return { send: null, receive: null }
}

const resolvePeerEventId = (peer) => normalizePeerId(peer?.peerId || peer)

const registerTrysteroPeerEvent = (room, eventName, handler) => {
  const wrappedHandler = (peer) => handler(resolvePeerEventId(peer))
  if (typeof room?.[eventName] === 'function') {
    room[eventName](wrappedHandler)
    return
  }
  const descriptor = Object.getOwnPropertyDescriptor(room || {}, eventName)
  if (descriptor?.set || eventName in (room || {})) {
    room[eventName] = wrappedHandler
    return
  }
  throw new Error('Trystero 房间事件不可用')
}

export const createTrysteroGomokuRoom = async ({
  roomCode = '',
  strategy = ONLINE_STRATEGIES.nostr,
  importTrystero,
  onEvent = () => {}
} = {}) => {
  const normalizedRoom = normalizeRoomCode(roomCode)
  if (!normalizedRoom) throw new Error('房间号不能为空')
  const onlineStrategy = normalizeOnlineStrategy(strategy)

  const trystero = await (importTrystero
    ? importTrystero(onlineStrategy)
    : loadTrysteroStrategy(onlineStrategy))
  const room = trystero.joinRoom(
    {
      appId: ONLINE_APP_ID,
      relayConfig: {
        urls: getStrategyRelayUrls(onlineStrategy)
      }
    },
    normalizedRoom
  )
  const action = resolveTrysteroAction(room.makeAction('gomoku'))
  if (typeof action.send !== 'function' || typeof action.receive !== 'function') {
    throw new Error('Trystero 消息通道不可用')
  }

  action.receive((message, peerId) => {
    onEvent({ type: 'message', message, peerId })
  })
  registerTrysteroPeerEvent(room, 'onPeerJoin', (peerId) => {
    onEvent({ type: 'peer_join', peerId })
  })
  registerTrysteroPeerEvent(room, 'onPeerLeave', (peerId) => {
    onEvent({ type: 'peer_leave', peerId })
  })

  return {
    roomCode: normalizedRoom,
    selfPeerId: trystero.selfId || '',
    strategy: onlineStrategy,
    /** P2P 通道没有服务端比赛标识（#908 只覆盖 HF 中转策略）。 */
    getMatchId: () => '',
    send(message, targetPeerId) {
      return action.send(message, targetPeerId)
    },
    close() {
      room.leave()
    }
  }
}
