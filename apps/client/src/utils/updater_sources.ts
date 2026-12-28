/**
 * 更新下载源：发布清单地址、GitCode 就绪保护、GitHub 后备线路以及轻量 HEAD 测速。
 */

const GITHUB_REPO = 'superdaobo/mini-hbut'
const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases`
const GH_API_PROXY_PREFIX = 'https://gh-proxy.com/'
const GH_DOWNLOAD_PROXY_PREFIX = 'https://gh-proxy.org/'

// 主 CDN：腾讯云 EdgeOne Pages；备用：GitHub Pages 项目站（/mini-hbut）
const EDGEONE_CDN_BASE = 'https://hbut.6661111.xyz'
const GITHUB_PAGES_CDN_BASE = 'https://superdaobo.github.io/mini-hbut'
/** 更新清单 / 安装包 CDN 顺序：EdgeOne 优先，GitHub Pages 备用 */
const CDN_BASES = Object.freeze(
  [EDGEONE_CDN_BASE, GITHUB_PAGES_CDN_BASE].filter((base) => String(base || '').trim())
)
// latest.json 在 EdgeOne 上为 max-age=0；stable-latest 曾被标成 immutable 长缓存，优先 latest
const STABLE_MANIFEST_URLS = CDN_BASES.flatMap((base) => [
  `${base}/releases/latest.json`,
  `${base}/releases/stable-latest.json`
])
const DEV_MANIFEST_URLS = CDN_BASES.map((base) => `${base}/releases/dev-latest.json`)
// 兼容旧引用
const STABLE_MANIFEST_URL = STABLE_MANIFEST_URLS[0] || ''
const DEV_MANIFEST_URL = DEV_MANIFEST_URLS[0] || ''
const DEV_RELEASE_TAG = 'dev-latest'

// 仅列入已完成镜像的正式版本。发布清单可在同步完成后追加标签，不能靠版本号推断。
export const KNOWN_GITCODE_MIRROR_TAGS: readonly string[] = Object.freeze(['v1.5.0'])
export interface GitCodeMirrorOptions { mirroredTags?: readonly string[]; prerelease?: boolean }
const GITCODE_RELEASE_BASE = 'https://gitcode.com/mini-hbut/releases/releases/download'
const INSTALLER_NAME = /^[\p{L}\p{N}_-][\p{L}\p{N} ._+-]*\.(?:apk|exe|msi|dmg|ipa|AppImage)$/iu

export function isGitCodeMirrorReady(tag: unknown, filename: unknown, options: GitCodeMirrorOptions = {}): boolean {
  if (options.prerelease || typeof tag !== 'string' || tag !== tag.trim() || !/^v\d+\.\d+\.\d+$/.test(tag)) return false
  if (typeof filename !== 'string' || filename !== filename.trim() || filename.includes('..') || !INSTALLER_NAME.test(filename)) return false
  return KNOWN_GITCODE_MIRROR_TAGS.includes(tag) ||
    (Array.isArray(options.mirroredTags) && options.mirroredTags.includes(tag))
}

const API_PROXIES = [
  `${GH_API_PROXY_PREFIX}https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
  `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
  `https://cdn.jsdelivr.net/gh/${GITHUB_REPO}@latest/package.json`
]

const DEV_API_PROXIES = [
  `${GH_API_PROXY_PREFIX}https://api.github.com/repos/${GITHUB_REPO}/releases/tags/${DEV_RELEASE_TAG}`,
  `https://api.github.com/repos/${GITHUB_REPO}/releases/tags/${DEV_RELEASE_TAG}`
]

const DOWNLOAD_PROXIES = [
  (tag: unknown, filename: unknown) => `https://ghfast.top/https://github.com/${GITHUB_REPO}/releases/download/${tag}/${filename}`,
  (tag: unknown, filename: unknown) => `https://v4.gh-proxy.org/https://github.com/${GITHUB_REPO}/releases/download/${tag}/${filename}`,
  (tag: unknown, filename: unknown) => `${GH_DOWNLOAD_PROXY_PREFIX}https://github.com/${GITHUB_REPO}/releases/download/${tag}/${filename}`,
  (tag: unknown, filename: unknown) => `https://cdn.gh-proxy.org/https://github.com/${GITHUB_REPO}/releases/download/${tag}/${filename}`,
  (tag: unknown, filename: unknown) => `https://github.com/${GITHUB_REPO}/releases/download/${tag}/${filename}`
]

const hostnameOf = (value: unknown): string => {
  try {
    return new URL(String(value || '').trim()).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/** 官方 CDN 直链：EdgeOne / GitHub Pages 的 /releases/ 路径 */
export const isOfficialDownloadUrl = (url: unknown): boolean => {
  const value = String(url || '').trim()
  if (!value) return false
  return CDN_BASES.some((base) => value.startsWith(`${base}/releases/`))
}

export const describeUpdateDownloadSource = (
  url: unknown,
  index = 0
): { label: string; tag: string } => {
  const value = String(url || '').trim()
  if (EDGEONE_CDN_BASE && value.startsWith(`${EDGEONE_CDN_BASE}/`)) {
    return { label: 'EdgeOne 主站', tag: 'edgeone' }
  }
  if (GITHUB_PAGES_CDN_BASE && value.startsWith(`${GITHUB_PAGES_CDN_BASE}/`)) {
    return { label: 'GitHub Pages 备用', tag: 'ghpages' }
  }
  // 用 URL 对象精确匹配 hostname，避免 includes 子串匹配被
  // evil-gh-proxy.org / github.com.evil.com 这类域名绕过（CodeQL js/incomplete-url-substring-sanitization）
  const host = hostnameOf(value)
  if (host === 'gitcode.com') {
    return { label: 'GitCode 镜像', tag: 'gitcode' }
  }
  if (host === 'ghfast.top') {
    return { label: 'GitHub 加速 1', tag: 'proxy1' }
  }
  if (host === 'v4.gh-proxy.org') {
    return { label: 'GitHub 加速 2', tag: 'proxy2' }
  }
  if (host === 'gh-proxy.org') {
    return { label: 'GitHub 加速 3', tag: 'proxy3' }
  }
  if (host === 'cdn.gh-proxy.org') {
    return { label: 'GitHub 加速 4', tag: 'proxy4' }
  }
  if (host === 'ghproxy.net' || host === 'mirror.ghproxy.com') {
    return { label: `代理下载 ${index + 1}`, tag: `proxy${index + 1}` }
  }
  if (host === 'github.com' || host.endsWith('.github.com')) {
    return { label: 'GitHub 源站', tag: 'github' }
  }
  return { label: `线路 ${index + 1}`, tag: `line${index}` }
}

/** CDN 安装包直链（EdgeOne 主 + GitHub Pages 备用），用于清单归一化与探测 */
export const buildCdnReleaseAssetUrls = (downloadDir: unknown, filename: unknown): string[] => {
  const dir = String(downloadDir || '').trim().replace(/^\/+|\/+$/g, '')
  const name = String(filename || '').trim().replace(/^\/+/, '')
  if (!dir || !name) return []
  return CDN_BASES.map((base) => `${base}/releases/${dir}/${name}`)
}

export const buildUpdateDownloadUrls = (
  tag: unknown,
  filename: unknown,
  _primaryUrl = '',
  options: GitCodeMirrorOptions = {}
): string[] => {
  // 仅生成固定线路；清单中的任意 primaryUrl 不能绕过就绪保护或额外塞入第七条。
  // 不用不可信的路径片段拼接安装包 URL；正常 dev 标签、ZIP、DEB 等仍走旧线路。
  const safeSegment = (part: unknown): part is string => typeof part === 'string' &&
    part.length > 0 && part === part.trim() && part !== '.' && !part.includes('..') &&
    !/[/\\%?#\u0000-\u001f\u007f\ud800-\udfff]/u.test(part)
  if (!safeSegment(tag) || !safeSegment(filename)) return []
  const encodedName = encodeURIComponent(filename)
  const urls = DOWNLOAD_PROXIES.map((fn) => fn(encodeURIComponent(tag), encodedName))
  if (isGitCodeMirrorReady(tag, filename, options)) {
    urls.unshift(`${GITCODE_RELEASE_BASE}/${tag}/${encodedName}`)
  }
  return urls
}

export const buildDownloadOpenUrls = (downloadUrls: readonly string[]): string[] =>
  uniqueUrls(downloadUrls).filter((url) => !isOfficialDownloadUrl(url))

/** HEAD 探测只表示浏览器收到了响应；opaque 无法证明安装包存在或内容正确。 */
export async function probeUpdateDownloadSource(url: string): Promise<{ ms: number; status: 'ok' | 'slow' | 'fail' }> {
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetch(url, { method: 'HEAD', mode: 'no-cors', signal: controller.signal })
    const ms = elapsed()
    if (controller.signal.aborted || (response.type !== 'opaque' && !response.ok)) return { ms, status: 'fail' }
    return { ms, status: ms < 2000 ? 'ok' : 'slow' }
  } catch {
    return { ms: elapsed(), status: 'fail' }
  } finally {
    clearTimeout(timer)
  }
}

export function toGhProxyUrl(url: unknown): string {
  const value = String(url || '').trim()
  if (!value) return ''
  if (value.startsWith('https://gh-proxy.org/')) return value
  if (value.startsWith('https://gh-proxy.com/')) return value
  if (value.startsWith('https://mirror.ghproxy.com/')) return value
  if (value.startsWith('https://github.com/')) return `${GH_DOWNLOAD_PROXY_PREFIX}${value}`
  return value
}

const uniqueUrls = (list: readonly unknown[]): string[] => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of list || []) {
    const url = String(item || '').trim()
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push(url)
  }
  return out
}

export const withCacheBust = (url: unknown): string => {
  const text = String(url || '').trim()
  if (!text) return ''
  const joiner = text.includes('?') ? '&' : '?'
  return `${text}${joiner}_t=${Date.now()}`
}

export {
  GITHUB_REPO,
  GITHUB_RELEASES_URL,
  GH_DOWNLOAD_PROXY_PREFIX,
  EDGEONE_CDN_BASE,
  GITHUB_PAGES_CDN_BASE,
  CDN_BASES,
  STABLE_MANIFEST_URLS,
  DEV_MANIFEST_URLS,
  STABLE_MANIFEST_URL,
  DEV_MANIFEST_URL,
  DEV_RELEASE_TAG,
  API_PROXIES,
  DEV_API_PROXIES,
  DOWNLOAD_PROXIES
}
