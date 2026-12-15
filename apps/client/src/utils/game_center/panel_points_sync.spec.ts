/**
 * #1443 宿主内嵌页（more_panel / 小游戏）延迟就绪补刷与切号/登出隔离控制器单测。
 */
import { describe, expect, it, vi } from 'vitest'
import { IDENTITY_SESSION_READY_EVENT } from '../identity_silent_session'
import {
  MORE_PANEL_MODULE_ID,
  SESSION_LOGOUT_EVENT,
  createModuleHostIdentitySyncController
} from './panel_points_sync'
import { sanitizeModuleLaunchUrl } from '../more_modules/launch_url'

const createEventBus = () => {
  const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>()
  return {
    addEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    }),
    removeEventListener: vi.fn((type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.get(type)?.delete(listener)
    }),
    dispatch(event: Event) {
      for (const listener of listeners.get(event.type) || []) {
        if (typeof listener === 'function') listener(event)
        else listener.handleEvent(event)
      }
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0
    }
  }
}

describe('#1443 createModuleHostIdentitySyncController（总面板补刷 & 切号隔离）', () => {
  it('补认证派发的就绪事件不重载正在等待同一次认证的面板，登出仍立即隔离', () => {
    const bus = createEventBus()
    const reloadFrame = vi.fn()
    const controller = createModuleHostIdentitySyncController({
      getModuleId: () => MORE_PANEL_MODULE_ID,
      getVerifiedStudentId: () => '2024001001',
      isFrameReady: () => true,
      isPanelReading: () => true,
      clearLaunchTicket: vi.fn(),
      clearModuleInstances: vi.fn(),
      rebuildHostBridge: vi.fn(),
      reloadFrame,
      eventTarget: bus
    })
    controller.mount()
    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024001001' } }))
    expect(reloadFrame).not.toHaveBeenCalled()
    bus.dispatch(new CustomEvent(SESSION_LOGOUT_EVENT))
    expect(reloadFrame).toHaveBeenCalledTimes(1)
    controller.dispose()
  })

  it('more_panel 回复 auth_unavailable 后收到匹配学号的就绪事件 → 触发安全重载，且同学号至多补刷 1 次防死循环', () => {
    const bus = createEventBus()
    let studentId = '2024001001'
    const deps = {
      getModuleId: () => MORE_PANEL_MODULE_ID,
      getVerifiedStudentId: () => studentId,
      isFrameReady: () => true,
      clearLaunchTicket: vi.fn(),
      clearModuleInstances: vi.fn(),
      rebuildHostBridge: vi.fn(),
      reloadFrame: vi.fn(),
      eventTarget: bus
    }

    const controller = createModuleHostIdentitySyncController(deps)
    controller.mount()

    // 首次请求返回 auth_unavailable
    controller.recordPanelPointsStatus('auth_unavailable', studentId)
    expect(controller.getState().lastPanelPointsStatus).toBe('auth_unavailable')

    // 迟到的异号就绪事件 → 必须忽略
    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024009999' } }))
    expect(deps.reloadFrame).not.toHaveBeenCalled()

    // 匹配当前学号的就绪事件 → 触发 1 次安全重载
    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId } }))
    expect(deps.reloadFrame).toHaveBeenCalledTimes(1)
    expect(controller.getState().autoReloadedStudentIds).toEqual(['2024001001'])

    // 若重载后仍因其它故障回复 auth_unavailable，再次收到同学号就绪事件 → 绝不再触发重载（防死循环）
    controller.recordPanelPointsStatus('auth_unavailable', studentId)
    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId } }))
    expect(deps.reloadFrame).toHaveBeenCalledTimes(1)

    controller.dispose()
    expect(bus.count(IDENTITY_SESSION_READY_EVENT)).toBe(0)
    expect(bus.count(SESSION_LOGOUT_EVENT)).toBe(0)
  })

  it('more_panel 已拿到 ok 或 feature_disabled 时收到就绪事件不打扰重载', () => {
    const bus = createEventBus()
    const deps = {
      getModuleId: () => MORE_PANEL_MODULE_ID,
      getVerifiedStudentId: () => '2024001001',
      isFrameReady: () => true,
      clearLaunchTicket: vi.fn(),
      clearModuleInstances: vi.fn(),
      rebuildHostBridge: vi.fn(),
      reloadFrame: vi.fn(),
      eventTarget: bus
    }

    const controller = createModuleHostIdentitySyncController(deps)
    controller.mount()

    controller.recordPanelPointsStatus('ok', '2024001001')
    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024001001' } }))
    expect(deps.reloadFrame).not.toHaveBeenCalled()

    controller.recordPanelPointsStatus('feature_disabled', '2024001001')
    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024001001' } }))
    expect(deps.reloadFrame).not.toHaveBeenCalled()

    controller.dispose()
  })

  it('小游戏 iframe 挂载时收到匹配就绪事件 → 仅重建宿主桥，绝不重载打断对局', () => {
    const bus = createEventBus()
    const deps = {
      getModuleId: () => 'hbut_2048',
      getVerifiedStudentId: () => '2024001001',
      isFrameReady: () => true,
      clearLaunchTicket: vi.fn(),
      clearModuleInstances: vi.fn(),
      rebuildHostBridge: vi.fn(),
      reloadFrame: vi.fn(),
      eventTarget: bus
    }

    const controller = createModuleHostIdentitySyncController(deps)
    controller.mount()

    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024001001' } }))
    expect(deps.rebuildHostBridge).toHaveBeenCalledTimes(1)
    expect(deps.reloadFrame).not.toHaveBeenCalled()

    controller.dispose()
  })

  it('切号（A→B）与登出（A→空 + hbu-session-logout）立即清理 ticket/状态并重载，且单次登出不重复二次重载', () => {
    const bus = createEventBus()
    let currentStudentId = '2024001001'
    const deps = {
      getModuleId: () => MORE_PANEL_MODULE_ID,
      getVerifiedStudentId: () => currentStudentId,
      isFrameReady: () => true,
      clearLaunchTicket: vi.fn(),
      clearModuleInstances: vi.fn(),
      rebuildHostBridge: vi.fn(),
      reloadFrame: vi.fn(),
      eventTarget: bus
    }

    const controller = createModuleHostIdentitySyncController(deps)
    controller.mount()

    // 账号 A 曾触发过补刷并记录了 ok 状态
    controller.recordPanelPointsStatus('auth_unavailable', currentStudentId)
    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: currentStudentId } }))
    expect(deps.reloadFrame).toHaveBeenCalledTimes(1)
    controller.recordPanelPointsStatus('ok', currentStudentId)

    // 1) 切号 A → B：立即清 ticket、清模块实例、清补刷记录、重建桥并重载
    currentStudentId = '2024002002'
    controller.handleVerifiedStudentChange('2024002002', '2024001001')
    expect(deps.clearLaunchTicket).toHaveBeenCalledTimes(1)
    expect(deps.clearModuleInstances).toHaveBeenCalledTimes(1)
    expect(deps.rebuildHostBridge).toHaveBeenCalledTimes(1)
    expect(deps.reloadFrame).toHaveBeenCalledTimes(2)
    expect(controller.getState()).toEqual({
      lastPanelPointsStatus: null,
      lastPanelPointsStudentId: '',
      autoReloadedStudentIds: []
    })

    // 切号后账号 B 遇到 auth_unavailable，其首次就绪仍可触发 1 次补刷
    controller.recordPanelPointsStatus('auth_unavailable', currentStudentId)
    bus.dispatch(new CustomEvent(IDENTITY_SESSION_READY_EVENT, { detail: { studentId: '2024002002' } }))
    expect(deps.reloadFrame).toHaveBeenCalledTimes(3)

    // 2) 登出流程：AuthCoordinator 先清 store（B → ''）再派发 hbu-session-logout → 仅重载 1 次
    currentStudentId = ''
    controller.handleVerifiedStudentChange('', '2024002002')
    bus.dispatch(new CustomEvent(SESSION_LOGOUT_EVENT, { detail: { manual: true } }))
    expect(deps.reloadFrame).toHaveBeenCalledTimes(4)
    expect(deps.clearModuleInstances).toHaveBeenCalledTimes(2)

    // 3) 若单测/外部直接派发 hbu-session-logout（先于 store 变更）→ 立即隔离且后续 watch 不二次重载
    currentStudentId = '2024003003'
    controller.recordPanelPointsStatus('ok', currentStudentId)
    bus.dispatch(new CustomEvent(SESSION_LOGOUT_EVENT, { detail: { manual: false } }))
    expect(deps.reloadFrame).toHaveBeenCalledTimes(5)
    currentStudentId = ''
    controller.handleVerifiedStudentChange('', '2024003003')
    expect(deps.reloadFrame).toHaveBeenCalledTimes(5)

    controller.dispose()
  })
})

describe('#1443 #1455 do not reuse identity in iframe URLs', () => {
  const urlWithA =
    'https://hbut.6661111.xyz/modules/main/more_panel/1.0.0/site/index.html?student_id=2024001001&player_name=张三&class_name=软件2401&gpt=old-ticket&theme=dark'

  it('同账号在线也仅保留非身份参数', () => {
    expect(sanitizeModuleLaunchUrl(urlWithA)).toBe(urlWithA.split('?')[0] + '?theme=dark')
  })

  it('登出或切号后立即剥离旧账号身份参数与一次性 ticket，保留主题等非身份参数', () => {
    const afterLogout = new URL(sanitizeModuleLaunchUrl(urlWithA))
    expect(afterLogout.searchParams.has('student_id')).toBe(false)
    expect(afterLogout.searchParams.has('player_name')).toBe(false)
    expect(afterLogout.searchParams.has('class_name')).toBe(false)
    expect(afterLogout.searchParams.has('gpt')).toBe(false)
    expect(afterLogout.searchParams.get('theme')).toBe('dark')

    const afterSwitch = new URL(sanitizeModuleLaunchUrl(urlWithA + '&student_id=2024002002'))
    expect(afterSwitch.searchParams.has('student_id')).toBe(false)
    expect(afterSwitch.searchParams.has('player_name')).toBe(false)
    expect(afterSwitch.searchParams.has('gpt')).toBe(false)
    expect(afterSwitch.searchParams.get('theme')).toBe('dark')
  })
})
