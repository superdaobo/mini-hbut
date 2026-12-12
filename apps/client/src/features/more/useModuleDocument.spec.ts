import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useModuleDocument } from './useModuleDocument'

describe('模块文档的加载与离开', () => {
  let scope = effectScope()
  let page: ReturnType<typeof useModuleDocument>
  beforeEach(() => {
    vi.useFakeTimers()
    scope = effectScope()
    page = scope.run(useModuleDocument)!
    page.begin(true)
  })
  afterEach(() => {
    scope.stop()
    vi.useRealTimers()
  })

  it('固定视口文档 onload 后不再等待高度或弹出误报', () => {
    page.loadHint.value = '正在加载'
    const fallback = vi.fn()
    page.afterDelay(4500, fallback)
    expect(page.visible()).toBe(true)
    vi.advanceTimersByTime(12000)
    expect(fallback).not.toHaveBeenCalled()
    expect(page.loading.value).toBe(false)
    expect(page.loadHint.value).toBe('')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('重载或切号使迟到的远端探测和旧文档的后续定时器失效', () => {
    const expired = page.capture()
    const old = vi.fn()
    page.afterDelay(4500, () => page.afterDelay(3000, old))
    vi.advanceTimersByTime(4500)
    page.begin(true)
    const current = page.capture()
    vi.advanceTimersByTime(6000)
    expect(expired()).toBe(false)
    expect(current()).toBe(true)
    expect(old).not.toHaveBeenCalled()
    expect(page.loading.value).toBe(true)
  })

  it('同一文档的 404 晚于 load 也能报错，失败后不被重复回调覆盖', () => {
    const probe = page.capture()
    page.visible()
    expect(probe()).toBe(true)
    page.fail('404', 'https://module.invalid')
    expect(probe()).toBe(false)
    expect(page.visible()).toBe(false)
    page.fail('later')
    expect(page.loadError.value).toBe('404')
    page.begin(true)
    expect(page.loadError.value).toBe('')
    expect(page.externalOpenUrl.value).toBe('')
  })

  it('卸载后不再切换线路、恢复或创建定时器', () => {
    const probe = page.capture()
    const callback = vi.fn()
    page.afterDelay(10, callback)
    scope.stop()
    page.afterDelay(20, callback)
    vi.advanceTimersByTime(30)
    expect(probe()).toBe(false)
    expect(page.visible()).toBe(false)
    expect(callback).not.toHaveBeenCalled()
  })
})
