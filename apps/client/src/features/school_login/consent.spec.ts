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
