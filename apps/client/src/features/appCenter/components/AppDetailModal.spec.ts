// src/features/appCenter/components/AppDetailModal.spec.ts
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRenderer, createSSRApp, h, nextTick, ref, ssrContextKey } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  setAppStoreBuildOverrideForTests,
  setAppStoreSessionOverrideForTests
} from '../../../config/app_store_policy'
import { ensureLocaleMessages, messages } from '../../../utils/app_i18n'
import {
  rememberAppLogin,
  type RememberedAppsStorageLike
} from '../rememberedApps'
import type { RecommendedAppEntry } from '../useAppCenterCatalog'
import type { ClearApprovedAppProfileResult } from '../windowBridge'
import AppDetailModal from './AppDetailModal.vue'

interface ExposedAppDetailModal {
  handleClose: () => void
  handleEnterApp: () => Promise<string>
  handleOpenInBrowser: () => Promise<boolean>
  handleCopyLink: () => Promise<boolean>
  handleClearCacheRelogin: () => Promise<ClearApprovedAppProfileResult | null>
  handleRevokeRemember: () => boolean
  markIconFailed: (appId: string) => void
  syncRemembered: () => void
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

const createMemoryStorage = (): RememberedAppsStorageLike => {
  const map = new Map<string, string>()
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, String(v))
    },
    removeItem: (k) => {
      map.delete(k)
    }
  }
}

const remoteDocsApp: RecommendedAppEntry = {
  appId: 'hbut-docs',
  name: '工大课程资料库',
  description: '汇集历年复习提纲、实验报告模板与选课经验指南',
  iconUrl: 'https://docs.hbut.site/icon.png',
  launchUrl: 'https://docs.hbut.site/welcome',
  allowedOrigins: ['https://docs.hbut.site'],
  loginMode: 'casdoor_oidc',
  source: 'casdoor',
  casdoorClientId: 'docs-client',
  updatedAt: 1760000500
}

const renderModal = async (props: Record<string, unknown>) => {
  const app = createSSRApp({
    render: () => h(AppDetailModal, { teleportDisabled: true, ...props })
  })
  const html = await renderToString(app)
  return {
    html,
    text: extractVisibleText(html)
  }
}

const mountExposed = (props: Record<string, unknown>) => {
  const exposedRef = ref<ExposedAppDetailModal | null>(null)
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
  const InteractiveWrapper = { ...(AppDetailModal as object), render: () => null }
  const app = noopRenderer.createApp({
    render: () => h(InteractiveWrapper, { ref: exposedRef, teleportDisabled: true, ...props })
  })
  app.provide(ssrContextKey, {})
  app.mount({})
  return {
    exposed: exposedRef.value!,
    unmount: () => app.unmount()
  }
}

afterEach(() => {
  setAppStoreBuildOverrideForTests(null)
  setAppStoreSessionOverrideForTests(null)
  vi.unstubAllGlobals()
})

describe('AppDetailModal 统一应用详情二级弹窗（#1408）', () => {
  it('远端已审核应用：展示大图标、完整名称、提取域名、完整简介、「进入应用」主按钮与自适应辅助栏', async () => {
    const storage = createMemoryStorage()
    rememberAppLogin('2025000001', 'hbut-docs', '工大课程资料库', storage, 1000)

    const desktopView = await renderModal({
      visible: true,
      entry: remoteDocsApp,
      studentId: '2025000001',
      role: 'student',
      storage,
      isDesktopTauri: () => true
    })

    expect(desktopView.html).toContain('src="https://docs.hbut.site/icon.png"')
    expect(desktopView.html).toContain('referrerpolicy="no-referrer"')
    expect(desktopView.text).toContain('工大课程资料库')
    expect(desktopView.text).toContain('docs.hbut.site')
    expect(desktopView.text).toContain('汇集历年复习提纲、实验报告模板与选课经验指南')
    expect(desktopView.text).toContain('✓ 已开启快捷免确认登录')
    expect(desktopView.text).toContain('进入应用')
    expect(desktopView.text).toContain('浏览器打开')
    expect(desktopView.text).toContain('复制链接')
    expect(desktopView.text).toContain('重登 / 清缓存')
    expect(desktopView.text).toContain('取消记住')

    // 移动端/Web 且未记住自动登录：隐藏「重登 / 清缓存」与「取消记住」，仅保留「浏览器打开」与「复制链接」
    const mobileView = await renderModal({
      visible: true,
      entry: { ...remoteDocsApp, iconUrl: '', description: '' },
      studentId: '2025000002',
      role: 'student',
      storage,
      isDesktopTauri: () => false
    })

    expect(mobileView.text).toContain('工')
    expect(mobileView.text).toContain('暂无应用简介')
    expect(mobileView.text).toContain('浏览器打开')
    expect(mobileView.text).toContain('复制链接')
    expect(mobileView.text).not.toContain('重登 / 清缓存')
    expect(mobileView.text).not.toContain('取消记住')
    expect(mobileView.text).not.toContain('已开启快捷免确认登录')
  })

  it('远端上架的湖工游乐场按普通远端应用展示图标、名称与完整操作栏', async () => {
    const playground: RecommendedAppEntry = {
      ...remoteDocsApp,
      appId: 'mini-hbut-playground',
      name: '湖工游乐场',
      description: '校园休闲小游戏',
      launchUrl: 'https://playground.example.com/',
      allowedOrigins: ['https://playground.example.com']
    }
    const { html, text } = await renderModal({
      visible: true,
      entry: playground,
      studentId: '2025000001',
      role: 'student',
      isDesktopTauri: () => true
    })

    expect(text).toContain('湖工游乐场')
    expect(text).toContain('校园休闲小游戏')
    expect(text).toContain('进入应用')
    expect(html).toContain('data-testid="app-detail-secondary-actions"')
    expect(text).toContain('浏览器打开')
  })

  it('主按钮与辅助动作交互：支持游乐场导航、桌面隔离窗口透传 studentId、浏览器打开、复制链接、清缓存与撤销记住', async () => {
    const storage = createMemoryStorage()
    rememberAppLogin('2025000001', 'hbut-docs', '工大课程资料库', storage, 1000)

    const onClose = vi.fn()
    const onNavigate = vi.fn()
    const onRememberRevoked = vi.fn()
    const onCacheCleared = vi.fn()
    const openWindow = vi.fn().mockResolvedValue({ ok: true, windowLabel: 'app-center-hbut-docs' })
    const openExternalUrl = vi.fn().mockResolvedValue(true)
    const copyText = vi.fn().mockResolvedValue(undefined)
    const clearProfileData = vi.fn().mockResolvedValue({
      ok: true,
      closedWindows: 1,
      cleared: true,
      deferredCleanup: false
    })
    const notify = vi.fn()

    // 1) 远端应用全套动作
    const remoteInstance = mountExposed({
      visible: true,
      entry: remoteDocsApp,
      studentId: ' 2025000001 ',
      role: 'student',
      storage,
      isDesktopTauri: () => true,
      openWindow,
      openExternalUrl,
      copyText,
      clearProfileData,
      notify,
      onClose,
      onNavigate,
      onRememberRevoked,
      onCacheCleared
    })

    expect(await remoteInstance.exposed.handleEnterApp()).toBe('window')
    expect(openWindow).toHaveBeenCalledWith({
      appId: 'hbut-docs',
      title: '工大课程资料库',
      launchUrl: 'https://docs.hbut.site/welcome',
      allowedOrigins: ['https://docs.hbut.site'],
      studentId: '2025000001'
    })
    expect(onClose).toHaveBeenCalledTimes(1)

    expect(await remoteInstance.exposed.handleCopyLink()).toBe(true)
    expect(copyText).toHaveBeenCalledWith('https://docs.hbut.site/welcome')
    expect(notify).toHaveBeenLastCalledWith('应用链接已复制', 'success')

    expect(await remoteInstance.exposed.handleOpenInBrowser()).toBe(true)
    expect(openExternalUrl).toHaveBeenCalledWith('https://docs.hbut.site/welcome')
    expect(notify).toHaveBeenLastCalledWith('已在系统浏览器中打开', 'info')

    const clearRes = await remoteInstance.exposed.handleClearCacheRelogin()
    expect(clearRes?.cleared).toBe(true)
    expect(clearProfileData).toHaveBeenCalledWith(' 2025000001 ')
    expect(notify).toHaveBeenLastCalledWith('已清理应用登录缓存，重新进入即可重登', 'success')
    expect(onCacheCleared).toHaveBeenCalledTimes(1)

    expect(remoteInstance.exposed.handleRevokeRemember()).toBe(true)
    expect(onRememberRevoked).toHaveBeenCalledWith('hbut-docs')
    remoteInstance.unmount()

    // 2) 伪造内置「湖工游乐场」点击 → 拒绝并返回 invalid，绝不导航到本地 'more'
    const closePlayground = vi.fn()
    const navPlayground = vi.fn()
    const builtinInstance = mountExposed({
      visible: true,
      entry: { ...remoteDocsApp, appId: 'builtin-hbut-playground', isBuiltin: true, builtinTargetView: 'more' },
      studentId: '2025000001',
      role: 'student',
      onClose: closePlayground,
      onNavigate: navPlayground
    })
    expect(await builtinInstance.exposed.handleEnterApp()).toBe('invalid')
    expect(navPlayground).not.toHaveBeenCalled()
    builtinInstance.unmount()
  })

  it('支持 Escape 键与 hbu-overlay-back 系统返回事件关闭弹窗', async () => {
    const listeners = new Map<string, Set<EventListener>>()
    vi.stubGlobal('window', {
      addEventListener: (type: string, cb: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(cb)
      },
      removeEventListener: (type: string, cb: EventListener) => {
        listeners.get(type)?.delete(cb)
      },
      dispatchEvent: (event: Event) => {
        for (const cb of [...(listeners.get(event.type) ?? [])]) {
          cb(event)
        }
        return !event.defaultPrevented
      }
    })

    const onClose = vi.fn()
    const mounted = mountExposed({
      visible: true,
      entry: remoteDocsApp,
      role: 'student',
      onClose
    })

    const escEvent = Object.assign(new Event('keydown', { cancelable: true }), {
      key: 'Escape',
      stopImmediatePropagation: vi.fn()
    })
    window.dispatchEvent(escEvent)
    expect(escEvent.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)

    const backEvent = new Event('hbu-overlay-back', { cancelable: true })
    window.dispatchEvent(backEvent)
    expect(backEvent.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(2)

    mounted.unmount()
    expect(listeners.get('keydown')?.size ?? 0).toBe(0)
    expect(listeners.get('hbu-overlay-back')?.size ?? 0).toBe(0)
  })

  it('纵深防御：教师角色传入 Casdoor 学生应用或合规演示态下拒绝展示与启动', async () => {
    const teacherRender = await renderModal({
      visible: true,
      entry: remoteDocsApp,
      role: 'teacher'
    })
    expect(teacherRender.html).not.toContain('app-detail-modal__sheet')
    expect(teacherRender.text).toBe('')

    const openWindow = vi.fn()
    const notify = vi.fn()
    const teacherMounted = mountExposed({
      visible: true,
      entry: remoteDocsApp,
      role: 'teacher',
      isDesktopTauri: () => true,
      openWindow,
      notify
    })
    expect(await teacherMounted.exposed.handleEnterApp()).toBe('invalid')
    expect(openWindow).not.toHaveBeenCalled()
    teacherMounted.unmount()

    // App Store 合规演示态同样拦截启动
    setAppStoreBuildOverrideForTests(true)
    setAppStoreSessionOverrideForTests({ isLoggedIn: true, isDemoSession: true })
    await nextTick()
    const demoMounted = mountExposed({
      visible: true,
      entry: { ...remoteDocsApp, appId: 'builtin-hbut-playground', isBuiltin: true },
      role: 'student',
      session: { isLoggedIn: true, isDemoSession: true },
      notify
    })
    expect(await demoMounted.exposed.handleEnterApp()).toBe('invalid')
    demoMounted.unmount()
  })

  it('遵守暗色对比度规范与 zh-CN / en / ja 三语完整性', async () => {
    const sfc = readFileSync(
      path.join(process.cwd(), 'src/features/appCenter/components/AppDetailModal.vue'),
      'utf8'
    )
    expect(sfc).not.toMatch(/(?:::v-global|:global)\(\s*html/)
    expect(sfc).toContain('html.dark .app-detail-modal .app-detail-modal__sheet')
    expect(sfc).toContain('html.dark .app-detail-modal .app-detail-modal__close')

    await ensureLocaleMessages('en')
    await ensureLocaleMessages('ja')

    for (const key of [
      'appCenter.detail.builtinSource',
      'appCenter.detail.enterApp',
      'appCenter.detail.openInBrowser',
      'appCenter.detail.copyLink',
      'appCenter.detail.clearCacheRelogin',
      'appCenter.toast.openedBrowser',
      'appCenter.toast.linkCopied',
      'appCenter.toast.cacheCleared',
      'appCenter.toast.roleRestricted'
    ]) {
      expect(messages['zh-CN'][key], `zh-CN 缺少 ${key}`).toBeTruthy()
      expect(messages.en[key], `en 缺少 ${key}`).toBeTruthy()
      expect(messages.ja[key], `ja 缺少 ${key}`).toBeTruthy()
    }
  })
})
