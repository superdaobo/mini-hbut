import { afterEach, describe, expect, it, vi } from 'vitest'
import { get, post } from './website_demo_http'

describe('官网离线演示的 HTTP 请求', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('没有会话存储时仍使用内置演示课表和电表', async () => {
    vi.stubGlobal('localStorage', undefined)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect(await get('/v2/semesters')).toMatchObject({ status: 200, data: { success: true } })
    expect(await post('/v2/schedule/query')).toMatchObject({ status: 200, data: { success: true } })
    expect(await post('/v2/electricity/balance')).toMatchObject({ data: { success: true, balance: '39.67' } })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('未知路由不回退到真实服务', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    for (const request of [get, post]) {
      expect(await request('/unknown')).toMatchObject({ data: { success: false, demo_disabled: true } })
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})
