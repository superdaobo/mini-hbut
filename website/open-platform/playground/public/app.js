import { createMiniHbutClient } from '/assets/campus-sdk.js'

const API = '/api/game-platform/v1'
const $ = id => document.getElementById(id)
const msg = (prefix = '') => 'mini-hbut:game-sdk:' + prefix
const text = (id, value) => { const node = $(id); if (node) node.textContent = value }
const numeric = value => Number.isSafeInteger(value) && value >= 0 ? String(value) : '—'

// 与《合成湖工大》一致的学校等级映射（0 基 max_level），用于经典榜最高等级贴图与简称。
const SCHOOLS = [
  { short: '清华', image: 'qinghua.png' },
  { short: '北大', image: 'beida.png' },
  { short: '复旦', image: 'fudan.png' },
  { short: '浙大', image: 'zheda.png' },
  { short: '上交', image: 'shangjiao.png' },
  { short: '中科大', image: 'zhongkeda.png' },
  { short: '南大', image: 'nanda.png' },
  { short: '武大', image: 'wuda.png' },
  { short: '华科', image: 'huake.png' },
  { short: '湖工大', image: 'hugongda.png' }
]
const GAME_META = {
  hbut_stack: { icon: '🗼', tagline: '精准落块叠高楼，挑战高度与手感极限' },
  hecheng_hugongda: { icon: '🏫', tagline: '合成名校徽章，点亮湖北工业大学' }
}

// 原生受控容器标记：为右上角液态玻璃胶囊（更多/关闭）预留安全空间，避免遮挡「退出登录」。
const isNativeMiniAppContainer = () => {
  try {
    const params = new URLSearchParams(location.search)
    return params.get('container') === 'miniapp' ||
      /MiniHBUT-AppCenter\/1\.0/.test(navigator.userAgent || '') ||
      Boolean(window.webkit?.messageHandlers?.miniHbutContainer) ||
      Boolean(window.miniHbutNativeAndroid)
  } catch {
    return false
  }
}
if (isNativeMiniAppContainer()) document.documentElement.dataset.miniappContainer = '1'

let session = null
let active = null
let catalog = []
let playContext = { class_name: '', school_name: '湖北工业大学' }
let boardScope = 'school'
let boardScopeInitialized = false
let sessionTimer = null
let pollTimer = null
let checkingSession = null
let generation = 0
let loggingOut = false

const sdk = createMiniHbutClient({
  onSessionInvalid: () => {
    if (session && !loggingOut) lock('会话已失效，请重新使用 Mini-HBUT 授权。')
  }
})

// 支持宿主容器通过 URL ?theme=light|dark 注入主题。
const initialParams = new URLSearchParams(location.search)
const theme = String(initialParams.get('theme') || '').toLowerCase()
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme
$('browser-link').href = location.origin + '/'

const status = value => { $('status').textContent = value }
const launchStatus = value => { $('launch-status').textContent = value }

async function api(path, method = 'GET') {
  const response = await fetch(API + path, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' }
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401 && session) void checkSession()
    throw Object.assign(new Error(body?.error?.message || 'Game service request rejected'), { status: response.status })
  }
  if (body.success === false) throw new Error(body?.error?.message || 'Game service rejected')
  return body.data ?? body
}

function formatDuration(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) return '—'
  const totalSeconds = Math.floor(ms / 1000)
  return Math.floor(totalSeconds / 60) + ':' + String(totalSeconds % 60).padStart(2, '0')
}

function formatTime(value) {
  const ms = Date.parse(value || '')
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString('zh-CN', { hour12: false }) : '—'
}

function createNode(tag, className, content) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (content !== undefined) node.textContent = content
  return node
}

function fillList(id, items, format) {
  const root = $(id)
  root.replaceChildren()
  if (!Array.isArray(items) || !items.length) {
    root.append(createNode('li', '', '暂无记录'))
    return
  }
  for (const item of items.slice(0, 20)) root.append(format(item))
}

function updateSessionClock() {
  if (!session) return
  const now = Date.now()
  const deadlineMs = Date.parse(session.session_expires_at || session.idle_expires_at || '')
  const maxMs = Date.parse(session.max_expires_at || '')
  const remaining = Math.max(0, deadlineMs - now)
  const minutes = Math.floor(remaining / 60000)
  const seconds = Math.floor((remaining % 60000) / 1000)
  const label = remaining > 0
    ? '当前会话剩余约 ' + minutes + ' 分 ' + String(seconds).padStart(2, '0') + ' 秒'
    : '会话时间已到，正在确认授权…'
  text('session-countdown', label)
  $('session-countdown').classList.toggle('warning', remaining > 0 && remaining < 120000)
  const maxText = Number.isFinite(maxMs) ? formatTime(session.max_expires_at) : '—'
  text('session-detail', '本次授权最长至 ' + maxText + '，闲置约 15 分钟无活动将结束 · 后台每 60 秒自动心跳')
  // 本地倒计时只负责到期核验，不直接凭本地时钟踢出仍被心跳续期的有效会话。
  if (remaining <= 0 && !checkingSession) void checkSession()
}

function applySessionState(state) {
  const previousOpenId = session?.open_id
  session = state
  if (previousOpenId && previousOpenId !== state.open_id) {
    // 切账号立即销毁旧 iframe 与旧账号界面数据，避免继承棋盘或余额。
    closeGame()
    resetPanelData()
    void loadWorkspace()
  }
  sdk.startHeartbeat()
  if (!sessionTimer) sessionTimer = setInterval(updateSessionClock, 1000)
  if (!pollTimer) pollTimer = setInterval(() => { void checkSession() }, 60000)
  updateSessionClock()
}

function resetPanelData() {
  text('xp', '—'); text('level', '—'); text('coin', '—'); text('task-progress', '—')
  text('verified', ''); text('updated', ''); text('session-countdown', '')
  $('task-bar').style.width = '0'
  $('points-retry').hidden = true
  for (const id of ['rank', 'tasks', 'ledger', 'rank-game']) $(id).replaceChildren()
  $('games').innerHTML = '<div class="game-tile skeleton" aria-hidden="true"></div><div class="game-tile skeleton" aria-hidden="true"></div>'
  $('classic-rows').innerHTML = '<tr class="skeleton-row"><td colspan="5">榜单加载中…</td></tr>'
}

function lock(reason = '') {
  generation += 1
  clearInterval(sessionTimer); sessionTimer = null
  clearInterval(pollTimer); pollTimer = null
  checkingSession = null
  session = null
  closeGame()
  sdk.stopHeartbeat()
  resetPanelData()
  $('workspace').hidden = true
  $('panel').dataset.state = reason ? 'guest' : 'booting'
  $('logout').hidden = true
  $('login').hidden = false
  $('signin').disabled = false
  launchStatus('')
  status(reason)
}

async function checkSession() {
  if (checkingSession) return checkingSession
  checkingSession = (async () => {
    try {
      const state = await sdk.getSession()
      if (!state.authenticated || Date.parse(state.session_expires_at) <= Date.now()) {
        lock('会话已失效，请重新使用 Mini-HBUT 授权。')
        return false
      }
      applySessionState(state)
      return true
    } catch (error) {
      if (error?.status === 401 || error?.status === 403) {
        lock('会话已失效，请重新使用 Mini-HBUT 授权。')
        return false
      }
      // 瞬时网络抖动不立刻清局；由 SDK 心跳失败阈值统一收口。
      if (session) return true
      lock('无法确认当前授权，请重新使用 Mini-HBUT 登录。')
      return false
    } finally {
      checkingSession = null
    }
  })()
  return checkingSession
}

function updateTaskSummary(tasksBody, failed) {
  if (failed) {
    text('task-progress', '—')
    return
  }
  const payload = tasksBody?.daily_tasks || tasksBody || {}
  const tasks = Array.isArray(payload.tasks) ? payload.tasks : []
  const total = Number.isSafeInteger(payload.total) ? payload.total : tasks.length
  const completed = Number.isSafeInteger(payload.completed)
    ? payload.completed
    : tasks.filter(task => task.completed === true).length
  text('task-progress', completed + '/' + total)
  $('task-bar').style.width = total > 0 ? Math.min(100, Math.round(completed / total * 100)) + '%' : '0%'
}

async function refreshRecords() {
  const current = session
  const token = generation
  if (!current) return
  text('points-state', '正在加载积分…')
  $('points-retry').hidden = true
  const results = await Promise.allSettled([
    api('/me/wallet'), api('/me/daily-tasks'), api('/me/wallet/ledger'),
    api('/leaderboards?board=global_xp&scope=school&limit=20')
  ])
  if (current !== session || token !== generation) return

  if (results[0].status === 'fulfilled') {
    const w = results[0].value.wallet || results[0].value
    text('xp', numeric(w.xp_total))
    text('level', numeric(w.level))
    text('coin', numeric(w.coin_balance))
    text('points-state', '积分与湖工币来自官方游戏服务')
    text('updated', '更新于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }))
  } else {
    text('xp', '—'); text('level', '—'); text('coin', '—')
    const statusCode = results[0].reason?.status
    text('points-state', statusCode === 401 ? '授权失效' : statusCode === 503 ? '服务暂不可用' : '积分加载失败，请重试')
    text('updated', '未展示缓存或虚假余额，可点击重试。')
    $('points-retry').hidden = false
  }
  $('panel').dataset.state = results[0].status === 'fulfilled' ? 'ready' : 'unavailable'
  updateTaskSummary(results[1].status === 'fulfilled' ? results[1].value : null, results[1].status !== 'fulfilled')

  if (results[1].status === 'fulfilled') {
    const tasksBody = results[1].value
    fillList('tasks', (tasksBody.daily_tasks || tasksBody).tasks, t => {
      const li = createNode('li')
      li.append(createNode('span', '', t.title || '每日任务'))
      const done = t.completed === true
      li.append(createNode('span', done ? 'task-done' : '', done ? '已完成' : numeric(t.progress) + '/' + numeric(t.target)))
      return li
    })
  } else fillList('tasks', null)

  if (results[2].status === 'fulfilled') {
    fillList('ledger', results[2].value.items ?? results[2].value.entries, entry => {
      const li = createNode('li')
      li.append(createNode('span', '', entry.reason_code || entry.reason || '积分变动'))
      const xp = Number.isSafeInteger(entry.xp_delta) ? (entry.xp_delta >= 0 ? '+' : '') + entry.xp_delta : '—'
      const coin = Number.isSafeInteger(entry.coin_delta) ? ' · 币 ' + (entry.coin_delta >= 0 ? '+' : '') + entry.coin_delta : ''
      li.append(createNode('span', 'muted', 'XP ' + xp + coin))
      return li
    })
  } else fillList('ledger', null)

  if (results[3].status === 'fulfilled') renderGlobalBoard(results[3].value)
  else fillList('rank', null)

  await refreshClassicBoard()
}

function renderGlobalBoard(board) {
  const rows = board.items ?? board.entries ?? []
  fillList('rank', rows, (entry, index) => {
    const li = createNode('li', board.me?.player_ref && board.me.player_ref === entry.player_ref ? 'is-me' : '')
    li.append(createNode('span', 'rank-pill', String(entry.rank || index + 1)))
    li.append(createNode('span', '', (entry.display_name || entry.player_name || '湖工学子') +
      (board.me?.player_ref === entry.player_ref ? '（我）' : '')))
    li.append(createNode('span', 'xp-value', String(entry.xp_total ?? '—') + ' XP'))
    return li
  })
}

function renderSchoolBadge(maxLevel) {
  const wrap = createNode('span', 'level-badge')
  if (!Number.isInteger(maxLevel) || maxLevel < 0) return document.createTextNode('—')
  const school = SCHOOLS[maxLevel]
  if (!school) return document.createTextNode('Lv.' + maxLevel)
  const img = document.createElement('img')
  img.src = '/games/hecheng_hugongda/logos/' + school.image
  img.alt = ''
  img.loading = 'lazy'
  img.addEventListener('error', () => img.remove(), { once: true })
  wrap.append(img, createNode('span', '', school.short))
  return wrap
}

function syncScopeTabs() {
  const hasClass = Boolean(String(playContext.class_name || '').trim())
  for (const button of document.querySelectorAll('[data-scope]')) {
    const scope = button.dataset.scope
    const selected = scope === boardScope
    button.setAttribute('aria-selected', String(selected))
    button.disabled = scope === 'class' && !hasClass
  }
  $('classic-note').textContent = hasClass
    ? '当前班级：' + playContext.class_name + (boardScope === 'class_total' ? ' · 班级总分按班级汇总排名' : '')
    : (boardScope === 'class_total' ? '按班级总分汇总排名' : '未获取到班级信息，已默认展示全校榜（班级榜暂不可用）')
}

async function refreshClassicBoard() {
  if (!session || !$('rank-game').value) return
  const current = session
  const token = generation
  const gameId = $('rank-game').value
  syncScopeTabs()
  $('classic-rows').innerHTML = '<tr class="skeleton-row"><td colspan="5">榜单加载中…</td></tr>'
  try {
    const result = await api('/leaderboards?game_id=' + encodeURIComponent(gameId) +
      '&board=classic&scope=' + encodeURIComponent(boardScope))
    if (current !== session || token !== generation) return
    const rows = result.leaderboard || result.entries || []
    const tbody = $('classic-rows')
    tbody.replaceChildren()
    if (!rows.length) {
      const tr = createNode('tr', 'skeleton-row')
      const td = createNode('td', '', '暂无上榜记录，快来玩一局吧')
      td.colSpan = 5
      tr.append(td); tbody.append(tr)
      return
    }
    for (const item of rows.slice(0, 20)) {
      const isTotal = boardScope === 'class_total'
      const tr = createNode('tr', item.is_self ? 'is-me' : '')
      const rankTd = createNode('td')
      rankTd.append(createNode('span', 'rank-pill' + (item.rank <= 3 ? ' top' : ''), String(item.rank)))
      const nameTd = createNode('td')
      const nameWrap = createNode('div', 'rank-name')
      nameWrap.append(createNode('span', '', isTotal ? (item.class_name || '未公开班级') : (item.player_name || '湖工学子')))
      const sub = isTotal
        ? (item.player_count != null ? item.player_count + ' 人参与' : '班级总分') + (item.avg_score != null ? ' · 均分 ' + item.avg_score : '')
        : (item.class_name || '') + (item.is_self ? ' · 我' : '')
      nameWrap.append(createNode('small', '', sub))
      nameTd.append(nameWrap)
      const scoreTd = createNode('td', '', String(isTotal ? (item.total_score ?? item.score) : item.score))
      const levelTd = createNode('td')
      levelTd.append(renderSchoolBadge(item.max_level))
      const timeTd = createNode('td', '', formatDuration(item.duration_ms))
      tr.append(rankTd, nameTd, scoreTd, levelTd, timeTd)
      tbody.append(tr)
    }
  } catch (error) {
    if (current !== session || token !== generation) return
    const tbody = $('classic-rows')
    tbody.replaceChildren()
    const tr = createNode('tr', 'skeleton-row')
    const td = createNode('td', '', error.status === 422 ? '班级信息暂不可用，请切换全校榜' : '排行榜暂不可用，请稍后重试')
    td.colSpan = 5
    tr.append(td); tbody.append(tr)
  }
}

async function loadCatalog() {
  const data = await api('/catalog')
  if (!session) return
  catalog = (Array.isArray(data.games) ? data.games : []).filter(game => GAME_META[game.id])
  $('games').replaceChildren()
  $('rank-game').replaceChildren()
  for (const game of catalog) {
    const meta = GAME_META[game.id] || { icon: '🎮', tagline: '校园休闲小游戏' }
    const button = createNode('button', 'game-tile')
    button.type = 'button'
    button.dataset.gameId = game.id
    const icon = createNode('span', 'game-icon', meta.icon)
    icon.setAttribute('aria-hidden', 'true')
    const copy = createNode('span', 'game-tile-meta')
    copy.append(createNode('strong', '', game.name), createNode('span', '', meta.tagline))
    button.append(icon, copy)
    button.addEventListener('click', () => openGame(game.id))
    $('games').append(button)
    const option = document.createElement('option')
    option.value = game.id
    option.textContent = game.name
    $('rank-game').append(option)
  }
  $('games').setAttribute('aria-busy', 'false')
  text('games-hint', catalog.length ? '点击卡片在沉浸窗口中游玩，返回总面板可查看结算收益。' : '当前暂无已开启的游戏')
}

async function loadPlayContext() {
  try {
    playContext = await api('/me/play-context')
  } catch {
    playContext = { class_name: '', school_name: '湖北工业大学' }
  }
  if (!boardScopeInitialized) {
    boardScope = String(playContext.class_name || '').trim() ? 'class' : 'school'
    boardScopeInitialized = true
  }
}

async function loadWorkspace() {
  const token = generation
  text('verified', '校园身份已核验 · 核验时间：' +
    (session?.verification?.verified_at ? new Date(session.verification.verified_at).toLocaleString('zh-CN') : '已确认'))
  await loadPlayContext()
  if (!session || token !== generation) return
  try {
    await loadCatalog()
  } catch {
    if (!session || token !== generation) return
    text('games-hint', '游戏清单加载失败，请稍后刷新重试')
  }
  if (!session || token !== generation) return
  await refreshRecords()
}

function closeGame() {
  if (active) {
    clearTimeout(active.timer)
    active.frame.remove()
    active = null
  }
  $('frame').replaceChildren()
  $('game-layer').hidden = true
}

async function openGame(id) {
  if (!session || !catalog.some(g => g.id === id) || !await checkSession()) return
  closeGame()
  const current = session
  const token = generation
  const game = catalog.find(g => g.id === id)
  $('game-layer').hidden = false
  text('game-title', game.name)
  launchStatus('正在取得可信游戏会话…')
  $('game-layer').scrollIntoView({ behavior: 'smooth', block: 'start' })
  let ticket
  try { ticket = await api('/launch/' + encodeURIComponent(id), 'POST') }
  catch {
    if (session === current && token === generation) {
      closeGame()
      text('games-hint', '无法启动游戏，请确认授权与游戏服务正常。')
    }
    return
  }
  if (current !== session || token !== generation) return
  const frame = document.createElement('iframe')
  // 本机存档命名空间只按 open_id 隔离，服务端不采信该名称中的任何身份。
  frame.name = 'mh-playground:' + session.open_id
  frame.title = game.name
  frame.style.visibility = 'hidden'
  frame.referrerPolicy = 'no-referrer'
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  const params = new URLSearchParams({ game_id: id, identity_mode: 'host', host_origin: location.origin,
    gp_api: location.origin + API, from: 'app-center', runtime: 'web', app_version: '0.1.0' })
  // 从服务端受保护接口读取班级上下文，避免把学号或不可信 query 透传给游戏。
  try {
    const context = await api('/me/play-context')
    if (current !== session || token !== generation) return
    playContext = context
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
  if (current !== session || token !== generation) return
  const mount = { id, frame, ticket, timer: setTimeout(() => {
    if (active === mount) {
      closeGame()
      status('未获得可信会话，已关闭游戏。')
    }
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
      launchStatus('可信会话已建立 · 正式成绩与积分以服务端结算为准')
    } else {
      closeGame()
      status('未获得可信会话，已关闭游戏。')
    }
  }
})

$('signin').addEventListener('click', async () => {
  $('signin').disabled = true
  try {
    await sdk.login()
    // App 原生桥登录不会跳转页面，直接拉取会话；普通浏览器已 navigate 离开。
    const state = await sdk.getSession()
    if (state.authenticated) {
      applySessionState(state)
      $('login').hidden = true; $('workspace').hidden = false; $('logout').hidden = false
      status('')
      await loadWorkspace()
    }
  } catch {
    status('认证服务暂不可用或未完成授权，请稍后重试。')
    $('signin').disabled = false
  }
})

$('logout').addEventListener('click', async () => {
  loggingOut = true
  try {
    await sdk.logout()
    lock('已退出登录。再次进入游戏需要重新使用 Mini-HBUT 批准。')
  } catch {
    lock('退出请求未确认，已关闭当前游戏并清除本地展示；请在安全网络下重试。')
  } finally {
    loggingOut = false
  }
})

$('refresh').addEventListener('click', refreshRecords)
$('points-refresh').addEventListener('click', refreshRecords)
$('points-retry').addEventListener('click', refreshRecords)
$('rank-game').addEventListener('change', refreshClassicBoard)
$('back-to-panel').addEventListener('click', () => {
  closeGame()
  void refreshRecords()
})
$('board-view').addEventListener('change', event => {
  const global = event.target.value === 'global'
  $('classic-board').hidden = global
  $('global-board').hidden = !global
})
for (const button of document.querySelectorAll('[data-scope]')) {
  button.addEventListener('click', () => {
    if (button.disabled) return
    boardScope = button.dataset.scope
    void refreshClassicBoard()
  })
}

async function initialize() {
  const url = new URL(location.href)
  const auth = url.searchParams.get('auth')
  if (auth) {
    url.searchParams.delete('auth')
    history.replaceState(null, '', url.pathname + (url.searchParams.size ? '?' + url.searchParams : '') + url.hash)
  }
  try {
    const state = await sdk.getSession()
    if (!state.authenticated) {
      lock(auth === 'denied' ? '你已取消授权，请重新使用 Mini-HBUT 批准登录。'
        : auth ? '未获得 Mini-HBUT 授权，请重试。' : '')
      return
    }
    applySessionState(state)
    $('login').hidden = true; $('workspace').hidden = false; $('logout').hidden = false
    status('')
    await loadWorkspace()
  } catch (error) {
    lock(error?.status === 401 || error?.status === 403
      ? '会话已失效，请重新使用 Mini-HBUT 授权。'
      : '连接服务失败，请稍后通过 Mini-HBUT 重新授权。')
  }
}

initialize()
