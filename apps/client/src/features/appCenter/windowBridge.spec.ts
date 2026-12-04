// src/features/appCenter/windowBridge.spec.ts
//
// #1251：应用中心桌面独立无权限子窗口桥接层的纯判定与事件订阅单测。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APP_CENTER_SCHOOL_LOGIN_EVENT,
  canLaunchInIsolatedWindow,
  isAllowedAppOrigin,
  isValidAppWindowId,
  normalizeBareAppOrigin,
  parseAppCenterSchoolLoginPayload
} from './windowBridge'

const VALID_REQUEST_ID = 'slr_AbCdEfGhIjKlMnOpQrStUv'
const VALID_CODE = '0123456789abcdefABCDEF'

const nativeControl = vi.hoisted(() => ({
  isTauri: false,
  isDesktopTauri: false,
  invokeNative: vi.fn()
}))

const eventControl = vi.hoisted(() => ({
  listen: vi.fn(),
  unlisten: vi.fn()
}))

vi.mock('../../platform/native', () => ({
  isTauriRuntime: () => nativeControl.isTauri,
  isTauriDesktopRuntime: () => nativeControl.isDesktopTauri,
  invokeNative: (...args: unknown[]) => nativeControl.invokeNative(...args)
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => eventControl.listen(...args)
}))

describe('windowBridge: 纯判定函数', () => {
  it('isValidAppWindowId 仅接受 [a-z0-9][a-z0-9_-]{1,63}', () => {
    expect(isValidAppWindowId('ab')).toBe(true)
    expect(isValidAppWindowId('0-campus_app')).toBe(true)
    expect(isValidAppWindowId(`a${'b'.repeat(63)}`)).toBe(true)
    expect(isValidAppWindowId('main')).toBe(true)

    for (const bad of [
      '',
      'a',
      'a'.repeat(65),
      'Demo',
      '-demo',
      '_demo',
      'a/b',
      'a.b',
      'a b',
      null,
      undefined,
      123
    ]) {
      expect(isValidAppWindowId(bad), String(bad)).toBe(false)
    }
  })

  it('normalizeBareAppOrigin 仅接受裸 https://host[:port]（拒绝通配符/path/userinfo/http/大写）', () => {
    expect(normalizeBareAppOrigin('https://app.example.com')).toBe('https://app.example.com')
    expect(normalizeBareAppOrigin('https://app.example.com:8443')).toBe('https://app.example.com:8443')
    expect(normalizeBareAppOrigin('https://app.example.com:443')).toBe('https://app.example.com')

    for (const bad of [
      '',
      '*',
      'https://*',
      'https://*.example.com',
      'http://app.example.com',
      'http://127.0.0.1:5173',
      'https://APP.example.com',
      'https://app.example.com/',
      'https://app.example.com/path',
      'https://app.example.com?a=1',
      'https://app.example.com#hash',
      'https://user:pass@app.example.com',
      'https://@app.example.com',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'tauri://localhost'
    ]) {
      expect(normalizeBareAppOrigin(bad), bad).toBe('')
    }

    // 显式 allowLocal 仅放行 http://127.0.0.1:<port>
    expect(normalizeBareAppOrigin('http://127.0.0.1:5173', { allowLocal: true })).toBe(
      'http://127.0.0.1:5173'
    )
    expect(normalizeBareAppOrigin('http://127.0.0.1', { allowLocal: true })).toBe('')
    expect(normalizeBareAppOrigin('http://localhost:5173', { allowLocal: true })).toBe('')
  })

  it('isAllowedAppOrigin 精确匹配非空白名单，空列表/通配符/跨源/userinfo 一律拒绝', () => {
    const allowlist = ['https://app.example.com', 'https://sub.example.com:8443']

    expect(isAllowedAppOrigin('https://app.example.com/login?next=/', allowlist)).toBe(true)
    expect(isAllowedAppOrigin('https://sub.example.com:8443/home', allowlist)).toBe(true)

    // 空白名单与含非法条目的白名单一律 fail closed
    expect(isAllowedAppOrigin('https://app.example.com/', [])).toBe(false)
    expect(isAllowedAppOrigin('https://app.example.com/', ['*'])).toBe(false)
    expect(isAllowedAppOrigin('https://app.example.com/', ['https://app.example.com', '*'])).toBe(false)
    expect(isAllowedAppOrigin('https://app.example.com/', ['https://app.example.com/path'])).toBe(false)

    // 跨源 / 跨端口 / http / userinfo / 危险 scheme 一律拒绝
    for (const bad of [
      'https://evil.example.com/',
      'https://app.example.com.evil.com/',
      'https://app.example.com:8443/',
      'http://app.example.com/',
      'https://user:pass@app.example.com/',
      'https://@app.example.com/',
      'javascript:alert(1)',
      'file:///C:/Windows/win.ini',
      'tauri://localhost/index.html',
      'data:text/html,<h1>x</h1>'
    ]) {
      expect(isAllowedAppOrigin(bad, allowlist), bad).toBe(false)
    }

    // allowLocal 仅放行精确命中的 127.0.0.1 端口，拒绝 4399 Bridge
    expect(
      isAllowedAppOrigin('http://127.0.0.1:5173/index.html', ['http://127.0.0.1:5173'], {
        allowLocal: true
      })
    ).toBe(true)
    expect(
      isAllowedAppOrigin('http://127.0.0.1:4399/api/grades', ['http://127.0.0.1:5173'], {
        allowLocal: true
      })
    ).toBe(false)
  })

  it('canLaunchInIsolatedWindow 仅在桌面 Tauri 且参数/白名单均合法时返回 true', () => {
    const validParams = {
      appId: 'campus_forum',
      title: '校园论坛',
      launchUrl: 'https://forum.example.com/app',
      allowedOrigins: ['https://forum.example.com']
    }

    expect(canLaunchInIsolatedWindow(validParams, { isDesktopTauri: true })).toBe(true)
    expect(canLaunchInIsolatedWindow(validParams, { isDesktopTauri: false })).toBe(false)
    expect(
      canLaunchInIsolatedWindow({ ...validParams, appId: 'Invalid_ID' }, { isDesktopTauri: true })
    ).toBe(false)
    expect(
      canLaunchInIsolatedWindow({ ...validParams, allowedOrigins: [] }, { isDesktopTauri: true })
    ).toBe(false)
    expect(
      canLaunchInIsolatedWindow(
        { ...validParams, launchUrl: 'https://evil.example.com/app' },
        { isDesktopTauri: true }
      )
    ).toBe(false)
  })

  it('parseAppCenterSchoolLoginPayload 仅接受合法 appId 与 minihbut://school-login 深链', () => {
    const url = `minihbut://school-login?request_id=${VALID_REQUEST_ID}&code=${VALID_CODE}`
    expect(parseAppCenterSchoolLoginPayload({ appId: 'demo_app', url })).toEqual({
      appId: 'demo_app',
      requestId: VALID_REQUEST_ID,
      code: VALID_CODE
    })

    expect(parseAppCenterSchoolLoginPayload({ appId: 'BadId', url })).toBeNull()
    expect(
      parseAppCenterSchoolLoginPayload({
        appId: 'demo_app',
        url: `minihbut://attacker@school-login?request_id=${VALID_REQUEST_ID}&code=${VALID_CODE}`
      })
    ).toBeNull()
    expect(
      parseAppCenterSchoolLoginPayload({
        appId: 'demo_app',
        url: 'minihbut://identity?request_id=ar_12345678&handoff=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
      })
    ).toBeNull()
    expect(parseAppCenterSchoolLoginPayload(null)).toBeNull()
  })
})

describe('windowBridge: 原生命令调用与事件订阅', () => {
  beforeEach(() => {
    vi.resetModules()
    nativeControl.isTauri = false
    nativeControl.isDesktopTauri = false
    nativeControl.invokeNative.mockReset()
    eventControl.listen.mockReset()
    eventControl.unlisten.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('桌面 Tauri 环境：openApprovedAppWindow 以 camelCase 参数调用 app_center_open_window', async () => {
    nativeControl.isTauri = true
    nativeControl.isDesktopTauri = true
    nativeControl.invokeNative.mockResolvedValue({
      ok: true,
      windowLabel: 'app-center-campus_forum',
      reused: false
    })

    const { openApprovedAppWindow } = await import('./windowBridge')
    const result = await openApprovedAppWindow({
      appId: 'campus_forum',
      title: '校园论坛',
      launchUrl: 'https://forum.example.com/home',
      allowedOrigins: ['https://forum.example.com']
    })

    expect(result).toEqual({
      ok: true,
      windowLabel: 'app-center-campus_forum',
      reused: false
    })
    expect(nativeControl.invokeNative).toHaveBeenCalledWith('app_center_open_window', {
      appId: 'campus_forum',
      title: '校园论坛',
      launchUrl: 'https://forum.example.com/home',
      allowedOrigins: ['https://forum.example.com']
    })
  })

  it('桌面 Tauri 环境：openApprovedAppWindow 在传入非空 studentId 时透传去首尾空白的学号，空串则省略', async () => {
    nativeControl.isTauri = true
    nativeControl.isDesktopTauri = true
    nativeControl.invokeNative.mockResolvedValue({
      ok: true,
      windowLabel: 'app-center-campus_forum',
      reused: false
    })

    const { openApprovedAppWindow } = await import('./windowBridge')
    await openApprovedAppWindow({
      appId: 'campus_forum',
      title: '校园论坛',
      launchUrl: 'https://forum.example.com/home',
      allowedOrigins: ['https://forum.example.com'],
      studentId: ' 2024011001 '
    })
    expect(nativeControl.invokeNative).toHaveBeenNthCalledWith(1, 'app_center_open_window', {
      appId: 'campus_forum',
      title: '校园论坛',
      launchUrl: 'https://forum.example.com/home',
      allowedOrigins: ['https://forum.example.com'],
      studentId: '2024011001'
    })

    await openApprovedAppWindow({
      appId: 'campus_forum',
      title: '校园论坛',
      launchUrl: 'https://forum.example.com/home',
      allowedOrigins: ['https://forum.example.com'],
      studentId: '   '
    })
    expect(nativeControl.invokeNative).toHaveBeenNthCalledWith(2, 'app_center_open_window', {
      appId: 'campus_forum',
      title: '校园论坛',
      launchUrl: 'https://forum.example.com/home',
      allowedOrigins: ['https://forum.example.com']
    })
  })

  it('非桌面环境：openApprovedAppWindow 返回 external_browser 降级且不调用原生命令', async () => {
    nativeControl.isTauri = true
    nativeControl.isDesktopTauri = false

    const { openApprovedAppWindow } = await import('./windowBridge')
    const result = await openApprovedAppWindow({
      appId: 'campus_forum',
      title: '校园论坛',
      launchUrl: 'https://forum.example.com/home',
      allowedOrigins: ['https://forum.example.com']
    })

    expect(result).toEqual({
      ok: false,
      fallback: 'external_browser',
      reason: 'desktop_window_unsupported'
    })
    expect(nativeControl.invokeNative).not.toHaveBeenCalled()
  })

  it('非法参数/越界 origin：openApprovedAppWindow 直接拒绝并不调用原生命令', async () => {
    nativeControl.isTauri = true
    nativeControl.isDesktopTauri = true

    const { openApprovedAppWindow } = await import('./windowBridge')
    await expect(
      openApprovedAppWindow({
        appId: 'Invalid',
        title: '非法应用',
        launchUrl: 'https://forum.example.com/home',
        allowedOrigins: ['https://forum.example.com']
      })
    ).rejects.toThrow()

    await expect(
      openApprovedAppWindow({
        appId: 'campus_forum',
        title: '越界应用',
        launchUrl: 'https://evil.example.com/home',
        allowedOrigins: ['https://forum.example.com']
      })
    ).rejects.toThrow()

    expect(nativeControl.invokeNative).not.toHaveBeenCalled()
  })

  it('closeAllApprovedAppWindows / listApprovedAppWindows：非桌面安全空操作，桌面端调用对应命令', async () => {
    const mod = await import('./windowBridge')
    expect(await mod.closeAllApprovedAppWindows()).toBe(0)
    expect(await mod.listApprovedAppWindows()).toEqual([])
    expect(nativeControl.invokeNative).not.toHaveBeenCalled()

    nativeControl.isTauri = true
    nativeControl.isDesktopTauri = true
    nativeControl.invokeNative.mockResolvedValueOnce(2).mockResolvedValueOnce([
      'app-center-a',
      'main',
      'app-center-b'
    ])

    expect(await mod.closeAllApprovedAppWindows()).toBe(2)
    expect(await mod.listApprovedAppWindows()).toEqual(['app-center-a', 'app-center-b'])
    expect(nativeControl.invokeNative).toHaveBeenNthCalledWith(1, 'app_center_close_all_windows')
    expect(nativeControl.invokeNative).toHaveBeenNthCalledWith(2, 'app_center_list_windows')
  })

  it('clearApprovedAppProfileData：非桌面安全空操作，桌面端转发 studentId 或 null', async () => {
    const mod = await import('./windowBridge')
    expect(await mod.clearApprovedAppProfileData('2024011001')).toEqual({
      ok: true,
      closedWindows: 0,
      cleared: false,
      deferredCleanup: false
    })
    expect(nativeControl.invokeNative).not.toHaveBeenCalled()

    nativeControl.isTauri = true
    nativeControl.isDesktopTauri = true
    nativeControl.invokeNative
      .mockResolvedValueOnce({
        ok: true,
        closedWindows: 2,
        cleared: true,
        deferredCleanup: false
      })
      .mockResolvedValueOnce({
        ok: true,
        closedWindows: 0,
        cleared: true,
        deferredCleanup: true
      })

    expect(await mod.clearApprovedAppProfileData(' 2024011001 ')).toEqual({
      ok: true,
      closedWindows: 2,
      cleared: true,
      deferredCleanup: false
    })
    expect(await mod.clearApprovedAppProfileData('   ')).toEqual({
      ok: true,
      closedWindows: 0,
      cleared: true,
      deferredCleanup: true
    })
    expect(nativeControl.invokeNative).toHaveBeenNthCalledWith(
      1,
      'app_center_clear_profile_data',
      { studentId: '2024011001' }
    )
    expect(nativeControl.invokeNative).toHaveBeenNthCalledWith(
      2,
      'app_center_clear_profile_data',
      { studentId: null }
    )
  })

  it('subscribeAppCenterSchoolLogin：非 Tauri 环境安全空操作', async () => {
    nativeControl.isTauri = false
    const { subscribeAppCenterSchoolLogin } = await import('./windowBridge')
    const handler = vi.fn()
    const cleanup = await subscribeAppCenterSchoolLogin(handler)

    expect(eventControl.listen).not.toHaveBeenCalled()
    expect(() => cleanup()).not.toThrow()
  })

  it('subscribeAppCenterSchoolLogin：Tauri 环境解析校验事件并回调，非法事件静默忽略', async () => {
    nativeControl.isTauri = true
    let listener: ((event: { payload: unknown }) => void) | null = null
    eventControl.listen.mockImplementation(
      async (_name: string, cb: (event: { payload: unknown }) => void) => {
        listener = cb
        return eventControl.unlisten
      }
    )

    const { subscribeAppCenterSchoolLogin } = await import('./windowBridge')
    const handler = vi.fn()
    const cleanup = await subscribeAppCenterSchoolLogin(handler)

    expect(eventControl.listen).toHaveBeenCalledTimes(1)
    expect(eventControl.listen.mock.calls[0][0]).toBe(APP_CENTER_SCHOOL_LOGIN_EVENT)
    expect(listener).not.toBeNull()

    listener!({
      payload: {
        appId: 'campus_forum',
        url: `minihbut://school-login?request_id=${VALID_REQUEST_ID}&code=${VALID_CODE}`
      }
    })
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith({
      appId: 'campus_forum',
      requestId: VALID_REQUEST_ID,
      code: VALID_CODE
    })

    // 非法负载（错 scheme / 非法 appId / 畸形参数）一律静默丢弃
    listener!({ payload: { appId: 'campus_forum', url: 'https://evil.example/school-login' } })
    listener!({
      payload: {
        appId: 'BAD_ID',
        url: `minihbut://school-login?request_id=${VALID_REQUEST_ID}&code=${VALID_CODE}`
      }
    })
    listener!({ payload: { appId: 'campus_forum', url: 'minihbut://school-login?request_id=bad&code=bad' } })
    expect(handler).toHaveBeenCalledTimes(1)

    cleanup()
    expect(eventControl.unlisten).toHaveBeenCalledTimes(1)
  })
})
