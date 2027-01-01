// src/features/appCenter/appCatalog.spec.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../platform/native', () => ({
  invokeNative: vi.fn(),
  isTauriRuntime: vi.fn(() => true)
}))

import { invokeNative, isTauriRuntime } from '../../platform/native'
import {
  canLaunchApp,
  isAllowedAppUrl,
  loadAppCenterCatalog,
  normalizeAppCenterEntry,
  parseAppCenterCatalogPayload
} from './appCatalog'

const mockInvoke = vi.mocked(invokeNative)
const mockIsTauri = vi.mocked(isTauriRuntime)

const SECRET_MARKER = 'SECRET_MARKER_MUST_NEVER_STAY_IN_MEMORY_7788'

const validRawApp = {
  app_id: 'forum',
  name: '校园论坛',
  description: '工大学生社区',
  icon_url: 'https://forum.hbut.site/icon.png',
  launch_url: 'https://forum.hbut.site',
  allowed_origins: ['https://forum.hbut.site'],
  login_mode: 'casdoor_oidc',
  source: 'casdoor',
  casdoor_client_id: 'abc123',
  updated_at: 1760000000
}

beforeEach(() => {
  mockInvoke.mockReset()
  mockIsTauri.mockReturnValue(true)
})

describe('appCatalog 归一化与安全白名单', () => {
  it('只透传数值 2 的公开 SDK 标记，不接受别名、文本或网址提示', () => {
    const app = { ...validRawApp, sdkVersion: 2, launch_url: validRawApp.launch_url + '?sdk_version=2' }
    for (const sdk_version of ['2', 3, true, undefined]) {
      expect(normalizeAppCenterEntry({ ...app, sdk_version })?.sdkVersion).toBeUndefined()
    }
    expect(normalizeAppCenterEntry({ ...app, sdk_version: 2 })?.sdkVersion).toBe(2)
  })
  it('按冻结契约归一化合法条目，并绝对丢弃 client_secret / token 等未知字段', () => {
    const rawWithSecrets = {
      ...validRawApp,
      client_secret: SECRET_MARKER,
      token: SECRET_MARKER,
      access_token: SECRET_MARKER,
      admin_note: SECRET_MARKER,
      nested: { secret: SECRET_MARKER }
    }

    const entry = normalizeAppCenterEntry(rawWithSecrets)
    expect(entry).toEqual({
      appId: 'forum',
      name: '校园论坛',
      description: '工大学生社区',
      iconUrl: 'https://forum.hbut.site/icon.png',
      launchUrl: 'https://forum.hbut.site/',
      allowedOrigins: ['https://forum.hbut.site'],
      loginMode: 'casdoor_oidc',
      source: 'casdoor',
      casdoorClientId: 'abc123',
      updatedAt: 1760000000
    })

    const serialized = JSON.stringify(entry)
    expect(serialized).not.toContain(SECRET_MARKER)
    expect(Object.keys(entry!).sort()).toEqual([
      'allowedOrigins',
      'appId',
      'casdoorClientId',
      'description',
      'iconUrl',
      'launchUrl',
      'loginMode',
      'name',
      'source',
      'updatedAt'
    ])
  })

  it.each([
    ['缺 app_id', { ...validRawApp, app_id: '' }],
    ['缺 name', { ...validRawApp, name: '   ' }],
    ['缺 launch_url', { ...validRawApp, launch_url: '' }],
    ['生产禁止 http://', { ...validRawApp, launch_url: 'http://forum.hbut.site', allowed_origins: ['http://forum.hbut.site'] }],
    ['生产默认禁止回环 http://', { ...validRawApp, launch_url: 'http://127.0.0.1:8080', allowed_origins: ['http://127.0.0.1:8080'] }],
    ['禁止 userinfo', { ...validRawApp, launch_url: 'https://user:pass@forum.hbut.site' }],
    ['禁止 javascript:', { ...validRawApp, launch_url: 'javascript:alert(1)' }],
    ['allowed_origins 为空', { ...validRawApp, allowed_origins: [] }],
    ['allowed_origins 缺失', { ...validRawApp, allowed_origins: undefined }],
    ['launch_url origin 不在 allowed_origins 内', { ...validRawApp, launch_url: 'https://evil.example.com' }]
  ])('丢弃非法条目：%s', (_label, badRaw) => {
    expect(normalizeAppCenterEntry(badRaw)).toBeNull()
  })

  it('非法 icon_url 被安全清空但不影响合法条目本身', () => {
    const entry = normalizeAppCenterEntry({
      ...validRawApp,
      icon_url: 'javascript:alert(1)'
    })
    expect(entry).not.toBeNull()
    expect(entry?.iconUrl).toBe('')
  })

  it('allowLocal=true 仅放行回环 HTTP，仍拒绝远端明文 HTTP 与 userinfo', () => {
    expect(isAllowedAppUrl('http://127.0.0.1:3000/login', { allowLocal: true })).toBe(true)
    expect(isAllowedAppUrl('http://localhost:3000', { allowLocal: true })).toBe(true)
    expect(isAllowedAppUrl('http://forum.hbut.site', { allowLocal: true })).toBe(false)
    expect(isAllowedAppUrl('http://u:p@127.0.0.1:3000', { allowLocal: true })).toBe(false)
  })

  it('canLaunchApp 在打开前二次把关 origin 白名单与协议', () => {
    const entry = normalizeAppCenterEntry(validRawApp)!
    expect(canLaunchApp(entry)).toBe(true)
    expect(canLaunchApp({ ...entry, allowedOrigins: ['https://other.hbut.site'] })).toBe(false)
    expect(canLaunchApp({ ...entry, launchUrl: 'javascript:void(0)' })).toBe(false)
    expect(canLaunchApp({ ...entry, appId: '' })).toBe(false)
    expect(canLaunchApp(null)).toBe(false)
  })
})

describe('loadAppCenterCatalog 三态与容错', () => {
  it('Tauri 默认调用 app_center_fetch_catalog 并返回 remote', async () => {
    mockInvoke.mockResolvedValueOnce({
      ok: true,
      apps: [{ ...validRawApp, client_secret: SECRET_MARKER }]
    })

    const res = await loadAppCenterCatalog()
    expect(mockInvoke).toHaveBeenCalledWith('app_center_fetch_catalog')
    expect(res.status).toBe('remote')
    expect(res.apps).toHaveLength(1)
    expect(res.apps[0].appId).toBe('forum')
    expect(JSON.stringify(res)).not.toContain(SECRET_MARKER)
  })

  it('服务端 ok=true 且 apps=[] 时返回 empty', async () => {
    const res = await loadAppCenterCatalog({
      fetchJson: async () => ({ ok: true, apps: [] })
    })
    expect(res).toEqual({ status: 'empty', apps: [] })
  })

  it('HTTP 200 但 JSON 畸形 / 非 {ok:true, apps:[]} 一律判为 error 而非 empty', () => {
    for (const malformed of [
      null,
      undefined,
      '<html>502</html>',
      [],
      {},
      { ok: false, reason: 'http_error', apps: [] },
      { ok: true },
      { ok: true, apps: 'oops' },
      { apps: [validRawApp] }
    ]) {
      const res = parseAppCenterCatalogPayload(malformed)
      expect(res.status).toBe('error')
      expect(res.apps).toEqual([])
    }
  })

  it('网络失败或抛异常时永不抛错，返回 error', async () => {
    mockInvoke.mockRejectedValueOnce(new Error('ipc timeout'))
    const res1 = await loadAppCenterCatalog()
    expect(res1.status).toBe('error')
    expect(res1.apps).toEqual([])

    const res2 = await loadAppCenterCatalog({
      fetchJson: async () => {
        throw new SyntaxError('Unexpected token < in JSON')
      }
    })
    expect(res2.status).toBe('error')
    expect(res2.apps).toEqual([])
  })

  it('Web 预览环境（非 Tauri 且未注入 fetchJson）优雅降级返回 empty', async () => {
    mockIsTauri.mockReturnValue(false)
    const res = await loadAppCenterCatalog()
    expect(res.status).toBe('empty')
    expect(res.apps).toEqual([])
    expect(mockInvoke).not.toHaveBeenCalled()
  })
})
