import { createSSRApp, effectScope, nextTick, reactive, shallowRef } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GlassSwitch from './GlassSwitch.vue'
import { stepSwitch } from './useSwitchMotion'
import { useSwitchGesture } from './useSwitchGesture'

function mount() {
  const events = new EventTarget()
  vi.stubGlobal('window', events)
  const input = {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
    checked: false,
    click: vi.fn()
  }
  const props = reactive({ checked: false, disabled: false })
  const change = vi.fn((next: boolean) => { props.checked = next })
  const scope = effectScope()
  const element = shallowRef(input as unknown as HTMLInputElement)
  const gesture = scope.run(() => useSwitchGesture(element, props, change))!
  const fire = (key: keyof typeof gesture.events, fields = {}) => {
    const event = { pointerId: 1, isPrimary: true, button: 0, clientX: 0, clientY: 0,
      preventDefault: vi.fn(), ...fields }
    gesture.events[key](event as unknown as PointerEvent & KeyboardEvent)
    return event
  }
  return { input, fire, props, change, events, scope, position: gesture.position }
}

afterEach(() => { vi.unstubAllGlobals() })

describe('通知开关', () => {
  it('原生复选框带有可读名称及禁用、勾选状态', async () => {
    const html = await renderToString(createSSRApp(GlassSwitch, { label: '上课提醒', checked: true, disabled: true }))
    for (const attr of ['role="switch"', 'type="checkbox"', 'aria-label="上课提醒"', 'checked', 'disabled']) {
      expect(html).toContain(attr)
    }
  })
  it('按下和移动有各自的惯性，反向轻点时保留当前速度并最终停帧', () => {
    const slide = { x: 0, v: 0 }, lens = { x: 0, v: 0 }
    const step = (checked: boolean, drag: number | null = null) => stepSwitch(slide, lens, checked, drag, 1 / 60)
    for (let i = 0; i < 6; i++) step(true)
    expect(slide.x).toBeGreaterThan(.4)
    expect(slide.x).toBeLessThan(.72)
    expect(lens.x).toBeGreaterThan(.55)
    const previous = slide.x
    step(false)
    expect(slide.x).toBeGreaterThan(previous)
    for (let i = 0; i < 60; i++) step(false, .35)
    expect(slide.x).toBeCloseTo(.35)
    expect(lens.x).toBeCloseTo(1)
    for (let i = 0; i < 90; i++) step(false)
    expect(step(false)).toBe(false)
    expect(slide.x).toBe(0)
    expect(lens.x).toBe(0)
  })

  it('短距离快拨按方向吸附，慢拖和停住后释放按中点判定', async () => {
    const { scope, fire, props, change } = mount()
    fire('pointerdown', { timeStamp: 10 })
    fire('pointerup', { clientX: 7, timeStamp: 40 })
    expect(props.checked).toBe(true)
    await nextTick()
    fire('pointerdown', { timeStamp: 200 })
    fire('pointermove', { clientX: -7, timeStamp: 225 })
    fire('pointerup', { clientX: -7, timeStamp: 530 })
    fire('pointerdown', { timeStamp: 650 })
    fire('pointerup', { clientX: -7, timeStamp: 760 })
    expect(change).toHaveBeenCalledTimes(1)
    fire('pointerdown', { timeStamp: 900 })
    fire('pointermove', { clientX: -7, timeStamp: 925 })
    fire('pointerup', { clientX: -9, timeStamp: 945 })
    expect(props.checked).toBe(false)
    scope.stop()
  })

  it('无速度信息时横向越过中点才改变，释放后的点击不能反向切回', async () => {
    const { scope, fire, props, change, position } = mount()
    fire('pointerdown')
    fire('pointermove', { clientX: 16 })
    expect(position.value).toBeCloseTo(16 / 22)
    expect(change).not.toHaveBeenCalled()
    fire('pointerup', { clientX: 16 })
    expect(fire('click', { detail: 1 }).preventDefault).toHaveBeenCalled()
    await nextTick()
    expect(props.checked).toBe(true)
    expect(change).toHaveBeenCalledTimes(1)
    fire('pointerdown')
    fire('pointerup', { clientX: -8 })
    expect(change).toHaveBeenCalledTimes(1)
    fire('pointerdown')
    fire('pointerup', { clientX: -18 })
    expect(props.checked).toBe(false)
    scope.stop()
  })

  it('纵向滚动、失焦、取消、丢失捕获、Esc 和禁用都放弃拖动', async () => {
    const { scope, fire, events, change, props, input } = mount()
    for (const action of [
      () => fire('pointermove', { clientY: 12 }),
      () => events.dispatchEvent(new Event('blur')),
      () => fire('pointercancel'),
      () => fire('lostpointercapture'),
      () => fire('keydown', { key: 'Escape' }),
      () => { props.disabled = true }
    ]) {
      fire('pointerdown')
      action()
      await nextTick()
      fire('pointerup', { clientX: 20 })
      expect(fire('click', { detail: 1 }).preventDefault).toHaveBeenCalled()
    }
    expect(input.releasePointerCapture).toHaveBeenCalledTimes(6)
    expect(change).not.toHaveBeenCalled()
    scope.stop()
  })

  it('轻触沿用原生 change，键盘和读屏激活不会被拖动取消拦截', () => {
    const { scope, input, fire, change } = mount()
    fire('pointerdown')
    fire('pointerup')
    expect(fire('click', { detail: 1 }).preventDefault).not.toHaveBeenCalled()
    input.checked = true
    fire('change')
    expect(change).toHaveBeenCalledExactlyOnceWith(true)
    fire('pointerdown')
    fire('pointercancel')
    fire('keydown', { key: 'Enter' })
    expect(input.click).toHaveBeenCalledOnce()
    expect(fire('click', { detail: 0 }).preventDefault).not.toHaveBeenCalled()
    scope.stop()
  })
})
