import { createMiniHbutClient } from '/assets/campus-sdk.js'
const sdk = createMiniHbutClient()
const $ = id => document.getElementById(id)
const API = '/api/game-platform/v1'
let session, active, expiryTimer, pollTimer, catalog = []
const status = text => { $('status').textContent = text }
const launchStatus = text => { $('launch-status').textContent = text }
const msg = (prefix = '') => 'mini-hbut:game-sdk:' + prefix
const text = (id, value) => { $(id).textContent = value }
const numeric = value => Number.isSafeInteger(value) && value >= 0 ? String(value) : '—'

async function api(path, method = 'GET') {
  const r = await fetch(API + path, { method, cache: 'no-store', credentials: 'same-origin',
    headers: { Accept: 'application/json' } })
  if (!r.ok) throw Object.assign(new Error('Game service request rejected'), { status: r.status })
  const body = await r.json()
  if (body.success === false) throw new Error('Game service rejected')
  return body.data ?? body
}
function list(id, items, format) {
  const root = $(id)
  root.replaceChildren()
  if (!Array.isArray(items) || !items.length) {
    const li = document.createElement('li')
    li.textContent = '暂无记录'
    root.append(li)
    return
  }
  for (const item of items.slice(0, 20)) {
    const li = document.createElement('li')
    li.textContent = format(item)
    root.append(li)
  }
}
function closeGame() {
  if (active) {
    clearTimeout(active.timer)
    active.frame.remove()
    active = null
  }
}
function lock(reason = '') {
  clearTimeout(expiryTimer)
  clearInterval(pollTimer)
  session = null
  closeGame()
  $('workspace').hidden = true
  $('logout').hidden = true
  $('login').hidden = false
  text('xp', '—'); text('level', '—'); text('coin', '—'); text('verified', ''); text('updated', ''); launchStatus('')
  for (const id of ['rank', 'legacy-rank', 'tasks', 'ledger', 'games', 'rank-game']) $(id).replaceChildren()
  status(reason)
}
async function checkSession() {
  try {
    const state = await sdk.getSession()
    if (!state.authenticated || Date.parse(state.session_expires_at) <= Date.now() ||
      (session && session.open_id !== state.open_id)) {
      lock('会话失效，请重新用 Mini-HBUT 授权。')
      return false
    }
    return true
  } catch { lock('无法确认当前授权，请重新登录。'); return false }
}
async function refreshRecords() {
  const current = session
  if (!current || !await checkSession()) return
  const results = await Promise.allSettled([
    api('/me/wallet'), api('/me/daily-tasks'), api('/me/wallet/ledger'),
    api('/leaderboards?board=global_xp&scope=school&limit=20')
  ])
  if (current !== session) return
  if (results[0].status === 'fulfilled') {
    const w = results[0].value.wallet || results[0].value
    text('xp', numeric(w.xp_total)); text('level', numeric(w.level)); text('coin', numeric(w.coin_balance))
    text('updated', '业务服务返回于 ' + new Date().toLocaleTimeString('zh-CN'))
  } else {
    text('xp', '—'); text('level', '—'); text('coin', '—')
    text('updated', '钱包暂不可用，未显示缓存或虚假余额。')
  }
  if (results[1].status === 'fulfilled') list('tasks', (results[1].value.daily_tasks || results[1].value).tasks,
    t => (t.title || '任务') + ' · ' + numeric(t.progress) + '/' + numeric(t.target))
  else text('tasks', '每日任务暂不可用')
  if (results[2].status === 'fulfilled') list('ledger', results[2].value.items ?? results[2].value.entries,
    e => (e.reason_code || e.reason || '变动') + ' · XP ' + String(e.xp_delta ?? '—') + ' · 湖工币 ' + String(e.coin_delta ?? '—'))
  else text('ledger', '积分记录暂不可用')
  if (results[3].status === 'fulfilled') {
    const board = results[3].value
    list('rank', board.items ?? board.entries, e => (e.display_name || e.player_name || '湖工学子') + ' · ' + String(e.xp_total ?? '—') + (board.me?.player_ref === e.player_ref ? '（我）' : ''))
  }
  else text('rank', '排行榜暂不可用')
  await refreshLegacyRank()
}
async function refreshLegacyRank() {
  if (!session || !$('rank-game').value) return
  const current = session
  try {
    const result = await api('/legacy-leaderboard?game_id=' + encodeURIComponent($('rank-game').value))
    if (current === session) list('legacy-rank', result.entries, e => (e.player_name || '湖工学子') + ' · ' + String(e.score ?? '—'))
  } catch { if (current === session) text('legacy-rank', '历史榜暂不可用') }
}
async function openGame(id) {
  if (!session || !catalog.some(g => g.id === id) || !await checkSession()) return
  closeGame()
  launchStatus('正在取得可信游戏会话…')
  const current = session
  let ticket
  try { ticket = await api('/launch/' + encodeURIComponent(id), 'POST') }
  catch { return launchStatus('无法启动游戏，请确认授权与游戏服务正常。') }
  if (current !== session) return
  const frame = document.createElement('iframe')
  // Only a same-app local save namespace, never an identity or grant accepted by the server.
  frame.name = 'mh-playground:' + session.open_id
  frame.title = catalog.find(g => g.id === id).name
  frame.style.visibility = 'hidden'
  frame.referrerPolicy = 'no-referrer'
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  const params = new URLSearchParams({ game_id: id, identity_mode: 'host', host_origin: location.origin,
    gp_api: location.origin + API, from: 'app-center', runtime: 'web', app_version: '0.1.0' })
  // 从服务端受保护接口读取班级上下文，避免把学号或不可信 query 透传给游戏。
  try {
    const context = await api('/me/play-context')
    if (current !== session) return
    const className = typeof context?.class_name === 'string' ? context.class_name.trim() : ''
    if (className) {
      params.set('class_name', className)
      const schoolName = typeof context?.school_name === 'string' && context.school_name.trim()
        ? context.school_name.trim() : '湖北工业大学'
      params.set('school_name', schoolName)
    }
  } catch {
    // 班级上下文不可用时继续打开游戏，游戏会回落全校榜。
  }
  const mount = { id, frame, ticket, timer: setTimeout(() => {
    if (active === mount) { closeGame(); launchStatus('未建立可信游戏会话，未进入游戏。') }
  }, 22000) }
  active = mount
  frame.src = '/games/' + id + '/index.html?' + params
  $('frame').replaceChildren(frame)
}
window.addEventListener('message', async event => {
  const mount = active
  if (!mount || event.origin !== location.origin || event.source !== mount.frame.contentWindow ||
      !session || !event.data || typeof event.data !== 'object') return
  const m = event.data
  if (m.game_id !== mount.id || m.protocol_version !== 1) return
  const reply = (payload) => {
    if (active === mount) event.source.postMessage({ protocol_version: 1, game_id: mount.id,
      request_id: m.request_id, ...payload }, location.origin)
  }
  if (m.type === msg('hello') && typeof m.request_id === 'string' && m.request_id.length <= 128) {
    reply({ type: msg('welcome'), features: { game_verified_session_enabled: true, run_v2: true },
      capabilities: { launch_ticket: true, session_recovery: true }, ticket: mount.ticket.ticket })
  } else if (m.type === msg('request-ticket') && typeof m.request_id === 'string' && m.request_id.length <= 128) {
    try {
      const next = await api('/launch/' + encodeURIComponent(mount.id), 'POST')
      reply({ type: msg('ticket'), ticket: next.ticket, expires_at: next.expires_at })
    } catch { reply({ type: msg('ticket'), ticket: '' }) }
  } else if (m.type === msg('mode')) {
    if (m.mode === 'verified') {
      clearTimeout(mount.timer)
      mount.frame.style.visibility = 'visible'
      launchStatus('可信游戏会话已建立。正式成绩与积分以服务端结算为准。')
    } else {
      closeGame()
      launchStatus('游戏未获得可信会话，已关闭，未开启本地游客降级。')
    }
  }
})
$('signin').addEventListener('click', async () => {
  $('signin').disabled = true
  try { await sdk.login() }
  catch { status('认证服务暂不可用，请稍后重试。'); $('signin').disabled = false }
})
$('logout').addEventListener('click', async () => {
  try { await sdk.logout(); lock('已退出本应用。重新登录需要 Mini-HBUT 批准。') }
  catch { lock('无法确认退出结果，已关闭当前页面的游戏；请勿在共享设备上继续使用。') }
})
$('refresh').addEventListener('click', refreshRecords)
$('rank-game').addEventListener('change', refreshLegacyRank)

async function initialize() {
  const auth = new URLSearchParams(location.search).get('auth')
  if (auth) history.replaceState(null, '', '/')
  try {
    session = await sdk.getSession()
    if (!session.authenticated) return lock(auth === 'denied' ? '你已取消授权。' : auth ? '未获得 Mini-HBUT 授权，请重试。' : '')
    $('login').hidden = true; $('workspace').hidden = false; $('logout').hidden = false
    text('verified', '校园账号核验时间：' + new Date(session.verification.verified_at).toLocaleString('zh-CN'))
    status('本次授权至 ' + new Date(session.session_expires_at).toLocaleTimeString('zh-CN') + '，到期前请结算，到期后需重新授权。')
    const ms = Date.parse(session.session_expires_at) - Date.now()
    if (!(ms > 0)) return lock('登录已过期。')
    expiryTimer = setTimeout(() => lock('本次授权已到期，请重新登录。'), ms)
    pollTimer = setInterval(checkSession, 15000)
    const data = await api('/catalog')
    if (!session) return
    catalog = data.games || []
    for (const game of catalog) {
      const button = document.createElement('button')
      button.textContent = game.name
      button.addEventListener('click', () => openGame(game.id))
      $('games').append(button)
      const option = document.createElement('option'); option.value = game.id; option.textContent = game.name; $('rank-game').append(option)
    }
    if (!catalog.length) text('games', '暂无可用游戏')
    await refreshRecords()
  } catch { lock('连接服务失败，请稍后通过 Mini-HBUT 重新授权。') }
}
initialize()
