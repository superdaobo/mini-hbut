import { describe, expect, it } from 'vitest'
import { PRIMARY_BACKEND_ORIGIN } from './backend_endpoints'
import { CONFIG_URLS, PACKAGE_CONFIG_URL, REMOTE_CONFIG_URLS } from './remote_config_defaults'

describe('远程配置直出与后备顺序', () => {
  it('后端权威配置优先，其次为组织仓，再保留个人仓和打包兜底', () => {
    expect(REMOTE_CONFIG_URLS).toEqual([
      `${PRIMARY_BACKEND_ORIGIN}/school/remote-config.json`,
      'https://api.gitcode.com/api/v5/repos/mini-hbut/config/raw/remote_config.json?ref=main',
      'https://raw.gitcode.com/mini-hbut/config/raw/main/remote_config.json',
      'https://api.gitcode.com/api/v5/repos/superdaobo/mini-hbut-config/raw/remote_config.json?ref=main',
      'https://raw.gitcode.com/superdaobo/mini-hbut-config/raw/main/remote_config.json',
      'https://gh-proxy.com/https://raw.gitcode.com/superdaobo/mini-hbut-config/raw/main/remote_config.json'
    ])
    expect(CONFIG_URLS).toEqual([...REMOTE_CONFIG_URLS, PACKAGE_CONFIG_URL])
  })
})
