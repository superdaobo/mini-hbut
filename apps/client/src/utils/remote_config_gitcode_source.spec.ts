import { describe, expect, it } from 'vitest'
import { PRIMARY_BACKEND_ORIGIN } from './backend_endpoints'
import { REMOTE_CONFIG_URLS } from './remote_config_defaults'

describe('远程配置拉取源优先级：自有后端直出优先，GitCode API v5 紧随兜底', () => {
  it('首位直连自有后端权威源，次位走 GitCode API v5 raw，且不把 403 预览域排在 API v5 之前', () => {
    const primary = new URL(REMOTE_CONFIG_URLS[0])
    expect(primary.origin).toBe(PRIMARY_BACKEND_ORIGIN)
    expect(primary.pathname).toBe('/school/remote-config.json')

    const gitcodeV5Index = REMOTE_CONFIG_URLS.findIndex((url) => {
      const parsed = new URL(url)
      return (
        parsed.origin === 'https://api.gitcode.com' &&
        parsed.pathname === '/api/v5/repos/superdaobo/mini-hbut-config/raw/remote_config.json' &&
        parsed.searchParams.get('ref') === 'main'
      )
    })
    const rawPreviewIndex = REMOTE_CONFIG_URLS.findIndex(
      (url) => new URL(url).hostname === 'raw.gitcode.com'
    )
    expect(gitcodeV5Index).toBe(1)
    expect(rawPreviewIndex).toBeGreaterThan(gitcodeV5Index)
  })
})
