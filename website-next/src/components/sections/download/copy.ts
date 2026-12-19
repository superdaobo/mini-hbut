/**
 * 下载区的界面文案（功能性 UI 文案，不在 home.ts 中）。
 * 营销文案（眉题 / 标题 / 导语）仍然来自 `@/content/home` 的 DOWNLOAD_INTRO。
 * 平台系统要求沿用旧站 Download.tsx 中的描述。
 */
import type { AssetKind, MirrorKind, Platform } from '@/lib/releases';

export const DOWNLOAD_COPY = {
  latestLabel: '最新版本',
  changelog: '更新日志',
  versionLoading: '正在获取版本信息',
  versionError: '暂时无法获取最新版本',
  retry: '重试',

  recommendTitle: '为你的设备推荐',
  recommendUnknown: '没有识别出你的设备类型，请在下方选择对应平台。',
  seeAll: '查看全部平台',
  otherFormats: '其他格式',
  slowHint: '下载慢？换一条线路',

  allPlatforms: '全部平台',
  recommendedBadge: '当前设备',
  download: '下载',
  unavailable: '暂未提供',
  githubFallback: '前往 GitHub Releases',
  githubShort: 'GitHub Releases',
  fetchFailedHint: '版本信息获取失败，可以重试，或直接前往 GitHub Releases 下载。',

  appStore: 'App Store',
  openAppStore: '前往 App Store',
  testFlight: 'TestFlight 测试版',

  mirrorsSummary: '下载线路说明 / 下载慢？',
  mirrorsIntro:
    '下载按钮默认使用列表中的第一条线路。如果速度慢或无法打开，可以换用下面的其他线路，下载到的是同一个文件。',
  mirrorsPerFile: '各安装包的全部线路',
  mirrorsReleasePage: '发布页',
  sha256: 'SHA-256',
  inferredNote: '来源清单未列出此文件，链接按发布命名规则指向 GitHub Release。',
} as const;

export const PLATFORM_META: Record<Platform, { name: string; requirement: string }> = {
  windows: { name: 'Windows', requirement: 'Windows 10 / 11' },
  macos: { name: 'macOS', requirement: 'macOS 11 及以上' },
  android: { name: 'Android', requirement: 'Android 8 及以上' },
  ios: { name: 'iOS', requirement: 'iPhone / iPad，推荐 App Store 或 TestFlight 安装' },
  linux: { name: 'Linux', requirement: 'x86_64 便携式 AppImage（主流 Linux 发行版）' },
};

/** 各格式的按钮 / 选项文案 */
export const ASSET_LABEL: Record<AssetKind, string> = {
  exe: 'EXE 安装程序',
  msi: 'MSI 安装包',
  dmg: 'DMG 安装包',
  apk: 'APK 安装包',
  ipa: 'IPA 侧载（进阶）',
  appimage: 'AppImage',
  deb: 'DEB 包',
};

/** 架构说明（只写清单命名里能确定的事实） */
export const ARCH_LABEL: Record<string, string> = {
  x64: 'x64',
  universal: 'Apple 芯片 / Intel 通用',
  arm64: 'arm64',
  amd64: 'x86_64',
};

export const MIRROR_LABEL: Record<MirrorKind, string> = {
  cdn: '本站 CDN',
  pages: 'GitHub Pages',
  proxy: 'GitHub 代理',
  github: 'GitHub 源站',
};

/** 单条线路的链接文字：代理显示具体域名，其余显示类别 */
export function mirrorName(mirror: { kind: MirrorKind; host: string }): string {
  return mirror.kind === 'proxy' ? mirror.host : MIRROR_LABEL[mirror.kind];
}

/** 线路说明（与 lib/releases.ts 中的常量一一对应） */
export const MIRROR_NOTES: ReadonlyArray<{ kind: MirrorKind; title: string; hosts: string; desc: string }> = [
  {
    kind: 'cdn',
    title: '本站 CDN',
    hosts: 'hbut.6661111.xyz',
    desc: '腾讯云 EdgeOne 国内直连加速（≤ 25 MB 安装包默认优先直下；超限大包自动回退下方 GitHub 加速线路）。',
  },
  {
    kind: 'proxy',
    title: 'GitHub 代理',
    hosts: 'ghfast.top · gh-proxy.com · hk.gh-proxy.org · ghproxy.net',
    desc: '第三方公共加速服务，CDN 缺少文件或较慢时使用；可用性随时变化，一条不行换下一条。',
  },
  {
    kind: 'github',
    title: 'GitHub 源站',
    hosts: 'github.com',
    desc: '官方发布地址，最终兜底；网络通畅或在海外时最稳定。',
  },
];
