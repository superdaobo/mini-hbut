import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRenderer, nextTick, ref } from 'vue'
import { accountAction, currentAccount } from './accountApi'
import { applicationError, proposal, useDeveloper } from './developer'
import { readFileSync } from 'node:fs'
import { compileScript, parse } from 'vue/compiler-sfc'
import { transformSync } from 'esbuild'
import * as vue from 'vue'
import * as api from './accountApi'
import * as developer from './developer'
import * as locale from '../../utils/app_i18n'
import * as native from '../../platform/native'

vi.mock('./accountApi', () => ({ accountAction: vi.fn(), currentAccount: vi.fn() }))
vi.mock('../../platform/native', () => ({ getCurrentNativeWindow: async () => null }))
vi.mock('../../utils/app_i18n', () => ({ useLocale: () => ({ t: (key: string) => key, locale: 'zh-CN' }) }))

const owner = ref('synthetic-a')
const send = vi.mocked(accountAction)
const application = {
  name: '测试应用', description: '示例', operator: '合成团队',
  launch_url: 'https://example.invalid/app', callback: 'https://example.invalid/callback',
  purposes: { openid: '识别用户', display_profile: '显示昵称' }
}
const identity = { app_id: 'app-example', version: 4 }
const entry = {
  ...identity, state: 'approved', proposal: application, live: application, listed: true,
  sandbox_id: 'sandbox-demo', sandbox_callback: 'http://localhost:3000/callback', sandbox_ready: true,
  live_id: 'live-demo', stats: { sandbox: { total: 8, errors: 2 }, live: { total: 20, errors: 1 } },
  recent: [{ at: 100, env: 'sandbox', outcome: 'ok' }], audit: [{ at: 99, action: 'submit', version: 4 }]
}
const listed = { ok: true, apps: [entry] }
const rotated = { ok: true, app: { ...entry, version: 5 }, secret: 'synthetic-once' }
const view = vi.fn()

async function manage() {
  const d = useDeveloper(view, vi.fn())
  send.mockResolvedValueOnce(listed)
  await d.refresh()
  d.choose(identity.app_id)
  return d
}

beforeEach(() => {
  owner.value = 'synthetic-a'
  vi.resetAllMocks()
  vi.mocked(currentAccount).mockImplementation(() => owner.value)
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('unexpected network') }))
})
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

describe('开发者申请和管理', () => {
  it('归并按类统计的错误，兼容旧数字且不展示未知错误原文', async () => {
    const d = useDeveloper(view, vi.fn())
    send.mockResolvedValueOnce({ ok: true, apps: [{ ...entry, stats: {
      sandbox: { total: 9, errors: { invalid_client: 1, invalid_scope: 2, internal_detail: 1 } },
      live: { total: 12, errors: 0 }
    } }] })
    await d.refresh()
    expect(d.apps.value?.[0].stats.sandbox).toEqual({
      total: 9, errors: 4, categories: { invalid_client: 1, invalid_scope: 2, other: 1 }
    })
    expect(d.apps.value?.[0].stats.live).toEqual({ total: 12, errors: 0 })
  })

  it('未获得当前主窗身份不调用命令', async () => {
    owner.value = ''
    await useDeveloper(view, vi.fn()).refresh()
    expect(send).not.toHaveBeenCalled()
  })

  it.each(['http://example.invalid/cb', 'https://other.invalid/cb', 'https://example.invalid:123/cb',
    'https://example.invalid/cb?', 'https://example.invalid/cb#', 'https://name@example.invalid/cb',
    'https://example.invalid/cb?x=1', 'https://example.invalid/cb#test'])('拒绝不合规正式回调 %s', callback => {
    expect(applicationError({ ...application, callback })).toBe('urlError')
  })

  it('空列表可创建，仅提交填写的权限，申请增项携带当前版本并防止连点', async () => {
    const d = useDeveloper(view, vi.fn())
    send.mockResolvedValueOnce({ ok: true, apps: [] })
    await d.refresh()
    expect(send).toHaveBeenCalledWith('developer/action', { action: 'list' })
    d.edit()
    d.draft.value = proposal(application)
    d.draft.value.purposes.openid = ' '
    await d.submit()
    expect(d.notice.value).toBe('purposeRequired')
    d.draft.value.purposes.openid = ' 识别用户 '
    send.mockResolvedValueOnce({ ok: true, app: { ...entry, state: 'pending', live: null } })
    await Promise.all([d.submit(), d.submit()])
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith('developer/action', { action: 'create', ...application })
    expect(d.app.value?.state).toBe('pending')
    d.edit()
    d.draft.value.purposes.profile_bio = ' '
    await d.submit()
    expect(send).toHaveBeenCalledTimes(2)
    d.draft.value.purposes.profile_bio = '展示简介'
    send.mockResolvedValueOnce({ ok: true, app: { ...entry, version: 5, state: 'pending' } })
    await d.submit()
    expect(send).toHaveBeenLastCalledWith('developer/action', {
      action: 'submit', ...identity, ...application, purposes: { ...application.purposes, profile_bio: '展示简介' }
    })
    expect(d.app.value?.version).toBe(5)
  })

  it('版本冲突后必须手动刷新，不能自动重试写入', async () => {
    const d = await manage()
    d.begin('disable', 'live')
    d.cancel()
    expect(send).toHaveBeenCalledTimes(1)
    d.begin('disable', 'live')
    send.mockResolvedValueOnce({ ok: false, reason: 'version_conflict' })
    await d.confirm()
    expect(send).toHaveBeenLastCalledWith('developer/action', { action: 'disable', ...identity, env: 'live' })
    expect(d.notice.value).toBe('conflict')
    d.begin('rotate', 'sandbox')
    await d.confirm()
    expect(send).toHaveBeenCalledTimes(2)
    send.mockResolvedValueOnce({ ok: true, apps: [{ ...entry, version: 9 }] })
    await d.refresh()
    expect(d.app.value?.version).toBe(9)
    d.begin('disable', 'sandbox')
    send.mockResolvedValueOnce({ ok: true })
    await d.confirm()
    expect(send.mock.lastCall?.[1]).toEqual({ action: 'disable', app_id: identity.app_id, version: 9, env: 'sandbox' })
    expect(d.needsRefresh.value).toBe(true)
  })

  it('沙箱回调只传给对应环境，密钥不进入应用状态，停用和列表回包不能打开密钥弹窗', async () => {
    const d = await manage()
    d.begin('rotate', 'sandbox')
    send.mockResolvedValueOnce(rotated)
    await d.confirm()
    expect(send.mock.lastCall?.[1]).toEqual({ action: 'rotate', ...identity, env: 'sandbox', sandbox_callback: entry.sandbox_callback })
    expect(view).toHaveBeenCalledWith(rotated.secret)
    expect(JSON.stringify(d.apps.value)).not.toContain(rotated.secret)
    d.begin('rotate', 'live')
    send.mockResolvedValueOnce({ ok: true, secret: 'second-synthetic', app: { ...entry, version: 6 } })
    await d.confirm()
    expect(send.mock.lastCall?.[1]).toEqual({ action: 'rotate', app_id: identity.app_id, version: 5, env: 'live' })
    d.begin('disable', 'live')
    send.mockResolvedValueOnce(rotated)
    await d.confirm()
    expect(view).toHaveBeenCalledTimes(2)
  })

  it('只发沙箱测试消息，无回调外联，不回显凭据或服务端报错正文', async () => {
    const d = await manage()
    d.begin('probe', 'live')
    expect(d.operation.value).toBeUndefined()
    d.begin('probe', 'sandbox')
    d.requested.value.push('display_profile')
    const fake = 'synthetic-probe'
    send.mockResolvedValueOnce({ ok: true, probe: { sample: { nickname: '同学' } } })
    await d.confirm(fake)
    expect(send.mock.lastCall?.[1]).toEqual({
      action: 'probe', ...identity, secret: fake, callback: entry.sandbox_callback, scopes: ['openid', 'display_profile']
    })
    expect(JSON.parse(d.sample.value)).toEqual({ nickname: '同学' })
    for (const result of [{ ok: false, reason: fake }, { ok: true, probe: { sample: { secret: fake } } }]) {
      d.begin('probe', 'sandbox')
      send.mockResolvedValueOnce(result)
      await d.confirm(fake)
      expect(d.sample.value).toBe('')
      expect(d.notice.value).toBe('probeFailed')
      expect(view).not.toHaveBeenCalled()
    }
  })

  it.each(['suspend', 'switch', 'dispose'])('轮换中途 %s 不接收迟到密钥', async reason => {
    const d = await manage()
    d.begin('rotate', 'sandbox')
    send.mockResolvedValueOnce(rotated)
    const pending = d.confirm()
    if (reason === 'switch') owner.value = 'synthetic-b'
    else if (reason === 'dispose') d.dispose()
    else d.suspend()
    await pending
    expect(view).not.toHaveBeenCalled()
  })
})

// 用 Vue 内存渲染器实际点击组件并派发宿主事件，不依赖浏览器扩展或额外 DOM 包。
// Vitest 在 Node 默认只产出 SSR 模板，这里按仓库组件测试方式编译客户端模板。
function clientComponent() {
  const source = readFileSync(new URL('./DeveloperCenter.vue', import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename: 'DeveloperCenter.vue' })
  const script = compileScript(descriptor, { id: 'developer-test', inlineTemplate: true })
  const code = transformSync(script.content, { loader: 'ts', format: 'cjs', target: 'es2020' }).code
  const modules: Record<string, unknown> = {
    vue, './accountApi': api, './developer': developer,
    '../../utils/app_i18n': locale, '../../platform/native': native
  }
  const mod = { exports: {} as { default: vue.Component } }
  new Function('require', 'module', 'exports', code)((name: string) => modules[name], mod, mod.exports)
  return mod.exports.default
}
const DeveloperCenter = clientComponent()

class ElementStub extends EventTarget {
  children: ElementStub[] = []
  parent: ElementStub | null = null
  props: Record<string, unknown> = {}
  style = {}
  value = ''
  open = false
  constructor(readonly tag: string, public textContent = '') { super() }
  showModal() { this.open = true }
  close() { this.open = false }
  all(): ElementStub[] { return [this, ...this.children.flatMap(n => n.all())] }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(n => n !== this)
    this.parent = null
  }
}

const renderer = createRenderer<ElementStub, ElementStub>({
  createElement: tag => new ElementStub(tag),
  createText: value => new ElementStub('text', value),
  createComment: () => new ElementStub('comment'),
  insert(node, parent, anchor) {
    node.remove()
    node.parent = parent
    parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, node)
  },
  remove: node => node.remove(),
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  patchProp(node, key, _previous, next) { node.props[key] = next },
  setText(node, value) { node.textContent = value },
  setElementText(node, value) { node.textContent = value; node.children = [] }
})

async function openDetails() {
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  const root = new ElementStub('root')
  const component = renderer.createApp(DeveloperCenter)
  const find = (tag: string, text = '') => root.all().find(n => n.tag === tag &&
    n.all().map(x => x.textContent).join('').includes(text))!
  async function press(node: ElementStub, handler = 'onClick') {
    const run = node.props[handler] as (event: Event) => unknown
    await run(new Event('click'))
    await nextTick()
  }
  send.mockResolvedValueOnce(listed)
  component.mount(root)
  await nextTick()
  await nextTick()
  await press(find('button', entry.app_id))
  return { component, find, press }
}

it('不支持弹窗时不提交轮换', async () => {
  const { component, find, press } = await openDetails()
  Object.defineProperty(find('dialog'), 'showModal', { value: undefined })
  await press(find('button', 'developer.rotate'))
  await press(find('form'), 'onSubmit')
  expect(send).toHaveBeenCalledTimes(1)
  expect(find('p', 'developer.upgrade')).toBeDefined()
  component.unmount()
})

it('测试表单只提交合成输入，立即清空，样例在切后台时清除', async () => {
  const { component, find, press } = await openDetails()
  await press(find('button', 'developer.probe'))
  const input = find('form').all().find(node => node.props.type === 'password')!
  input.value = 'synthetic-input'
  send.mockResolvedValueOnce({ ok: true, probe: { sample: { nickname: '测试样例' } } })
  await press(find('form'), 'onSubmit')
  expect(input.value).toBe('')
  expect(send.mock.lastCall?.[1]).toMatchObject({ action: 'probe', ...identity, scopes: ['openid'] })
  expect(find('pre', '测试样例')).toBeDefined()
  window.dispatchEvent(new Event('pagehide'))
  await nextTick()
  expect(find('pre')).toBeUndefined()
  component.unmount()
})

it.each(['close', 'blur', 'pagehide', 'visibilitychange', 'switch', 'unmount'])('组件交互 %s 清除一次性显示', async event => {
  const { component, find, press } = await openDetails()
  send.mockResolvedValueOnce(rotated)
  await press(find('button', 'developer.rotate'))
  await press(find('form'), 'onSubmit')
  const modal = find('dialog')
  const output = find('code')
  expect(modal.open).toBe(true)
  expect(output.textContent).toBe(rotated.secret)
  if (event === 'close') await press(find('button', 'developer.close'))
  else if (event === 'switch') owner.value = 'new'
  else if (event === 'unmount') component.unmount()
  else if (event === 'visibilitychange') {
    Object.assign(document, { hidden: true })
    document.dispatchEvent(new Event(event))
  } else window.dispatchEvent(new Event(event))
  expect(output.textContent).toBe('')
  expect(modal.open).toBe(false)
  if (event !== 'unmount') component.unmount()
})
