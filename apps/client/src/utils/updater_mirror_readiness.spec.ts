import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildUpdateDownloadUrls,
  describeUpdateDownloadSource,
  isGitCodeMirrorReady,
  KNOWN_GITCODE_MIRROR_TAGS,
  probeUpdateDownloadSource,
  toGhProxyUrl
} from './updater_sources'

describe('GitCode 镜像就绪门槛', () => {
  const tag = 'v1.5.0'
  it('只内置 v1.5.0，允许正式清单以并集方式补充，而非预测后续标签', () => {
    expect(KNOWN_GITCODE_MIRROR_TAGS).toEqual([tag])
    expect(isGitCodeMirrorReady('v1.5.1', 'mini.apk')).toBe(false)
    const options = { mirroredTags: ['v1.5.1'] }
    expect(isGitCodeMirrorReady('v1.5.1', 'mini.apk', options)).toBe(true)
    expect(isGitCodeMirrorReady(tag, 'mini.apk', options)).toBe(true)
    expect(isGitCodeMirrorReady(tag, 'mini.apk', { prerelease: true })).toBe(false)
    for (const ext of ['apk', 'exe', 'msi', 'dmg', 'ipa', 'AppImage']) {
      expect(isGitCodeMirrorReady(tag, `Mini-HBUT_1.5.0.${ext}`)).toBe(true)
    }
    const filename = '校园 版.apk'
    expect(buildUpdateDownloadUrls(tag, filename)[0]).toBe(
      `https://gitcode.com/mini-hbut/releases/releases/download/${tag}/${encodeURIComponent(filename)}`
    )
  })

  it('即使清单包含异常标签，也不能使测试版、路径片段或非安装包成为镜像', () => {
    for (const bad of ['dev-latest', 'v1.5.0-beta.1', '1.5.0', 'v1.5', 'v1.5.0 ', 'v1.5.0\n', 'v1.5.0%2F', 'v1.5.0/x']) {
      expect(isGitCodeMirrorReady(bad, 'mini.apk', { mirroredTags: [bad] })).toBe(false)
    }
    for (const bad of [
      '../x.apk', 'dir/x.apk', 'dir\\x.msi', 'x..y.exe', '%2e%2e%2fx.apk', 'x%252f.apk',
      'x?tag=.apk', 'x#fragment.apk', 'x\n.apk', 'mini.apk ', 'x.apk.zip', 'x.deb', 'x.app.zip', ''
    ]) {
      expect(isGitCodeMirrorReady(tag, bad)).toBe(false)
      expect(buildUpdateDownloadUrls(tag, bad).map(url => new URL(url).hostname)).not.toContain('gitcode.com')
    }
    expect(buildUpdateDownloadUrls('../v1.5.0', 'mini.apk')).toEqual([])
    expect(buildUpdateDownloadUrls(tag, 'dir%2Ffile.apk')).toEqual([])
    expect(buildUpdateDownloadUrls(tag, '\ud800.apk')).toEqual([])
    expect(buildUpdateDownloadUrls(tag, 'linux.deb')).toHaveLength(5)
  })

  it('仅匹配真实主机，不重写 GitCode 用户选择的线路', () => {
    const url = buildUpdateDownloadUrls(tag, 'mini.apk')[0]
    expect(describeUpdateDownloadSource(url)).toEqual({ label: 'GitCode 镜像', tag: 'gitcode' })
    expect(toGhProxyUrl(url)).toBe(url)
    for (const fake of ['https://gitcode.com.evil.com/x', 'https://example.org/gitcode.com', 'https://gitcode.com@example.org/x']) {
      expect(describeUpdateDownloadSource(fake).tag).not.toBe('gitcode')
    }
  })
})

describe('手动线路探测（完全模拟网络）', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })
  it('立即失败或可见的 HTTP 错误均不可达', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({ type: 'basic', ok: false }))
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await probeUpdateDownloadSource('https://example.invalid/a')).status).toBe('fail')
    }
  })
  it('opaque 的 HEAD 完成只表示连通，不把不可见状态当成 HTTP 证据', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ type: 'opaque', ok: false })
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(performance, 'now').mockReturnValueOnce(1).mockReturnValueOnce(2501)
    expect(await probeUpdateDownloadSource('https://example.invalid/a')).toEqual({ ms: 2500, status: 'slow' })
    expect(fetchMock).toHaveBeenCalledWith('https://example.invalid/a', expect.objectContaining({ method: 'HEAD', mode: 'no-cors' }))
  })
  it('8 秒超时会取消真实请求并记为失败', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_url, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))))
    const probe = probeUpdateDownloadSource('https://example.invalid/a')
    await vi.advanceTimersByTimeAsync(8000)
    expect((await probe).status).toBe('fail')
    expect(vi.getTimerCount()).toBe(0)
  })
})
