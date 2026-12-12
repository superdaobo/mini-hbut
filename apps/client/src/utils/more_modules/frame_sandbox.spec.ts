// src/utils/more_modules/frame_sandbox.spec.ts
//
// #1251：远端 iframe 沙箱硬化判定与安全红线单测（含 PR #1276 P1 回归锁死）。

import { describe, expect, it } from 'vitest'
import {
  SANDBOX_LOCAL,
  SANDBOX_REMOTE_APPROVED,
  SANDBOX_REMOTE_DENIED,
  decideFrameSandbox,
  isRemoteSandboxEnforced
} from './frame_sandbox'

const LOCAL_CONTENT_ORIGIN = 'http://127.0.0.1:4398'
const isLocal = (origin: string) => origin === LOCAL_CONTENT_ORIGIN

const splitTokens = (sandbox: string): string[] =>
  sandbox
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean)

describe('frame_sandbox: 沙箱常量安全红线', () => {
  it('SANDBOX_LOCAL 只保留脚本和独立来源', () => {
    expect(SANDBOX_LOCAL).toBe(
      'allow-scripts allow-same-origin'
    )
    const tokens = splitTokens(SANDBOX_LOCAL)
    expect(tokens).toContain('allow-same-origin')
    expect(tokens).not.toContain('allow-top-navigation')
    expect(tokens).not.toContain('allow-top-navigation-by-user-activation')
    expect(tokens).not.toContain('allow-top-navigation-to-custom-protocols')
    expect(tokens).not.toContain('allow-modals')
    expect(tokens).not.toContain('allow-popups')
    expect(tokens).not.toContain('allow-downloads')
    expect(tokens).not.toContain('allow-popups-to-escape-sandbox')
  })

  it('SANDBOX_REMOTE_APPROVED 明确去掉 allow-same-origin 且严禁高危 token（PR #1276 P1 修复）', () => {
    expect(SANDBOX_REMOTE_APPROVED).toBe(
      'allow-scripts'
    )
    const tokens = splitTokens(SANDBOX_REMOTE_APPROVED)
    expect(tokens).not.toContain('allow-same-origin')
    expect(tokens).not.toContain('allow-top-navigation')
    expect(tokens).not.toContain('allow-top-navigation-by-user-activation')
    expect(tokens).not.toContain('allow-top-navigation-to-custom-protocols')
    expect(tokens).not.toContain('allow-modals')
    expect(tokens).not.toContain('allow-popups')
    expect(tokens).not.toContain('allow-downloads')
    expect(tokens).not.toContain('allow-popups-to-escape-sandbox')
  })

  it('SANDBOX_REMOTE_DENIED 为空字符串（未审核远端连脚本都不授予）', () => {
    expect(SANDBOX_REMOTE_DENIED).toBe('')
  })
})

describe('frame_sandbox: isRemoteSandboxEnforced 灰度开关', () => {
  it('仅当 VITE_ENFORCE_REMOTE_MODULE_SANDBOX === "1" 时开启，默认关闭', () => {
    expect(isRemoteSandboxEnforced({ VITE_ENFORCE_REMOTE_MODULE_SANDBOX: '1' })).toBe(true)
    expect(isRemoteSandboxEnforced({ VITE_ENFORCE_REMOTE_MODULE_SANDBOX: '0' })).toBe(false)
    expect(isRemoteSandboxEnforced({ VITE_ENFORCE_REMOTE_MODULE_SANDBOX: '' })).toBe(false)
    expect(isRemoteSandboxEnforced({ VITE_ENFORCE_REMOTE_MODULE_SANDBOX: 'true' })).toBe(false)
    expect(isRemoteSandboxEnforced({})).toBe(false)
    expect(isRemoteSandboxEnforced(undefined)).toBe(false)
  })
})

describe('frame_sandbox: decideFrameSandbox 判定分支', () => {
  const approved = ['https://hbut.6661111.xyz', 'https://app.example.com:8443']

  it('空 src 返回 undefined', () => {
    expect(
      decideFrameSandbox({ src: '', isLocalContentOrigin: isLocal, approvedRemoteOrigins: approved, enforced: true })
    ).toBeUndefined()
    expect(
      decideFrameSandbox({ src: null, isLocalContentOrigin: isLocal, approvedRemoteOrigins: approved, enforced: false })
    ).toBeUndefined()
  })

  it('本机模块内容（独立端口 4398）无论是否开启远端灰度均返回 SANDBOX_LOCAL', () => {
    const localUrl = `${LOCAL_CONTENT_ORIGIN}/module_bundle/content/main/demo/1.0.0/index.html`
    expect(
      decideFrameSandbox({ src: localUrl, isLocalContentOrigin: isLocal, approvedRemoteOrigins: [], enforced: false })
    ).toBe(SANDBOX_LOCAL)
    expect(
      decideFrameSandbox({ src: localUrl, isLocalContentOrigin: isLocal, approvedRemoteOrigins: [], enforced: true })
    ).toBe(SANDBOX_LOCAL)
  })

  it('兼容模式只保留与宿主不同的已登记来源，不再使用无沙箱 iframe', () => {
    const input = {
      src: 'https://hbut.6661111.xyz/modules/main/tools/1.0.0/site/index.html',
      hostOrigin: 'http://tauri.localhost', isLocalContentOrigin: isLocal,
      approvedRemoteOrigins: approved, enforced: false
    }
    expect(decideFrameSandbox(input)).toBe('allow-scripts allow-same-origin')
    expect(decideFrameSandbox({ ...input, enforced: true })).toBe(SANDBOX_REMOTE_APPROVED)
    expect(decideFrameSandbox({ ...input, hostOrigin: 'https://hbut.6661111.xyz' })).toBe(SANDBOX_REMOTE_DENIED)
    expect(decideFrameSandbox({ ...input, hostOrigin: undefined })).toBe(SANDBOX_REMOTE_APPROVED)
    expect(decideFrameSandbox({ ...input, src: 'https://unapproved.example' })).toBe(SANDBOX_REMOTE_DENIED)
    expect(decideFrameSandbox({ ...input, src: 'not-a-valid-url' })).toBe(SANDBOX_REMOTE_DENIED)
  })

  it('旧容器的本机缓存只允许特定路径，执行脚本时不继承宿主来源', () => {
    const input = {
      src: 'capacitor://localhost/_capacitor_file_/tools/index.html',
      hostOrigin: 'null', isLocalContentOrigin: isLocal, capacitorFile: true
    }
    expect(decideFrameSandbox(input)).toBe(SANDBOX_REMOTE_APPROVED)
    expect(decideFrameSandbox({ ...input, capacitorFile: false })).toBe(SANDBOX_REMOTE_DENIED)
    expect(decideFrameSandbox({ ...input, src: 'capacitor://localhost/index.html' })).toBe(SANDBOX_REMOTE_DENIED)
    expect(decideFrameSandbox({ ...input, src: 'http://localhost:4399/_capacitor_file_/index.html' }))
      .toBe(SANDBOX_REMOTE_DENIED)
  })

  it('开启远端硬化（enforced=true）：命中白名单的 HTTPS 远端返回 SANDBOX_REMOTE_APPROVED', () => {
    expect(
      decideFrameSandbox({
        src: 'https://hbut.6661111.xyz/modules/main/hbut_2048/1.0.0/site/index.html',
        isLocalContentOrigin: isLocal,
        approvedRemoteOrigins: approved,
        enforced: true
      })
    ).toBe(SANDBOX_REMOTE_APPROVED)
    expect(
      decideFrameSandbox({
        src: 'https://app.example.com:8443/index.html',
        isLocalContentOrigin: isLocal,
        approvedRemoteOrigins: approved,
        enforced: true
      })
    ).toBe(SANDBOX_REMOTE_APPROVED)
  })

  it('开启远端硬化（enforced=true）：未审核/空白名单/通配符/非 HTTPS/userinfo/危险协议均返回 SANDBOX_REMOTE_DENIED', () => {
    // 空白名单
    expect(
      decideFrameSandbox({
        src: 'https://hbut.6661111.xyz/index.html',
        isLocalContentOrigin: isLocal,
        approvedRemoteOrigins: [],
        enforced: true
      })
    ).toBe(SANDBOX_REMOTE_DENIED)

    // 通配符、带路径、大写 host、明文 http 白名单条目全部忽略
    expect(
      decideFrameSandbox({
        src: 'https://evil.example.com/index.html',
        isLocalContentOrigin: isLocal,
        approvedRemoteOrigins: [
          '*',
          'https://*.example.com',
          'https://evil.example.com/path',
          'https://EVIL.example.com',
          'http://evil.example.com'
        ],
        enforced: true
      })
    ).toBe(SANDBOX_REMOTE_DENIED)

    // 各类越界/恶意 URL 一律 fail closed 返回 ''
    for (const deniedUrl of [
      'https://evil.example.com/index.html',
      'https://hbut.6661111.xyz:8443/index.html',
      'http://hbut.6661111.xyz/index.html',
      // 本地 Bridge 端口 4399 不是模块内容端口 4398，不得放行
      'http://127.0.0.1:4399/api/grades',
      'https://user:pass@hbut.6661111.xyz/index.html',
      'https://@hbut.6661111.xyz/index.html',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///C:/Windows/win.ini',
      'not-a-valid-url',
      'https://hbut.6661111.xyz/\nfoo'
    ]) {
      expect(
        decideFrameSandbox({
          src: deniedUrl,
          isLocalContentOrigin: isLocal,
          approvedRemoteOrigins: approved,
          enforced: true
        }),
        deniedUrl
      ).toBe(SANDBOX_REMOTE_DENIED)
    }
  })
})
