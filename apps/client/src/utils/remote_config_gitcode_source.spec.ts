import { describe, expect, it } from 'vitest'
import { PRIMARY_BACKEND_ORIGIN } from './backend_endpoints'
import { CONFIG_URLS, PACKAGE_CONFIG_URL, REMOTE_CONFIG_URLS } from './remote_config_defaults'

describe('远程配置直出与后备顺序', () => {
  it('先读主后端，再按 GitCode API、raw、代理顺序回退', () => {
    expect(REMOTE_CONFIG_URLS).toEqual([
      `${PRIMARY_BACKEND_ORIGIN}/school/remote-config.json`,
      'https://api.gitcode.com/api/v5/repos/superdaobo/mini-hbut-config/raw/remote_config.json?ref=main',
      'https://raw.gitcode.com/superdaobo/mini-hbut-config/raw/main/remote_config.json',
      'https://gh-proxy.com/https://raw.gitcode.com/superdaobo/mini-hbut-config/raw/main/remote_config.json'
    ])
    expect(CONFIG_URLS).toEqual([...REMOTE_CONFIG_URLS, PACKAGE_CONFIG_URL])
  })
})
