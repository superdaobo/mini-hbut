import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { describe, expect, it, vi } from 'vitest'
import * as vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import * as grants from '../account/grants'
import { requireSuccess } from '../account/accountApi'
import * as locale from '../../utils/app_i18n'
import { IdentityServiceError } from './types'

vi.mock('../account/accountApi', () => ({ requireSuccess: vi.fn(), readFailureNotice: () => 'readError' }))

// 和开发者中心测试一样，编译客户端模板并在内存中点击，所有请求均使用模拟数据。
function compile(name: string, modules: Record<string, unknown>) {
  const source = readFileSync(new URL(`./views/${name}.vue`, import.meta.url), 'utf8')
  const { descriptor } = parse(source, { filename: name + '.vue' })
  const { content } = compileScript(descriptor, { id: name, inlineTemplate: true })
  const code = transformSync(content, { loader: 'ts', format: 'cjs', target: 'es2020' }).code
  const mod = { exports: {} as { default: vue.Component } }
  new Function('require', 'module', 'exports', code)((id: string) => modules[id], mod, mod.exports)
  return mod.exports.default
}

class NodeStub {
  parent: NodeStub | null = null
  children: NodeStub[] = []
  props: Record<string, unknown> = {}
  constructor(public text = '') {}
  all(): NodeStub[] { return [this, ...this.children.flatMap(child => child.all())] }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this)
    this.parent = null
  }
}

const renderer = vue.createRenderer<NodeStub, NodeStub>({
  createElement: () => new NodeStub(),
  createComment: () => new NodeStub(),
  createText: text => new NodeStub(text),
  setText(node, text) { node.text = text },
  setElementText(node, text) { node.text = text; node.children = [] },
  patchProp(node, key, _old, value) { node.props[key] = value },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  remove: node => node.remove(),
  insert(node, parent, anchor) {
    node.remove()
    node.parent = parent
    parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, node)
  }
})

const grant = {
  app_id: 'sample', name: 'Sample', operator: 'Example', revision: 7,
  scopes: [{ scope: 'openid', purpose: 'Login', fields: ['sub'] }],
  approved_at: 1, expires_at: null, last_used_at: null
}
const tick = async () => { await Promise.resolve(); await vue.nextTick() }

async function mountPage() {
  const auth = vue.reactive({
    studentId: '0000000000', role: 'student', sessionVerified: true, isLoggedIn: true,
    get verifiedStudentId(): string { return this.sessionVerified ? this.studentId : '' }
  })
  const history = vi.fn().mockResolvedValue([{
    request_id: 'old', client: { name: 'OldApp' }, scopes: [], approved_at: '2025-01-01'
  }])
  const api = vi.mocked(requireSuccess).mockReset().mockResolvedValue({ grants: [grant] })
  const modules: Record<string, unknown> = {
    vue, '../../../utils/app_i18n': locale,
    '../../../components/templates': { TPageHeader: () => null, TEmptyState: () => null },
    '../../../stores/auth': { useAuthStore: () => auth },
    '../../../platform/native': { isTauriRuntime: () => true },
    '../../../utils/test_account.js': { isTestAccountSession: () => false, isTestAccountStudentId: () => false },
    '../../../utils/toast': { showToast: vi.fn() },
    '../../account/grants': grants,
    '../types': { IdentityServiceError },
    '../identityService': { fetchAuthHistory: history }
  }
  for (const name of ['DeviceAuthHistory', 'GrantedApps']) {
    modules['./' + name + '.vue'] = { __esModule: true, default: compile(name, modules) }
  }
  const root = new NodeStub()
  const app = renderer.createApp(compile('IdentityAuthHistoryView', modules))
  app.mount(root)
  await tick()
  const text = () => root.all().map(node => node.text).join('')
  const findButton = (label: string) =>
    root.all().find(node => node.props.onClick && node.all().some(child => child.text.trim() === label))
  async function click(label: string) {
    const button = findButton(label)
    expect(button, label).toBeDefined()
    expect(button!.props.disabled).not.toBe(true)
    await (button!.props.onClick as () => unknown)()
    await tick()
  }
  const hasAlert = () => root.all().some(node => node.props.role === 'alert')
  return { api, auth, history, text, click, findButton, hasAlert, app }
}

describe('我的 → 授权记录', () => {
  it('上方无重复入口，下方保留原导航', () => {
    const panel = readFileSync(new URL('../account/AccountPanel.vue', import.meta.url), 'utf8')
    const me = readFileSync(new URL('../../components/MeView.vue', import.meta.url), 'utf8')
    expect(parse(panel).errors).toEqual([])
    expect(panel).not.toMatch(/account\.grants|useGrants/)
    expect(me).toContain('@click="handleOpenAuthHistory"')
    expect(me).toContain("emit('navigate', 'identity_auth_history')")
  })

  it('默认只读新授权，撤回需确认，旧记录只在展开时加载且不受撤回影响', async () => {
    const { api, history, text, click, findButton, app } = await mountPage()
    expect(api).toHaveBeenCalledExactlyOnceWith('grants/list', {})
    expect(text()).toContain('Sample')
    expect(history).not.toHaveBeenCalled()
    await click('当前设备 · 授权记录')
    expect(history).toHaveBeenCalledTimes(1)
    expect(text()).toContain('OldApp')
    await click('撤回授权')
    await click('取消')
    expect(api).toHaveBeenCalledTimes(1)
    await click('撤回授权')
    api.mockResolvedValueOnce({ revoked: true })
    await click('确认跨设备撤回')
    expect(api).toHaveBeenLastCalledWith('grants/revoke', { app_id: 'sample', revision: 7 })
    expect(text()).toContain('暂无已授权应用')
    expect(text()).toContain('撤回授权会在所有设备生效')
    expect(text()).toContain('OldApp')
    expect(findButton('撤回授权')).toBeUndefined()
    await click('当前设备 · 授权记录')
    expect(text()).not.toContain('OldApp')
    app.unmount()
  })

  it('读取失败提供内联重试，撤回结果未知时刷新只查询列表', async () => {
    const { api, text, click, hasAlert, app } = await mountPage()
    api.mockRejectedValueOnce(new Error('read_failed'))
    await click('刷新')
    expect(hasAlert()).toBe(true)
    expect(text()).toContain('加载失败')
    await click('重试')
    expect(hasAlert()).toBe(false)
    expect(text()).toContain('Sample')
    await click('撤回授权')
    api.mockRejectedValueOnce(new Error('unknown'))
    await click('确认跨设备撤回')
    expect(hasAlert()).toBe(true)
    expect(text()).toContain('撤回结果未确认')
    await click('刷新')
    expect(api).toHaveBeenLastCalledWith('grants/list', {})
    expect(api.mock.calls.filter(([action]) => action === 'grants/revoke')).toHaveLength(1)
    app.unmount()
  })

  it('换号销毁待撤回目标和设备列表，失去验证后不展示迟到数据', async () => {
    const { api, auth, text, click, app } = await mountPage()
    await click('当前设备 · 授权记录')
    await click('撤回授权')
    expect(text()).toContain('确认跨设备撤回')
    let finish!: (value: Record<string, unknown>) => void
    api.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    auth.studentId = '0000000001'
    await tick()
    expect(api).toHaveBeenCalledTimes(2)
    expect(text()).not.toMatch(/Sample|OldApp|确认跨设备撤回/)
    auth.sessionVerified = false
    await tick()
    finish({ grants: [grant] })
    await tick()
    expect(text()).toContain('请联网')
    expect(text()).not.toMatch(/Sample|OldApp|确认跨设备撤回/)
    app.unmount()
  })
})
