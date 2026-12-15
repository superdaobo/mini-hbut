import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, reactive, shallowRef } from 'vue'
import { useModuleAccess } from './useModuleAccess'
import { createModuleClient } from '../../../samples/account_security/host.js'
import { parsePortalValue, portalRequests } from '../../../samples/account_security/parse.js'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('../../platform/native', () => ({ invokeNative: invoke }))

const IP = 'school.portal_client_ip'
const PAGE = 'school.portal_page_view'
const ORIGIN = 'https://hbut.6661111.xyz'
const OTHER = 'https://alternate.example'
const data = { status: 200, content_type: 'application/json', body: '{"ok":true}', account_scope: 'never-send' }
const scopes: ReturnType<typeof effectScope>[] = []

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function setup() {
  const scope = effectScope()
  scopes.push(scope)
  const ctx = reactive({
    moduleId: 'example', version: '1', channel: 'main', trusted: true,
    accountScope: 'fixture', permissions: [IP, PAGE], frameUrl: ORIGIN + '/modules/demo/',
    remoteManifest: null as null | Record<string, unknown>
  })
  const postMessage = vi.fn()
  const frame = shallowRef({ postMessage } as unknown as Window)
  const access = scope.run(() => useModuleAccess({
    context: () => ({ ...ctx }), frame: () => frame.value,
    allowedOrigins: () => [ORIGIN, OTHER, 'null']
  }))!
  const send = (capability = IP, origin = ORIGIN, source = frame.value) =>
    access.handleModuleFetchMessage({
      origin, source, data: {
        type: 'hbu-module-fetch', capability, request_id: 'test_123',
        url: 'unused', headers: { test: 'unused' }, instance_id: 'forged', account_scope: 'other'
      }
    } as MessageEvent)
  return { access, ctx, send, postMessage, frame, changeWindow: () => { frame.value = {} as Window } }
}

beforeEach(() => {
  invoke.mockReset().mockImplementation(async (command) => {
    if (command === 'module_instance_register') return [IP, PAGE]
    if (command === 'module_session_fetch') return data
  })
})

afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
})

describe('微应用仅使用当前文档的明确授权', () => {
  it('默认不授权，勾选子集并限制传给原生层与模块的字段', async () => {
    const { access, postMessage, send } = setup()
    await access.registerModuleInstance()
    expect(invoke).toHaveBeenCalledWith('module_instance_register', {
      request: expect.objectContaining({ capabilities: [], frameUrl: ORIGIN + '/modules/demo/' })
    })
    expect(access.granted.value).toEqual([])
    await send()
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      ok: false, error: expect.objectContaining({ code: 'MODULE_CAPABILITY_DENIED' })
    }), ORIGIN)
    await access.savePermissions([IP, 'unknown'])
    expect(access.granted.value).toEqual([IP])
    invoke.mockClear()
    await send(PAGE)
    expect(invoke).not.toHaveBeenCalled()
    await send()
    expect(invoke).toHaveBeenCalledWith('module_session_fetch', {
      request: {
        request_id: 'test_123', capability: IP, instance_id: expect.stringMatching(/^inst_[a-f0-9]{32}$/),
        account_scope: 'fixture', query: {}, form: {}
      }
    })
    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'hbu-module-fetch-result', request_id: 'test_123', ok: true, status: 200,
      content_type: data.content_type, body: data.body
    }, ORIGIN)
  })

  it('访客、演示、无权限、未验签的普通页面不向原生层发请求', async () => {
    const { access, ctx, send } = setup()
    ctx.accountScope = ''
    await access.registerModuleInstance()
    expect(access.status.value).toBe('guest')
    await access.savePermissions([IP])
    await send()
    ctx.accountScope = 'fixture'
    ctx.trusted = false
    await access.registerModuleInstance()
    expect(access.status.value).toBe('unverified')
    ctx.permissions = []
    await access.registerModuleInstance()
    expect(access.status.value).toBe('none')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('安卓直开页面仅显示原生验签通过的子集，拒绝未验签清单及旧版空响应', async () => {
    const { access, ctx } = setup()
    ctx.trusted = false
    ctx.remoteManifest = { signature: { value: 'fixture' } }
    invoke.mockRejectedValueOnce('MODULE_NOT_TRUSTED: invalid')
    await access.registerModuleInstance()
    expect(access.status.value).toBe('unverified')
    invoke.mockResolvedValueOnce(undefined)
    await access.registerModuleInstance()
    expect(access.status.value).toBe('error')
    invoke.mockResolvedValueOnce([PAGE])
    await access.registerModuleInstance()
    expect(access.available.value).toEqual([PAGE])
    await access.savePermissions([IP, PAGE])
    expect(access.granted.value).toEqual([PAGE])
  })

  it('只接收当前窗口及其精确来源，拒绝其他白名单来源和不透明来源', async () => {
    const { access, postMessage, send } = setup()
    await access.registerModuleInstance()
    await access.savePermissions([IP])
    invoke.mockClear()
    await send(IP, OTHER)
    await send(IP, ORIGIN, {} as Window)
    await send(IP, 'null')
    expect(invoke).not.toHaveBeenCalled()
    expect(postMessage).not.toHaveBeenCalled()
  })

  it.each(['revoke', 'account', 'frame', 'url', 'version', 'reload', 'unmount', 'clear'])(
    '在途结果作废，旧窗口不会收到内容 (%s)', async (action) => {
      const { access, ctx, postMessage, send, changeWindow } = setup()
      await access.registerModuleInstance()
      await access.savePermissions([IP])
      const pending = deferred<typeof data>()
      invoke.mockReturnValueOnce(pending.promise)
      const response = send()
      expect(invoke).toHaveBeenLastCalledWith('module_session_fetch', expect.anything())
      if (action === 'revoke') await access.savePermissions([])
      if (action === 'account') ctx.accountScope = 'other'
      if (action === 'frame') changeWindow()
      if (action === 'url') ctx.frameUrl += '?reload=1'
      if (action === 'version') ctx.version = '2'
      if (action === 'reload') await access.registerModuleInstance()
      if (action === 'unmount') access.unregisterModuleInstance()
      if (action === 'clear') access.clearAllModuleInstances()
      pending.resolve(data)
      await response
      expect(postMessage).not.toHaveBeenCalled()
      expect(access.granted.value).toEqual([])
    }
  )

  it('异步登记晚于注销完成时，补注销旧实例且不能恢复授权', async () => {
    const { access, ctx } = setup()
    await access.registerModuleInstance()
    const pending = deferred<string[]>()
    invoke.mockReturnValueOnce(pending.promise)
    const save = access.savePermissions([IP])
    const id = invoke.mock.lastCall?.[1].request.instanceId
    ctx.accountScope = 'other'
    pending.resolve([IP, PAGE])
    await save
    expect(invoke).toHaveBeenLastCalledWith('module_instance_unregister', { instanceId: id })
    expect(access.granted.value).toEqual([])
    expect(access.available.value).toEqual([])
  })

  it('保存失败时旧权限也撤销，底层异常不会原样返回模块', async () => {
    const { access, send, postMessage } = setup()
    await access.registerModuleInstance()
    await access.savePermissions([IP])
    invoke.mockRejectedValueOnce(new Error('transport details'))
    await send()
    expect(JSON.stringify(postMessage.mock.calls)).not.toContain('transport details')
    invoke.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'))
    await access.savePermissions([PAGE])
    expect(access.granted.value).toEqual([])
    expect(access.status.value).toBe('error')
  })
})

describe('真实样例页面与宿主交互', () => {
  it('授权之前拒绝调用，无须重载即可单独开放和撤销，查询参数符合原生能力表', async () => {
    const { access, frame, postMessage } = setup()
    const parentOrigin = 'http://tauri.localhost'
    const parent = {
      postMessage: vi.fn((data, targetOrigin) => {
        expect(targetOrigin).toBe(parentOrigin)
        void access.handleModuleFetchMessage({ data, origin: ORIGIN, source: frame.value } as MessageEvent)
      })
    }
    const windowEvents = new EventTarget()
    Object.assign(frame.value, {
      parent, location: { href: ORIGIN + '/modules/demo/?host_origin=' + encodeURIComponent(parentOrigin) },
      addEventListener: windowEvents.addEventListener.bind(windowEvents),
      removeEventListener: windowEvents.removeEventListener.bind(windowEvents)
    })
    postMessage.mockImplementation((message, targetOrigin) => {
      expect(targetOrigin).toBe(ORIGIN)
      for (const origin of [OTHER, parentOrigin]) {
        const data = origin === OTHER ? { ...message, ok: true, body: 'wrong origin' } : message
        windowEvents.dispatchEvent(Object.assign(new Event('message'), { source: parent, data, origin }))
      }
    })
    const client = createModuleClient(frame.value)
    const ip = portalRequests('ip')
    const layout = portalRequests('layout', 1700000000000)
    expect(ip.query).toEqual({})
    expect(layout.query._t).toBe('1700000000')
    expect(Object.keys(layout.query).sort()).toEqual(['_t', 'lang', 'originalUrl', 'pageCode'])
    try {
      await access.registerModuleInstance()
      await expect(client.request(ip.capability, ip.query)).rejects.toMatchObject({ code: 'MODULE_CAPABILITY_DENIED' })
      await access.savePermissions([IP])
      invoke.mockResolvedValueOnce({ ...data, body: '{"data":"192.0.2.1"}' })
      expect(parsePortalValue(await client.request(ip.capability, ip.query), 'ip')).toBe('192.0.2.1')
      await expect(client.request(layout.capability, layout.query)).rejects.toMatchObject({ code: 'MODULE_CAPABILITY_DENIED' })
      await access.savePermissions([PAGE])
      invoke.mockResolvedValueOnce({ ...data, body: '{"data":{"layoutAvailable":true}}' })
      expect(parsePortalValue(await client.request(layout.capability, layout.query), 'layout')).toBe('已配置卡片布局')
      await access.savePermissions([])
      await expect(client.request(layout.capability)).rejects.toMatchObject({ code: 'MODULE_CAPABILITY_DENIED' })
      expect(() => parsePortalValue('{"data":{"id":"private"}}', 'layout')).toThrow('没有可展示')
    } finally {
      client.dispose()
    }
  })
})
