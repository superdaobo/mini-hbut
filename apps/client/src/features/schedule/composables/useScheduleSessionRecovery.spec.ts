import { effectScope, nextTick, ref } from 'vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { useScheduleSessionRecovery } from './useScheduleSessionRecovery'

function setupRecovery() {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const loading = ref(true)
  const online = ref(false)
  const expired = ref(false)
  const refresh = vi.fn()
  const recovery = scope.run(() => useScheduleSessionRecovery({
    loading,
    isOnline: () => online.value,
    needsRefresh: () => expired.value,
    refresh
  }))!
  return { recovery, loading, online, expired, refresh }
}

describe('课表会话恢复', () => {
  it.each([true, false])('切回时先等旧请求完成，会话过期为 %s 时按结果决定是否补刷', async (expired) => {
    const state = setupRecovery()
    state.recovery.deactivate()
    state.online.value = true
    state.recovery.activate()
    await nextTick()
    expect(state.refresh).not.toHaveBeenCalled()

    state.expired.value = expired
    state.loading.value = false
    await nextTick()
    expect(state.refresh).toHaveBeenCalledTimes(expired ? 1 : 0)
  })

  it('再次离开时取消排队，返回课表后才补刷', async () => {
    const state = setupRecovery()
    state.recovery.deactivate()
    state.online.value = true
    state.recovery.activate()
    state.recovery.deactivate()

    state.expired.value = true
    state.loading.value = false
    await nextTick()
    expect(state.refresh).not.toHaveBeenCalled()

    state.recovery.activate()
    expect(state.refresh).toHaveBeenCalledOnce()
  })

  it('会话尚未恢复时继续等待，激活期间重复收到的恢复事件只刷新一次', async () => {
    const state = setupRecovery()
    state.recovery.deactivate()
    state.recovery.activate()
    state.expired.value = true
    state.loading.value = false
    await nextTick()
    expect(state.refresh).not.toHaveBeenCalled()

    state.loading.value = true
    state.online.value = true
    state.recovery.notifyOnline()
    state.recovery.notifyOnline()
    await nextTick()
    expect(state.refresh).not.toHaveBeenCalled()

    state.loading.value = false
    await nextTick()
    expect(state.refresh).toHaveBeenCalledOnce()
  })

  it('激活态收到 notifyOnline 排队后离开并切回，仍保留强制补刷语义 (#1450)', async () => {
    const state = setupRecovery()
    state.online.value = true
    state.expired.value = false
    state.loading.value = true
    state.recovery.notifyOnline()
    state.recovery.deactivate()

    state.loading.value = false
    await nextTick()
    expect(state.refresh).not.toHaveBeenCalled()

    state.recovery.activate()
    expect(state.refresh).toHaveBeenCalledOnce()
  })
})
