/**
 * 版本记录页的数据源与工具函数（逻辑与原站 website/src/views/Releases.tsx 保持一致，URL 不变）。
 * 全部为外部绝对地址，不涉及同源 public 路径，因此无需 withBase()。
 */

// ──── 常量 ────

export const REPO = 'superdaobo/mini-hbut';
export const RELEASES_API = `https://api.github.com/repos/${REPO}/releases`;
export const EDGEONE_CDN_BASE = 'https://hbut.6661111.xyz';
export const STABLE_HISTORY_JSON = `${EDGEONE_CDN_BASE}/releases/history.json`;
export const DEV_LATEST_JSON = `${EDGEONE_CDN_BASE}/releases/dev-latest.json`;
export const DEV_CDN_DIR = `${EDGEONE_CDN_BASE}/releases/dev-latest`;

export const API_PROXY_PREFIXES = [
  'https://hk.gh-proxy.org/',
  'https://gh-proxy.com/',
  'https://ghfast.top/',
  'https://ghproxy.net/',
] as const;

export const DOWNLOAD_PROXY_PREFIXES = [
  'https://ghfast.top/',
  'https://gh-proxy.com/',
  'https://hk.gh-proxy.org/',
  'https://ghproxy.net/',
] as const;

// ──── 类型 ────

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  download_count: number;
  size: number;
}

export interface Release {
  id: number;
  tag_name: string;
  name: string;
  body: string;
  published_at: string;
  prerelease: boolean;
  draft: boolean;
  assets: ReleaseAsset[];
  html_url: string;
}

export interface DevManifest {
  version: string;
  tag: string;
  prerelease: boolean;
  generatedAt: string;
  assets: Record<string, string>;
}

export type PlatformKind = 'desktop' | 'mobile' | 'other';

export interface PlatformInfo {
  label: string;
  kind: PlatformKind;
}

// ──── 工具函数 ────

export function uniqueUrls(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter((u) => {
    const url = u.trim();
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return true;
  });
}

/** 代理加速候选：各代理前缀 + 原始地址（原始地址固定在最后） */
export function buildProxiedCandidates(rawUrl: string): string[] {
  if (!rawUrl) return [];
  return uniqueUrls([...DOWNLOAD_PROXY_PREFIXES.map((p) => `${p}${rawUrl}`), rawUrl]);
}

/** 先读 EdgeOne 上的稳定版历史，失败再依次尝试 GitHub API 代理与直连 */
export async function fetchReleasesJson(): Promise<Release[]> {
  try {
    const historyRes = await fetch(STABLE_HISTORY_JSON, {
      signal: AbortSignal.timeout(6000),
      headers: { Accept: 'application/json' },
    });
    if (historyRes.ok) {
      const history: unknown = await historyRes.json();
      const list = (history as { releases?: unknown } | null)?.releases;
      if (Array.isArray(list)) {
        return list as Release[];
      }
    }
  } catch {
    // ignore and fallback to GitHub API
  }

  const candidates = [...API_PROXY_PREFIXES.map((p) => `${p}${RELEASES_API}`), RELEASES_API];

  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(8000),
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (!res.ok) continue;
      const data: unknown = await res.json();
      if (Array.isArray(data)) return data as Release[];
    } catch {
      continue;
    }
  }
  throw new Error('所有 API 端点均不可用');
}

export async function fetchDevManifest(): Promise<DevManifest | null> {
  try {
    const res = await fetch(DEV_LATEST_JSON, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    const d = data as Partial<DevManifest> | null;
    if (d && d.version && d.assets) return d as DevManifest;
    return null;
  } catch {
    return null;
  }
}

const DEV_ASSET_PLATFORMS: Record<string, PlatformInfo> = {
  windows_exe: { label: 'Windows EXE', kind: 'desktop' },
  windows_msi: { label: 'Windows MSI', kind: 'desktop' },
  mac_dmg: { label: 'macOS DMG', kind: 'desktop' },
  mac_zip: { label: 'macOS App', kind: 'desktop' },
  android_apk: { label: 'Android APK', kind: 'mobile' },
  ios_ipa: { label: 'iOS IPA', kind: 'mobile' },
  linux_appimage: { label: 'Linux AppImage', kind: 'desktop' },
  linux_deb: { label: 'Linux DEB', kind: 'desktop' },
};

export function devAssetPlatformInfo(key: string): PlatformInfo | null {
  return Object.prototype.hasOwnProperty.call(DEV_ASSET_PLATFORMS, key) ? DEV_ASSET_PLATFORMS[key] : null;
}

export function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Shanghai',
  });
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function getPlatformInfo(name: string): PlatformInfo {
  const lower = name.toLowerCase();
  if (/x64-setup\.exe$/.test(lower)) return { label: 'Windows EXE', kind: 'desktop' };
  if (/\.msi$/.test(lower)) return { label: 'Windows MSI', kind: 'desktop' };
  if (/\.dmg$/.test(lower)) return { label: 'macOS DMG', kind: 'desktop' };
  if (/\.apk$/.test(lower)) return { label: 'Android APK', kind: 'mobile' };
  if (/\.ipa$/.test(lower)) return { label: 'iOS IPA', kind: 'mobile' };
  if (/\.appimage$/.test(lower)) return { label: 'Linux AppImage', kind: 'desktop' };
  if (/\.deb$/.test(lower)) return { label: 'Linux DEB', kind: 'desktop' };
  return { label: name, kind: 'other' };
}

export function isInstallAsset(name: string): boolean {
  return /\.(exe|msi|dmg|apk|ipa|appimage|deb)$/i.test(name);
}

export function getHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).host.replace(/^www\./i, '');
  } catch {
    return 'unknown';
  }
}

export function installAssets(release: Release): ReleaseAsset[] {
  return (release.assets ?? []).filter((a) => isInstallAsset(a.name));
}

export function totalDownloads(release: Release): number {
  return (release.assets ?? []).reduce((sum, a) => sum + (a.download_count || 0), 0);
}
