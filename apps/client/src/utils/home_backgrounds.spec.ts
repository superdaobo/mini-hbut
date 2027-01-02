import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createHomeBackgroundController, createHomeBackgroundPainter, HOME_BACKGROUND_CONFIG_URL,
  HOME_BACKGROUND_STATE_KEY, readHomeBackgroundState, resolveInitialBackground, resolveInitialSkyStyle, validateHomeBackgroundPayload
} from './home_backgrounds'

const native = vi.hoisted(() => ({ isTauriRuntime: vi.fn(() => false), invokeNative: vi.fn() }))
vi.mock('../platform/native', () => native)
const base = 'https://raw.gitcode.com/mini-hbut/bg/raw/main/images/'
const url = (n: number, t = 'day') => base + n + '-' + t + '.webp'
const photo = (n: number, theme: string) => ({ id: theme + n, url: url(n, theme), sha256: 'a'.repeat(64),
  bytes: 2048, width: 1920, height: 1080 })
function config(n = 3) {
  return { schema_version: 1, revision: n, daily_key: '2026-12-' + String(n).padStart(2, '0'), location_id: 'zhiyuan',
    refresh_mode: 'daily_once', poll_after_s: 300, active: { day: photo(n, 'day'), night: photo(n, 'night') } }
}
const ok = (body: unknown, tag = '"v3"') => new Response(JSON.stringify(body), { status: 200, headers: { ETag: tag } })
function memory() {
  const map = new Map<string, string>()
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, v: string) => { map.set(key, v) } }
}
function prior(n: number, theme = 'day') {
  const cfg = config(n)
  return { id: theme + n, url: url(n, theme), locationId: cfg.location_id, dailyKey: cfg.daily_key, revision: n, savedAt: 150 }
}
function seeded(day = 2, night = 0) {
  const s = memory()
  s.setItem(HOME_BACKGROUND_STATE_KEY, JSON.stringify({ lastGood: { day: day ? prior(day) : null, night: night ? prior(night, 'night') : null },
    lastRevision: Math.max(day, night), etag: '"old"', lastCheckedAt: 100 }))
  return s
}
function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (e: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const settle = async () => { for (let i = 0; i < 12; ++i) await Promise.resolve() }
type C = ReturnType<typeof createHomeBackgroundController>
let controllers: C[] = [], win: EventTarget, doc: EventTarget & { visibilityState: string }, dark: boolean
function event(enabled?: boolean) {
  const e = Object.assign(new Event('hbu-night-mode-changed'), { detail: enabled === undefined ? undefined : { enabled } })
  win.dispatchEvent(e)
}
function setup(s = memory(), fetcher: typeof fetch = vi.fn(async () => ok(config())),
  loader: (src: string) => Promise<void> = vi.fn(async () => {})) {
  const onDisplayChange = vi.fn()
  const c = createHomeBackgroundController({ storage: s, fetchImpl: fetcher, loadImageImpl: loader, onDisplayChange })
  controllers.push(c)
  return { c, s, loader, fetcher, show: onDisplayChange, last: () => onDisplayChange.mock.lastCall?.[0],
    state: () => readHomeBackgroundState(s) }
}
beforeEach(() => {
  vi.useFakeTimers()
  dark = false; win = new EventTarget()
  doc = Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { contains: () => dark } } })
  vi.stubGlobal('window', win); vi.stubGlobal('document', doc)
})
afterEach(() => {
  controllers.forEach(c => c.stop()); controllers = []
  vi.unstubAllGlobals(); vi.useRealTimers(); vi.clearAllMocks()
})

describe('每日成对背景契约', () => {
  it('离线演示在首屏、切换昼夜与恢复前台时只使用内置图，不加载或覆盖真实会话的远程缓存', async () => {
    const storage = seeded(2, 2)
    const original = storage.getItem(HOME_BACKGROUND_STATE_KEY)
    const onDisplayChange = vi.fn()
    const fetchImpl = vi.fn(async () => ok(config()))
    const loadImageImpl = vi.fn(async () => {})
    const controller = createHomeBackgroundController({
      bundledOnly: true, storage, fetchImpl, loadImageImpl, onDisplayChange
    })
    controllers.push(controller)
    controller.start()
    expect(onDisplayChange.mock.lastCall?.[0].url).toContain('campus-day.webp')
    event(true)
    expect(onDisplayChange.mock.lastCall?.[0].url).toContain('campus-dusk.webp')
    controller.acceptConfig(validateHomeBackgroundPayload(config())!)
    doc.dispatchEvent(new Event('visibilitychange'))
    await controller.refresh()
    await vi.advanceTimersByTimeAsync(310_000)
    expect(onDisplayChange).toHaveBeenCalledTimes(2)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(loadImageImpl).not.toHaveBeenCalled()
    expect(storage.getItem(HOME_BACKGROUND_STATE_KEY)).toBe(original)
  })

  it('顶层同一地点适用于没有 location_id 的两个素材；闰日接受', () => {
    const cfg = validateHomeBackgroundPayload({ ...config(), daily_key: '2028-02-29' })
    expect(cfg?.active.night.location_id).toBe('zhiyuan')
    expect(cfg?.active.day.url).toBe(url(3))
  })
  it.each([
    ['sha256', 'A'.repeat(64)], ['sha256', 'a'.repeat(63)], ['url', 'http://raw.gitcode.com/mini-hbut/bg/a'],
    ['url', 'https://raw.gitcode.com.evil.test/mini-hbut/bg/a'], ['url', 'https://raw.gitcode.com/other/bg/a'],
    ['url', 'https://x@raw.gitcode.com/mini-hbut/bg/a'], ['location_id', 'other'], ['id', '  '],
    ['bytes', 1023], ['bytes', 5 * 1024 * 1024 + 1], ['width', 0], ['height', 10001], ['width', 1.5]
  ])('拒绝坏素材 %s=%s', (field, v) => {
    const cfg = config()
    Object.assign(cfg.active.night, { [field]: v })
    expect(validateHomeBackgroundPayload(cfg)).toBeNull()
  })
  it.each([['daily_key', '2026-02-30'], ['daily_key', '2026-2-01'], ['location_id', ''],
    ['schema_version', 2], ['revision', 0], ['revision', 3.4], ['active', { day: {} }], ['refresh_mode', 'hourly']])(
    '拒绝坏配置 %s', (field, v) => { expect(validateHomeBackgroundPayload({ ...config(), [field as string]: v })).toBeNull() })
  it.each([[1, 60], [60, 60], [100, 100], [99000, 3600], [undefined, 300]])('轮询 %s → %s 秒', (v, expected) => {
    expect(validateHomeBackgroundPayload({ ...config(), poll_after_s: v })?.poll_after_s).toBe(expected)
  })
  it('坏 JSON、非法缓存 URL、禁写环境均可回退', async () => {
    const s = memory(); s.setItem(HOME_BACKGROUND_STATE_KEY, '{')
    expect(readHomeBackgroundState(s).lastGood.day).toBeNull()
    s.setItem(HOME_BACKGROUND_STATE_KEY, JSON.stringify({ lastGood: { day: { ...prior(2), url: 'javascript:void(0)' } } }))
    expect(resolveInitialBackground('day', s)).toContain('campus-day.webp')
    const denied = { getItem: () => { throw new Error() }, setItem: () => { throw new Error() } }
    const { c, last } = setup(denied); c.start(); await c.refresh(); await settle()
    expect(last().url).toBe(url(3))
  })
})

describe('首页背景控制器（所有请求均为 mock）', () => {
  it('新装首帧内置图，预加载后才切换；只保存当前昼夜槽元数据', async () => {
    const h = setup()
    h.c.start(); expect(h.last()).toMatchObject({ url: expect.stringContaining('campus-day.webp'), animate: false })
    await h.c.refresh(); await settle()
    expect(h.last()).toMatchObject({ url: url(3), theme: 'day', animate: true })
    expect(h.state()).toMatchObject({ lastRevision: 3, etag: '"v3"', lastGood: { day: { id: 'day3' }, night: null } })
    expect(h.s.getItem(HOME_BACKGROUND_STATE_KEY)).not.toContain('sha256')
    expect(h.fetcher).toHaveBeenCalledWith(HOME_BACKGROUND_CONFIG_URL, expect.objectContaining({ method: 'GET', credentials: 'omit' }))
  })
  it('第三天首次启动先显示第二天；新图 Promise 未完成不闪屏，成功后提交', async () => {
    const wait = deferred<void>()
    const h = setup(seeded(), undefined, vi.fn(src => src === url(2) ? Promise.resolve() : wait.promise))
    h.c.start(); expect(h.last()).toMatchObject({ url: url(2), animate: false })
    await h.c.refresh()
    expect(h.show).toHaveBeenCalledTimes(1); expect(h.state().lastGood.day).toEqual(prior(2))
    wait.resolve(); await settle()
    expect(h.last()).toMatchObject({ previousUrl: url(2), url: url(3), animate: true })
    expect(h.state().lastRevision).toBe(3)
  })
  it('审核未就绪保持旧图和 ETag，按 30 秒、2 分钟、5 分钟退避', async () => {
    let failures = 0
    const loader = vi.fn(async (src: string) => { if (src === url(3) && ++failures <= 3) throw new Error('not ready') })
    const h = setup(seeded(), vi.fn(async () => ok({ ...config(), poll_after_s: 3600 })), loader)
    h.c.start(); await h.c.refresh()
    expect(h.last().url).toBe(url(2)); expect(h.state().etag).toBe('"old"')
    await vi.advanceTimersByTimeAsync(29999); expect(failures).toBe(1)
    await vi.advanceTimersByTimeAsync(1); expect(failures).toBe(2)
    await vi.advanceTimersByTimeAsync(120000); expect(failures).toBe(3); expect(h.state().lastRevision).toBe(2)
    await vi.advanceTimersByTimeAsync(300000); expect(h.last().url).toBe(url(3))
  })
  it.each(['404', 'invalid JSON', 'invalid pair', 'offline'])('%s：保留之前两张好图', async failure => {
    const f = vi.fn(async () => {
      if (failure === 'offline') throw new Error()
      if (failure === '404') return new Response(null, { status: 404 })
      if (failure === 'invalid JSON') return new Response('{')
      return ok({ ...config(), location_id: '' })
    })
    const h = setup(seeded(2, 2), f)
    h.c.start(); await h.c.refresh()
    expect(h.last().url).toBe(url(2)); expect(h.state().lastGood).toEqual({ day: prior(2), night: prior(2, 'night') })
  })
  it('旧图缓存被逐出且不可达时只回退同主题内置图，不清除元数据', async () => {
    dark = true
    const h = setup(seeded(2, 2), vi.fn(async () => new Response(null, { status: 404 })), vi.fn(async () => { throw new Error() }))
    h.c.start(); expect(h.last().url).toBe(url(2, 'night'))
    await h.c.refresh()
    expect(h.last().url).toContain('campus-dusk.webp'); expect(h.state().lastGood.night).toEqual(prior(2, 'night'))
  })
  it('昼夜严格隔离：事件立即换槽；迟到的白天加载不覆盖夜晚', async () => {
    const day = deferred<void>(), night = deferred<void>()
    const h = setup(seeded(), undefined, vi.fn(src => src === url(3) ? day.promise : src === url(3, 'night') ? night.promise : Promise.resolve()))
    h.c.start(); await h.c.refresh()
    event(true); expect(h.last()).toMatchObject({ theme: 'night', url: expect.stringContaining('campus-dusk.webp'), animate: false })
    day.resolve(); await settle(); expect(h.state().lastGood.day).toEqual(prior(2))
    night.resolve(); await settle(); expect(h.last().url).toBe(url(3, 'night')); expect(h.state().lastGood.day).toEqual(prior(2))
    dark = false; event(); expect(h.last()).toMatchObject({ theme: 'day', url: url(2), animate: false })
  })
  it('拒绝旧 revision；相同 ID+URL 升版只改元数据，不重载', async () => {
    const same = config(4); same.active.day = config(3).active.day
    const f = vi.fn().mockResolvedValueOnce(ok(config())).mockResolvedValueOnce(ok(config(2))).mockResolvedValueOnce(ok(same))
    const h = setup(memory(), f)
    h.c.start(); await h.c.refresh(); await settle(); await h.c.refresh(); expect(h.state().lastRevision).toBe(3)
    await h.c.refresh()
    expect(h.loader).toHaveBeenCalledTimes(1); expect(h.show).toHaveBeenCalledTimes(2)
    expect(h.state().lastGood.day).toMatchObject({ dailyKey: '2026-12-04', revision: 4, url: url(3) })
  })
  it('304 只更新时间，不再取图；回前台超过 60 秒才检查', async () => {
    const f = vi.fn().mockResolvedValueOnce(ok(config())).mockImplementation(async () => new Response(null, { status: 304 }))
    const h = setup(memory(), f)
    h.c.start(); await h.c.refresh(); await settle()
    const savedAt = h.state().lastGood.day?.savedAt
    doc.dispatchEvent(new Event('visibilitychange')); expect(f).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60001); doc.dispatchEvent(new Event('visibilitychange')); await h.c.refresh()
    expect(f.mock.calls[1][1].headers['If-None-Match']).toBe('"v3"')
    expect(h.loader).toHaveBeenCalledTimes(1); expect(h.state().lastGood.day?.savedAt).toBe(savedAt)
    expect(h.state().lastCheckedAt).toBe(Date.now())
  })
  it('冷启动 304 在途时切到尚无缓存的夜图，重新无条件取完整对', async () => {
    const wait = deferred<Response>(), f = vi.fn().mockReturnValueOnce(wait.promise).mockResolvedValueOnce(ok(config(2)))
    const h = setup(seeded(2), f)
    h.c.start(); event(true); expect(h.last().url).toContain('campus-dusk.webp')
    wait.resolve(new Response(null, { status: 304 })); await settle(); await h.c.refresh(); await settle()
    expect(f.mock.calls[1][1].headers['If-None-Match']).toBeUndefined()
    expect(h.state().lastGood.night?.url).toBe(url(2, 'night'))
  })
  it('条件头预检被拒时用同一超时预算回退普通 GET', async () => {
    const f = vi.fn().mockRejectedValueOnce(new TypeError('preflight blocked')).mockResolvedValueOnce(ok(config()))
    const h = setup(seeded(), f); h.c.start(); await h.c.refresh(); await settle()
    expect(f.mock.calls[0][1].headers['If-None-Match']).toBe('"old"')
    expect(f.mock.calls[1][1].headers['If-None-Match']).toBeUndefined()
    expect(f.mock.calls[0][1].signal).toBe(f.mock.calls[1][1].signal)
    expect(h.last().url).toBe(url(3))
  })
  it('较新的配置会淘汰尚未下载完的旧图', async () => {
    const a = deferred<void>(), b = deferred<void>()
    const h = setup(memory(), vi.fn().mockResolvedValueOnce(ok(config())).mockResolvedValueOnce(ok(config(4))),
      vi.fn(src => src === url(3) ? a.promise : b.promise))
    h.c.start(); await h.c.refresh(); await h.c.refresh()
    b.resolve(); await settle(); a.resolve(); await settle()
    expect(h.last().url).toBe(url(4)); expect(h.state().lastRevision).toBe(4)
  })
  it('停止后在途 JSON、图片、订阅和退避全部失效', async () => {
    const image = deferred<void>(), network = deferred<Response>()
    const h = setup(seeded(), vi.fn().mockResolvedValueOnce(ok(config())).mockReturnValueOnce(network.promise),
      vi.fn(src => src === url(3) ? image.promise : Promise.resolve()))
    h.c.start(); await h.c.refresh()
    const late = h.c.refresh(); h.c.stop()
    image.resolve(); network.resolve(ok(config(4))); await late; await settle()
    event(true); await vi.advanceTimersByTimeAsync(3600000)
    expect(h.state().lastGood.day).toEqual(prior(2)); expect(h.show).toHaveBeenCalledTimes(1); expect(h.fetcher).toHaveBeenCalledTimes(2)
  })
})

describe('真实加载方式和绘制代次', () => {
  it('默认图片加载器不设 crossOrigin，以 onload + decode 完成作为就绪信号', async () => {
    const decode = deferred<void>()
    class StubImage {
      static items: StubImage[] = []
      constructor() { StubImage.items.push(this) }
      src = ''; onload?: () => void
      decode() { return decode.promise }
      set crossOrigin(_v: string) { throw new Error('不应设置 crossOrigin') }
    }
    vi.stubGlobal('Image', StubImage)
    const show = vi.fn(), c = createHomeBackgroundController({ storage: memory(), onDisplayChange: show, fetchImpl: vi.fn(async () => ok(config())) })
    controllers.push(c); c.start(); await c.refresh()
    expect(StubImage.items[0].src).toBe(url(3))
    StubImage.items[0].onload?.(); await settle(); expect(show).toHaveBeenCalledTimes(1)
    decode.resolve(); await settle(); expect(show.mock.lastCall?.[0].url).toBe(url(3))
  })
  it('Tauri Web 请求失败时使用现有 JSON IPC，无请求头则不假造 ETag', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    native.isTauriRuntime.mockReturnValueOnce(true); native.invokeNative.mockResolvedValueOnce(config())
    const s = memory(), show = vi.fn(), c = createHomeBackgroundController({ storage: s, onDisplayChange: show, loadImageImpl: async () => {} })
    controllers.push(c); c.start(); await c.refresh(); await settle()
    expect(native.invokeNative).toHaveBeenCalledWith('fetch_remote_json', { url: HOME_BACKGROUND_CONFIG_URL })
    expect(readHomeBackgroundState(s).etag).toBeNull(); expect(show.mock.lastCall?.[0].url).toBe(url(3))
  })
  it('真正交叉淡入，新图 400ms 后升为唯一底图；快速切换不覆写新一代，减少动态时直接换图', async () => {
    const props = new Map<string, string>(), classes = new Set<string>()
    const root = { style: { setProperty: (k: string, v: string) => props.set(k, v), removeProperty: (k: string) => props.delete(k) },
      classList: { add: (k: string) => classes.add(k), remove: (k: string) => classes.delete(k) }, offsetWidth: 380 } as unknown as HTMLElement
    const p = createHomeBackgroundPainter(root)
    const paint = (a: number, b: number, animate: boolean) => p.display({ theme: 'day', previousUrl: url(a), url: url(b), animate })
    paint(1, 2, false); p.clearUnderlay(); paint(2, 3, true)
    expect(props.get('--home-sky')).toContain(url(2)); expect(classes.has('home-sky-fading')).toBe(true)
    expect(props.get('--home-sky-next')).toContain(url(3))
    await vi.advanceTimersByTimeAsync(300); paint(3, 4, true); await vi.advanceTimersByTimeAsync(100)
    expect(props.get('--home-sky')).toContain(url(3)); expect(props.get('--home-sky-next')).toContain(url(4))
    await vi.advanceTimersByTimeAsync(300)
    expect(props.get('--home-pocket-image')).toContain(url(4)); expect(props.has('--home-sky-next')).toBe(false)
    Object.assign(win, { matchMedia: () => ({ matches: true }) }); paint(4, 5, true)
    expect(classes.size).toBe(0); expect(props.get('--home-sky')).toContain(url(5)); p.stop()
  })
  it('#1591 跨天回归：首帧样式直接为昨天图，启动到今天的图就绪前绝不出现内置默认图，且只有一次淡入', async () => {
    // 1. Vue setup 阶段同步计算的首帧 CSS 变量必须是昨天的图，而不是内置插画
    const initial = resolveInitialSkyStyle('day', seeded(2))
    expect(initial['--home-sky']).toContain(url(2))

    const todayImg = deferred<void>()
    const h = setup(seeded(2), undefined, vi.fn(src => src === url(3) ? todayImg.promise : Promise.resolve()))
    h.c.start()
    await h.c.refresh()

    // 2. 今天的新图尚未加载完成前，从未展示过内置默认插画
    const urlsBeforeToday = h.show.mock.calls.map(c => c[0].url as string)
    expect(urlsBeforeToday.every(u => !u.includes('campus-day.webp') && !u.includes('campus-dusk.webp'))).toBe(true)
    expect(h.last()).toMatchObject({ url: url(2), animate: false })

    // 3. 今天的新图加载完成后只执行一次平滑淡入
    todayImg.resolve()
    await settle()
    expect(h.last()).toMatchObject({ previousUrl: url(2), url: url(3), animate: true })
    expect(h.show).toHaveBeenCalledTimes(2)

    // 4. painter 绘制远程图时不会写入内置图 underlay
    const props = new Map<string, string>()
    const root = { style: { setProperty: (k: string, v: string) => props.set(k, v), removeProperty: (k: string) => props.delete(k) },
      classList: { add: () => {}, remove: () => {} }, offsetWidth: 380 } as unknown as HTMLElement
    const p = createHomeBackgroundPainter(root)
    p.display({ theme: 'day', previousUrl: url(2), url: url(2), animate: false })
    expect(props.has('--home-sky-underlay')).toBe(false)
    p.stop()
  })
  it('#1591 竞态场景：昨天的预加载比今天的新图晚完成时，绝不能回跳昨天图', async () => {
    const slowYesterday = deferred<void>()
    const fastToday = deferred<void>()
    // 让昨天图 preload 缓慢，今天图快速完成
    const loader = vi.fn((src: string) => {
      if (src === url(2)) return slowYesterday.promise
      if (src === url(3)) return fastToday.promise
      return Promise.resolve()
    })
    const h = setup(seeded(2), undefined, loader)
    h.c.start()
    await h.c.refresh()
    expect(h.last().url).toBe(url(2))
    // 今天图先完成
    fastToday.resolve()
    await settle()
    expect(h.last()).toMatchObject({ url: url(3), animate: true })
    // 昨天图此时才慢吞吞完成（例如浏览器重新解码）
    slowYesterday.resolve()
    await settle()
    expect(h.last().url).toBe(url(3))
    expect(h.show).toHaveBeenCalledTimes(2)
  })
  it('#1591 防多实例串写：组件重挂载后旧控制器在途结果不得覆盖新控制器或回写旧快照', async () => {
    const s = seeded(2)
    const slowNet = deferred<Response>()
    const oldShow = vi.fn(), newShow = vi.fn()
    const c1 = createHomeBackgroundController({ storage: s, fetchImpl: vi.fn(() => slowNet.promise), loadImageImpl: async () => {}, onDisplayChange: oldShow })
    controllers.push(c1)
    c1.start()
    // 模拟组件重挂载创建第二个控制器并拉到今天的图
    const c2 = createHomeBackgroundController({ storage: s, fetchImpl: vi.fn(async () => ok(config(3))), loadImageImpl: async () => {}, onDisplayChange: newShow })
    controllers.push(c2)
    c2.start()
    await c2.refresh()
    await settle()
    expect(readHomeBackgroundState(s).lastRevision).toBe(3)
    // 旧控制器的慢请求此时才返回昨天的配置或触发回调
    slowNet.resolve(ok(config(2)))
    await slowNet.promise
    await settle()
    expect(readHomeBackgroundState(s).lastRevision).toBe(3)
    expect(newShow.mock.lastCall?.[0].url).toBe(url(3))
  })
})
