// src/features/appCenter/components/HomeRecommendedApps.spec.ts
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { readDarkModeCss } from '../../../utils/test_css_bundle'
import { createRenderer, createSSRApp, h, ref, ssrContextKey } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'

import { ensureLocaleMessages, messages } from '../../../utils/app_i18n'
import {
  BUILTIN_PLAYGROUND_APP_ID,
  buildBuiltinPlaygroundEntry,
  type RecommendedAppEntry
} from '../useAppCenterCatalog'
import HomeRecommendedApps from './HomeRecommendedApps.vue'

interface ExposedHomeRecommendedApps {
  handleSelectApp: (entry: RecommendedAppEntry) => void
  handleOpenMore: () => void
  markIconFailed: (appId: string) => void
}

const extractVisibleText = (html: string): string => {
  let out = ''
  let i = 0
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const endComment = html.indexOf('-->', i + 4)
      i = endComment >= 0 ? endComment + 3 : html.length
      continue
    }
    if (html[i] === '<') {
      const endTag = html.indexOf('>', i + 1)
      out += ' '
      i = endTag >= 0 ? endTag + 1 : html.length
      continue
    }
    out += html[i]
    i += 1
  }
  return out.replace(/\s+/g, ' ').trim()
}

const renderComponent = async (props: Record<string, unknown>) => {
  const app = createSSRApp({
    render: () => h(HomeRecommendedApps, props)
  })
  const html = await renderToString(app)
  return {
    html,
    text: extractVisibleText(html)
  }
}

const mountExposed = (props: Record<string, unknown>) => {
  const exposedRef = ref<ExposedHomeRecommendedApps | null>(null)
  const noopRenderer = createRenderer<Record<string, unknown>, Record<string, unknown>>({
    createElement: () => ({}),
    createText: () => ({}),
    createComment: () => ({}),
    setText: () => {},
    setElementText: () => {},
    insert: () => {},
    remove: () => {},
    parentNode: () => null,
    nextSibling: () => null,
    patchProp: () => {}
  })
  const InteractiveWrapper = { ...(HomeRecommendedApps as object), render: () => null }
  const app = noopRenderer.createApp({
    render: () => h(InteractiveWrapper, { ref: exposedRef, ...props })
  })
  app.provide(ssrContextKey, {})
  app.mount({})
  return {
    exposed: exposedRef.value!,
    unmount: () => app.unmount()
  }
}

const makeRemoteApp = (
  index: number,
  overrides: Partial<RecommendedAppEntry> = {}
): RecommendedAppEntry => ({
  appId: `app-${index}`,
  name: `应用${index}`,
  description: `第 ${index} 个审核应用`,
  iconUrl: `https://app${index}.hbut.site/icon.png`,
  launchUrl: `https://app${index}.hbut.site/`,
  allowedOrigins: [`https://app${index}.hbut.site`],
  loginMode: 'casdoor_oidc',
  source: 'casdoor',
  casdoorClientId: `client-${index}`,
  updatedAt: 1760000000 + index,
  ...overrides
})

describe('HomeRecommendedApps 视觉克制、响应式截断与空态隐藏', () => {
  it('visibleApps 为空时整块 v-if 完全不渲染任何 DOM 元素（零占位隐藏）', async () => {
    const { html, text } = await renderComponent({ apps: [], wide: false })
    expect(html).not.toContain('<section')
    expect(html).not.toContain('home-recommended-apps')
    expect(text).toBe('')
  })

  it('宫格仅渲染纯图标 + 名称，严禁出现「打开」「校园统一登录」「Casdoor」「外部应用」字样', async () => {
    const apps: RecommendedAppEntry[] = [
      buildBuiltinPlaygroundEntry(),
      makeRemoteApp(1, { name: '校园论坛' }),
      makeRemoteApp(2, { name: '失物招领', iconUrl: '' })
    ]

    const { html, text } = await renderComponent({ apps, wide: false })

    expect(text).toContain('推荐应用')
    expect(text).toContain('湖工游乐场')
    expect(text).toContain('校园论坛')
    expect(text).toContain('失物招领')
    // 无图标远端应用自动回退首字头像
    expect(text).toContain('失')

    for (const forbidden of ['打开', '打开应用', '校园统一登录', 'Casdoor', '外部应用', '自动授权']) {
      expect(text).not.toContain(forbidden)
      expect(html).not.toContain(forbidden)
    }

    // 远端图片严格设置 referrerpolicy="no-referrer" 与 lazy 加载
    expect(html).toContain('src="https://app1.hbut.site/icon.png"')
    expect(html).toContain('referrerpolicy="no-referrer"')
    expect(html).toContain('loading="lazy"')
  })

  it('窄屏上限 4 格、宽屏上限 6 格：未超限时全部展示，超限时截断并由末格显示「更多」', async () => {
    const fiveApps: RecommendedAppEntry[] = [
      buildBuiltinPlaygroundEntry(),
      makeRemoteApp(1),
      makeRemoteApp(2),
      makeRemoteApp(3),
      makeRemoteApp(4)
    ]

    // 窄屏（4 格上限）：5 个应用 → 展示前 3 个 + 第 4 格「更多」
    const narrow = await renderComponent({ apps: fiveApps, wide: false })
    expect(narrow.html).toContain(`data-app-id="${BUILTIN_PLAYGROUND_APP_ID}"`)
    expect(narrow.html).toContain('data-app-id="app-1"')
    expect(narrow.html).toContain('data-app-id="app-2"')
    expect(narrow.html).not.toContain('data-app-id="app-3"')
    expect(narrow.html).toContain('data-action="slot-more"')

    // 宽屏（6 格上限）：5 个应用未超限 → 全部展示，不出现末格「更多」
    const wideUnderCap = await renderComponent({ apps: fiveApps, wide: true })
    expect(wideUnderCap.html).toContain('data-app-id="app-4"')
    expect(wideUnderCap.html).not.toContain('data-action="slot-more"')

    // 宽屏（6 格上限）：7 个应用超限 → 展示前 5 个 + 第 6 格「更多」
    const sevenApps = [...fiveApps, makeRemoteApp(5), makeRemoteApp(6)]
    const wideOverCap = await renderComponent({ apps: sevenApps, wide: true })
    expect(wideOverCap.html).toContain('data-app-id="app-4"')
    expect(wideOverCap.html).not.toContain('data-app-id="app-5"')
    expect(wideOverCap.html).toContain('data-action="slot-more"')
  })

  it('点击应用与「更多」既支持父组件拦截事件（对接 #1408 详情弹窗），也具备独立默认导航兜底', async () => {
    const playground = buildBuiltinPlaygroundEntry()
    const apps = [playground, makeRemoteApp(1), makeRemoteApp(2), makeRemoteApp(3), makeRemoteApp(4)]

    // 1) 父级监听 @select-app / @open-more 时精准派发事件，不触发默认内置跳转
    const onSelectApp = vi.fn()
    const onOpenMore = vi.fn()
    const onNavigate = vi.fn()
    const intercepted = mountExposed({
      apps,
      wide: false,
      onSelectApp,
      onOpenMore,
      onNavigate
    })

    intercepted.exposed.handleSelectApp(playground)
    expect(onSelectApp).toHaveBeenCalledWith(playground)
    expect(onNavigate).not.toHaveBeenCalled()

    intercepted.exposed.handleOpenMore()
    expect(onOpenMore).toHaveBeenCalledTimes(1)
    expect(onNavigate).not.toHaveBeenCalled()
    intercepted.unmount()

    // 2) 未绑定拦截器时走内置默认行为：游乐场跳转 'more'，「更多」跳转 'app_center'
    const fallbackNav = vi.fn()
    const standalone = mountExposed({
      apps,
      wide: false,
      onNavigate: fallbackNav
    })
    standalone.exposed.handleSelectApp(playground)
    expect(fallbackNav).toHaveBeenCalledWith('more')

    standalone.exposed.handleOpenMore()
    expect(fallbackNav).toHaveBeenCalledWith('app_center')
    standalone.unmount()
  })
})

describe('首页位置顺序、暗色契约与三语对称（#1407）', () => {
  const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8')

  it('Dashboard.html 将「推荐应用」严格置于 .home-col-right 内「快捷入口」之后、「所有功能」之前', () => {
    const html = read('src/templates/views/Dashboard.html')

    const userCardIdx = html.indexOf('home-area-user')
    const todayScheduleIdx = html.indexOf('home-col-left')
    const colRightIdx = html.indexOf('home-col-right')
    const quickEntryIdx = html.indexOf("t('home.quick.title')")
    const recommendedIdx = html.indexOf('<HomeRecommendedApps')
    const allFeaturesIdx = html.indexOf('home-all-features')

    expect(userCardIdx).toBeGreaterThan(-1)
    expect(todayScheduleIdx).toBeGreaterThan(userCardIdx)
    expect(colRightIdx).toBeGreaterThan(todayScheduleIdx)
    expect(quickEntryIdx).toBeGreaterThan(colRightIdx)
    expect(recommendedIdx).toBeGreaterThan(quickEntryIdx)
    expect(allFeaturesIdx).toBeGreaterThan(recommendedIdx)
  })

  it('遵守暗色对比度门禁：不使用 :global(html.dark)，且浅色背景类具备 html.dark 覆盖', () => {
    const sfc = read('src/features/appCenter/components/HomeRecommendedApps.vue')
    const darkCss = readDarkModeCss()

    expect(sfc).not.toMatch(/(?:::v-global|:global)\(\s*html/)
    expect(sfc).toContain('html.dark .home-recommended-apps .home-recommended-apps__icon--more')
    expect(darkCss).toContain('html.dark .home-recommended-apps .home-recommended-apps__icon--more')
  })

  it('zh-CN / en / ja 三语字典完整包含推荐应用新增 key', async () => {
    await ensureLocaleMessages('en')
    await ensureLocaleMessages('ja')

    for (const key of [
      'home.recommendedApps.title',
      'home.recommendedApps.more',
      'home.recommendedApps.moreAria',
      'home.recommendedApps.playgroundDesc'
    ]) {
      expect(messages['zh-CN'][key], `zh-CN 缺少 ${key}`).toBeTruthy()
      expect(messages.en[key], `en 缺少 ${key}`).toBeTruthy()
      expect(messages.ja[key], `ja 缺少 ${key}`).toBeTruthy()
    }
  })
})
