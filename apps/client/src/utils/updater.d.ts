// 测试 fixture：updater 模块类型声明（与 updater.js 导出对齐）
export interface UpdateDownloadSource {
  label: string
  tag: string
}

export interface UpdateReleaseAsset {
  browser_download_url: string
  name?: string
  [key: string]: unknown
}

export interface UpdateRelease {
  version?: string
  tag_name?: string
  channel?: string
  prerelease?: boolean
  downloadDir?: string
  body?: string
  notes?: string
  url?: string
  assets?: UpdateReleaseAsset[]
  gitcode_mirror_tags?: readonly string[]
  [key: string]: unknown
}

export interface MergedUpdateRelease extends UpdateRelease {
  assets: UpdateReleaseAsset[]
}

export type UpdateDownloadUrls = string[]

export function isOfficialDownloadUrl(url: string): boolean
export function describeUpdateDownloadSource(url: string, index?: number): UpdateDownloadSource
export function buildCdnReleaseAssetUrls(downloadDir: string, filename: string): string[]
export const KNOWN_GITCODE_MIRROR_TAGS: readonly string[]
export interface GitCodeMirrorOptions { mirroredTags?: readonly string[]; prerelease?: boolean }
export function isGitCodeMirrorReady(tag: unknown, filename: unknown, options?: GitCodeMirrorOptions): boolean
export function buildUpdateDownloadUrls(tag: string, filename: string, primaryUrl?: string, options?: GitCodeMirrorOptions): UpdateDownloadUrls
export function buildDownloadOpenUrls(downloadUrls: string[]): string[]
export function toGhProxyUrl(url: string): string
export function compareVersions(v1: string, v2: string): number
export function isCurrentInstallDev(version: string): boolean
export function normalizeUpdateChannel(value: unknown): string
export function getUpdateChannel(): string
export function setUpdateChannel(channel: string): string
export function getSkippedVersionKey(channel?: string): string
export function getSkippedVersion(channel?: string): string
export function setSkippedVersion(version: string, channel?: string): void
export function isDevRelease(release: unknown): boolean
export function shouldOfferRelease(release: unknown, currentVersion: string, channel?: string): boolean
export function normalizeCdnManifestAsRelease(manifest: unknown, cdnBase?: string): UpdateRelease | null
export function mergeCdnReleaseWithApiNotes(cdnRelease: UpdateRelease, apiRelease: UpdateRelease): MergedUpdateRelease
export function mergeCdnReleaseWithApiNotes(cdnRelease: UpdateRelease | null, apiRelease: UpdateRelease | null): UpdateRelease | null
export function checkForUpdates(currentVersion: string, options?: Record<string, unknown>): Promise<{
  mode?: string
  hasUpdate?: boolean
  message?: string
  [key: string]: unknown
}>
export function downloadUpdate(downloadUrls: UpdateDownloadUrls, filename: string, onProgress?: (progress: unknown) => void): Promise<unknown>
export function getCurrentVersion(): Promise<string>

declare const _default: Record<string, unknown>
export default _default
