import { onActivated, onBeforeUnmount, onDeactivated, onMounted, watch, type Ref } from 'vue'
import campusDay from '../features/home/campus-day.webp'
import campusDusk from '../features/home/campus-dusk.webp'
import { isTauriRuntime, invokeNative } from '../platform/native'
import { NIGHT_MODE_CHANGED_EVENT } from './night_mode'

export const HOME_BACKGROUND_CONFIG_URL = 'https://mini.hbut.site/school/home-backgrounds.json'
export const HOME_BACKGROUND_STATE_KEY = 'hbu_home_bg_state_v1'
export type Theme = 'day' | 'night'
const bundled = { day: campusDay, night: campusDusk }
// 当前唯一允许驱动首页背景显示的控制器令牌（防止组件重挂载产生多个实例互相写回旧图）。
let currentActiveToken: symbol | null = null
type Slots<T> = Record<Theme, T>
type Store = Pick<Storage, 'getItem' | 'setItem'>
type Entry = { id: string; url: string; location_id: string; sha256: string; bytes: number; width: number; height: number }
export type HomeBackgroundConfig = {
  schema_version: 1; revision: number; daily_key: string; location_id: string
  refresh_mode: 'daily_once'; poll_after_s: number; active: Slots<Entry>
}
export type SavedBg = { id: string; url: string; locationId: string; dailyKey: string; revision: number; savedAt: number }
type State = { lastGood: Slots<SavedBg | null>; lastRevision: number; etag: string | null; lastCheckedAt: number }
export type DisplayChange = { url: string; theme: Theme; animate: boolean; previousUrl: string }
type Options = {
  bundledOnly?: boolean
  fetchImpl?: typeof fetch; loadImageImpl?: (url: string) => Promise<void>; storage?: Store | null
  onDisplayChange: (info: DisplayChange) => void
  onInitialImageReady?: () => void
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const integer = (v: unknown, lo: number, hi = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi
const name = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const validDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const date = new Date(v + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === v
}
const imageUrl = (v: unknown): v is string => {
  if (typeof v !== 'string' || /[\s"'\\]/u.test(v)) return false
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && u.hostname === 'raw.gitcode.com' && !u.port && !u.username && !u.password &&
      u.pathname.startsWith('/mini-hbut/bg/') && u.pathname.length > '/mini-hbut/bg/'.length
  } catch { return false }
}
const entry = (v: unknown, location: string): Entry | null => {
  if (!record(v) || !name(v.id) || !imageUrl(v.url) || (v.location_id !== undefined && v.location_id !== location) ||
      typeof v.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(v.sha256) || !integer(v.bytes, 1024, 5 * 1024 * 1024) ||
      !integer(v.width, 1, 10000) || !integer(v.height, 1, 10000)) return null
  // 规范公开接口的地点在顶层；如素材另带地点，必须与顶层完全一致。
  return { id: v.id, url: v.url, location_id: location, sha256: v.sha256, bytes: v.bytes, width: v.width, height: v.height }
}
export function validateHomeBackgroundPayload(v: unknown): HomeBackgroundConfig | null {
  if (!record(v) || v.schema_version !== 1 || !integer(v.revision, 1) || !validDate(v.daily_key) ||
      !name(v.location_id) || !record(v.active) || (v.refresh_mode !== undefined && v.refresh_mode !== 'daily_once')) return null
  const day = entry(v.active.day, v.location_id), night = entry(v.active.night, v.location_id)
  if (!day || !night) return null
  return { schema_version: 1, revision: v.revision, daily_key: v.daily_key, location_id: v.location_id,
    refresh_mode: 'daily_once', poll_after_s: typeof v.poll_after_s === 'number' && Number.isFinite(v.poll_after_s)
      ? Math.min(3600, Math.max(60, Math.trunc(v.poll_after_s))) : 300, active: { day, night } }
}
function defaultStore(): Store | null { try { return globalThis.localStorage ?? null } catch { return null } }
const saved = (v: unknown): SavedBg | null => record(v) && name(v.id) && imageUrl(v.url) && validDate(v.dailyKey) &&
  name(v.locationId) && integer(v.revision, 1) && integer(v.savedAt, 0)
  ? { id: v.id, url: v.url, dailyKey: v.dailyKey, locationId: v.locationId, revision: v.revision, savedAt: v.savedAt } : null
const safeTag = (s: unknown) => typeof s === 'string' && s.length <= 256 && /^(W\/)?"[\x21\x23-\x7E]*"$/.test(s) ? s : null
export function readHomeBackgroundState(storage = defaultStore()): State {
  const blank: State = { lastGood: { day: null, night: null }, lastRevision: 0, etag: null, lastCheckedAt: 0 }
  try {
    const raw: unknown = JSON.parse(storage?.getItem(HOME_BACKGROUND_STATE_KEY) || 'null')
    if (!record(raw) || !record(raw.lastGood)) return blank
    const day = saved(raw.lastGood.day), night = saved(raw.lastGood.night)
    return { lastGood: { day, night }, lastRevision: Math.max(day?.revision ?? 0, night?.revision ?? 0,
      integer(raw.lastRevision, 0) ? raw.lastRevision : 0), etag: safeTag(raw.etag),
      lastCheckedAt: integer(raw.lastCheckedAt, 0) ? raw.lastCheckedAt : 0 }
  } catch { return blank }
}
export const resolveInitialBackground = (theme: Theme, storage = defaultStore()) =>
  readHomeBackgroundState(storage).lastGood[theme]?.url ?? bundled[theme]
const cssUrl = (url: string) => 'url(' + JSON.stringify(url) + ')'

// 同步计算 Vue 首帧模板即可使用的 CSS 变量：在首次 DOM 绘制前就把上一份好图设为当前底图，
// 避免浏览器先画 CSS 默认内置插画、随后脚本启动再替换为昨天图造成的闪切。
export function resolveInitialSkyStyle(theme: Theme, storage = defaultStore()): Record<string, string> {
  const url = resolveInitialBackground(theme, storage)
  return { '--home-sky': cssUrl(url), '--home-pocket-image': cssUrl(url) }
}
const documentTheme = (): Theme => typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'night' : 'day'

// 图床没有 ACAO：仅使用普通图片加载和浏览器原生缓存，不取 Blob、不设置 crossOrigin。
const loadImage = (url: string): Promise<void> => new Promise((resolve, reject) => {
  const img = new Image()
  img.onload = () => { if (typeof img.decode === 'function') img.decode().then(resolve, reject); else resolve() }
  img.onerror = () => reject(new Error('背景图片尚不可用'))
  img.src = url
})
type ConfigResponse = { unchanged: true } | { unchanged: false; body: unknown; etag: string | null }
async function requestConfig(tag: string | null, signal: AbortSignal, override?: typeof fetch): Promise<ConfigResponse> {
  const fetcher = override ?? globalThis.fetch
  const web = (etag: string | null) => fetcher(HOME_BACKGROUND_CONFIG_URL, { method: 'GET', credentials: 'omit', cache: 'no-store', signal,
    headers: etag ? { Accept: 'application/json', 'If-None-Match': etag } : { Accept: 'application/json' } })
  let response: Response
  try {
    // 原生 fetch_remote_json(url) 只返回 JSON，不暴露响应头/304。优先走 Web 条件请求。
    try { response = await web(tag) }
    catch (err) {
      // 部分旧网关不允许 If-None-Match 的跨域预检；同一超时预算内退回一次普通 GET。
      if (!tag || signal.aborted) throw err
      response = await web(null)
    }
  } catch (err) {
    if (override || signal.aborted || !isTauriRuntime()) throw err
    return { unchanged: false, body: await invokeNative('fetch_remote_json', { url: HOME_BACKGROUND_CONFIG_URL }), etag: null }
  }
  if (response.status === 304 && tag) return { unchanged: true }
  if (response.status !== 200) throw new Error('背景配置不可用')
  return { unchanged: false, body: await response.json(), etag: safeTag(response.headers.get('etag')) }
}

export function createHomeBackgroundController(options: Options) {
  // 离线演示不加载上次真实会话缓存的远程图片，也不覆盖其配置。
  const storage = options.bundledOnly ? null : options.storage === undefined ? defaultStore() : options.storage
  // 在 start() 时再次同步最新持久化快照，避免控制器实例创建于前、真正启动于后时读到陈旧 lastGood。
  let state = readHomeBackgroundState(storage)
  const activeToken = Symbol('home-bg-active')
  currentActiveToken = activeToken
  const preload = options.loadImageImpl ?? loadImage
  const ready: Partial<Slots<string>> = {}
  let theme = documentTheme(), shown = '', running = false, generation = 0, imageEpoch = 0, themeEpoch = 0, lastAttemptAt = 0
  let config: HomeBackgroundConfig | null = null, configTag: string | null = null, pending = '', unreadable = ''
  let poll: ReturnType<typeof setTimeout> | undefined, retry: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined, flight: Promise<void> | undefined, deadline: ReturnType<typeof setTimeout> | undefined
  const persist = () => { try { storage?.setItem(HOME_BACKGROUND_STATE_KEY, JSON.stringify(state)) } catch { /* 无权限时仍用内存 */ } }
  function show(url: string, animate: boolean, force = false) {
    // 防过期控制器覆盖：若模块内已有更新的控制器接管显示，本实例的所有异步回调均不得再改背景。
    if (currentActiveToken !== activeToken) return
    const previousUrl = shown
    shown = url
    if (force || previousUrl !== url) options.onDisplayChange({ theme, url, previousUrl, animate })
  }
  function resetImage() { ++imageEpoch; pending = ''; clearTimeout(retry) }
  function commit(cfg: HomeBackgroundConfig, savedAt = Date.now()) {
    if (currentActiveToken !== activeToken) return
    const pair = cfg.active[theme]
    // 落盘前合并磁盘上其他实例写入的更高 revision，防止旧实例把昨天的元数据覆盖回 localStorage。
    const disk = readHomeBackgroundState(storage)
    if (disk.lastRevision > cfg.revision) {
      if (disk.lastGood.day) state.lastGood.day = disk.lastGood.day
      if (disk.lastGood.night) state.lastGood.night = disk.lastGood.night
      if (disk.lastRevision > state.lastRevision) {
        state.lastRevision = disk.lastRevision
        state.etag = disk.etag
      }
      persist()
      return
    }
    state.lastGood[theme] = { id: pair.id, url: pair.url, dailyKey: cfg.daily_key, locationId: cfg.location_id,
      revision: cfg.revision, savedAt }
    state.lastRevision = cfg.revision
    // 验证器只与已提交的好图一起落盘：下载失败后即使重启，也不会因 304 错过新图。
    state.etag = configTag
    persist()
  }
  function applyTarget() {
    if (!config || !running || currentActiveToken !== activeToken) return
    const target = config.active[theme], last = state.lastGood[theme]
    const key = JSON.stringify([theme, target.id, target.url])
    if (last?.id === target.id && last.url === target.url && unreadable !== target.url) {
      if (pending) resetImage()
      commit(config, last.savedAt)
      return
    }
    if (pending === key) return
    resetImage()
    pending = key
    const epoch = imageEpoch
    const delays = [30000, 120000, 300000]
    const attempt = async (n: number) => {
      try {
        await preload(target.url)
        if (!running || epoch !== imageEpoch || !config) return
        pending = ''; unreadable = ''
        ready[theme] = target.url
        commit(config)
        show(target.url, true)
      } catch {
        if (!running || epoch !== imageEpoch) return
        // 新图审核期可能暂时 302/403。失败不写 lastGood，不打断当前显示。
        if (n < delays.length) retry = setTimeout(() => { void attempt(n + 1) }, delays[n])
        else pending = ''
      }
    }
    void attempt(0)
  }
  function acceptConfig(cfg: HomeBackgroundConfig, currentTheme: Theme = theme, etag: string | null = null) {
    if (options.bundledOnly || !running || currentActiveToken !== activeToken || currentTheme !== theme) return
    // 与持久化最新 revision 比对，防止读取旧内存快照把高版本覆盖为低版本。
    const disk = readHomeBackgroundState(storage)
    if (cfg.revision < Math.max(state.lastRevision, disk.lastRevision, config?.revision ?? 0)) return
    config = cfg; configTag = safeTag(etag)
    state.lastCheckedAt = Date.now()
    persist()
    applyTarget()
    schedulePoll()
  }
  function selectTheme(next: Theme) {
    theme = next
    ++themeEpoch; resetImage()
    const stamp = themeEpoch, url = state.lastGood[next]?.url
    unreadable = ''
    // 如果屏幕上已经显示的是同一个 URL（例如首帧模板已同步画好 lastGood），force=false 避免触发无意义的重复通知。
    show(url ?? bundled[next], false, shown !== (url ?? bundled[next]))
    if (url && ready[next] !== url) {
      void preload(url).then(() => {
        if (running && stamp === themeEpoch && shown === url) {
          ready[next] = url
          // 注意：此处不得触发新的 show 回调，只标记就绪并清理可能存在的外部过渡状态。
          options.onInitialImageReady?.()
        }
      }, () => {
        if (!running || stamp !== themeEpoch || shown !== url) return
        // URL 元数据不等于持久的图片字节。浏览器缓存被清掉且离线时回内置图，不销毁好图记录。
        unreadable = url
        show(bundled[next], false)
        if (config?.active[next].url === url) applyTarget()
      })
    } else options.onInitialImageReady?.()
    if (config) applyTarget()
  }
  function schedulePoll() {
    clearTimeout(poll)
    if (running) poll = setTimeout(() => { void refresh() }, (config?.poll_after_s ?? 300) * 1000)
  }
  function refresh(): Promise<void> {
    if (options.bundledOnly || !running || currentActiveToken !== activeToken) return Promise.resolve()
    if (flight) return flight
    lastAttemptAt = Date.now()
    const gen = generation, startTheme = theme, abort = new AbortController()
    request = abort
    const tag = state.lastGood[theme]?.revision === state.lastRevision && !unreadable ? state.etag : null
    const timeout = deadline = setTimeout(() => abort.abort(), 8000)
    flight = (async () => {
      try {
        const result = await requestConfig(tag, abort.signal, options.fetchImpl)
        if (!running || currentActiveToken !== activeToken || gen !== generation || abort.signal.aborted) return
        if (result.unchanged) {
          state.lastCheckedAt = Date.now()
          persist()
          // 冷启动只缓存了白天槽时，切到夜晚不能拿白天的 304 当成夜图配置。
          if (startTheme !== theme && !config && state.lastGood[theme]?.revision !== state.lastRevision) {
            flight = undefined
            void refresh()
          }
        } else {
          const cfg = validateHomeBackgroundPayload(result.body)
          if (cfg) acceptConfig(cfg, theme, result.etag)
        }
      } catch { /* 网络/JSON 失败保留当前好图 */ }
      finally {
        clearTimeout(timeout)
        if (gen === generation && request === abort) { flight = undefined; request = undefined; schedulePoll() }
      }
    })()
    return flight
  }
  function onTheme(e: Event) {
    const enabled = (e as CustomEvent<{ enabled?: boolean }>).detail?.enabled
    const next = typeof enabled === 'boolean' ? (enabled ? 'night' : 'day') : documentTheme()
    if (next === theme) return
    selectTheme(next)
    if (!config) void refresh()
  }
  function onVisible() {
    if (document.visibilityState === 'visible' && Date.now() - Math.max(lastAttemptAt, state.lastCheckedAt) > 60000) void refresh()
  }
  function start() {
    if (running) return
    running = true; ++generation
    currentActiveToken = activeToken
    // 重新读取最新本地快照（此时可能其他实例刚提交过新图）。
    state = readHomeBackgroundState(storage)
    selectTheme(documentTheme())
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    if (typeof window !== 'undefined') window.addEventListener(NIGHT_MODE_CHANGED_EVENT, onTheme)
    void refresh()
  }
  function stop() {
    running = false; ++generation; ++themeEpoch; resetImage(); clearTimeout(poll)
    clearTimeout(deadline); request?.abort(); request = undefined; flight = undefined; config = null
    delete ready.day; delete ready.night
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
    if (typeof window !== 'undefined') window.removeEventListener(NIGHT_MODE_CHANGED_EVENT, onTheme)
  }
  return { start, stop, refresh, acceptConfig }
}

// 先在同一个遮罩内淡入新图，完成时把它提升为唯一底图。快速切换或卸载会取消旧回调。
export function createHomeBackgroundPainter(root: HTMLElement) {
  let timer: ReturnType<typeof setTimeout> | undefined, incoming = ''
  const css = (url: string) => 'url(' + JSON.stringify(url) + ')'
  function base(url: string) {
    root.style.setProperty('--home-sky', css(url))
    root.style.setProperty('--home-pocket-image', css(url))
  }
  const clearUnderlay = () => root.style.removeProperty('--home-sky-underlay')
  function finish() {
    clearTimeout(timer)
    if (incoming) { base(incoming); clearUnderlay() }
    incoming = ''
    root.classList.remove('home-sky-fading')
    root.style.removeProperty('--home-sky-next')
  }
  return {
    display(info: DisplayChange) {
      finish()
      if (!info.animate || !info.previousUrl || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        // 直接显示指定图，不再垫内置默认图，避免首屏从内置插画跳回昨天缓存图。
        clearUnderlay()
        base(info.url); return
      }
      incoming = info.url
      root.style.setProperty('--home-sky-next', css(info.url))
      void root.offsetWidth // 必须先落实 opacity:0，下一次样式更新才会产生真正的过渡。
      root.classList.add('home-sky-fading')
      timer = setTimeout(finish, 400)
    },
    clearUnderlay, stop() { finish(); clearUnderlay() }
  }
}

export function useDashboardBackground(root: Ref<HTMLElement | null>, layout: Readonly<Ref<string>>, bundledOnly = false) {
  let active = false, detach: (() => void) | undefined
  // Vue 在缓存页恢复或重新渲染时会重新应用 :style。只在首次插入 DOM 前
  // 写入首帧背景，之后交给 painter，避免切页时恢复成创建页面时的旧图片。
  function beforeMount(el: HTMLElement) {
    const sky = resolveInitialSkyStyle(documentTheme(), bundledOnly ? null : undefined)
    for (const [key, value] of Object.entries(sky)) el.style.setProperty(key, value)
  }
  function sync() {
    const el = root.value
    if (!active || !el || !['glance', 'pocket'].includes(layout.value)) { detach?.(); detach = undefined; return }
    if (detach) return
    const painter = createHomeBackgroundPainter(el)
    const controller = createHomeBackgroundController({
      bundledOnly, onDisplayChange: painter.display, onInitialImageReady: painter.clearUnderlay
    })
    // 单手布局下：实时测量下方白色圆角卡片（.pocket-switch）的顶部位置作为全幅背景层的高度边界，
    // 保证背景图不被整张页面高度拉满放大，而是按自然 16:9 构图完整呈现在顶部风景带内。
    let ro: ResizeObserver | undefined
    let raf = 0
    const measure = () => {
      if (layout.value !== 'pocket') return
      const sw = el.querySelector('.pocket-switch') as HTMLElement | null
      if (!sw) return
      const h = Math.round(sw.getBoundingClientRect().top - el.getBoundingClientRect().top)
      if (h > 80) el.style.setProperty('--pocket-hero-h', h + 'px')
    }
    const scheduleMeasure = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    }
    scheduleMeasure()
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleMeasure)
      ro.observe(el)
    }
    window.addEventListener('resize', scheduleMeasure)
    const stopMeasure = () => { cancelAnimationFrame(raf); ro?.disconnect(); window.removeEventListener('resize', scheduleMeasure) }
    detach = () => { stopMeasure(); controller.stop(); painter.stop() }
    controller.start()
  }
  const enter = () => { active = true; sync() }, leave = () => { active = false; sync() }
  watch([root, layout], sync, { flush: 'post' })
  onMounted(enter); onActivated(enter); onDeactivated(leave); onBeforeUnmount(leave)
  return { beforeMount }
}
