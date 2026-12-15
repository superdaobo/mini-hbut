import { effectScope, nextTick, ref, type Ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useModalOverlay } from './useModalOverlay'

// 与 homeCatalog.spec 一样在 Node 中派发真实事件，只模拟弹层使用的 DOM 接口。
class Control {
  style = { overflowY: 'auto' }
  isConnected = true
  tabIndex = 0
  disabled = false
  leaving = false
  hidden = false
  dialog?: Control
  constructor(public children: Control[] = []) {}
  focus() { doc.activeElement = this }
  contains(node: Control) { return this === node || this.children.includes(node) }
  closest(selector: string): Control | null {
    if (selector === '[role="dialog"]') return this.dialog ?? this
    return this.leaving && selector.includes('leave-active') ? this : null
  }
  matches(selector: string) { return selector === ':disabled' && this.disabled }
  getClientRects() { return this.hidden ? [] : [{}] }
  hasAttribute() { return false }
  querySelectorAll() { return this.children }
}

let scope: ReturnType<typeof effectScope>
let doc: { activeElement: Control; body: Control }
let trigger: Control
let first: Control
let last: Control
let panel: Control
let nodes: Map<string, Control>
let open: Ref<boolean>

function key(key: string, flags: Partial<KeyboardEvent> = {}) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key }, flags)
  window.dispatchEvent(event)
  return event.defaultPrevented
}

beforeEach(() => {
  trigger = new Control()
  first = new Control()
  last = new Control()
  panel = new Control([first, last])
  nodes = new Map([['.sheet', panel]])
  doc = { activeElement: trigger, body: new Control() }
  vi.stubGlobal('document', Object.assign(doc, { querySelector: (selector: string) => nodes.get(selector) }))
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('HTMLElement', Control)
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }))
  scope = effectScope()
  open = ref(false)
  scope.run(() => useModalOverlay(open, undefined, '.sheet'))
})
afterEach(() => {
  scope.stop()
  vi.unstubAllGlobals()
})

describe('首页弹层焦点管理', () => {
  it('在 Teleport 更新后聚焦，Tab 只接管首尾，关闭后回到触发按钮', async () => {
    const disabled = new Control()
    disabled.disabled = true
    const hidden = new Control()
    hidden.hidden = true
    const skipped = new Control()
    skipped.tabIndex = -1
    panel.children = [disabled, first, last, skipped, hidden]
    open.value = true
    expect(doc.activeElement).toBe(trigger)
    await nextTick()
    expect(doc.activeElement).toBe(first)
    expect(key('Tab')).toBe(false)
    expect(key('Tab', { shiftKey: true })).toBe(true)
    expect(doc.activeElement).toBe(last)
    expect(key('Tab')).toBe(true)
    expect(doc.activeElement).toBe(first)
    expect(key('Escape')).toBe(true)
    await nextTick()
    expect(doc.activeElement).toBe(trigger)
    expect(doc.body.style.overflowY).toBe('auto')
  })

  it('保留已聚焦的输入框，避开输入法、组合键和全屏公告', async () => {
    open.value = true
    last.focus()
    await nextTick()
    expect(doc.activeElement).toBe(last)
    expect(key('Escape', { isComposing: true })).toBe(false)
    expect(key('Escape', { keyCode: 229 })).toBe(false)
    expect(key('Tab', { ctrlKey: true })).toBe(false)
    nodes.set('.announcement-fullscreen-overlay, .notice-confirm-overlay', new Control())
    expect(key('Tab')).toBe(false)
    expect(key('Escape')).toBe(false)
    expect(open.value).toBe(true)
  })

  it('只操作顶层，兼容由 IOSSelect 自行管理焦点的调用', async () => {
    const detail = ref(false)
    const select = ref(false)
    const button = new Control()
    const content = new Control()
    content.dialog = new Control([button])
    nodes.set('.agenda-detail', content)
    scope.run(() => {
      useModalOverlay(detail, undefined, '.agenda-detail')
      useModalOverlay(select)
    })
    open.value = true
    await nextTick()
    last.focus()
    detail.value = true
    await nextTick()
    expect(doc.activeElement).toBe(button)
    select.value = true
    expect(key('Tab')).toBe(false)
    expect(key('Escape')).toBe(true)
    expect(select.value).toBe(false)
    expect(detail.value).toBe(true)
    expect(key('Tab')).toBe(true)
    expect(doc.activeElement).toBe(button)
    window.dispatchEvent(new Event('hbu-overlay-back', { cancelable: true }))
    await nextTick()
    expect(doc.activeElement).toBe(last)
    expect(open.value).toBe(true)
    expect(doc.body.style.overflowY).toBe('hidden')
  })

  it('内容动态移除后焦点不会穿透，关闭后不覆盖新页面已有焦点', async () => {
    open.value = true
    await nextTick()
    panel.children = []
    doc.body.focus()
    expect(key('Tab')).toBe(true)
    expect(panel.tabIndex).toBe(-1)
    expect(doc.activeElement).toBe(panel)
    open.value = false
    const nextPage = new Control()
    nextPage.focus()
    await nextTick()
    expect(doc.activeElement).toBe(nextPage)
  })

  it('同一轮渲染中切换弹层时旧回调失效，焦点落在新弹层', async () => {
    const next = ref(false)
    const button = new Control()
    nodes.set('.next', new Control([button]))
    scope.run(() => useModalOverlay(next, undefined, '.next'))
    const staleFocus = vi.spyOn(first, 'focus')
    open.value = true
    open.value = false
    next.value = true
    await nextTick()
    expect(staleFocus).not.toHaveBeenCalled()
    expect(doc.activeElement).toBe(button)
    expect(doc.body.style.overflowY).toBe('hidden')
    expect(key('Escape')).toBe(true)
    await nextTick()
    expect(doc.activeElement).toBe(trigger)
  })

  it.each(['离场', '卸载', '失联'])('%s时不把焦点拉回旧页面', async mode => {
    open.value = true
    await nextTick()
    if (mode === '卸载') scope.stop()
    else open.value = false
    trigger.leaving = mode === '离场'
    trigger.isConnected = mode !== '失联'
    doc.body.focus()
    await nextTick()
    expect(doc.activeElement).toBe(doc.body)
    expect(key('Tab')).toBe(false)
    expect(doc.body.style.overflowY).toBe('auto')
  })
})
