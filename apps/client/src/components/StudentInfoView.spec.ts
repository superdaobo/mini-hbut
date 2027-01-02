import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { compileScript, parse } from 'vue/compiler-sfc'
import * as vue from 'vue'
import { expect, it, vi } from 'vitest'
import * as profile from '../features/account/profile'
import * as accountApi from '../features/account/accountApi'

vi.mock('../features/account/accountApi', () => ({
  requireSuccess: vi.fn(),
  readFailureNotice: () => 'readError',
  verifyForRead: vi.fn()
}))

// 在 Node 中编译真实客户端模板，使用内存节点，避免访问登录窗口或原生服务。
function component(path: string, modules: Record<string, unknown>) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const { descriptor, errors } = parse(source, { filename: path })
  expect(errors).toEqual([])
  const { content } = compileScript(descriptor, { id: 'student-info', inlineTemplate: true })
  const { code } = transformSync(content, {
    loader: 'ts', format: 'cjs', define: { 'import.meta.env.VITE_API_BASE': '"/local"' },
    supported: { 'dynamic-import': false }
  })
  const mod = { exports: {} as { default: vue.Component } }
  new Function('require', 'module', 'exports', code)((key: string) => modules[key], mod, mod.exports)
  return mod.exports.default
}

class HostNode {
  children: HostNode[] = []
  parent: HostNode | null = null
  props: Record<string, unknown> = {}
  style = {}
  constructor(readonly tag: string, public text = '') {}
  all(): HostNode[] { return [this, ...this.children.flatMap(item => item.all())] }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this)
    this.parent = null
  }
}
const renderer = vue.createRenderer<HostNode, HostNode>({
  createElement: tag => new HostNode(tag),
  createText: text => new HostNode('text', text),
  createComment: () => new HostNode('comment'),
  setText(node, value) { node.text = value },
  setElementText(node, value) { node.text = value; node.children = [] },
  patchProp(node, key, _before, value) { node.props[key] = value },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  remove: node => node.remove(),
  insert(node, parent, anchor) {
    node.remove()
    node.parent = parent
    parent.children.splice(anchor ? parent.children.indexOf(anchor) : parent.children.length, 0, node)
  }
})
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const snapshot = (nickname: string) => ({ nickname, avatar_url: null, bio: null, version: 1 })

async function mount(online = true) {
  const auth = vue.reactive({ studentId: 'syntheticA', sessionVerified: online, isTeacher: false })
  const get = vi.mocked(accountApi.requireSuccess).mockReset().mockResolvedValue(snapshot('first'))
  const fetchWithCache = vi.fn().mockResolvedValue({ data: { success: true, data: { name: 'campus' } } })
  const post = vi.fn().mockResolvedValue({ data: { success: true, data: {} } })
  const invokeNative = vi.fn().mockResolvedValue({})
  const t = (key: string) => key
  const locale = { t, useLocale: () => ({ t, locale: vue.ref('zh-CN') }) }
  const native = { isTauriRuntime: () => true, invokeNative }
  const store = { useAuthStore: () => auth }
  const developer = vi.fn(() => vue.h('span', 'developer-content'))
  const modules: Record<string, unknown> = {
    vue: { ...vue, vModelText: {} },
    '../../utils/app_i18n': locale, '../../platform/native': native, '../../stores/auth': store,
    './profile': profile, './accountApi': { currentAccount: () => auth.studentId },
    '../../config/app_store_policy': { isViewAllowed: () => false },
    './communityImport': {}, './DeveloperCenter.vue': developer,
    '../stores/auth': store, '../utils/app_i18n': locale, '../platform/native': native,
    '../utils/api.js': { fetchWithCache }, '../utils/time.js': {}, axios: { post },
    '../utils/test_account.js': { isTestAccountSession: () => false, isTestAccountStudentId: () => false },
    './templates': { TEmptyState: () => vue.h('span', 'empty') }
  }
  modules['./ProfilePreview.vue'] = component('../features/account/ProfilePreview.vue', modules)
  modules['../features/account/AccountPanel.vue'] = component('../features/account/AccountPanel.vue', modules)
  const view = component('./StudentInfoView.vue', modules)
  const root = new HostNode('root')
  const app = renderer.createApp(() => vue.h(view, { studentId: auth.studentId }))
  app.mount(root)
  await settle()
  const text = () => root.all().map(node => node.text).join(' ')
  async function click(key: string) {
    const button = root.all().find(node => node.tag === 'button' && node.text === key)
    expect(button, key).toBeDefined()
    expect(button!.props.disabled).not.toBe(true)
    ;(button!.props.onClick as () => void)()
    await settle()
  }
  return { app, auth, root, click, text, get, fetchWithCache, invokeNative, post, developer }
}

it('我的只保留个人信息和原授权记录入口', () => {
  const source = readFileSync(new URL('./MeView.vue', import.meta.url), 'utf8')
  expect(source).not.toContain('AccountPanel')
  expect(source.match(/@click="goStudentInfo"/g)).toHaveLength(1)
  expect(source).toContain('@click="handleOpenAuthHistory"')
})

it('默认只加载公开资料，跨区保留草稿，开发者按需加载', async () => {
  const { app, root, get, fetchWithCache, invokeNative, developer, click, text } = await mount()
  expect(get).toHaveBeenCalledExactlyOnceWith('profile/get', {})
  expect(text()).toContain('first')
  expect(text()).toContain('forum.me.setAvatar')
  expect(fetchWithCache).not.toHaveBeenCalled()
  expect(invokeNative).not.toHaveBeenCalled()
  expect(developer).not.toHaveBeenCalled()
  const nickname = root.all().find(n => n.tag === 'input' && n.props.type !== 'file')!
  ;(nickname.props['onUpdate:modelValue'] as (value: string) => void)('draft')
  await click('account.schoolProfile')
  expect(fetchWithCache).toHaveBeenCalledOnce()
  expect(invokeNative).toHaveBeenCalledWith('smart_orientation_profile_blocks', {})
  expect(text()).toContain('campus')
  expect(text()).not.toContain('draft')
  await click('developer.title')
  expect(text()).toContain('developer-content')
  await click('account.profile')
  expect(text()).toContain('draft')
  expect(text()).not.toContain('campus')
  expect(get).toHaveBeenCalledOnce()
  get.mockResolvedValueOnce({ ...snapshot('draft'), version: 2 })
  const form = root.all().find(node => node.tag === 'form')!
  await (form.props.onSubmit as (event: Event) => Promise<void>)(new Event('submit'))
  await settle()
  expect(get).toHaveBeenLastCalledWith('profile/update', { version: 1, nickname: 'draft' })
  expect(text()).toContain('account.saved')
  expect(root.all().find(n => n.props.class === 'notice success')?.props.role).toBe('status')
  app.unmount()
})

it('姓名、证件、迎新联系人及宿舍字段使用对应图标，且打包字体含这些字形', async () => {
  const { app, root, invokeNative, click } = await mount()
  invokeNative.mockResolvedValueOnce({
    mentor: { staffId: 'staff', office: 'office' }, counselor: { phone: 'phone' }, dorm: { bed: 'bed' }
  })
  await click('account.schoolProfile')
  const icons = root.all().filter(n => n.props.class === 'material-symbols-outlined field-icon').map(n => n.text)
  expect(icons.slice(0, 16)).toEqual([
    'badge', 'person', 'person', 'calendar_month', 'school', 'book', 'groups', 'credit_card',
    'diversity_3', 'cake', 'smartphone', 'mail', 'badge', 'meeting_room', 'call', 'bed'
  ])
  const manifest = JSON.parse(readFileSync(new URL('../../scripts/fonts/glyph-manifest.json', import.meta.url), 'utf8'))
  expect(manifest.ligatureNames).toEqual(expect.arrayContaining([...icons, 'photo_camera']))
  app.unmount()
})

it('昵称和签名按字符计数，超限标记对应字段并禁止保存', async () => {
  const { app, root, text } = await mount()
  const nickname = root.all().find(n => n.tag === 'input' && n.props.type !== 'file')!
  const bio = root.all().find(n => n.tag === 'textarea')!
  const save = root.all().find(n => n.props.type === 'submit')!
  for (const [field, limit] of [[nickname, 32], [bio, 160]] as const) {
    const edit = field.props['onUpdate:modelValue'] as (value: string) => void
    edit('🌊'.repeat(limit + 1))
    await vue.nextTick()
    expect(field.props['aria-invalid']).toBe(true)
    expect(text()).toContain('account.invalid')
    expect(save.props.disabled).toBe(true)
    edit('🌊'.repeat(limit))
    await vue.nextTick()
    expect(field.props['aria-invalid']).toBe(false)
    expect(save.props.disabled).toBe(false)
  }
  app.unmount()
})

it('离线时公开资料和开发者给出提示，校方缓存仍可打开', async () => {
  const { app, get, click, text, developer } = await mount(false)
  expect(text()).toContain('account.offline')
  await click('developer.title')
  expect(text()).toContain('account.offline')
  expect(developer).not.toHaveBeenCalled()
  expect(get).not.toHaveBeenCalled()
  await click('account.schoolProfile')
  expect(text()).toContain('campus')
  app.unmount()
})

it('换号卸载原公开资料并丢弃迟到的校方响应', async () => {
  const { app, auth, get, click, text, fetchWithCache } = await mount()
  let finish!: (value: unknown) => void
  fetchWithCache.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await click('account.schoolProfile')
  get.mockResolvedValueOnce(snapshot('second'))
  auth.studentId = 'syntheticB'
  await settle()
  expect(text()).toContain('second')
  expect(text()).not.toContain('first')
  await click('account.schoolProfile')
  finish({ data: { success: true, data: { name: 'previous' } } })
  await settle()
  expect(text()).toContain('campus')
  expect(text()).not.toContain('previous')
  app.unmount()
})
