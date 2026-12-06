import fs from 'node:fs'
import path from 'node:path'
import * as vueRuntime from 'vue'
import { createRenderer, defineComponent, h, nextTick, ref } from 'vue'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { transformSync } from 'esbuild'
import { describe, expect, it, vi } from 'vitest'
import { VIEW_HEALTH_SELECTOR_MAP } from '../app/coordinators/LifecycleCoordinator'

const clientRoot = path.resolve(__dirname, '..')
const projectRoot = path.resolve(clientRoot, '..')

/** 使用 vue/compiler-sfc + esbuild 在无 @vitejs/plugin-vue 的 vitest node 环境下编译真实 SFC 为可执行组件 */
const loadViewErrorBoundaryComponent = () => {
  const filename = path.join(clientRoot, 'components/ViewErrorBoundary.vue')
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor } = parse(source, { filename })
  const compiledScript = compileScript(descriptor, {
    id: 'view-error-boundary-test',
    inlineTemplate: true
  })
  const transformed = transformSync(compiledScript.content, {
    loader: 'ts',
    format: 'cjs',
    target: 'es2020'
  })
  const pushDebugLog = vi.fn()
  const mod: { exports: { default?: unknown } } = { exports: {} }
  const localRequire = (specifier: string) => {
    if (specifier === 'vue') return vueRuntime
    if (specifier.includes('debug_logger')) return { pushDebugLog }
    throw new Error(`unexpected require in ViewErrorBoundary.vue: ${specifier}`)
  }
  const fn = new Function('require', 'module', 'exports', transformed.code)
  fn(localRequire, mod, mod.exports)
  // 若 inlineTemplate 未自动内联 render，则补充编译 template
  const comp = mod.exports.default as Record<string, unknown>
  if (comp && !comp.render && descriptor.template) {
    const tpl = compileTemplate({
      id: 'view-error-boundary-test',
      filename,
      source: descriptor.template.content
    })
    const tplJs = transformSync(tpl.code, { loader: 'js', format: 'cjs', target: 'es2020' })
    const tplMod: { exports: { render?: unknown } } = { exports: {} }
    new Function('require', 'module', 'exports', tplJs.code)(localRequire, tplMod, tplMod.exports)
    comp.render = tplMod.exports.render
  }
  return { component: comp as ReturnType<typeof defineComponent>, pushDebugLog }
}

interface FakeNode {
  kind: 'element' | 'text' | 'comment'
  tag?: string
  text: string
  props: Record<string, unknown>
  listeners: Record<string, Array<(...args: unknown[]) => void>>
  children: FakeNode[]
  parent: FakeNode | null
}

/** 轻量内存 Vue 渲染器，用于在纯 Node vitest 环境实测组件渲染与 onErrorCaptured 行为 */
const createMemoryRenderer = () => {
  const removeFromParent = (node: FakeNode) => {
    const parent = node.parent
    if (!parent) return
    const idx = parent.children.indexOf(node)
    if (idx >= 0) parent.children.splice(idx, 1)
    node.parent = null
  }
  return createRenderer<FakeNode, FakeNode>({
    patchProp(el, key, _prev, next) {
      if (key.startsWith('on') && typeof next === 'function') {
        const evt = key.slice(2).toLowerCase()
        el.listeners[evt] = [next as (...args: unknown[]) => void]
      } else {
        el.props[key] = next
      }
    },
    insert(child, parent, anchor) {
      removeFromParent(child)
      child.parent = parent
      if (anchor) {
        const idx = parent.children.indexOf(anchor)
        if (idx >= 0) {
          parent.children.splice(idx, 0, child)
          return
        }
      }
      parent.children.push(child)
    },
    remove(child) {
      removeFromParent(child)
    },
    createElement(tag) {
      return { kind: 'element', tag, text: '', props: {}, listeners: {}, children: [], parent: null }
    },
    createText(text) {
      return { kind: 'text', text, props: {}, listeners: {}, children: [], parent: null }
    },
    createComment(text) {
      return { kind: 'comment', text, props: {}, listeners: {}, children: [], parent: null }
    },
    setText(node, text) {
      node.text = text
    },
    setElementText(node, text) {
      node.children = [{ kind: 'text', text, props: {}, listeners: {}, children: [], parent: node }]
    },
    parentNode(node) {
      return node.parent
    },
    nextSibling(node) {
      if (!node.parent) return null
      const idx = node.parent.children.indexOf(node)
      return idx >= 0 ? node.parent.children[idx + 1] ?? null : null
    }
  })
}

const collectText = (node: FakeNode): string => {
  if (node.kind === 'text') return node.text
  return node.children.map(collectText).join('')
}

const findElements = (node: FakeNode, pred: (n: FakeNode) => boolean, out: FakeNode[] = []): FakeNode[] => {
  if (node.kind === 'element' && pred(node)) out.push(node)
  for (const child of node.children) findElements(child, pred, out)
  return out
}

describe('白屏兜底与健康检查契约 (#1437)', () => {
  it('VIEW_HEALTH_SELECTOR_MAP 每个视图选择器都能在对应模板中找到真实根节点', () => {
    const viewTemplateMap: Record<string, string> = {
      home: path.join(clientRoot, 'templates/views/Dashboard.html'),
      schedule: path.join(clientRoot, 'components/ScheduleView.vue'),
      classroom: path.join(clientRoot, 'components/ClassroomView.vue'),
      chaoxing_hub: path.join(clientRoot, 'components/ChaoxingHubView.vue'),
      more_module_host: path.join(clientRoot, 'components/MoreModuleHostView.vue'),
      school_website: path.join(clientRoot, 'components/SchoolWebsiteView.vue'),
      more: path.join(clientRoot, 'components/MoreView.vue'),
      me: path.join(clientRoot, 'components/MeView.vue')
    }

    expect(VIEW_HEALTH_SELECTOR_MAP.classroom).toBe('.classroom-page')

    for (const [view, selector] of Object.entries(VIEW_HEALTH_SELECTOR_MAP)) {
      const filePath = viewTemplateMap[view]
      expect(filePath, `缺少 ${view} 对应模板映射`).toBeTruthy()
      const content = fs.readFileSync(filePath, 'utf8')
      const className = selector.replace(/^\./, '')
      expect(
        content.includes(className),
        `视图 ${view} 健康选择器 ${selector} 未在 ${path.basename(filePath)} 中找到`
      ).toBe(true)
    }
  })

  it('ViewErrorBoundary 在真实挂载期拦截子组件异常、展示降级卡片并响应重试/返回首页与切页重置', async () => {
    const { component: ViewErrorBoundary, pushDebugLog } = loadViewErrorBoundaryComponent()
    const shouldCrash = ref(true)
    const viewKey = ref('classroom:0')
    const onRetry = vi.fn(() => {
      shouldCrash.value = false
      viewKey.value = 'classroom:1'
    })
    const onBackHome = vi.fn()

    const UnstableChild = defineComponent({
      name: 'UnstableChild',
      setup() {
        return () => {
          if (shouldCrash.value) {
            throw new Error('simulated render crash')
          }
          return h('div', { class: 'recovered-view' }, '正常内容已恢复')
        }
      }
    })

    const Root = defineComponent({
      setup() {
        return () =>
          h(
            ViewErrorBoundary,
            {
              viewKey: viewKey.value,
              viewName: 'classroom',
              onRetry,
              onBackHome
            },
            {
              default: () => h(UnstableChild)
            }
          )
      }
    })

    const renderer = createMemoryRenderer()
    const container: FakeNode = {
      kind: 'element',
      tag: 'root',
      text: '',
      props: {},
      listeners: {},
      children: [],
      parent: null
    }
    const app = renderer.createApp(Root)
    app.mount(container)
    await nextTick()

    // 1. 子组件抛错后被拦截，渲染可读降级卡片而非白屏
    const fallbackText = collectText(container)
    expect(fallbackText).toContain('页面加载遇到异常')
    expect(fallbackText).toContain('simulated render crash')
    expect(pushDebugLog).toHaveBeenCalled()

    const buttons = findElements(container, (n) => n.tag === 'button')
    const retryBtn = buttons.find((b) => collectText(b).includes('重新加载'))
    const backBtn = buttons.find((b) => collectText(b).includes('返回首页'))
    expect(retryBtn).toBeTruthy()
    expect(backBtn).toBeTruthy()

    // 2. 点击「返回首页」触发 back-home 事件
    backBtn?.listeners.click?.[0]?.()
    expect(onBackHome).toHaveBeenCalledTimes(1)

    // 3. 再次抛错后点击「重新加载」，触发 retry 且组件恢复正常渲染
    shouldCrash.value = true
    viewKey.value = 'classroom:crash-again'
    await nextTick()
    expect(collectText(container)).toContain('simulated render crash')

    const retryBtn2 = findElements(container, (n) => n.tag === 'button').find((b) =>
      collectText(b).includes('重新加载')
    )
    retryBtn2?.listeners.click?.[0]?.()
    await nextTick()
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(collectText(container)).toContain('正常内容已恢复')

    app.unmount()
  })

  it('App.vue 已用 ViewErrorBoundary 包裹主视图渲染区', () => {
    const appSrc = fs.readFileSync(path.join(clientRoot, 'App.vue'), 'utf8')
    expect(appSrc).toContain("import ViewErrorBoundary from './components/ViewErrorBoundary.vue'")
    expect(appSrc).toContain('<ViewErrorBoundary')
    expect(appSrc).toContain('</ViewErrorBoundary>')
  })
})

describe('小游戏 404 自动降级与 Android 小组件暗色/零点刷新契约 (#1436, #1439)', () => {
  it('MoreModuleHostView 在游乐场远端 HTTPS-first 路径调用 probeOpenUrl 并在不可达时按备用源/本地兜底降级', () => {
    const hostSrc = fs.readFileSync(
      path.join(clientRoot, 'components/MoreModuleHostView.vue'),
      'utf8'
    )
    expect(hostSrc).toContain('probeOpenUrl')
    expect(hostSrc).toContain('verifyRemoteFirstAvailability')
    expect(hostSrc).toContain('remoteFallbackOverrideUrl')
    expect(hostSrc).toContain('if (tryClassicFallback())')
  })

  it('Android 小组件包含 drawable-night 暗色背景资源且补丁脚本与零点刷新调度已接线', () => {
    const nightDrawable = path.join(
      projectRoot,
      'android/app/src/main/res/drawable-night/widget_background.xml'
    )
    expect(fs.existsSync(nightDrawable)).toBe(true)
    const nightXml = fs.readFileSync(nightDrawable, 'utf8')
    expect(nightXml).toContain('#E61C1C1E')

    const patchPy = fs.readFileSync(
      path.join(projectRoot, 'scripts/patch_android_widget.py'),
      'utf8'
    )
    expect(patchPy).toContain('res/drawable-night/widget_background.xml')

    const schedulerKt = fs.readFileSync(
      path.join(projectRoot, 'android/app/src/main/java/com/hbut/mini/widget/WidgetRefreshScheduler.kt'),
      'utf8'
    )
    expect(schedulerKt).toContain('fun scheduleMidnightRefresh(')
    expect(schedulerKt).toContain('fun cancelMidnightRefresh(')
    expect(schedulerKt).toContain('setAndAllowWhileIdle(')
  })
})
