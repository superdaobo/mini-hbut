// 软件光栅器也可能成功创建 WebGL2 上下文，但编译折射着色器会长时间阻塞点击。
export function shouldMountWebGLGlass() {
  const preference = new URLSearchParams(location.search).get('glass')
  if (preference === 'css') return false
  if (preference === 'webgl') return true
  try { if (localStorage.getItem('mhbut.glass') === 'css') return false } catch {}
  let gl
  try {
    const started = performance.now()
    gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })
    if (!gl) return false
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
    // 有独显也可能碰上冷启动。仅创建上下文就占用一整个长任务时，本页不再同步编译折射着色器。
    if (performance.now() - started >= 50) return false
    return !/swiftshader|llvmpipe|software|softpipe|basic render/i.test(renderer)
  } catch {
    return false
  } finally {
    try { gl?.getExtension('WEBGL_lose_context')?.loseContext() } catch {}
  }
}

// 让浏览器先绘制可操作的普通按钮，再利用空闲时间增强，不占用首屏绘制帧。
export function afterLobbyPaint(enhance) {
  requestAnimationFrame(() => {
    if (window.requestIdleCallback) window.requestIdleCallback(enhance, { timeout: 500 })
    else requestAnimationFrame(enhance)
  })
}
