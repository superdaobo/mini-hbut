/** 仅用于浏览器的轻量客户端：不持有任何应用密钥或平台令牌。 */
export function createMiniHbutClient({ fetcher = globalThis.fetch, navigate = url => location.assign(url) } = {}) {
  async function call(path, method = 'GET') {
    const response = await fetcher(path, { method, credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json' } })
    if (!response.ok) {
      const e = new Error('Mini-HBUT service rejected the request')
      e.code = (await response.json().catch(() => ({}))).error || 'SERVICE_UNAVAILABLE'
      throw e
    }
    return response.json()
  }
  return {
    async login() {
      const { authorization_url } = await call('/auth/login', 'POST')
      if (typeof authorization_url !== 'string') throw new Error('Missing authorization endpoint')
      const url = new URL(authorization_url)
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid authorization endpoint')
      navigate(url.href)
    },
    getSession: () => call('/auth/session'),
    logout: () => call('/auth/logout', 'POST')
  }
}
