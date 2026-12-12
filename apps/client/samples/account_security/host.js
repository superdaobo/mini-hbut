/** 无运行时依赖，可随微应用一起打包。只允许宿主明确声明的来源。 */
function parentOrigin(win) {
  try {
    const value = new URL(win.location.href).searchParams.get('host_origin')
    const url = new URL(value)
    if (url.username || url.password || url.pathname !== '/' && url.pathname !== '' || url.search || url.hash) return ''
    if (['http:', 'https:'].includes(url.protocol)) return url.origin
    if (['tauri:', 'capacitor:'].includes(url.protocol) && url.hostname === 'localhost') {
      return url.protocol + '//' + url.host
    }
  } catch {
    return ''
  }
  return ''
}

export function createModuleClient(win) {
  const parent = win.parent
  const origin = parentOrigin(win)
  const pending = new Map()
  let sequence = 0
  let disposed = false

  function complete(id, result, error) {
    const entry = pending.get(id)
    if (!entry) return
    pending.delete(id)
    clearTimeout(entry.timer)
    if (error) entry.reject(error)
    else entry.resolve(result)
  }

  function handle(event) {
    if (event.source !== parent || event.origin !== origin) return
    const response = event.data
    if (response?.type !== 'hbu-module-fetch-result') return
    if (response.ok === true && typeof response.body === 'string') {
      complete(response.request_id, response.body)
    } else {
      const error = new Error(response.error?.message || '请求失败')
      error.code = response.error?.code
      complete(response.request_id, null, error)
    }
  }
  win.addEventListener('message', handle)

  function request(capability, query = {}) {
    if (disposed || !origin || !parent || parent === win) {
      return Promise.reject(new Error('请从 Mini-HBUT 应用中心打开'))
    }
    const requestId = 'req_' + Date.now().toString(36) + '_' + ++sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => complete(requestId, null, new Error('宿主请求超时')), 13000)
      pending.set(requestId, { resolve, reject, timer })
      try {
        parent.postMessage({
          type: 'hbu-module-fetch', request_id: requestId, capability, query, timeout_ms: 12000
        }, origin)
      } catch {
        complete(requestId, null, new Error('宿主不可用'))
      }
    })
  }

  function dispose() {
    disposed = true
    win.removeEventListener('message', handle)
    for (const id of pending.keys()) complete(id, null, new Error('页面已关闭'))
  }

  return { request, dispose }
}
