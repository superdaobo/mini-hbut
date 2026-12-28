import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  buildDownloadOpenUrls,
  buildUpdateDownloadUrls,
  buildUpdateResultFromRelease,
  describeUpdateDownloadSource,
  isOfficialDownloadUrl,
  mergeCdnReleaseWithApiNotes,
  normalizeCdnManifestAsRelease
} from './updater.js'

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

afterEach(() => vi.unstubAllGlobals())

describe('正式版安装包可用性', () => {
  const release = { tag_name: 'v1.4.15', html_url: 'https://github.com/superdaobo/mini-hbut/releases/tag/v1.4.15' }

  it('暂无当前平台的安装包时，等待发布而不猜测下载名', () => {
    vi.stubGlobal('navigator', { userAgent: 'Android' })
    for (const assets of [[], [{ name: 'Mini-HBUT_1.4.15_x64-setup.exe' }]]) {
      const result = buildUpdateResultFromRelease({ ...release, assets }, '1.4.14', 'stable')
      expect(result).toMatchObject({ hasUpdate: false, pending: true, platform: 'android' })
      expect(result.downloadUrls).toBeUndefined()
    }
  })

  it('macOS 等待自己的安装包，独立工具和普通 ZIP 不参与升级', () => {
    vi.stubGlobal('navigator', { userAgent: 'Macintosh', maxTouchPoints: 0 })
    const assets = [
      { name: 'Mini-HBUT-MCP.zip' },
      { name: 'Mini-HBUT-MCP.tar.gz' },
      { name: 'Mini-HBUT_1.4.15_symbols.zip' }
    ]
    const check = () => buildUpdateResultFromRelease({ ...release, assets }, '1.4.14', 'stable')
    const pending = check()
    expect(pending).toMatchObject({ hasUpdate: false, pending: true, platform: 'macos' })
    expect(pending.downloadUrls).toBeUndefined()
    assets.push({ name: 'Mini-HBUT_1.4.15_universal.app.zip' })
    expect(check().assetName).toBe('Mini-HBUT_1.4.15_universal.app.zip')
    assets.push({ name: 'Mini-HBUT_1.4.15_universal.dmg' })
    expect(check().assetName).toBe('Mini-HBUT_1.4.15_universal.dmg')
  })

  it('iPad 的桌面 UA 使用 iOS 安装包', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', maxTouchPoints: 5 })
    const result = buildUpdateResultFromRelease({ ...release, assets: [
      { name: 'Mini-HBUT_1.4.15_universal.dmg' }, { name: 'Mini-HBUT_1.4.15_iOS.ipa' }
    ] }, '1.4.14', 'stable')
    expect(result).toMatchObject({ hasUpdate: true, platform: 'ios', assetName: 'Mini-HBUT_1.4.15_iOS.ipa' })
  })
})

describe('update download sources', () => {
  const tag = 'v1.3.7'
  const filename = 'Mini-HBUT_1.3.7_x64-setup.exe'

  it('v1.5.0 先显示 GitCode，再四条加速和 GitHub 源站；未就绪版本无 GitCode', () => {
    const name = 'Mini-HBUT_1.5.0_x64-setup.exe'
    const primary = `https://hbut.6661111.xyz/releases/v1.5.0/${name}`
    const expected = `https://gitcode.com/mini-hbut/releases/releases/download/v1.5.0/${name}`
    const urls = buildUpdateDownloadUrls('v1.5.0', name, primary)
    expect(urls[0]).toBe(expected)
    expect(urls.map(url => new URL(url).hostname)).toEqual([
      'gitcode.com', 'ghfast.top', 'v4.gh-proxy.org', 'gh-proxy.org', 'cdn.gh-proxy.org', 'github.com'
    ])
    expect(urls.map(url => describeUpdateDownloadSource(url).tag)).toEqual([
      'gitcode', 'proxy1', 'proxy2', 'proxy3', 'proxy4', 'github'
    ])
    expect(isOfficialDownloadUrl(expected)).toBe(false)
    expect(buildDownloadOpenUrls([primary, ...urls])).toEqual(urls)
    expect(buildUpdateDownloadUrls('v9.9.9', name, expected).map(url => new URL(url).hostname))
      .toEqual(['ghfast.top', 'v4.gh-proxy.org', 'gh-proxy.org', 'cdn.gh-proxy.org', 'github.com'])
  })

  it('清单声明已完成镜像后，首选地址等于手动选线第一条', () => {
    vi.stubGlobal('navigator', { userAgent: 'Android' })
    const manifest = { version: '2.0.0', tag: 'v2.0.0', channel: 'main', assets: { android: 'Mini-HBUT_2.0.0.apk' } }
    const getHosts = (metadata: object) => {
      const release = normalizeCdnManifestAsRelease({ ...manifest, ...metadata })
      if (!release) throw new Error('有效清单应能归一化')
      const result = buildUpdateResultFromRelease(release, '1.4.15', 'stable')
      expect(result.preferredDownloadUrl).toBe(result.downloadUrls?.[0])
      return result.downloadUrls?.map(url => new URL(url).hostname)
    }
    expect(getHosts({ gitcode_mirror_tags: ['v2.0.0', null] })?.[0]).toBe('gitcode.com')
    expect(getHosts({ gitcode_mirror_tags: 'v2.0.0' })).toHaveLength(5)
    expect(getHosts({})?.[0]).toBe('ghfast.top')
  })

  it('orders download lines as ghfast, v4 gh-proxy, gh-proxy, cdn gh-proxy, then GitHub source', () => {
    const urls = buildUpdateDownloadUrls(
      tag,
      filename,
      `https://hbut.6661111.xyz/releases/${tag}/${filename}`
    )

    // EdgeOne / GitHub Pages 官方 CDN 直链不出现在代理列表（UI 用 isOfficialDownloadUrl 过滤）
    expect(urls.some((url) => isOfficialDownloadUrl(url))).toBe(false)
    expect(isOfficialDownloadUrl(`https://hbut.6661111.xyz/releases/${tag}/${filename}`)).toBe(true)
    expect(
      isOfficialDownloadUrl(`https://superdaobo.github.io/mini-hbut/releases/${tag}/${filename}`)
    ).toBe(true)
    expect(urls).toEqual([
      `https://ghfast.top/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://v4.gh-proxy.org/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://gh-proxy.org/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://cdn.gh-proxy.org/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`
    ])
  })

  it('labels EdgeOne and GitHub Pages CDN sources', () => {
    expect(
      describeUpdateDownloadSource(`https://hbut.6661111.xyz/releases/${tag}/${filename}`)
    ).toEqual({ label: 'EdgeOne 主站', tag: 'edgeone' })
    expect(
      describeUpdateDownloadSource(
        `https://superdaobo.github.io/mini-hbut/releases/${tag}/${filename}`
      )
    ).toEqual({ label: 'GitHub Pages 备用', tag: 'ghpages' })
  })

  it('labels proxy URLs as proxies even though they contain github.com in the target URL', () => {
    const ghfast = describeUpdateDownloadSource(
      `https://ghfast.top/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      0
    )
    const v4 = describeUpdateDownloadSource(
      `https://v4.gh-proxy.org/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      1
    )
    const ghProxy = describeUpdateDownloadSource(
      `https://gh-proxy.org/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      2
    )
    const cdnGhProxy = describeUpdateDownloadSource(
      `https://cdn.gh-proxy.org/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      3
    )
    const github = describeUpdateDownloadSource(
      `https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      4
    )

    expect(ghfast).toEqual({ label: 'GitHub 加速 1', tag: 'proxy1' })
    expect(v4).toEqual({ label: 'GitHub 加速 2', tag: 'proxy2' })
    expect(ghProxy).toEqual({ label: 'GitHub 加速 3', tag: 'proxy3' })
    expect(cdnGhProxy).toEqual({ label: 'GitHub 加速 4', tag: 'proxy4' })
    expect(github).toEqual({ label: 'GitHub 源站', tag: 'github' })
  })

  it('rejects disguised hostnames that merely contain the proxy/github marker as substring', () => {
    const disguised = [
      `https://github.com.evil.com/releases/download/${tag}/${filename}`,
      `https://evil.com/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://ghfast.top.evil.com/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://evil-ghfast.top/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://gh-proxy.org.evil.com/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://cdn.gh-proxy.org.evil.com/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`,
      `https://v4.gh-proxy.org.evil.com/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`
    ]

    for (const url of disguised) {
      const source = describeUpdateDownloadSource(url, 0)
      expect(source.tag).not.toMatch(/^proxy\d+$/)
      expect(source.tag).not.toBe('github')
      expect(source.tag).not.toBe('edgeone')
      expect(source.tag).not.toBe('ghpages')
      expect(source).toEqual({ label: '线路 1', tag: 'line0' })
    }
  })

  it('still recognizes genuine github.com and its subdomains as GitHub source', () => {
    expect(describeUpdateDownloadSource(`https://github.com/superdaobo/mini-hbut/releases/${tag}`))
      .toEqual({ label: 'GitHub 源站', tag: 'github' })
    expect(describeUpdateDownloadSource(`https://release.github.com/superdaobo/mini-hbut/${tag}`))
      .toEqual({ label: 'GitHub 源站', tag: 'github' })
  })

  it('keeps official CDN detection immune to disguised hostnames', () => {
    expect(isOfficialDownloadUrl(`https://hbut.6661111.xyz.evil.com/releases/${tag}/${filename}`)).toBe(false)
    expect(isOfficialDownloadUrl(`https://evil.com/releases/${tag}/${filename}`)).toBe(false)
    expect(isOfficialDownloadUrl(`https://hbut.6661111.xyz/releases/${tag}/${filename}`)).toBe(true)
    expect(isOfficialDownloadUrl(`https://superdaobo.github.io/mini-hbut/releases/${tag}/${filename}`)).toBe(true)
  })

  it('website Download.tsx uses exact hostname matching and keeps no substring includes for source labels', () => {
    const source = readSource('../../website/src/sections/Download.tsx')

    expect(source).toContain('const urlHostname =')
    expect(source).toContain('const isGithubHost =')
    expect(source).toContain('const looksGithubRelated =')
    expect(source).toContain("host === 'github.com' || host.endsWith('.github.com')")
    expect(source).toContain("host === 'ghfast.top'")
    expect(source).not.toContain("url.includes('github.com')")
    expect(source).not.toContain("url.includes('ghfast.top')")
    expect(source).not.toContain("url.includes('hbut.6661111.xyz')")
    expect(source).not.toContain("url.includes('gh-proxy.com')")
  })

  it('keeps the selected download line instead of rewriting it to the hk proxy', () => {
    const ghfastUrl = `https://ghfast.top/https://github.com/superdaobo/mini-hbut/releases/download/${tag}/${filename}`

    expect(buildDownloadOpenUrls([ghfastUrl])).toEqual([ghfastUrl])
  })

  it('does not render the removed official download label in the update dialog', () => {
    const source = readSource('src/components/UpdateDialog.vue')

    expect(source).not.toContain('本站下载')
    expect(source).not.toContain('官方下载')
    expect(source).toContain('describeUpdateDownloadSource')
    expect(source).toContain('isOfficialDownloadUrl')
  })

  it('renders the current version on the left and the target version on the right', () => {
    const source = readSource('src/components/UpdateDialog.vue')

    expect(source).toContain('currentVersionLabel')
    // #794 文案 t() 化后锚点同步更新为 i18n key
    expect(source).toContain("tf('update.currentLabel'")
    expect(source).toContain('isCurrentInstallDev')
    expect(source).toContain('<span class="arrow">→</span>')
    expect(source).toContain('version-badge new')
    expect(source).toContain('updateInfo.latestVersion')
    expect(source).not.toContain('<div class="version-badge new">v{{ updateInfo.latestVersion }}</div>')
  })

  it('makes the immediate update action visually larger than skipping the version', () => {
    const source = readSource('src/components/UpdateDialog.vue')

    expect(source).toContain('update-action-secondary')
    expect(source).toContain('update-action-primary')
    expect(source).toMatch(/\.dialog-actions\s+\.update-action-secondary\s*{[\s\S]*?flex:\s*0\s+0\s+34%/)
    expect(source).toMatch(/\.dialog-actions\s+\.update-action-primary\s*{[\s\S]*?flex:\s*1\.35/)
  })

  it('rejects stale CDN release notes that belong to an older version', () => {
    const release = normalizeCdnManifestAsRelease({
      version: '1.4.0',
      tag: 'v1.4.0',
      channel: 'main',
      assets: {
        windows_exe: 'Mini-HBUT_1.4.0_x64-setup.exe'
      },
      release_notes: '# Mini-HBUT v1.3.6 更新说明\n\n旧版本日志'
    })

    expect(release?.body).toBe('')
  })

  it('keeps CDN assets while replacing stale release notes with same-version API notes', () => {
    const cdnRelease = normalizeCdnManifestAsRelease({
      version: '1.4.0',
      tag: 'v1.4.0',
      channel: 'main',
      assets: {
        windows_exe: 'Mini-HBUT_1.4.0_x64-setup.exe'
      },
      release_notes: '# Mini-HBUT v1.3.6 更新说明\n\n旧版本日志'
    })
    expect(cdnRelease).not.toBeNull()
    if (!cdnRelease) throw new Error('valid CDN manifest must normalize to a release')
    const merged = mergeCdnReleaseWithApiNotes(cdnRelease, {
      tag_name: 'v1.4.0',
      name: 'v1.4.0',
      body: '# Mini-HBUT v1.4.0 更新说明\n\n新版本日志',
      html_url: 'https://github.com/superdaobo/mini-hbut/releases/tag/v1.4.0',
      published_at: '2026-05-25T00:00:00Z',
      assets: []
    })

    expect(merged.assets[0].browser_download_url).toMatch(
      /hbut\.6661111\.xyz|superdaobo\.github\.io\/mini-hbut/
    )
    expect(merged.assets[0].browser_download_url).toContain('/releases/v1.4.0/')
    expect(merged.body).toContain('v1.4.0')
    expect(merged.body).not.toContain('v1.3.6')
  })

  it('builds version-specific release notes before falling back to release.md', () => {
    const source = readSource('../../scripts/build_release_manifests.mjs')

    expect(source).toContain('readReleaseNotes(version, tag)')
    expect(source).toContain('RELEASE_v${normalizedVersion}.md')
    expect(source).toContain('release.md')
  })
})
