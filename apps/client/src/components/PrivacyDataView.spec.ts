import { readFileSync } from 'node:fs'
import { compile, createRenderer, nextTick, ssrContextKey } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { afterEach, expect, it, vi } from 'vitest'
import PrivacyDataView from './PrivacyDataView.vue'
import { showToast } from '../utils/toast'
import { getPrivacyChoice, legacyPrivacyKeys, setPrivacyAccount } from '../utils/privacy_options'

vi.mock('./templates', () => ({ TPageHeader: { render: () => null } }))
vi.mock('../utils/external_link', () => ({ openExternal: vi.fn() }))
vi.mock('../utils/local_data_wipe', () => ({ wipeAllLocalUserData: vi.fn() }))
vi.mock('../utils/toast', () => ({ showToast: vi.fn() }))
vi.mock('../utils/app_i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }), tf: (key: string) => key
}))

type Button = Record<string, unknown> & { onClick: () => void }

// 让 Vue 实际渲染并更新按钮，宿主只保留元素属性，不打开外链或加载应用。
function mountControls() {
  const buttons: Button[] = []
  const renderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
    createElement: tag => {
      const el = {} as Button
      if (tag === 'button') buttons.push(el)
      return el
    },
    patchProp: (el, key, _, value) => { el[key] = value },
    createText: () => ({}), createComment: () => ({}),
    insert: () => {}, remove: () => {}, setText: () => {}, setElementText: () => {},
    parentNode: () => null, nextSibling: () => null
  })
  // Vitest 的 Node 环境只给组件附加 ssrRender，交互测试使用同一模板编译客户端 render。
  const { descriptor } = parse(readFileSync('src/components/PrivacyDataView.vue', 'utf8'))
  const render = compile(descriptor.template!.content, {
    bindingMetadata: compileScript(descriptor, { id: 'privacy' }).bindings,
    prefixIdentifiers: true
  })
  const app = renderer.createApp({ ...PrivacyDataView, render })
  app.provide(ssrContextKey, {})
  app.mount({})
  const controls = buttons.filter(el => el.role === 'switch')
  return {
    controls,
    state: () => controls.map(el => el['aria-checked']),
    clearCache: () => buttons[buttons.indexOf(controls[1]) + 1].onClick(),
    unmount: () => app.unmount()
  }
}

afterEach(() => {
  setPrivacyAccount('')
  vi.unstubAllGlobals()
})

it('实际点击两个开关、清缓存、重新进入、切号和登出时显示当前选择', async () => {
  const store = new Map<string, string>([[legacyPrivacyKeys.cloudSync, '1'], ['cache:fixture', '1']])
  vi.stubGlobal('localStorage', {
    get length() { return store.size },
    key: (i: number) => [...store.keys()][i],
    setItem: (k: string, v: string) => store.set(k, v),
    getItem: (k: string) => store.get(k) ?? null,
    removeItem: (k: string) => store.delete(k)
  })
  setPrivacyAccount('2024000001')
  const first = mountControls()
  expect(first.state()).toEqual([false, false])
  first.controls[0].onClick()
  await nextTick()
  expect(first.state()).toEqual([true, false])
  expect(showToast).toHaveBeenLastCalledWith('privacy.choiceOn')
  first.controls[1].onClick()
  await nextTick()
  expect(first.state()).toEqual([true, true])
  first.controls[0].onClick()
  expect(showToast).toHaveBeenLastCalledWith('privacy.choiceOff')
  first.clearCache()
  expect(store.has('cache:fixture')).toBe(false)
  expect(store.get(legacyPrivacyKeys.cloudSync)).toBe('1')
  first.unmount()
  const second = mountControls()
  expect(second.state()).toEqual([false, true])
  setPrivacyAccount('2024000002')
  await nextTick()
  expect(second.state()).toEqual([false, false])
  expect(getPrivacyChoice('usageStats')).toBeNull()
  setPrivacyAccount('2024000001')
  await nextTick()
  expect(second.state()).toEqual([false, true])
  setPrivacyAccount('')
  await nextTick()
  expect(second.controls.every(el => el.disabled)).toBe(true)
  second.unmount()
})
