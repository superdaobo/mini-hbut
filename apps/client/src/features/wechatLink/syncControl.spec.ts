import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushWechatPause } from './syncControl'

const state = vi.hoisted(() => ({
  owner: 'first',
  pending: null as null | { studentId: string; marker: string },
  action: vi.fn(),
  ack: vi.fn()
}))
vi.mock('../../stores/auth', () => ({ useAuthStore: () => ({ verifiedStudentId: state.owner }) }))
vi.mock('../account/accountApi', () => ({ accountAction: state.action }))
vi.mock('../../utils/privacy_options', () => ({
  pendingWechatPause: () => state.pending, acknowledgeWechatPause: state.ack
}))

describe('同步暂停的授权操作', () => {
  beforeEach(() => {
    state.owner = 'first'
    state.pending = { studentId: 'first', marker: 'v1' }
    state.action.mockReset()
    state.ack.mockReset().mockReturnValue(true)
  })

  it('只对本人当前关联暂停，不自动恢复', async () => {
    state.action.mockResolvedValueOnce({ ok: true, state: 'linked', link_id: 'A' })
      .mockResolvedValueOnce({ ok: true, state: 'paused', link_id: 'A' })
    expect(await Promise.all([flushWechatPause(), flushWechatPause()])).toEqual([true, true])
    expect(state.action.mock.calls).toEqual([['wechat/status', {}], ['wechat/pause', { link_id: 'A' }]])
    expect(state.ack).toHaveBeenCalledTimes(1)
  })

  it('未登录、未确认、掉线都不冒充已撤权，联网后先查状态', async () => {
    state.owner = ''
    expect(await flushWechatPause()).toBe(false)
    expect(state.action).not.toHaveBeenCalled()
    state.owner = 'first'
    state.action.mockRejectedValueOnce(new Error('offline'))
    expect(await flushWechatPause()).toBe(false)
    state.action.mockResolvedValueOnce({ ok: false })
    expect(await flushWechatPause()).toBe(false)
    expect(state.ack).not.toHaveBeenCalled()
    state.action.mockResolvedValueOnce({ ok: true, state: 'paused' })
    expect(await flushWechatPause()).toBe(true)
  })

  it('切号丢弃旧结果，独立提交下一账号的暂停', async () => {
    let finish!: (v: unknown) => void
    state.action.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const stale = flushWechatPause()
    state.owner = 'second'
    state.pending = { studentId: 'second', marker: 'v2' }
    state.action.mockResolvedValueOnce({ ok: true, state: 'unlinked' })
    expect(await flushWechatPause()).toBe(true)
    finish({ ok: true, state: 'linked', link_id: 'A' })
    expect(await stale).toBe(false)
    expect(state.action).toHaveBeenCalledTimes(2)
    expect(state.ack).toHaveBeenCalledWith(state.pending)
  })
})
