// 在页面脚本之前安装，只返回毫秒数。导航跨文档，使用 timeOrigin 对齐。
export function installProbe({ scene, mode, syntheticId }) {
  if (window !== window.top) return
  const entry = scene === 'entry'
  // 仅固定校历，保留 performance 的原生导航时钟与计时器。
  if (!entry) {
    const NativeDate = Date
    const offset = NativeDate.parse('2026-10-26T08:20:00+08:00') - NativeDate.now()
    window.Date = class extends NativeDate {
      constructor(...args) { super(...(args.length ? args : [NativeDate.now() + offset])) }
      static now() { return NativeDate.now() + offset }
    }
  }
  if (!entry && !sessionStorage.getItem('m03-seeded')) {
    sessionStorage.setItem('m03-seeded', '1')
    localStorage.setItem('hbu_app_locale', 'zh-CN')
    localStorage.setItem('hbu_remember', 'false')
    if (['grades', 'schedule'].includes(scene)) {
      localStorage.setItem('cache_warmup_last_run', String(Date.now()))
    }
    if (scene !== 'login') {
      localStorage.setItem('hbu_username', syntheticId)
      localStorage.setItem('hbu_session_cookies', '{}')
    }
  }
  const now = () => (entry ? performance.timeOrigin : 0) + performance.now()
  const read = key => {
    const raw = sessionStorage.getItem('m03-' + key)
    return raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : null
  }
  const write = (key, value) => sessionStorage.setItem('m03-' + key, String(value))
  const visible = selector => {
    const el = document.querySelector(selector)
    if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return
    const box = el.getBoundingClientRect()
    if (!box.width || !box.height) return
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    if (hit && el.contains(hit)) return el
  }
  if (entry && location.pathname === '/confirm') {
    new PerformanceObserver(list => {
      for (const task of list.getEntries()) write('longest', Math.max(read('longest') ?? 0, task.duration))
    }).observe({ type: 'longtask', buffered: true })
    requestAnimationFrame(() => {
      const start = now()
      window.addEventListener('pointerdown', () => write('confirm', now() - start), { once: true })
      window.confirmVisible = true
    })
    return
  }
  const feedback = {
    home: ['.splash-root', '.dashboard-root', '.home-search-pill'],
    schedule: ['.schedule-view'],
    grades: ['.grade-view', '.grade-stitch-back'],
    login: ['.progress-container', '.dashboard-root'],
    entry: ['#pg-auth-gate', '#featured']
  }
  function hasContent() {
    if (entry) return visible('#coin')?.textContent === '42'
    if (scene === 'grades') return visible('.grade-card')?.textContent.includes('M03B')
    if (scene === 'schedule') return visible('.course-card')?.textContent.includes('M03A')
    return visible('.agenda-moment')?.textContent.includes('M03A')
  }
  const failed = ['fail', 'denied', 'offline'].includes(mode)
  // 新版拒绝不再制造一次失败的登录请求。仍须观察到该场景对应的可见提示。
  const guestMessage = { denied: '已取消授权', fail: '暂时无法确认登录状态', offline: '网络连接失败' }
  const hasError = () => entry ? visible('#notice')?.textContent.includes(guestMessage[mode])
    : scene === 'login' ? visible('.form-container .status-msg.error')
      : visible('.toast-container.error')
  function begin(start) {
    window.resultVisible = () => now() - start
    const m = window.m03 = { feedback: entry ? read('feedback') : null,
      content: null, ready: null, error: null, confirm: entry ? read('confirm') : null,
      longest: entry ? read('longest') || 0 : 0 }
    // 只保留交互窗口内最长主线程任务耗时，不读取归因对象、脚本或页面内容。
    new PerformanceObserver(list => {
      for (const task of list.getEntries()) {
        const at = task.startTime + (entry ? performance.timeOrigin : 0) - start
        if (at < 0 || at + task.duration > (m.ready ?? m.error ?? Infinity)) continue
        m.longest = Math.max(m.longest, task.duration)
      }
      if (entry) write('longest', m.longest)
    }).observe({ type: 'longtask', buffered: true })
    function sample() {
      const selected = scene === 'schedule' &&
        document.querySelectorAll('.bottom-tab-bar .tab-item')[1]?.getAttribute('aria-current') === 'page' &&
        visible('.bottom-tab-bar .tab-item[aria-current="page"]')
      if (m.feedback === null && (selected || feedback[scene].some(visible))) {
        m.feedback = now() - start
        if (entry) write('feedback', m.feedback)
      }
      if (failed ? hasError() : hasContent()) {
        if (failed) m.error = now() - start
        else {
          m.content = now() - start
          // 还需驱动端核对操作后的界面，点击本身不足以判定成功。
          window.addEventListener('click', event => {
            if (event.isTrusted) m.ready = now() - start
          }, { once: true, capture: true })
        }
        return
      }
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }
  if (entry) {
    if (!read('start')) write('start', performance.timeOrigin)
    begin(read('start'))
  } else if (scene === 'home') begin(0)
  else window.armProbe = () => window.addEventListener('pointerdown',
    event => {
      void window.beginM03()
      begin(event.timeStamp)
    }, { once: true, capture: true })
}
