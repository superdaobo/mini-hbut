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
  hecheng_hugongda: { icon: '🏫', tagline: '合成校园徽章' },
  hbut_2048: { icon: '🔢', tagline: '经典数字合成' },
  jump_out_hbut: { icon: '🏫', tagline: '屋顶蓄力跳跃' },
  hbut_campus_dash: { icon: '🦊', tagline: '校园跑酷' },
  hbut_fox_trap: { icon: '🦊', tagline: '围堵小狐' },
  hbut_stack: { icon: '🗼', tagline: '叠高楼' },
  clumsy_bird_hbut: { icon: '🐦', tagline: '纸飞机穿环' },
  hbut_match3: { icon: '🍵', tagline: '三消闯关' },
  hbut_miner: { icon: '⛏️', tagline: '井下寻宝' },
  hbut_parking: { icon: '🚌', tagline: '挪车出库' },
  hbut_memory_match: { icon: '🃏', tagline: '翻牌记忆' },
  hbut_gomoku: { icon: '⚫', tagline: '人机 / 好友同屏' }
}
const DUEL_GAME_ID = 'hbut_gomoku'
const NEW_SCORE_GAMES = new Set(['hbut_campus_dash', 'hbut_fox_trap'])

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
let loginPending = false
let playContextLoaded = false
let currentRouteGameId = ''
let gateTimer = null
let glassReadyPromise = null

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

// ========== 玻璃桥（/glass/glass-kit.js 由子代理编译，缺省时自动降级为 CSS 玻璃） ==========
// 检测是否适合加载原库 WebGL2 折射引擎：
// 1) 显式 ?glass=css 或 localStorage 指定 css 时跳过（兼容 GPU 驱动异常的设备逃生通道）；
// 2) 自动化测试（navigator.webdriver）默认走 CSS 材质，避免 CI 无头浏览器软件编译巨型 shader 卡 30 秒
//    （WebGL2 折射与透镜效果由 tests/glass-kit.test.js 专项覆盖）；
// 3) 纯软件光栅器（SwiftShader / llvmpipe）走原库自带的 CSS 降级材质。
function shouldMountWebGLGlass() {
  try {
    const params = new URLSearchParams(location.search)
    if (params.get('glass') === 'css') return false
    if (params.get('glass') === 'webgl') return true
    if (localStorage.getItem('mhbut.glass') === 'css') return false
    if (navigator.webdriver === true) return false
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2')
    if (!gl) return false
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : ''
    const lose = gl.getExtension('WEBGL_lose_context')
    lose?.loseContext()
    return !/swiftshader|llvmpipe|software|softpipe|basic render/i.test(renderer)
  } catch {
    return false
  }
}

let webglHardwareAvailable = null
function loadGlassKit() {
  if (webglHardwareAvailable === null) webglHardwareAvailable = shouldMountWebGLGlass()
  if (!glassReadyPromise) {
    glassReadyPromise = new Promise(resolve => {
      if (window.MiniHbutGlass) return resolve(window.MiniHbutGlass)
      const script = document.createElement('script')
      script.src = '/glass/glass-kit.js'
      script.async = true
      script.onload = () => resolve(window.MiniHbutGlass || null)
      script.onerror = () => resolve(null)
      document.head.append(script)
    })
  }
  return glassReadyPromise
}

// 网格衬线背景由 CSS linear-gradient + mask-image 绘制（单个 DOM 节点，原库引擎原生支持折射渐变与遮罩）
function initGridBackdrop() {}
let glassSelectHandles = {}

let glassSetupStarted = false
function setupGlassUI() {
  if (glassSetupStarted) return
  glassSetupStarted = true
  // 卡片采用 CSS 高质感毛玻璃（无 shader 编译开销）；原库 WebGL2 液态引擎只聚焦在
  // 最能体现液态玻璃特性的交互控件上：登录按钮、排行榜滑动透镜、游戏返回按钮与转场特效。
  setTimeout(() => {
    void loadGlassKit().then(kit => {
      if (!kit) return
      const useWebgl = webglHardwareAvailable !== false
      try {
        if (useWebgl) {
          kit.attachButton?.($('signin'), { material: 'clear', surface: 'liquid', pull: false })
          kit.attachButton?.($('back-to-panel'), { material: 'clear', surface: 'hybrid', pull: false })
          attachScopeTabsGlass()
          document.documentElement.dataset.glassAttached = '1'
        }
        // 下拉菜单：无论什么环境都升级为玻璃菜单（不依赖 WebGL）
        glassSelectHandles.view = kit.attachSelect($('board-view'), { label: '榜单类型', align: 'end', useLayer: useWebgl })
        glassSelectHandles.game = kit.attachSelect($('rank-game'), { label: '选择游戏', align: 'start', useLayer: useWebgl })
      } catch { /* 玻璃挂载异常绝不影响业务功能 */ }
    })
  }, 80)
}
let scopeTabsHandle = null
function attachScopeTabsGlass() {
  const container = document.querySelector('.glass-tabs-track')
  if (!container) return
  const kit = window.MiniHbutGlass
  if (kit?.attachTabs && !scopeTabsHandle) {
    try { scopeTabsHandle = kit.attachTabs(container, () => boardScope) } catch { /* CSS 降级 */ }
  }
  scopeTabsHandle?.update?.()
}
function setSigninLabel(label) {
  const labelEl = $('signin')?.querySelector('.btn-label') || $('signin')
  if (labelEl) labelEl.textContent = label
}

// ========== 登录过渡玻璃门：消除「回跳后仍停在登录页干等」观感 ==========
function ensureGateEscapeButton() {
  const gate = $('auth-gate')
  if (!gate || gate.querySelector('.auth-gate-cancel')) return
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'auth-gate-cancel'
  btn.textContent = '返回手动登录'
  btn.style.cssText = 'margin-top:20px;background:transparent;border:1px solid rgba(128,128,140,.35);color:inherit;border-radius:999px;padding:8px 18px;font-size:13px;opacity:.85;min-height:36px;cursor:pointer;'
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    clearTimeout(gateTimer)
    lock('已取消自动登录，可手动点击登录。')
  })
  gate.querySelector('.auth-gate-inner')?.appendChild(btn)
}

function showGate(title = '正在连接校园身份', detail = '请稍候，正在核验你的登录状态…', step = 2) {
  const gate = $('auth-gate')
  if (!gate) return
  clearTimeout(gateTimer)
  gate.hidden = false
  gate.classList.remove('leaving')
  ensureGateEscapeButton()
  text('auth-gate-title', title)
  text('auth-gate-text', detail)
  const bars = gate.querySelectorAll('.auth-gate-steps span')
  bars.forEach((bar, index) => bar.classList.toggle('active', index < step))
}

function hideGate({ sweep = false } = {}) {
  const gate = $('auth-gate')
  if (!gate || gate.hidden) return
  clearTimeout(gateTimer)
  gate.classList.add('leaving')
  gateTimer = setTimeout(() => {
    gate.hidden = true
    gate.classList.remove('leaving')
  }, 400)
  if (sweep) {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (!reduceMotion && window.MiniHbutGlass?.sweep) {
      try {
        window.MiniHbutGlass.sweep({ from: 'center', colors: ['#bff5d8', '#67d5a0', '#74c2ff', '#f6de8a'] })
      } catch { /* 降级纯淡出 */ }
    }
  }
}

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
  playContext = { class_name: '', school_name: '湖北工业大学' }
  playContextLoaded = false
  boardScope = 'school'; boardScopeInitialized = false; userChoseScope = false
  text('xp', '—'); text('level', '—'); text('coin', '—'); text('task-progress', '—')
  text('verified', ''); text('updated', ''); text('session-countdown', '')
  text('profile-name', '湖工学子'); text('profile-class', '班级同步中')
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
  loginPending = false
  setSigninLabel('使用 Mini-HBUT 登录')
  hideGate()
  showRouteChrome(false)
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
  await Promise.all([loadCoreRecords(), loadPlayContext().then(refreshClassicBoard)])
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
    button.setAttribute('aria-checked', String(selected))
    button.disabled = false
  }
  $('classic-note').textContent = hasClass ? playContext.class_name : (playContextLoaded ? '全校榜' : '')
  const clsChip = $('profile-class')
  if (clsChip) clsChip.textContent = hasClass ? playContext.class_name : '全校'
  text('profile-name', playContext.player_name || '湖工学子')
  attachScopeTabsGlass()
}
async function refreshClassicBoard() {
  if (!session || !$('rank-game').value) return
  const current = session
  const token = generation
  const gameId = $('rank-game').value
  syncScopeTabs()
  const isVerified = NEW_SCORE_GAMES.has(gameId)
  const noteEl = $('classic-note')
  if (isVerified) noteEl.textContent = '正式成绩榜'
  else syncScopeTabs()
  $('classic-rows').innerHTML = '<tr class="skeleton-row"><td colspan="5">榜单加载中…</td></tr>'
  try {
    const result = await api('/leaderboards?game_id=' + encodeURIComponent(gameId) +
      '&board=' + (isVerified ? 'verified' : 'classic') + '&scope=' + encodeURIComponent(boardScope))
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
        : (item.class_name || (isVerified ? '正式榜' : '')) + (item.is_self ? ' · 我' : '')
      nameWrap.append(createNode('small', '', sub))
      nameTd.append(nameWrap)
      const scoreTd = createNode('td', '', String(isTotal ? (item.total_score ?? item.score) : item.score))
      const levelTd = createNode('td')
      if (isVerified) levelTd.textContent = item.metric_value != null && item.metric_value > 0 ? String(item.metric_value) : '—'
      else levelTd.append(renderSchoolBadge(item.max_level))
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
    if (game.id !== DUEL_GAME_ID) {
      const option = document.createElement('option')
      option.value = game.id
      option.textContent = game.name
      $('rank-game').append(option)
    }
  }
  $('games').setAttribute('aria-busy', 'false')
  if (glassSelectHandles.game) glassSelectHandles.game.update()
  text('games-hint', catalog.length ? '点击游戏进入' : '暂无游戏')
}

async function loadPlayContext() {
  const current = session, token = generation
  if (!current) return
  let context
  try { context = { school_name: '湖北工业大学', ...(await api('/me/play-context')) } }
  catch { context = { class_name: '', school_name: '湖北工业大学' } }
  if (current !== session || token !== generation) return
  playContext = context
  playContextLoaded = true
  if (!boardScopeInitialized) {
    boardScope = String(playContext.class_name || '').trim() ? 'class' : 'school'
    boardScopeInitialized = true
  } else if (playContext.class_name && !String(session?._manualScope || '')) {
    // 若此前因无班级落到全校榜，补到班级后自动回到班级榜（用户显式点过 Tab 则不抢）。
    boardScope = boardScope === 'school' && !userChoseScope ? 'class' : boardScope
  }
  syncScopeTabs()
}

let userChoseScope = false

async function loadWorkspace() {
  const token = generation
  text('verified', '校园身份已核验 · 核验时间：' +
    (session?.verification?.verified_at ? new Date(session.verification.verified_at).toLocaleString('zh-CN') : '已确认'))
  renderSchoolLegend()
  // 并行发起 play-context、catalog、钱包/任务/榜单请求，取消原先的串行等待（大幅缩短首屏可玩时间）。
  const ctxTask = loadPlayContext()
  const catalogTask = loadCatalog().catch(() => {
    if (session && token === generation) text('games-hint', '游戏清单加载失败，请稍后刷新重试')
  })
  // refreshClassicBoard 依赖 #rank-game 选项，等 catalog 就绪后再拉经典榜；钱包/XP 等独立接口立即并发拉。
  const recordsTask = loadCoreRecords()
  await ctxTask
  await catalogTask
  if (session && token === generation) {
    syncScopeTabs()
    await refreshClassicBoard()
  }
  await recordsTask
}

function renderSchoolLegend() {
  const list = $('school-legend')
  if (!list || list.childElementCount === SCHOOLS.length) return
  list.replaceChildren()
  SCHOOLS.forEach((school, index) => {
    const li = createNode('li')
    const img = document.createElement('img')
    img.src = '/games/hecheng_hugongda/logos/' + school.image
    img.alt = school.short
    img.loading = 'lazy'
    li.append(img, createNode('span', '', school.short))
    li.dataset.level = String(index)
    list.append(li)
  })
}

// 核心积分/任务/流水/全局榜并发请求（从 refreshRecords 抽出，避免经典榜与钱包互相阻塞）
async function loadCoreRecords() {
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
  renderCoreRecords(results)
}

function renderCoreRecords(results) {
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
}
// ========== 全屏游戏路由：#/play/<game_id> 与总面板切换 ==========
let routeSeq = 0

function showRouteChrome(inGame) {
  const topbar = document.querySelector('.topbar')
  const page = document.querySelector('main.page')
  const footer = document.querySelector('footer')
  if (topbar) topbar.hidden = inGame
  if (page) page.hidden = inGame
  if (footer) footer.hidden = inGame
  $('game-layer').hidden = !inGame
  document.body.style.overflow = inGame ? 'hidden' : ''
}

function closeGame() {
  routeSeq += 1
  currentRouteGameId = ''
  if (active) {
    clearTimeout(active.timer)
    active.frame.remove()
    active = null
  }
  $('frame').replaceChildren()
  showRouteChrome(false)
}

function currentGameFromHash() {
  const match = /^#\/?play\/([a-z0-9_]+)\/?$/i.exec(location.hash || '')
  return match ? match[1] : ''
}

// Same-origin embedded frame: reserve top space for the outer «返回» pill so it never overlaps HUD labels.
function attachEmbeddedHudInset(frame) {
  const apply = () => {
    try {
      const doc = frame.contentDocument
      if (!doc || !doc.head || doc.getElementById('mhbut-embed-hud-inset')) return
      const style = doc.createElement('style')
      style.id = 'mhbut-embed-hud-inset'
      style.textContent = '[data-pg-hud]{top:calc(var(--pg-safe-top,0px) + 54px)!important}'
      doc.head.append(style)
    } catch { /* cross-origin navigation in progress: ignore */ }
  }
  frame.addEventListener('load', apply)
  apply()
}

async function routeGame(id, { replace = false } = {}) {
  if (!session || !GAME_META[id]) {
    closeGame()
    return
  }
  // 同一个游戏正在展示或加载中，不重复重建 iframe
  if ((active && active.id === id) || (currentRouteGameId === id && $('game-layer').hidden === false && routeSeqActiveLaunch)) {
    return
  }
  if (!catalog.some(g => g.id === id)) {
    await loadCatalog().catch(() => {})
  }
  if (!session) { closeGame(); return }
  const targetHash = '#/play/' + id
  if (location.hash !== targetHash) {
    if (replace) history.replaceState({ gameId: id }, '', location.pathname + location.search + targetHash)
    else history.pushState({ gameId: id }, '', location.pathname + location.search + targetHash)
  } else {
    history.replaceState({ gameId: id }, '', location.pathname + location.search + targetHash)
  }
  await launchGameView(id)
}

let routeSeqActiveLaunch = 0

async function openGame(id) {
  if (!session || !catalog.some(g => g.id === id) || !await checkSession()) return
  await routeGame(id)
}

async function launchGameView(id) {
  if (!session || !catalog.some(g => g.id === id)) return
  if (active && active.id === id) return
  // 清理旧 iframe，但保留路由序号用于判断本次启动是否仍是最新一次
  if (active) {
    clearTimeout(active.timer)
    active.frame.remove()
    active = null
  }
  $('frame').replaceChildren()
  currentRouteGameId = id
  const myLaunch = ++routeSeq
  routeSeqActiveLaunch = myLaunch
  const current = session
  const token = generation
  const game = catalog.find(g => g.id === id) || { name: GAME_META[id] }
  const label = game.name || GAME_META[id].tagline
  showRouteChrome(true)
  text('game-title', label)
  // Duel mode (Gomoku) has no score run or launch ticket: load directly in the same origin iframe.
  if (id === DUEL_GAME_ID) {
    const frame = document.createElement('iframe')
    frame.name = 'mh-playground-duel:' + session.open_id
    frame.title = label
    frame.style.visibility = 'visible'
    frame.referrerPolicy = 'no-referrer'
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
    const params = new URLSearchParams({ game_id: id, from: 'app-center', runtime: 'web', host_origin: location.origin })
    frame.src = '/games/' + id + '/index.html?' + params
    const mount = { id, frame, ticket: null, timer: 0, duel: true }
    active = mount
    attachEmbeddedHudInset(frame)
    $('frame').replaceChildren(frame)
    launchStatus('')
    return
  }
  launchStatus('正在取得可信游戏会话…')
  let ticket
  try { ticket = await api('/launch/' + encodeURIComponent(id), 'POST') }
  catch {
    if (session === current && token === generation && routeSeq === myLaunch) {
      closeGame()
      history.replaceState({ gameId: null }, '', location.pathname + location.search)
      text('games-hint', '无法启动游戏，请确认授权与游戏服务正常。')
      void refreshRecords()
    }
    return
  }
  if (current !== session || token !== generation || routeSeq !== myLaunch || currentRouteGameId !== id) return
  const frame = document.createElement('iframe')
  frame.name = 'mh-playground:' + session.open_id
  frame.title = label
  frame.style.visibility = 'hidden'
  frame.referrerPolicy = 'no-referrer'
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  const params = new URLSearchParams({ game_id: id, identity_mode: 'host', host_origin: location.origin,
    gp_api: location.origin + API, from: 'app-center', runtime: 'web', app_version: '0.1.0' })
  // 从服务端受保护接口读取班级上下文，避免把学号或不可信 query 透传给游戏。
  try {
    const context = await api('/me/play-context')
    if (current !== session || token !== generation || routeSeq !== myLaunch) return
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
  if (current !== session || token !== generation || routeSeq !== myLaunch) return
  const mount = { id, frame, ticket, timer: setTimeout(() => {
    if (active === mount) {
      leaveGameRoute()
      status('未获得可信会话，已关闭游戏。')
    }
  }, 22000) }
  active = mount
  attachEmbeddedHudInset(frame)
  frame.src = '/games/' + id + '/index.html?' + params
  $('frame').replaceChildren(frame)
}

function leaveGameRoute() {
  closeGame()
  if (location.hash.startsWith('#/play/')) {
    history.replaceState({ gameId: null }, '', location.pathname + location.search)
  }
  void refreshRecords()
}

window.addEventListener('popstate', syncRouteFromLocation)
window.addEventListener('hashchange', syncRouteFromLocation)

function syncRouteFromLocation() {
  const id = currentGameFromHash()
  if (id && session) {
    if (currentRouteGameId !== id || (!active && $('frame').childElementCount === 0)) void routeGame(id, { replace: true })
  } else if (currentRouteGameId || active) {
    closeGame()
    void refreshRecords()
  }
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
  } else if (m.type === msg('exit')) {
    leaveGameRoute()
  } else if (m.type === msg('mode')) {
    if (m.mode === 'verified') {
      clearTimeout(mount.timer)
      mount.frame.style.visibility = 'visible'
      launchStatus('可信会话已建立 · 正式成绩与积分以服务端结算为准')
    } else {
      leaveGameRoute()
      status('未获得可信会话，已关闭游戏。')
    }
  }
})

async function startSigninFlow(auto = false) {
  if (loginPending || session) return
  loginPending = true
  $('signin').disabled = true
  setSigninLabel(auto ? '正在为你自动登录…' : '正在唤起 Mini-HBUT…')
  status('')
  showGate('正在登录', auto ? '正在唤起 Mini-HBUT 授权确认…' : '正在连接 Mini-HBUT 授权服务…')
  try {
    await sdk.login({ autoRetry: auto })
    setSigninLabel('等待你确认授权…')
    setTimeout(() => {
      if (!session && loginPending) {
        loginPending = false
        $('signin').disabled = false
        setSigninLabel('使用 Mini-HBUT 登录')
        hideGate()
        status('若确认弹窗未出现，可手动点击上方按钮登录。')
        void pollUntilAuthenticated({ silent: true })
      }
    }, 5000)
  } catch {
    hideGate()
    setSigninLabel('使用 Mini-HBUT 登录')
    status('认证服务暂不可用，请稍后重试。')
    $('signin').disabled = false
    loginPending = false
  }
}

$('signin').addEventListener('click', () => { void startSigninFlow(false) })

let loginPolling = false
async function pollUntilAuthenticated(options = {}) {
  const silent = options.silent === true
  if (loginPolling) return
  loginPolling = true
  const startedAt = Date.now()
  try {
    const deadline = startedAt + (silent ? 60000 : 90000)
    while (Date.now() < deadline && !session && !loggingOut) {
      const delay = Date.now() - startedAt < 8000 ? 600 : 2000
      await new Promise(r => setTimeout(r, delay))
      if (document.visibilityState !== 'visible' || session || loggingOut) continue
      try {
        const state = await sdk.getSession()
        if (state?.authenticated) {
          applySessionState(state)
          $('login').hidden = true; $('workspace').hidden = false; $('logout').hidden = false
          status('')
          showGate('授权成功，正在进入', '正在同步积分、班级与排行榜…')
          await loadWorkspace()
          hideGate({ sweep: true })
          return
        }
      } catch { /* 单次请求超时（SDK 8s AbortController）后继续重试 */ }
    }
  } finally {
    loginPolling = false
    if (!session) {
      hideGate()
      setSigninLabel('使用 Mini-HBUT 登录')
      $('signin').disabled = false
      loginPending = false
      if (silent) status('')
    }
  }
}

$('logout').addEventListener('click', async () => {
  loggingOut = true
  showGate('正在退出登录', '正在清理当前账号的本地展示…', 1)
  try {
    await sdk.logout()
    lock('已退出登录。再次进入游戏需要重新使用 Mini-HBUT 批准。')
  } catch {
    lock('退出请求未确认，已关闭当前游戏并清除本地展示；请在安全网络下重试。')
  } finally {
    loggingOut = false
    hideGate()
  }
})

$('refresh').addEventListener('click', refreshRecords)
$('points-refresh').addEventListener('click', refreshRecords)
$('points-retry').addEventListener('click', refreshRecords)
$('rank-game').addEventListener('change', refreshClassicBoard)
$('back-to-panel').addEventListener('click', leaveGameRoute)
$('board-view').addEventListener('change', event => {
  const global = event.target.value === 'global'
  $('classic-board').hidden = global
  $('global-board').hidden = !global
})
for (const button of document.querySelectorAll('[data-scope]')) {
  button.addEventListener('click', async () => {
    const scope = button.dataset.scope
    userChoseScope = true
    boardScope = scope
    syncScopeTabs()
    if (scope === 'class' && !String(playContext.class_name || '').trim()) {
      await loadPlayContext()
    }
    void refreshClassicBoard()
  })
}

async function initialize() {
  initGridBackdrop()
  const url = new URL(location.href)
  const cameFromCallback = url.pathname === '/auth/callback' || Boolean(url.searchParams.get('code'))
  const auth = url.searchParams.get('auth')
  if (cameFromCallback || auth) {
    url.searchParams.delete('code')
    url.searchParams.delete('state')
    if (auth) url.searchParams.delete('auth')
    if (cameFromCallback) url.searchParams.set('container', 'miniapp')
    const cleanPath = cameFromCallback ? '/' : url.pathname
    history.replaceState(null, '', cleanPath + (url.searchParams.size ? '?' + url.searchParams : '') + url.hash)
  }

  showGate(cameFromCallback ? '授权成功，正在登录' : '正在登录', cameFromCallback ? '正在加载你的游戏数据…' : '正在核验校园身份')
  setupGlassUI()

  try {
    const state = await sdk.getSession()
    if (!state.authenticated) {
      hideGate()
      lock(auth === 'denied' ? '你已取消授权，点击按钮可重新登录。'
        : auth ? '授权未完成，点击按钮重新登录。' : '')
      if (isNativeMiniAppContainer() && !auth) {
        await new Promise(r => setTimeout(r, 250))
        void startSigninFlow(true)
      }
      return
    }
    applySessionState(state)
    $('login').hidden = true; $('workspace').hidden = false; $('logout').hidden = false
    status('')
    const initialGame = currentGameFromHash()
    await Promise.race([
      loadWorkspace(),
      new Promise(resolve => setTimeout(resolve, 4500))
    ])
    if (initialGame) await routeGame(initialGame, { replace: true })
    hideGate({ sweep: true })
  } catch (error) {
    hideGate()
    lock(error?.status === 401 || error?.status === 403
      ? '会话已失效，请重新使用 Mini-HBUT 授权。'
      : '连接服务失败，请点击下方按钮重试。')
  }
}

initialize()
