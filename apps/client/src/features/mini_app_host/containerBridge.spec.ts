import { describe, expect, it, vi, beforeEach } from 'vitest'
import { invokeNative } from '../../platform/native'
import {
  closePlaygroundContainer,
  installPlaygroundSessionCleanupListener,
  isAllowedContainerMessageOrigin,
  isValidContainerBridgeRequest,
  matchesBridgeRequestId,
  PLAYGROUND_ALLOWED_ORIGIN
} from './containerBridge'

vi.mock('../../platform/native', () => ({
  invokeNative: vi.fn(async () => true)
}))

describe('mini_app_host 容器桥契约', () => {
  beforeEach(() => {
    vi.mocked(invokeNative).mockClear()
  })

  it('origin 不匹配或非 HTTPS 消息一律判定为非白名单丢弃', () => {
    expect(isAllowedContainerMessageOrigin(PLAYGROUND_ALLOWED_ORIGIN)).toBe(true)
    expect(isAllowedContainerMessageOrigin(`${PLAYGROUND_ALLOWED_ORIGIN}/`)).toBe(true)
    expect(isAllowedContainerMessageOrigin('http://playground.xn--vhq74jc2fzpchter27a.com')).toBe(false)
    expect(isAllowedContainerMessageOrigin('https://evil.example.com')).toBe(false)
    expect(isAllowedContainerMessageOrigin('https://mini.hbut.site')).toBe(false)
    expect(isAllowedContainerMessageOrigin('not a url')).toBe(false)
  })

  it('严格校验协议信封并按 request_id 配对响应', () => {
    const req = {
      protocol_version: 1,
      type: 'mini-hbut:container:auth',
      action: 'login',
      request_id: 'req_abc-1'
    }
    expect(isValidContainerBridgeRequest(req)).toBe(true)
    expect(isValidContainerBridgeRequest({ ...req, action: 'invoke' })).toBe(false)
    expect(isValidContainerBridgeRequest({ ...req, type: 'other' })).toBe(false)
    expect(matchesBridgeRequestId({ request_id: 'req_abc-1', authenticated: true }, 'req_abc-1')).toBe(true)
    expect(matchesBridgeRequestId({ request_id: 'other', authenticated: true }, 'req_abc-1')).toBe(false)
  })

  it('切号 / 登出事件触发容器销毁清理', async () => {
    const target = new EventTarget() as unknown as Window
    const unlisten = installPlaygroundSessionCleanupListener(target)
    target.dispatchEvent(new Event('hbu-session-logout'))
    await Promise.resolve()
    expect(invokeNative).toHaveBeenCalledWith('mini_app_close', {})

    vi.mocked(invokeNative).mockClear()
    unlisten()
    target.dispatchEvent(new Event('hbu-session-logout'))
    await Promise.resolve()
    expect(invokeNative).not.toHaveBeenCalled()
  })

  it('手动退出游乐场时清理原生容器窗口', async () => {
    await closePlaygroundContainer()
    expect(invokeNative).toHaveBeenCalledWith('mini_app_close', {})
  })
})
