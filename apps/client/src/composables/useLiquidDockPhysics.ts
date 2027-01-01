import { ref, watch, type Ref } from 'vue'
import { MAIN_TABS } from '../navigation/app_navigation'

export const LIQUID_TAB_KEYS = MAIN_TABS
export type LiquidTabKey = (typeof LIQUID_TAB_KEYS)[number]

const lastTab = LIQUID_TAB_KEYS.length - 1
const tabIndex = (key: string) => Math.max(0, LIQUID_TAB_KEYS.indexOf(key as LiquidTabKey))
const minLiftMs = 220

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** 橡胶阻尼过冲（模拟 iOS 拖过边界时的弹性拉扯感） */
const rubberBand = (raw: number, min: number, max: number, range = 0.32): number => {
  if (raw < min) {
    const over = min - raw
    return min - (over * range) / (over + range)
  }
  if (raw > max) {
    const over = raw - max
    return max + (over * range) / (over + range)
  }
  return raw
}

// 按真实时间求解二阶弹簧。目标变化时直接沿用当前位置和速度，低帧率下不需要补帧。
// omega 是固有角频率，阻尼比为 1 时临界阻尼，小于 1 时允许轻微回弹。
function spring(omega: number, dampingRatio: number) {
  const decayRate = omega * dampingRatio
  const frequency = omega * Math.sqrt(1 - dampingRatio ** 2)
  return (position: number, velocity: number, target: number, dt: number): [number, number] => {
    const offset = position - target
    const decay = Math.exp(-decayRate * dt)
    const cosine = Math.cos(frequency * dt)
    const sine = frequency === 0 ? dt : Math.sin(frequency * dt) / frequency
    const nextOffset = offset * cosine + (velocity + decayRate * offset) * sine
    const nextSpeed = velocity * cosine - (decayRate * velocity + omega ** 2 * offset) * sine
    return [target + decay * nextOffset, decay * nextSpeed]
  }
}

// Use GlassTabBar's landing and lift periods for taps. Keep a short,
// critically damped response under the finger on the native CSS path.
const followTouch = spring(88, 1)
const settleTab = spring(2 * Math.PI / .4, .85)
const liftLens = spring(2 * Math.PI / .25, 1)
const lensShape = spring(22, .74)
const dockShape = spring(17, .76)

/**
 * 底栏阻尼弹簧与拖动反馈。
 * - 按下即刻抬起水滴透镜并让外层玻璃 Dock 轻柔鼓起；
 * - 速度决定透镜的伸缩，位置与抬升量连续控制图标和文字的放大区域；
 * - hoveredTabIndex 只做命中反馈，经过标签时不触发切页；
 * - 松手或点击切换时以阻尼弹簧平滑过冲回弹，静止后立刻停掉 rAF（空闲零功耗）。
 */
export const useLiquidDockPhysics = (options: {
  tabBarRef: Ref<HTMLElement | null>
  activeTab: Ref<string>
  onSelectTab: (tab: LiquidTabKey) => void
}) => {
  const { tabBarRef, activeTab, onSelectTab } = options

  const isLiquidEngaged = ref(false) // 按压 / 拖曳 / 弹簧飞行中 -> 亮起放大折射水滴盖层
  const isDragging = ref(false)
  const hoveredTabIndex = ref<number | null>(null)

  const getActiveIndex = () => tabIndex(activeTab.value)

  // 连续弹簧状态（直接写 DOM CSS 变量，零 Vue 响应式每帧重渲染开销）
  let pos = getActiveIndex()
  let vel = 0
  let targetPos = pos

  let scaleX = 1
  let velSX = 0
  let scaleY = 1
  let velSY = 0

  let dockShiftX = 0
  let velDockX = 0
  let dockScaleX = 1
  let velDockSX = 0
  let dockScaleY = 1
  let velDockSY = 0

  let glintX = 50
  let contactX = 0
  let contactY = 0
  let pressLift = 0
  let velLift = 0
  let liftUntil = 0
  let keyTarget: LiquidTabKey | null = null

  let pointerActive = false
  let handledPress = false
  let pressBar: HTMLElement | null = null
  let pointerId: number | null = null
  let dragStartX = 0
  let lastPointerX = 0
  let lastPointerTime = 0
  let dragMoved = false
  let pointerVel = 0 // tab-units / sec
  let rawOverEdge = 0 // 越过左/右边界的量

  let rafId = 0
  let lastTick = 0
  let bounds: { left: number; width: number; pad: number; viewport: number; minY: number; maxY: number } | null = null
  let styledElement: HTMLElement | null = null
  const previous = new Map<string, string>()

  const write = (el: HTMLElement, name: string, value: string) => {
    if (previous.get(name) === value) return
    el.style.setProperty(name, value)
    previous.set(name, value)
  }

  const isLiquidEnabled = () =>
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-ui-liquid') === 'on'

  const applyVarsToDom = () => {
    const el = tabBarRef.value
    if (!el) return
    if (el !== styledElement) {
      previous.clear()
      styledElement = el
    }
    write(el, '--lg-pill-x', pos.toFixed(4))
    write(el, '--lg-pill-sx', scaleX.toFixed(4))
    write(el, '--lg-pill-sy', scaleY.toFixed(4))
    write(el, '--lg-pill-lift', clamp(pressLift, 0, 1).toFixed(4))
    write(el, '--lg-dock-tx', `${dockShiftX.toFixed(2)}px`)
    write(el, '--lg-dock-sx', dockScaleX.toFixed(4))
    write(el, '--lg-dock-sy', dockScaleY.toFixed(4))
    write(el, '--lg-glint-x', `${glintX.toFixed(1)}%`)
    // 外层亮边追踪整条底栏的触点，内层高光相对透镜本身计算，转向时有少量滞后。
    const light = clamp(43 + contactX * 55 - vel * 1.85, 10, 90)
    write(el, '--lg-lens-light', `${light.toFixed(1)}%`)
    write(el, '--lg-glint-y', `${(50 + contactY * 46).toFixed(1)}%`)
    write(el, '--lg-lens-y', `${(contactY * pressLift * 1.6).toFixed(2)}px`)
  }

  // 测量手势开始时的槽位。形变后的包围框不应成为下一帧的输入。
  const measure = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect()
    // 连续点按时前一次弹簧尚未停下。以静止坐标命中，避免从外沿开始拖动时跳格。
    const width = rect.width / dockScaleX
    const margin = clamp(rect.height * 0.25, 12, 22)
    bounds = {
      left: rect.left + (rect.width - width) / 2 - dockShiftX, width, viewport: window.innerWidth,
      pad: 6 + (el.clientLeft || 0), minY: rect.top - margin, maxY: rect.bottom + margin
    }
    return bounds
  }

  const resolveRawTabFloat = (clientX: number) => {
    const el = tabBarRef.value
    if (!el) return { raw: pos, clamped: pos, ratio: 0.5, tabWidth: 84 }
    const rect = bounds?.viewport === window.innerWidth ? bounds : measure(el)
    const { pad } = rect
    const usable = Math.max(1, rect.width - pad * 2)
    const ratio = (clientX - rect.left - pad) / usable
    const raw = ratio * LIQUID_TAB_KEYS.length - 0.5
    return { raw, clamped: clamp(raw, 0, lastTab), ratio: clamp(ratio, 0, 1), tabWidth: Math.max(40, usable / LIQUID_TAB_KEYS.length) }
  }

  const tick = (now: number) => {
    const dt = clamp((now - lastTick) / 1000, .001, .05)
    lastTick = now

    if (pointerActive) {
      // 透镜中心始终位于首尾标签之间，靠两端减小惯性拉伸。
      ;[pos, vel] = dragMoved
        ? followTouch(pos, vel, targetPos, dt)
        : settleTab(pos, vel, targetPos, dt)
      pos = clamp(pos, 0, lastTab)

      const speed = Math.min(16, Math.abs(vel) + Math.abs(pointerVel) * 0.4)
      const edgeClearance = Math.min(pos, lastTab - pos)
      const edgeFactor = clamp(edgeClearance / 0.35, 0, 1)
      const stretch = Math.min(0.16, speed * 0.016) * (0.35 + 0.65 * edgeFactor)
      const wallPress = Math.min(0.08, Math.abs(rawOverEdge) * 0.16)

      const targetSX = 1.02 + stretch - wallPress
      const targetSY = 1.04 - stretch * .68 + wallPress * .35
      ;[scaleX, velSX] = lensShape(scaleX, velSX, targetSX, dt)
      ;[scaleY, velSY] = lensShape(scaleY, velSY, targetSY, dt)
      ;[pressLift, velLift] = liftLens(pressLift, velLift, 1, dt)

      // 越界拖曳时的橡皮筋拉扯统一由整个外层玻璃 Dock 承载，且按真实屏幕剩余边距硬限幅，绝不碰边/出屏
      const dockW = Math.max(200, bounds?.width || 340)
      const sideMargin = bounds ? Math.max(0, Math.min(bounds.left, bounds.viewport - bounds.left - dockW)) : 16
      const safeGutter = 7
      const maxScaleDelta = Math.min(0.026, Math.max(0, ((sideMargin - safeGutter) * 0.45 * 2) / dockW))
      const dockOver = rubberBand(rawOverEdge, 0, 0, 0.75)
      const targetDockSX = 1 + Math.min(maxScaleDelta, 0.010 + Math.abs(dockOver) * 0.024 + stretch * 0.02)
      const scaleHalfGrow = ((targetDockSX - 1) * dockW) / 2
      const maxShift = Math.max(0, sideMargin - scaleHalfGrow - safeGutter)
      const dockPull = clamp(dockOver * 16 + clamp(vel, -8, 8) * 0.25, -maxShift, maxShift)
      const targetDockSY = 1.016 - Math.min(0.018, Math.abs(dockOver) * 0.03)
      ;[dockShiftX, velDockX] = dockShape(dockShiftX, velDockX, dockPull, dt)
      ;[dockScaleX, velDockSX] = dockShape(dockScaleX, velDockSX, targetDockSX, dt)
      ;[dockScaleY, velDockSY] = dockShape(dockScaleY, velDockSY, targetDockSY, dt)

      pointerVel *= Math.exp(-14 * dt)
      applyVarsToDom()
      if (
        Math.abs(targetPos - pos) < 0.0015 && Math.abs(vel) < 0.004 && Math.abs(pointerVel) < 0.01 &&
        Math.abs(scaleX - targetSX) < 0.001 && Math.abs(scaleY - targetSY) < 0.001 &&
        Math.abs(pressLift - 1) < 0.002 && Math.abs(dockShiftX - dockPull) < 0.04 &&
        Math.abs(dockScaleX - targetDockSX) < 0.001 && Math.abs(dockScaleY - targetDockSY) < 0.001 &&
        Math.abs(velSX) + Math.abs(velSY) + Math.abs(velLift) < 0.015 &&
        Math.abs(velDockX) < 0.15 && Math.abs(velDockSX) + Math.abs(velDockSY) < 0.01
      ) {
        // 长按稳定后保持当前外观；下次位移、松手和取消都会重新唤醒弹簧。
        pointerVel = 0
        rafId = lastTick = 0
        return
      }
      rafId = window.requestAnimationFrame(tick)
      return
    }

    const fade = Math.exp(-12 * dt)
    contactX *= fade
    contactY *= fade
    glintX = 50 + (glintX - 50) * fade

    // 松手时选择立即生效。快速轻点也要让透镜完成抬升，然后才落回轨道。
    ;[pos, vel] = settleTab(pos, vel, targetPos, dt)
    pos = clamp(pos, 0, lastTab)

    const flySpeed = Math.min(16, Math.abs(vel))
    const edgeClearance = Math.min(pos, lastTab - pos)
    const edgeFactor = clamp(edgeClearance / 0.35, 0, 1)
    const flyStretch = Math.min(0.16, flySpeed * 0.018) * (0.3 + 0.7 * edgeFactor)
    const dist = Math.abs(targetPos - pos)
    const raised = isLiquidEngaged.value && (now < liftUntil || dist > .085 || flySpeed > 1.35)
    const targetSX = raised ? 1.02 + flyStretch : 1
    const targetSY = raised ? 1.04 - flyStretch * .68 : 1
    const targetLift = raised ? 1 : 0

    ;[scaleX, velSX] = lensShape(scaleX, velSX, targetSX, dt)
    ;[scaleY, velSY] = lensShape(scaleY, velSY, targetSY, dt)
    ;[pressLift, velLift] = liftLens(pressLift, velLift, targetLift, dt)
    ;[dockShiftX, velDockX] = dockShape(dockShiftX, velDockX, 0, dt)
    ;[dockScaleX, velDockSX] = dockShape(dockScaleX, velDockSX, 1, dt)
    ;[dockScaleY, velDockSY] = dockShape(dockScaleY, velDockSY, 1, dt)

    applyVarsToDom()

    const settled = !raised &&
      Math.abs(targetPos - pos) < 0.0015 &&
      Math.abs(vel) < 0.004 &&
      Math.abs(scaleX - 1) < 0.002 &&
      Math.abs(scaleY - 1) < 0.002 &&
      pressLift < 0.015 &&
      Math.abs(dockShiftX) < 0.05 &&
      Math.abs(dockScaleX - 1) < 0.001 &&
      Math.abs(dockScaleY - 1) < 0.001

    if (settled) {
      pos = targetPos
      vel = 0
      scaleX = 1
      scaleY = 1
      velSX = 0
      velSY = 0
      pressLift = 0
      velLift = 0
      dockShiftX = 0
      dockScaleX = 1
      dockScaleY = 1
      velDockX = 0
      velDockSX = 0
      velDockSY = 0
      hoveredTabIndex.value = null
      isLiquidEngaged.value = false
      glintX = 50
      contactX = contactY = 0
      applyVarsToDom()
      rafId = 0
      lastTick = 0
      return
    }

    rafId = window.requestAnimationFrame(tick)
  }

  const ensureLoop = () => {
    if (rafId || typeof window === 'undefined') return
    lastTick = performance.now()
    rafId = window.requestAnimationFrame(tick)
  }

  // 只在按压期间观察中断。浏览器失焦或系统切到后台时，WebView 不一定派发 pointercancel。
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') cancelPress() }
  const onVisibility = () => { if (document.hidden) cancelPress() }
  const releasePress = () => {
    pointerActive = false
    const id = pointerId
    pointerId = null
    window.removeEventListener('blur', cancelPress)
    window.removeEventListener('pagehide', cancelPress)
    window.removeEventListener('resize', cancelPress)
    window.removeEventListener('keydown', onKeyDown)
    document.removeEventListener('visibilitychange', onVisibility)
    if (pressBar && id !== null && pressBar.hasPointerCapture?.(id)) {
      try { pressBar.releasePointerCapture(id) } catch { /* 指针已被系统回收 */ }
    }
    pressBar = null
    bounds = null
    isDragging.value = dragMoved = false
    rawOverEdge = pointerVel = 0
    hoveredTabIndex.value = null
  }

  function cancelPress() {
    if (!pointerActive) return
    liftUntil = 0
    releasePress()
    targetPos = getActiveIndex()
    vel *= 0.25
    ensureLoop()
  }

  function updateContact(raw: number, ratio: number, clientY: number) {
    glintX = 2 + ratio * 96
    contactX = clamp(raw - targetPos, -.5, .5)
    if (bounds) {
      const center = (bounds.minY + bounds.maxY) / 2
      contactY = clamp((clientY - center) / 32, -1, 1)
    }
  }

  const onPointerDown = (event: PointerEvent) => {
    if (!isLiquidEnabled() || event.isPrimary === false || event.button !== 0 || pointerActive) return
    const el = tabBarRef.value
    if (!el) return
    event.preventDefault()
    pointerActive = true
    pressBar = el
    pointerId = event.pointerId
    handledPress = true
    dragStartX = lastPointerX = event.clientX
    lastPointerTime = performance.now()
    liftUntil = lastPointerTime + minLiftMs
    keyTarget = null
    measure(el)
    const { raw, ratio } = resolveRawTabFloat(event.clientX)
    targetPos = clamp(Math.round(raw), 0, lastTab)
    updateContact(raw, ratio, event.clientY)
    hoveredTabIndex.value = targetPos
    isLiquidEngaged.value = true

    window.addEventListener('blur', cancelPress)
    window.addEventListener('pagehide', cancelPress)
    window.addEventListener('resize', cancelPress)
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onVisibility)
    try { el.setPointerCapture(event.pointerId) } catch { /* 合成事件没有系统指针 */ }
    velSX += 1.4
    velSY += 1.0
    // 按下首帧就有反馈。连续触碰时从当前弹簧状态接手。
    pressLift = Math.max(pressLift, .2)
    velLift = Math.max(velLift, 4)
    applyVarsToDom()
    ensureLoop()
  }

  // 拇指横滑允许少量纵向偏移。明显离开底栏则撤销，水平方向仍保留边界阻尼。
  const outsideBar = (y: number) => bounds && (y < bounds.minY || y > bounds.maxY)

  const onPointerMove = (event: PointerEvent) => {
    if (!pointerActive || pointerId !== event.pointerId) return
    if (outsideBar(event.clientY)) return cancelPress()
    const now = performance.now()
    const dx = event.clientX - lastPointerX
    const dtMs = Math.max(4, now - lastPointerTime)
    lastPointerX = event.clientX
    lastPointerTime = now

    if (!dragMoved && Math.abs(event.clientX - dragStartX) >= 5) {
      dragMoved = true
      isDragging.value = true
    }

    const { raw, clamped, ratio, tabWidth } = resolveRawTabFloat(event.clientX)
    if (dragMoved) {
      const speed = clamp((dx / tabWidth) / (dtMs / 1000), -20, 20)
      pointerVel += (speed - pointerVel) * (1 - Math.exp(-dtMs / 16))
      rawOverEdge = raw - clamp(raw, -.5, lastTab + .5)
      targetPos = clamped
      hoveredTabIndex.value = Math.round(clamped)
    }
    updateContact(raw, ratio, event.clientY)
    ensureLoop()
  }

  const onPointerUp = (event: PointerEvent) => {
    if (!pointerActive || pointerId !== event.pointerId) return
    if (!isLiquidEnabled() || outsideBar(event.clientY)) return cancelPress()
    // 轻点按落指位置选中。拖动只选择实际松手的标签，速度只改变回弹，不能跳到隔壁。
    const moved = dragMoved || Math.abs(event.clientX - dragStartX) >= 5
    const snapped = moved ? Math.round(resolveRawTabFloat(event.clientX).clamped) : targetPos
    const releaseSpeed = dragMoved ? clamp(vel * .76 + pointerVel * .24, -12, 12) : vel
    releasePress()
    targetPos = snapped
    vel = releaseSpeed
    const nextKey = LIQUID_TAB_KEYS[snapped]
    if (nextKey && nextKey !== activeTab.value) onSelectTab(nextKey)
    ensureLoop()
  }

  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId === pointerId) cancelPress()
  }

  // 某些 WebView 在释放捕获之后仍会向原按钮补发 click。键盘和读屏激活继续走按钮本身。
  const onClickCapture = (event: MouseEvent) => {
    if (!handledPress || event.detail === 0 || !isLiquidEnabled()) return
    handledPress = false
    event.preventDefault()
    event.stopPropagation()
  }

  // 保留原生 Tab、Enter 和读屏点击。方向键只滑动选中标记，无需模拟手指抬起。
  const onTabKeyDown = (event: KeyboardEvent, index: number) => {
    if (pointerActive || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !isLiquidEnabled()) return
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = index === 0 ? lastTab : index - 1; break
      case 'ArrowRight': next = index === lastTab ? 0 : index + 1; break
      case 'Home': next = 0; break
      case 'End': next = lastTab; break
      default: return
    }
    event.preventDefault()
    const key = LIQUID_TAB_KEYS[next]
    if (key !== activeTab.value) {
      keyTarget = key
      onSelectTab(key)
    }
    // 页面导航会清掉原页面的焦点。切换后再定位，方向键才能连续使用。
    tabBarRef.value?.querySelectorAll<HTMLButtonElement>('.tab-item')[next]?.focus({ preventScroll: true })
  }

  watch(activeTab, (next, prev) => {
    const nextIdx = tabIndex(next)
    const fromKey = next === keyTarget
    keyTarget = null
    if (pointerActive) cancelPress()
    const isNewTarget = nextIdx !== targetPos
    targetPos = nextIdx
    // This watcher outlives the fallback dock. Never start its spring while
    // the live glass bar owns the gesture, or Vue swaps the focused bar out.
    if (!tabBarRef.value || !prev || next === prev || !isLiquidEnabled()) {
      pos = nextIdx
      applyVarsToDom()
      return
    }
    if (fromKey) {
      liftUntil = 0
      ensureLoop()
      return
    }
    // 松手已经启动回弹，路由更新不能再叠加一次冲量。
    if (isLiquidEngaged.value && !isNewTarget) return
    if (!isLiquidEngaged.value) {
      const dir = Math.sign(nextIdx - pos)
      vel += dir * 2.2
      velDockX += dir * 32
    }
    isLiquidEngaged.value = true
    glintX = 20 + (nextIdx / lastTab) * 60
    ensureLoop()
  })

  const syncInitial = () => {
    pos = getActiveIndex()
    targetPos = pos
    applyVarsToDom()
  }

  const dispose = () => {
    if (rafId && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    if (pointerActive) releasePress()
    handledPress = false
    liftUntil = 0
    keyTarget = null
    styledElement = null
    previous.clear()
    lastTick = 0
    pointerId = null
    hoveredTabIndex.value = null
    isDragging.value = isLiquidEngaged.value = false
    vel = velSX = velSY = velDockX = velDockSX = velDockSY = velLift = pointerVel = 0
    scaleX = scaleY = dockScaleX = dockScaleY = 1
    rawOverEdge = pressLift = dockShiftX = 0
    glintX = 50
    contactX = contactY = 0
  }

  return {
    isLiquidEngaged,
    isDragging,
    hoveredTabIndex,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onClickCapture,
    onTabKeyDown,
    syncInitial,
    dispose
  }
}
