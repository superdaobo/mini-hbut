import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { action, invoke, auth, host } = vi.hoisted(() => ({
  action: vi.fn(), invoke: vi.fn(),
  auth: { verifiedStudentId: 'test-0001', isTeacher: false },
  host: { label: 'main' }
}))
vi.mock('/src/features/account/accountApi', () => ({ accountAction: action }))
vi.mock('../../stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('../../platform/native', () => ({
  isTauriRuntime: () => true, invokeNative: invoke, getCurrentNativeWindow: () => host
}))
vi.mock('../../utils/toast', () => ({ showToast: vi.fn() }))

import { launchApprovedApp } from '../appCenter/appLaunch'
import { parseAppCenterLoginEventPayload } from '../appCenter/appCenterController'
import { clearRememberedAppLogins, rememberAppLogin } from '../appCenter/rememberedApps'
import {
  openSchoolLogin, confirmSchoolLogin, denySchoolLogin, closeSchoolLogin,
  schoolLoginState as state, __hasPendingCodeForTest
} from './schoolLoginStore'

const request = { requestId: 'slr_' + 'A'.repeat(22), code: 'C'.repeat(22) }
const url = `minihbut://school-login?request_id=${request.requestId}&code=${request.code}`
const options = { source: 'app-center' as const, appId: 'demo', studentId: 'test-0001' }
const sdk = { version: 2, app_id: 'demo', mode: 'app' }
const detail = { ok: true, status: 'pending', sdk, expires_in: 90 }
const scopes = [
  { scope: 'openid', fields: ['app_open_id'], purpose: '识别当前用户' },
  { scope: 'display_profile', fields: ['nickname', 'avatar_url'], purpose: '展示报名资料' }
]
const inspection = {
  ok: true, ...sdk, name: '示例应用', operator: '测试社团', icon_url: 'https://demo.invalid/icon',
  scopes, required_scopes: [] as string[], revision: 5, can_resume: true
}
const credentials = { request_id: request.requestId, code: request.code }

async function launch({ appId = 'demo', reused = false, mobile = false, native = true } = {}) {
  const game = appId === 'mini-hbut-playground'
  const open = async () => ({
    ok: true, reused, windowLabel: game ? 'mini-app-playground' : 'app-center-' + appId
  })
  await launchApprovedApp({
    appId, name: '示例', source: 'manual', launchUrl: 'https://demo.invalid/',
    allowedOrigins: ['https://demo.invalid'], loginMode: 'external',
    iconUrl: '', description: '', updatedAt: 100, casdoorClientId: ''
  }, {
    t: key => key, notify: vi.fn(), desktopStudentId: () => options.studentId,
    isDesktopTauri: () => !mobile, isMobileTauri: () => mobile,
    openWindow: open, openMiniAppContainer: open
  })
  return parseAppCenterLoginEventPayload({ appId, url, catalogNavigation: native })!.request
}

beforeEach(() => {
  const main = {}
  vi.stubGlobal('window', { self: main, top: main })
  auth.verifiedStudentId = options.studentId
  host.label = 'main'
  invoke.mockReset().mockResolvedValue(detail)
  action.mockReset().mockImplementation(async (path: string, payload: Record<string, unknown>) => {
    if (path === 'profile/get') return { ok: true, profile: { nickname: '小湖' } }
    if (path === 'consent/inspect') return inspection
    return { ok: true, status: payload.decision === 'deny' ? 'denied' : 'approved' }
  })
})

afterEach(async () => {
  if (state.phase === 'confirm') await denySchoolLogin()
  closeSchoolLogin()
  clearRememberedAppLogins(options.studentId)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('新版应用授权', () => {
  it.each([
    [new Error('account_required'), '当前登录身份'],
    ['device_key_unavailable', '核验本机学号'],
    ['challenge_failed', '设备核验请求'],
    [new Error('private failure data'), '本机登录请求']
  ])('本人操作被拒绝时不误报断网或重放授权 %s', async (failure, text) => {
    action.mockRejectedValueOnce(failure)
    await openSchoolLogin(request, options)
    expect(state.phase).toBe('error')
    expect(state.errorText).toContain(text)
    expect(state.errorText).not.toMatch(/网络错误|private failure data/)
    expect(action).toHaveBeenCalledTimes(1)
    expect(__hasPendingCodeForTest()).toBe(false)
  })

  it('Android 只在新顶层页面放开下一次转发，仍检查主框架和授权来源', () => {
    const android = readFileSync('src-tauri/mobile/android/SdkContainer.kt', 'utf8')
    expect(android).toContain('!request.isForMainFrame')
    expect(android).toMatch(/!waiting && !forwardedThisPage && nativeEvent\(id, "issuer"/)
    expect(android).toMatch(/onPageStarted\([\s\S]*?forwardedThisPage = false/)
    expect(android.slice(android.indexOf('fun resume()'), android.indexOf('fun close()')))
      .not.toContain('forwardedThisPage = false')
  })

  it('iOS 重新提交顶层页面后再次检查来源，不允许子框架转发', () => {
    const ios = readFileSync('src-tauri/mobile/ios/SdkContainer.m', 'utf8')
    expect(ios).toContain('!action.targetFrame.isMainFrame')
    expect(ios).toContain('self.waiting || self.forwardedThisPage || !action.sourceFrame.isMainFrame')
    expect(ios).toContain('![self event:"issuer" URL:page.URL]')
    expect(ios).toMatch(/didCommitNavigation:[\s\S]*?self.forwardedThisPage = NO/)
    expect(ios).not.toContain('activeSurface.forwardedThisPage = NO')
  })

  const launchId = 'a'.repeat(32)
  const mobile = async (eventId = launchId) => {
    const openWindow = vi.fn().mockResolvedValue({
      ok: true, reused: false, windowLabel: 'app-center-demo', launchId
    })
    const outcome = await launchApprovedApp({
      appId: 'demo', sdkVersion: 2, name: '示例', source: 'manual', launchUrl: 'https://demo.invalid/',
      allowedOrigins: ['https://demo.invalid'], loginMode: 'external',
      iconUrl: '', description: '', updatedAt: 100, casdoorClientId: ''
    }, {
      t: key => key, notify: vi.fn(), desktopStudentId: () => options.studentId,
      isDesktopTauri: () => false, isMobileTauri: () => true, openWindow
    })
    expect(outcome).toBe('window')
    expect(openWindow).toHaveBeenCalledWith(expect.objectContaining({
      sdkVersion: 2, expectedAccount: options.studentId
    }))
    return parseAppCenterLoginEventPayload({ appId: 'demo', url, catalogNavigation: true, launchId: eventId })!.request
  }

  it('新版手机普通应用只在同一次原生回跳和两次宿主复核后恢复，返回原窗口', async () => {
    invoke.mockResolvedValueOnce(detail).mockResolvedValue(true)
    await openSchoolLogin(await mobile(), options)
    expect(invoke.mock.calls.filter(([, p]) => p?.outcome === 'check')).toEqual(
      Array(2).fill(['app_center_complete_school_login', {
        launchId, requestId: request.requestId, appId: 'demo', outcome: 'check', focusAppWindow: false
      }])
    )
    expect(action.mock.calls).toEqual([
      ['consent/inspect', { ...credentials, launch_app_id: 'demo' }],
      ['consent/decide', { ...credentials, launch_app_id: 'demo', decision: 'resume', revision: 5 }]
    ])
    expect(invoke).toHaveBeenLastCalledWith('app_center_complete_school_login', {
      appId: 'demo', launchId, outcome: 'approved', focusAppWindow: true
    })
    expect(state.phase).toBe('idle')
  })

  it('同一应用旧窗口事件即使通过检查，也不能自动恢复', async () => {
    invoke.mockResolvedValueOnce(detail).mockResolvedValue(true)
    await openSchoolLogin(await mobile('b'.repeat(32)), options)
    expect(action.mock.calls[0]).toEqual(['consent/inspect', credentials])
    expect(state.phase).toBe('confirm')
  })

  it.each(['重新登录', '到期续登', '新增权限'])('同一原生窗口%s必须重新检查且手动确认', async scenario => {
    invoke.mockImplementation(async command => command === 'identity_school_login_detail' ? detail : true)
    await openSchoolLogin(await mobile(), options)
    expect(state.phase).toBe('idle')
    action.mockClear()
    invoke.mockClear()
    const ticket = 'b'.repeat(32)
    const next = { requestId: 'slr_' + 'B'.repeat(22), code: 'D'.repeat(22) }
    const parsed = parseAppCenterLoginEventPayload({
      appId: 'demo', launchId: ticket, catalogNavigation: false,
      url: `minihbut://school-login?request_id=${next.requestId}&code=${next.code}`
    })!
    if (scenario === '新增权限') {
      action.mockResolvedValueOnce({ ...inspection, required_scopes: ['display_profile'] })
    }
    await openSchoolLogin(parsed.request, options)
    const payload = { request_id: next.requestId, code: next.code }
    expect(action.mock.calls[0]).toEqual(['consent/inspect', payload])
    expect(state.phase).toBe('confirm')
    if (scenario === '新增权限') expect(state.card?.scopes).toEqual([scopes[1]])
    expect(action).not.toHaveBeenCalledWith('consent/decide', expect.anything())
    await confirmSchoolLogin()
    expect(action).toHaveBeenCalledWith('consent/decide', { ...payload, revision: 5, decision: 'approve' })
    expect(invoke.mock.calls.filter(([, p]) => p?.outcome === 'check')).toEqual(
      Array(2).fill(['app_center_complete_school_login', {
        launchId: ticket, appId: 'demo', requestId: next.requestId, outcome: 'check', focusAppWindow: false
      }])
    )
    expect(invoke).toHaveBeenLastCalledWith('app_center_complete_school_login', {
      launchId: ticket, appId: 'demo', outcome: 'approved', focusAppWindow: true
    })
    expect(state.phase).toBe('idle')
  })

  it('非目录事件不能借用未消费的同编号点击', async () => {
    await mobile()
    invoke.mockResolvedValueOnce(detail).mockResolvedValue(true)
    const parsed = parseAppCenterLoginEventPayload({
      appId: 'demo', launchId, catalogNavigation: false, url
    })!
    await openSchoolLogin(parsed.request, options)
    expect(state.phase).toBe('confirm')
    expect(action.mock.calls[0]).toEqual(['consent/inspect', credentials])
  })

  it('宿主已销毁时不能继续提交决定', async () => {
    invoke.mockResolvedValueOnce(detail).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await openSchoolLogin(await mobile(), options)
    expect(action).toHaveBeenCalledTimes(1)
    expect(state.phase).toBe('error')
  })

  it('手机首次授权拒绝后关闭本次容器，不触发恢复', async () => {
    action.mockResolvedValueOnce({ ...inspection, can_resume: false, required_scopes: ['openid'] })
    invoke.mockResolvedValueOnce(detail).mockResolvedValue(true)
    await openSchoolLogin(await mobile(), options)
    expect(state.phase).toBe('confirm')
    expect(state.card?.scopes).toEqual([scopes[0]])
    await denySchoolLogin()
    expect(invoke).toHaveBeenLastCalledWith('app_center_complete_school_login', {
      launchId, appId: 'demo', outcome: 'denied', focusAppWindow: true
    })
    expect(state.phase).toBe('idle')
  })

  it('手机首次同意只提交一次，原窗口收到 approved 后直接收卡', async () => {
    action.mockResolvedValueOnce({ ...inspection, can_resume: false, required_scopes: ['openid', 'display_profile'] })
    invoke.mockResolvedValueOnce(detail).mockResolvedValue(true)
    await openSchoolLogin(await mobile(), options)
    expect(state.phase).toBe('confirm')
    expect(action).not.toHaveBeenCalledWith('consent/decide', expect.anything())
    await Promise.all([confirmSchoolLogin(), confirmSchoolLogin()])
    expect(action.mock.calls.filter(([path]) => path === 'consent/decide')).toEqual([
      ['consent/decide', { ...credentials, launch_app_id: 'demo', decision: 'approve', revision: 5 }]
    ])
    expect(invoke).toHaveBeenLastCalledWith('app_center_complete_school_login', {
      appId: 'demo', launchId, outcome: 'approved', focusAppWindow: true
    })
    expect(state.phase).toBe('idle')
  })

  it('普通扫码即使复制了当前容器的链接，也不能带上启动编号', async () => {
    await mobile()
    await openSchoolLogin({ ...request })
    expect(action.mock.calls[0]).toEqual(['consent/inspect', credentials])
    expect(state.phase).toBe('confirm')
  })

  it('手机检查和恢复之间换号，禁止发出决定', async () => {
    const ref = await mobile()
    invoke.mockResolvedValueOnce(detail).mockResolvedValueOnce(true).mockImplementationOnce(() => {
      auth.verifiedStudentId = 'test-0002'
      return true
    })
    await openSchoolLogin(ref, options)
    expect(action).not.toHaveBeenCalledWith('consent/decide', expect.anything())
    expect(state.phase).toBe('error')
  })

  it('手机普通应用不能降级为游戏或旧版记住授权', async () => {
    rememberAppLogin(options.studentId, 'demo', '旧应用')
    invoke.mockResolvedValueOnce({ ok: true, shared_fields: ['student_id', 'device_id', 'verified_at', 'approved_at'] })
    await openSchoolLogin(await mobile(), options)
    expect(state.phase).toBe('error')
    expect(action).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalledWith('identity_school_login_approve', expect.anything())
  })
  it('旧版披露变化不能复用记忆', async () => {
    rememberAppLogin(options.studentId, 'demo', '旧应用')
    invoke.mockResolvedValueOnce({
      ok: true, status: 'pending', legacy_remember_allowed: false,
      shared_fields: ['student_id', 'verified_at', 'approved_at', 'device_id']
    })
    await openSchoolLogin(request, options)
    expect(state.phase).toBe('confirm')
    expect(state.canRememberApp).toBe(false)
    expect(invoke).not.toHaveBeenCalledWith('identity_school_login_approve', expect.anything())
  })
  it('首次明确确认一次，保留版本号且不走旧版记住授权', async () => {
    rememberAppLogin(options.studentId, 'demo', '旧应用')
    action.mockResolvedValueOnce({ ...inspection, required_scopes: ['openid', 'display_profile'], can_resume: false })
    await openSchoolLogin(await launch(), options)
    expect(state.phase).toBe('confirm')
    expect(state.card).toMatchObject({ operator: '测试社团', scopes, icon: inspection.icon_url })
    expect(state.canRememberApp).toBe(false)
    await vi.waitFor(() => expect(state.card?.identity).toContain('小湖'))
    await Promise.all([confirmSchoolLogin(), confirmSchoolLogin()])
    expect(action).toHaveBeenCalledWith('consent/decide', {
      ...credentials, revision: 5, launch_app_id: 'demo', decision: 'approve'
    })
    expect(action.mock.calls.filter(([path]) => path === 'consent/decide')).toHaveLength(1)
    expect(state.phase).toBe('idle')
    expect(invoke).toHaveBeenCalledWith('app_center_complete_school_login', { appId: 'demo', focusAppWindow: true })
    expect(invoke).not.toHaveBeenCalledWith('identity_school_login_approve', expect.anything())
  })

  it('当前原生窗口仅第一次可恢复，不能自动 approve 或抢主窗焦点', async () => {
    const ref = await launch()
    await openSchoolLogin(ref, options)
    expect(action.mock.calls).toEqual([
      ['consent/inspect', { ...credentials, launch_app_id: 'demo' }],
      ['consent/decide', { ...credentials, launch_app_id: 'demo', decision: 'resume', revision: 5 }]
    ])
    expect(state.phase).toBe('idle')
    expect(invoke).not.toHaveBeenCalledWith('app_center_focus_main_window')
    await openSchoolLogin(ref, options)
    expect(state.phase).toBe('confirm')
    expect(action.mock.calls[2][1]).toEqual(credentials)
  })

  it.each([{ reused: true }, { native: false }, { mobile: true }, { appId: 'other' }])(
    '旧窗口、未受控导航、系统浏览器和跨应用不能恢复 %j', async props => {
      await openSchoolLogin(await launch(props), options)
      expect(state.phase).toBe('confirm')
      expect(action.mock.calls[0][1]).toEqual(credentials)
    })

  it('扫码永远明确授权，拒绝不回退且不泄露 launch_app_id', async () => {
    await launch()
    await openSchoolLogin(request)
    expect(state.phase).toBe('confirm')
    await denySchoolLogin()
    expect(state.phase).toBe('denied')
    expect(action).toHaveBeenCalledWith('consent/decide', { ...credentials, decision: 'deny', revision: 5 })
    expect(__hasPendingCodeForTest()).toBe(false)
  })

  it('桌面拒绝送达后才唤醒窗口，等待期间不允许关闭、重复决定或切入新请求', async () => {
    action.mockResolvedValueOnce({ ...inspection, can_resume: false })
    await openSchoolLogin(await launch(), options)
    await vi.waitFor(() => expect(state.card?.identity).toContain('小湖'))
    const order: string[] = []
    let resolveDeny!: () => void
    action.mockImplementationOnce(() => new Promise(resolve => {
      order.push('deny')
      resolveDeny = () => resolve({ ok: true, status: 'denied' })
    }))
    invoke.mockImplementation(async command => { order.push(command); return true })
    const pending = denySchoolLogin()
    await vi.waitFor(() => expect(order).toEqual(['deny']))
    expect(action).toHaveBeenLastCalledWith('consent/decide', expect.objectContaining({ decision: 'deny' }))
    closeSchoolLogin()
    await denySchoolLogin()
    await confirmSchoolLogin()
    await openSchoolLogin(request)
    expect(state.phase).toBe('denying')
    expect(order).toEqual(['deny'])
    resolveDeny()
    await pending
    expect(order).toEqual(['deny', 'app_center_complete_school_login'])
    expect(state.phase).toBe('idle')
    expect(__hasPendingCodeForTest()).toBe(false)
  })

  it('拒绝超时只唤醒一次，不补发、不降级', async () => {
    action.mockResolvedValueOnce({ ...inspection, can_resume: false })
    await openSchoolLogin(await launch(), options)
    await vi.waitFor(() => expect(state.card?.identity).toContain('小湖'))
    vi.useFakeTimers()
    action.mockReturnValueOnce(new Promise(() => {}))
    invoke.mockClear()
    const pending = denySchoolLogin()
    await vi.advanceTimersByTimeAsync(2999)
    expect(invoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await pending
    await vi.advanceTimersByTimeAsync(21000)
    expect(action.mock.calls.filter(([path]) => path === 'consent/decide')).toHaveLength(1)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('app_center_complete_school_login', {
      appId: 'demo', focusAppWindow: true
    })
    expect(state.phase).toBe('idle')
  })

  it('新增只展示需确认字段，即使服务返回可恢复也不自动操作', async () => {
    action.mockResolvedValueOnce({ ...inspection, required_scopes: ['display_profile'], icon_url: 'javascript:bad' })
    await openSchoolLogin(await launch(), options)
    expect(state.card).toMatchObject({ scopes: [scopes[1]], incremental: true, icon: '' })
    await denySchoolLogin()
    expect(state.phase).toBe('idle')
  })

  it('游乐场授权完成仅唤醒原容器', async () => {
    const appId = 'mini-hbut-playground'
    const game = { ...sdk, mode: 'playground', app_id: appId }
    invoke.mockResolvedValueOnce({ ...detail, sdk: game })
    action.mockResolvedValueOnce({ ...inspection, ...game, can_resume: false })
    await openSchoolLogin(await launch({ appId, mobile: true }), { ...options, appId })
    expect(state.card?.game).toBe(true)
    await confirmSchoolLogin()
    expect(invoke).toHaveBeenLastCalledWith('mini_app_school_login_feedback', { outcome: 'approved' })
    expect(state.phase).toBe('idle')
  })

  it('中途换号不发送批准', async () => {
    await openSchoolLogin(request)
    auth.verifiedStudentId = 'another'
    await confirmSchoolLogin()
    expect(state.phase).toBe('error')
    expect(action).not.toHaveBeenCalledWith('consent/decide', expect.anything())
  })

  it.each(['child', 'frame'])('子窗口或 iframe 无法调用本人接口 %s', async kind => {
    if (kind === 'child') host.label = 'child'
    else vi.stubGlobal('window', { self: {}, top: {} })
    await openSchoolLogin(request)
    expect(action).not.toHaveBeenCalled()
    expect(state.phase).toBe('error')
  })

  it('到期释放请求，迟到确认无效', async () => {
    vi.useFakeTimers()
    await openSchoolLogin(request)
    await vi.advanceTimersByTimeAsync(91_000)
    await confirmSchoolLogin()
    expect(state.phase).toBe('error')
    expect(__hasPendingCodeForTest()).toBe(false)
    expect(action).not.toHaveBeenCalledWith('consent/decide', expect.anything())
  })

  it('过了点击时限，仍要求本人明确确认', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    const ref = await launch()
    vi.advanceTimersByTime(31_000)
    await openSchoolLogin(ref, options)
    expect(state.phase).toBe('confirm')
    expect(action.mock.calls[0][1]).toEqual(credentials)
  })

  it('检查时取消，迟到的恢复许可不得触发决定', async () => {
    let complete!: (data: unknown) => void
    action.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
    const pending = openSchoolLogin(await launch(), options)
    await vi.waitFor(() => expect(action).toHaveBeenCalledTimes(1))
    closeSchoolLogin()
    complete(inspection)
    await pending
    expect(state.phase).toBe('idle')
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('未通过实时核验的身份不能使用新版接口', async () => {
    auth.verifiedStudentId = ''
    await openSchoolLogin(await launch(), options)
    expect(action).not.toHaveBeenCalled()
    expect(state.phase).toBe('error')
  })

  it('应用与详情不匹配时停止', async () => {
    invoke.mockResolvedValueOnce({ ...detail, sdk: { ...sdk, app_id: 'other' } })
    await openSchoolLogin(await launch(), options)
    expect(action).not.toHaveBeenCalled()
    expect(state.phase).toBe('error')
  })

  it('弱网恢复失败不重试、不退回旧版', async () => {
    action.mockResolvedValueOnce(inspection).mockRejectedValueOnce(new Error('private'))
    await openSchoolLogin(await launch(), options)
    expect(state.phase).toBe('error')
    expect(state.errorText).not.toContain('private')
    expect(action).toHaveBeenCalledTimes(2)
    expect(__hasPendingCodeForTest()).toBe(false)
  })

  it('决定超时只提示检查原页面，不重复发送', async () => {
    vi.useFakeTimers()
    action.mockResolvedValueOnce(inspection).mockReturnValueOnce(new Promise(() => {}))
    const pending = openSchoolLogin(await launch(), options)
    await vi.advanceTimersByTimeAsync(21_000)
    await pending
    expect(state.phase).toBe('error')
    expect(state.errorText).toContain('结果暂时未知')
    expect(action).toHaveBeenCalledTimes(2)
    closeSchoolLogin()
    expect(invoke).toHaveBeenLastCalledWith('app_center_complete_school_login', {
      appId: 'demo', focusAppWindow: true
    })
  })

  it.each([{ app_id: 'other' }, { required_scopes: ['unknown'] }, { revision: -1 }, { ok: false }])(
    '异常检查结果不降级 %j', async overrides => {
      action.mockResolvedValueOnce({ ...inspection, ...overrides })
      await openSchoolLogin(await launch(), options)
      expect(state.phase).toBe('error')
      expect(action).toHaveBeenCalledTimes(1)
      expect(__hasPendingCodeForTest()).toBe(false)
    })
})
