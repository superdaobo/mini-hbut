import { ref, watch, type Ref } from 'vue'

export const LIQUID_TAB_KEYS = ['home', 'schedule', 'notifications', 'me'] as const
export type LiquidTabKey = (typeof LIQUID_TAB_KEYS)[number]

const TAB_INDEX_MAP: Record<string, number> = {
  home: 0,
  schedule: 1,
  notifications: 2,
  me: 3
}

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

/**
 * 底栏阻尼弹簧与拖动反馈。
 * - 按下即刻抬起水滴透镜并让外层玻璃 Dock 轻柔鼓起；
 * - 拖动期间根据真实水平速度 vx 驱动水滴「拉长/压扁 + 微倾」以及外层 Dock 的弹性跟随/边缘橡皮筋拉扯；
 * - 滑过不同 Tab 时，实时暴露 `hoveredTabIndex` 让下方图标随透镜轻柔放大；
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

  const getActiveIndex = () => TAB_INDEX_MAP[String(activeTab.value || 'home')] ?? 0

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
  let pressLift = 0
  let velLift = 0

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
  let bounds: { left: number; width: number; viewport: number; minY: number; maxY: number } | null = null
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
    write(el, '--lg-pill-lift', pressLift.toFixed(4))
    write(el, '--lg-dock-tx', `${dockShiftX.toFixed(2)}px`)
    write(el, '--lg-dock-sx', dockScaleX.toFixed(4))
    write(el, '--lg-dock-sy', dockScaleY.toFixed(4))
    write(el, '--lg-glint-x', `${glintX.toFixed(1)}%`)
  }

  // 测量手势开始时的槽位。形变后的包围框不应成为下一帧的输入。
  const measure = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect()
    const margin = clamp(rect.height * 0.25, 12, 22)
    bounds = {
      left: rect.left, width: rect.width, viewport: window.innerWidth,
      minY: rect.top - margin, maxY: rect.bottom + margin
    }
    return bounds
  }

  const resolveRawTabFloat = (clientX: number) => {
    const el = tabBarRef.value
    if (!el) return { raw: pos, clamped: pos, ratio: 0.5, tabWidth: 84 }
    const rect = bounds?.viewport === window.innerWidth ? bounds : measure(el)
    const pad = 6
    const usable = Math.max(1, rect.width - pad * 2)
    const ratio = (clientX - rect.left - pad) / usable
    const raw = ratio * LIQUID_TAB_KEYS.length - 0.5
    return { raw, clamped: clamp(raw, 0, 3), ratio: clamp(ratio, 0, 1), tabWidth: Math.max(40, usable / LIQUID_TAB_KEYS.length) }
  }

  const stepSpring = (
    cur: number,
    v: number,
    target: number,
    stiffness: number,
    damping: number,
    dt: number
  ): [number, number] => {
    const force = (target - cur) * stiffness
    const nextV = (v + force * dt) * Math.exp(-damping * dt)
    const nextCur = cur + nextV * dt
    return [nextCur, nextV]
  }

  const tick = (now: number) => {
    const dt = lastTick ? Math.min(0.032, Math.max(0.004, (now - lastTick) / 1000)) : 0.016
    lastTick = now

    if (pointerActive) {
      // 手指按住/拖动期间：水滴严格在 [0, 3] 槽内跟手，速度驱动果冻拉伸，靠端壁自动收敛不穿框
      const followStiffness = dragMoved ? 560 : 340
      const followDamping = dragMoved ? 28 : 24
      ;[pos, vel] = stepSpring(pos, vel, targetPos, followStiffness, followDamping, dt)
      pos = clamp(pos, 0, 3)

      const speed = Math.min(16, Math.abs(vel) + Math.abs(pointerVel) * 0.4)
      // 越靠近左右端壁（0 或 3），横向扩张越克制，确保水滴 100% 贴合在内框里
      const edgeClearance = Math.min(pos, 3 - pos)
      const edgeFactor = clamp(edgeClearance / 0.35, 0, 1)
      const stretch = Math.min(0.16, speed * 0.016) * (0.35 + 0.65 * edgeFactor)
      const wallPress = Math.min(0.08, Math.abs(rawOverEdge) * 0.16)

      const targetSX = 1.02 + stretch - wallPress
      const targetSY = 1.04 - stretch * 0.38 + wallPress * 0.3
      ;[scaleX, velSX] = stepSpring(scaleX, velSX, targetSX, 420, 22, dt)
      ;[scaleY, velSY] = stepSpring(scaleY, velSY, targetSY, 420, 22, dt)
      ;[pressLift, velLift] = stepSpring(pressLift, velLift, 1, 360, 22, dt)

      // 越界拖曳时的橡皮筋拉扯统一由整个外层玻璃 Dock 承载，且按真实屏幕剩余边距硬限幅，绝不碰边/出屏
      const dockW = Math.max(200, bounds?.width || 340)
      const sideMargin = bounds ? Math.max(0, (bounds.viewport - dockW) / 2) : 16
      const safeGutter = 4
      const maxScaleDelta = Math.min(0.026, Math.max(0, ((sideMargin - safeGutter) * 0.45 * 2) / dockW))
      const dockOver = rubberBand(rawOverEdge, 0, 0, 0.75)
      const targetDockSX = 1 + Math.min(maxScaleDelta, 0.010 + Math.abs(dockOver) * 0.024 + stretch * 0.02)
      const scaleHalfGrow = ((targetDockSX - 1) * dockW) / 2
      const maxShift = Math.max(0, sideMargin - scaleHalfGrow - safeGutter)
      const dockPull = clamp(dockOver * 8 + clamp(vel, -8, 8) * 0.25, -maxShift, maxShift)
      const targetDockSY = 1.016 - Math.min(0.018, Math.abs(dockOver) * 0.03)
      ;[dockShiftX, velDockX] = stepSpring(dockShiftX, velDockX, dockPull, 280, 18, dt)
      ;[dockScaleX, velDockSX] = stepSpring(dockScaleX, velDockSX, targetDockSX, 280, 18, dt)
      ;[dockScaleY, velDockSY] = stepSpring(dockScaleY, velDockSY, targetDockSY, 280, 18, dt)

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

    // 松手 / 点击切换后的阻尼弹簧飞行与果冻回弹（同样严格不出左右端壁）
    ;[pos, vel] = stepSpring(pos, vel, targetPos, 320, 22, dt)
    pos = clamp(pos, 0, 3)

    const flySpeed = Math.min(16, Math.abs(vel))
    const edgeClearance = Math.min(pos, 3 - pos)
    const edgeFactor = clamp(edgeClearance / 0.35, 0, 1)
    const flyStretch = Math.min(0.16, flySpeed * 0.018) * (0.3 + 0.7 * edgeFactor)
    const dist = Math.abs(targetPos - pos)
    const inFlight = dist > 0.04 || flySpeed > 0.35

    const targetSX = inFlight ? 1.02 + flyStretch : 1
    const targetSY = inFlight ? 1.02 - flyStretch * 0.38 : 1
    const targetLift = inFlight ? Math.min(1, 0.55 + dist * 0.9) : 0

    ;[scaleX, velSX] = stepSpring(scaleX, velSX, targetSX, 360, 18, dt)
    ;[scaleY, velSY] = stepSpring(scaleY, velSY, targetSY, 360, 18, dt)
    ;[pressLift, velLift] = stepSpring(pressLift, velLift, targetLift, 280, 20, dt)
    ;[dockShiftX, velDockX] = stepSpring(dockShiftX, velDockX, 0, 260, 17, dt)
    ;[dockScaleX, velDockSX] = stepSpring(dockScaleX, velDockSX, 1, 260, 17, dt)
    ;[dockScaleY, velDockSY] = stepSpring(dockScaleY, velDockSY, 1, 260, 17, dt)

    applyVarsToDom()

    const settled =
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
    releasePress()
    targetPos = getActiveIndex()
    vel *= 0.25
    ensureLoop()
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
    measure(el)
    const { raw, ratio } = resolveRawTabFloat(event.clientX)
    glintX = 20 + ratio * 60
    targetPos = clamp(Math.round(raw), 0, 3)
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
    glintX = 15 + ratio * 70
    if (dragMoved) {
      pointerVel = (dx / tabWidth) / (dtMs / 1000)
      rawOverEdge = raw < 0 ? raw : raw > 3 ? raw - 3 : 0
      targetPos = clamped
      hoveredTabIndex.value = clamp(Math.round(raw), 0, 3)
    }
    ensureLoop()
  }

  const onPointerUp = (event: PointerEvent) => {
    if (!pointerActive || pointerId !== event.pointerId) return
    if (!isLiquidEnabled() || outsideBar(event.clientY)) return cancelPress()
    // 轻点按落指位置选中。拖动只选择实际松手的标签，速度只改变回弹，不能跳到隔壁。
    const moved = dragMoved || Math.abs(event.clientX - dragStartX) >= 5
    const snapped = moved ? Math.round(resolveRawTabFloat(event.clientX).clamped) : targetPos
    const impulse = clamp(pointerVel * 0.32, -8, 8)
    releasePress()
    targetPos = snapped
    vel += impulse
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

  // 外部触发 Tab 变化（点击按钮或程序导航）时，同样以弹簧水滴滑过去
  watch(activeTab, (next, prev) => {
    const nextIdx = TAB_INDEX_MAP[String(next || 'home')] ?? 0
    if (pointerActive) cancelPress()
    targetPos = nextIdx
    if (!prev || next === prev || !isLiquidEnabled()) {
      pos = nextIdx
      applyVarsToDom()
      return
    }
    if (!pointerActive) {
      isLiquidEngaged.value = true
      glintX = 20 + (nextIdx / 3) * 60
      // 给一个方向性微冲量让水滴起飞更 Q 弹
      const dir = Math.sign(nextIdx - pos) || 1
      vel += dir * 2.2
      velDockX += dir * 32
      ensureLoop()
    }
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
    syncInitial,
    dispose
  }
}
