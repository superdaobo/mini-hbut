import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, createSSRApp, h, proxyRefs, ssrContextKey, type SetupContext } from 'vue'
import { renderToString } from 'vue/server-renderer'
import * as wechat from './wechatLink'
import { createWechatLink } from './wechatLink'
import WechatLinkPanel from './WechatLinkPanel.vue'
import { flushWechatPause } from './syncControl'

const { action, current, native, privacy, auth, decode } = vi.hoisted(() => ({
  action: vi.fn(), current: { window: 'main', webview: 'main' }, native: vi.fn(), decode: vi.fn(),
  auth: { verifiedStudentId: 'first' },
  privacy: {
    enabled: true, listeners: new Set<() => void>(),
    pending: null as null | { studentId: string; marker: string }
  }
}))
vi.mock('../account/accountApi', () => ({ accountAction: action }))
vi.mock('../identity/qr/decodeIdentityQrImage', () => ({ decodeIdentityQrImage: decode }))
vi.mock('../../stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('../../utils/privacy_options', () => ({
  getWechatSyncPolicy: () => ({ cloudSyncEnabled: privacy.enabled }),
  pendingWechatPause: () => privacy.pending,
  acknowledgeWechatPause(sent: unknown) {
    if (sent !== privacy.pending) return false
    privacy.pending = null
    return true
  },
  onPrivacyChange(option: string, listener: () => void) {
    if (option === 'cloudSync') privacy.listeners.add(listener)
    return () => privacy.listeners.delete(listener)
  }
}))
vi.mock('../../platform/native', () => ({ isTauriRuntime: native, invokeNative: vi.fn() }))
vi.mock('../../platform/runtime', () => ({ isIOSLike: () => false }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: current.window }) }))
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ label: current.webview }) }))

const fresh = { ok: true, state: 'unlinked' }
const scopes = ['grades', 'schedule']
const linked = { ok: true, state: 'linked', link_id: 'test-link', student_mask: '1***2', scopes }
const paused = { ...linked, state: 'paused' }
function disableSync() {
  privacy.enabled = false
  privacy.pending = { studentId: auth.verifiedStudentId, marker: 'off' }
  privacy.listeners.forEach(listener => listener())
}

function deferred() {
  let finish!: (reply: unknown) => void
  let fail!: (error: Error) => void
  const promise = new Promise((resolve, reject) => { finish = resolve; fail = reject })
  return { promise, finish, fail }
}
const preview = () => ({
  ok: true, state: 'previewed', pairing_id: 'test-request', student_mask: '1***2',
  expires_at: Math.floor(Date.now() / 1000) + 60, scopes
})
async function open() {
  const link = createWechatLink()
  action.mockResolvedValueOnce(fresh)
  await link.refresh()
  return link
}

describe('微信本人关联', () => {
  it('暂停权限只能在明确选择恢复后重新申请', async () => {
    const link = createWechatLink()
    action.mockResolvedValueOnce({ ...linked, state: 'paused' })
    await link.refresh()
    expect(action).toHaveBeenCalledTimes(1)
    expect(link.view.value?.kind).toBe('paused')
    action.mockResolvedValueOnce(linked)
    await link.resume()
    expect(action).toHaveBeenLastCalledWith('wechat/resume', { link_id: linked.link_id })
    expect(link.view.value?.kind).toBe('linked')
  })

  beforeEach(() => {
    vi.useFakeTimers()
    action.mockReset()
    auth.verifiedStudentId = 'first'
    privacy.listeners.clear()
    privacy.pending = null
    privacy.enabled = true
    current.window = current.webview = 'main'
    native.mockReturnValue(true)
    const top = {}
    vi.stubGlobal('window', { self: top, top })
  })

  it.each(['confirm', 'resume'])('%s 在途时关闭同步，必须先等写入再查询并暂停', async kind => {
    const link = createWechatLink()
    action.mockResolvedValueOnce(kind === 'confirm' ? fresh : paused)
    await link.refresh()
    if (kind === 'confirm') {
      action.mockResolvedValueOnce(preview())
      link.code.value = '001234'
      await link.preview()
    }
    const grant = deferred()
    action.mockReturnValueOnce(grant.promise).mockResolvedValueOnce(linked).mockResolvedValueOnce(paused)
    const request = kind === 'confirm' ? link.decide(true) : link.resume()
    disableSync()
    const flush = flushWechatPause()
    await vi.advanceTimersByTimeAsync(16000)
    expect(action.mock.calls.slice(-1)[0]?.[0]).toBe('wechat/' + kind)
    expect(privacy.pending).not.toBeNull()
    grant.finish(linked)
    await request
    expect(await flush).toBe(true)
    expect(action.mock.calls.slice(-2)).toEqual([['wechat/status', {}], ['wechat/pause', { link_id: linked.link_id }]])
    expect(privacy.pending).toBeNull()
    expect(link.view.value).toBeUndefined()
    expect(link.hint.value).not.toContain('已关联')
  })

  it.each(['丢包', '响应不完整'])('恢复%s后旧状态不能清除待暂停，明确暂停成功才可清除', async reason => {
    const link = createWechatLink()
    action.mockResolvedValueOnce(paused)
    await link.refresh()
    const grant = deferred()
    action.mockReturnValueOnce(grant.promise).mockResolvedValueOnce(fresh).mockResolvedValueOnce(paused)
    const request = link.resume()
    disableSync()
    const flush = flushWechatPause()
    if (reason === '丢包') grant.fail(new Error('offline'))
    else grant.finish({ ok: false })
    await request
    expect(await flush).toBe(false)
    expect(await flushWechatPause()).toBe(false)
    expect(privacy.pending).not.toBeNull()
    action.mockResolvedValueOnce(linked).mockResolvedValueOnce(paused)
    expect(await flushWechatPause()).toBe(true)
    expect(privacy.pending).toBeNull()
  })

  it('不同账号互不阻塞，换号后旧恢复回包及排队暂停均无效', async () => {
    const link = createWechatLink()
    action.mockResolvedValueOnce(paused)
    await link.refresh()
    const grant = deferred()
    action.mockReturnValueOnce(grant.promise)
    const request = link.resume()
    disableSync()
    const old = flushWechatPause()
    auth.verifiedStudentId = 'second'
    disableSync()
    action.mockResolvedValueOnce(fresh)
    expect(await flushWechatPause()).toBe(true)
    action.mockResolvedValueOnce({ ...paused, link_id: 'second' })
    await link.refresh()
    grant.finish(linked)
    await request
    expect(await old).toBe(false)
    expect(link.view.value?.id).toBe('second')
    expect(action).toHaveBeenCalledTimes(4)
  })

  it('等待暂停期间保持忙碌，禁止重复刷新，迟到的旧状态不回写', async () => {
    const link = createWechatLink()
    disableSync()
    const pending = deferred()
    action.mockReturnValueOnce(pending.promise)
    const check = link.refresh()
    expect(link.busy.value).toBe(true)
    await link.refresh()
    expect(action).toHaveBeenCalledTimes(1)
    link.reset()
    pending.finish(paused)
    await check
    expect(link.busy.value).toBe(false)
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('选图无 cancel 仍能刷新，先回前台后收到图片也可识别', async () => {
    const doc = Object.assign(new EventTarget(), { hidden: false })
    vi.stubGlobal('document', doc)
    const noop = () => {}
    const node = () => ({})
    const renderer = createRenderer<object, object>({
      createElement: node, createText: node, createComment: node, insert: noop,
      remove: noop, parentNode: () => null, nextSibling: () => null,
      patchProp: noop, setText: noop, setElementText: noop
    })
    type Panel = {
      choose(album: boolean): void
      camera: { click(): void }
      imageSelected(event: unknown): Promise<void>
    }
    let panel!: Panel
    const component = WechatLinkPanel as unknown as { setup(props: object, context: SetupContext): object }
    const app = renderer.createApp({
      ...component,
      setup(props: object, context: SetupContext) {
        panel = proxyRefs(component.setup(props, context)) as Panel
        return () => null
      }
    }, { accountKey: 'first' })
    app.provide(ssrContextKey, {})
    action.mockResolvedValueOnce(fresh).mockResolvedValueOnce(fresh)
    app.mount(node())
    await vi.advanceTimersByTimeAsync(0)
    const click = vi.fn()
    panel.camera = { click }
    const choose = () => {
      panel.choose(false)
      doc.hidden = true
      doc.dispatchEvent(new Event('visibilitychange'))
      doc.hidden = false
      doc.dispatchEvent(new Event('visibilitychange'))
    }
    choose()
    await vi.advanceTimersByTimeAsync(0)
    expect(action).toHaveBeenCalledTimes(2)
    const check = deferred()
    action.mockReturnValueOnce(check.promise).mockResolvedValueOnce(preview())
    choose()
    expect(click).toHaveBeenCalledTimes(2)
    decode.mockResolvedValueOnce({ url: 'QR_test1234' })
    const selected = panel.imageSelected({ target: { files: [{ size: 1, arrayBuffer: async () => new ArrayBuffer(1) }] } })
    expect(decode).not.toHaveBeenCalled()
    check.finish(fresh)
    await selected
    await vi.advanceTimersByTimeAsync(0)
    expect(action).toHaveBeenLastCalledWith('wechat/preview', { pairing_code: 'QR_test1234' })
    app.unmount()
    expect(privacy.listeners.size).toBe(0)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('渲染数字码、拍照和确认分支，预览不回显完整配对串或会话标识', async () => {
    const link = await open()
    vi.spyOn(wechat, 'createWechatLink').mockReturnValue(link)
    const html = () => renderToString(createSSRApp({
      render: () => h(WechatLinkPanel, { accountKey: 'private-session' })
    }))
    const initial = await html()
    expect(initial).toContain('capture="environment"')
    expect(initial).toContain('输入或粘贴数字码')
    expect(initial).not.toContain('确认关联')
    action.mockResolvedValueOnce(preview())
    link.code.value = '001234'
    await link.preview()
    const result = await html()
    for (const text of ['1***2', '码尾 1234', '成绩、课表', '确认关联', '拒绝']) expect(result).toContain(text)
    expect(result).not.toMatch(/001234|private-session|test-request/)
  })

  it('面板需要父页面的账号标识，网页、iframe、非主窗口和非主 webview 都不可发起操作', async () => {
    expect(WechatLinkPanel.props).toHaveProperty('accountKey')
    const link = createWechatLink()
    current.webview = 'external'
    await link.refresh()
    current.webview = 'main'
    current.window = 'other'
    await link.refresh()
    current.window = 'main'
    native.mockReturnValue(false)
    await link.refresh()
    native.mockReturnValue(true)
    vi.stubGlobal('window', { self: {}, top: {} })
    await link.refresh()
    expect(action).not.toHaveBeenCalled()
  })

  it('保留前导零，先核对范围和账号，再按原顺序确认，禁止重复提交', async () => {
    const link = await open()
    link.code.value = ' 001234 '
    action.mockResolvedValueOnce(preview())
    await link.preview()
    expect(action).toHaveBeenLastCalledWith('wechat/preview', { pairing_code: '001234' })
    expect(link.code.value).toBe('')
    expect(link.view.value).toMatchObject({ mask: '1***2', range: '成绩、课表', suffix: '1234' })
    action.mockResolvedValueOnce(linked)
    await Promise.all([link.decide(true), link.decide(true)])
    expect(action).toHaveBeenCalledTimes(3)
    expect(action).toHaveBeenLastCalledWith('wechat/confirm', { pairing_id: 'test-request', scopes, agree: true })
    expect(link.hint.value).toContain('回微信')
    expect(link.ready.value).toBe(false)
  })

  it('扫码不跳转或提交链接，扫码成功可以拒绝', async () => {
    const link = await open()
    await link.scan(async () => 'https://example.invalid/')
    await link.scan(async () => null)
    expect(action).toHaveBeenCalledTimes(1)
    action.mockResolvedValueOnce(preview())
    await link.scan(async () => 'QR_abC0123-xYzaBCdefg12345')
    expect(action).toHaveBeenLastCalledWith('wechat/preview', { pairing_code: 'QR_abC0123-xYzaBCdefg12345' })
    expect(link.view.value?.suffix).toBe('2345')
    action.mockResolvedValueOnce({ ok: true, state: 'denied' })
    await link.decide(false)
    expect(action).toHaveBeenLastCalledWith('wechat/confirm', { pairing_id: 'test-request', scopes, agree: false })
    expect(link.view.value).toBeUndefined()
    expect(link.hint.value).toContain('拒绝')
  })

  it('过期后不能确认，也不会重新申请', async () => {
    const link = await open()
    action.mockResolvedValueOnce(preview())
    link.code.value = '002345'
    await link.preview()
    vi.advanceTimersByTime(61000)
    await link.decide(true)
    expect(link.hint.value).toContain('过期')
    expect(action).toHaveBeenCalledTimes(2)
  })

  it('切换校园账号后旧预览不能回写，新关联二次确认后按编号解绑', async () => {
    const link = await open()
    let finish!: (result: unknown) => void
    action.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    link.code.value = '001234'
    const pending = link.preview()
    link.reset()
    action.mockResolvedValueOnce({ ...linked, state: 'paused' })
    await link.refresh()
    finish(preview())
    await pending
    expect(link.view.value?.kind).toBe('paused')
    await link.decide(true)
    await link.unlink()
    expect(action).toHaveBeenCalledTimes(3)
    link.removing.value = true
    action.mockResolvedValueOnce(fresh)
    await link.unlink()
    expect(action).toHaveBeenLastCalledWith('wechat/unlink', { link_id: 'test-link' })
    expect(link.ready.value).toBe(true)
  })

  it('确认响应丢失时仅手动查状态，超时后的旧响应无效', async () => {
    const link = await open()
    action.mockResolvedValueOnce(preview())
    link.code.value = '123456'
    await link.preview()
    let finish!: (result: unknown) => void
    action.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const pending = link.decide(true)
    vi.advanceTimersByTime(16000)
    expect(link.hint.value).toContain('网络')
    action.mockResolvedValueOnce(linked)
    await link.refresh()
    finish({ ok: false, reason: 'stale_pairing' })
    await pending
    expect(link.view.value?.kind).toBe('linked')
    expect(action.mock.calls.map(([path]) => path)).toEqual(['wechat/status', 'wechat/preview', 'wechat/confirm', 'wechat/status'])
  })

  it.each([
    [{ ok: false, reason: 'wechat_not_configured' }, '尚未配置'],
    [{ ok: false, reason: 'account_required' }, '登录'],
    [{ ...linked, scopes: ['bad'] }, '无法确认'],
    [{ ...linked, student_mask: '123456' }, '无法确认']
  ])('未获有效授权时不显示操作 %j', async (reply, text) => {
    const link = createWechatLink()
    action.mockResolvedValueOnce(reply)
    await link.refresh()
    expect(link.hint.value).toContain(text)
    expect(link.ready.value).toBe(false)
    expect(link.view.value).toBeUndefined()
  })
})
