/**
 * Mini-HBUT 发布信息（框架无关，纯 TypeScript）。
 *
 * 移植自旧站 `website/src/sections/Download.tsx` 与 `website/scripts/test-release-links.mjs`：
 * - 稳定版清单 `releases/stable-latest.json`（EdgeOne CDN / GitHub Pages / 同源）
 * - GitHub Releases latest API（多代理前缀 + 官方直连兜底）
 * - 资产命名匹配规则、缺失大包时按命名规则回退到 GitHub Release 直链
 * - 下载镜像：本站 CDN → GitHub 代理（ghfast / gh-proxy / hk.gh-proxy / ghproxy）→ GitHub 源站
 *
 * 相比旧版的修正：
 * - 同源清单经过 withBase()，且只作为最后的离线兜底（旧版优先读同源，而仓库里的文件已过期）
 * - 每个请求独立 AbortController 超时（默认 6s），并跟随外部 signal 取消
 * - 多个来源同时成功时取 semver 最高者，版本相同按来源优先级（CDN 清单优先）
 */
import { withBase } from '@/lib/basePath';

/* ====================================================================== */
/* 类型                                                                    */
/* ====================================================================== */

export type Platform = 'ios' | 'android' | 'windows' | 'macos' | 'linux';

/** 页面展示顺序 */
export const PLATFORM_ORDER: readonly Platform[] = ['windows', 'macos', 'android', 'ios', 'linux'];

export type AssetKind = 'exe' | 'msi' | 'dmg' | 'apk' | 'ipa' | 'appimage' | 'deb';

/** cdn = 本站 EdgeOne；pages = GitHub Pages；proxy = GitHub 公共代理；github = GitHub 源站 */
export type MirrorKind = 'cdn' | 'pages' | 'proxy' | 'github';

export interface Mirror {
  kind: MirrorKind;
  /** 展示用主机名，例如 ghfast.top */
  host: string;
  url: string;
}

export interface PlatformAsset {
  platform: Platform;
  kind: AssetKind;
  fileName: string;
  /** 展示格式：EXE / MSI / DMG / APK / IPA / AppImage / DEB */
  format: string;
  /** 架构：x64 / universal / arm64 / amd64 */
  arch: string;
  /** 字节数（仅 GitHub API 提供） */
  size?: number;
  /** 十六进制 SHA-256（仅 GitHub API 的 digest 字段提供） */
  sha256?: string;
  /** 默认下载地址 = mirrors[0].url */
  url: string;
  /** 全部可选线路，按推荐顺序 */
  mirrors: Mirror[];
  /** true：来源清单里没有，按命名规则推断出的 GitHub Release 地址（旧版同样行为） */
  inferred: boolean;
}

export type ReleaseSourceId = 'edgeone' | 'github-pages' | 'github-api' | 'same-origin';

export interface ReleaseInfo {
  /** 不带 v 前缀，例如 1.4.7 */
  version: string;
  /** 例如 v1.4.7 */
  tag: string;
  /** ISO 时间（清单 generatedAt 或 API published_at） */
  date?: string;
  notes?: string;
  channel?: string;
  source: ReleaseSourceId;
  assets: PlatformAsset[];
}

export interface FetchReleaseOptions {
  /** 单个请求超时，默认 6000ms */
  timeoutMs?: number;
  /** 第一个来源成功后，再等待其它来源的时间（用于比较版本），默认 1500ms */
  graceMs?: number;
}

/* ====================================================================== */
/* 常量（全部来自旧站 Download.tsx）                                        */
/* ====================================================================== */

export const REPO = 'superdaobo/mini-hbut';
export const GITHUB_RELEASES_PAGE = `https://github.com/${REPO}/releases`;
export const GITHUB_LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;

/** 腾讯云 EdgeOne Pages（本站自有域名） */
export const EDGEONE_CDN_BASE = 'https://hbut.6661111.xyz';
/** GitHub Pages 备用站 */
export const GITHUB_PAGES_BASE = 'https://superdaobo.github.io/mini-hbut';

const MANIFEST_PATH = '/releases/stable-latest.json';

/** 请求 API 时的代理顺序（旧版 apiProxyPrefixes） */
export const API_PROXY_PREFIXES = [
  'https://hk.gh-proxy.org/',
  'https://gh-proxy.com/',
  'https://ghfast.top/',
  'https://ghproxy.net/',
] as const;

/** 下载文件时的代理顺序（旧版 downloadProxyPrefixes） */
export const DOWNLOAD_PROXY_PREFIXES = [
  'https://ghfast.top/',
  'https://gh-proxy.com/',
  'https://hk.gh-proxy.org/',
  'https://ghproxy.net/',
] as const;

/* ====================================================================== */
/* 资产匹配规则（与旧版 applyAssetLink / applyExpectedAssetFallbacks 一致）  */
/* ====================================================================== */

interface AssetRule {
  kind: AssetKind;
  platform: Platform;
  format: string;
  arch: string;
  test: RegExp;
  /** 清单缺失时按命名规则推断的文件名；未提供则不推断 */
  expected?: (version: string) => string;
}

const ASSET_RULES: readonly AssetRule[] = [
  {
    kind: 'exe',
    platform: 'windows',
    format: 'EXE',
    arch: 'x64',
    test: /^mini-hbut_.*_x64-setup\.exe$/i,
    expected: (v) => `Mini-HBUT_${v}_x64-setup.exe`,
  },
  {
    kind: 'msi',
    platform: 'windows',
    format: 'MSI',
    arch: 'x64',
    test: /^mini-hbut_.*_x64_.*\.msi$/i,
    expected: (v) => `Mini-HBUT_${v}_x64_zh-CN.msi`,
  },
  {
    kind: 'dmg',
    platform: 'macos',
    format: 'DMG',
    arch: 'universal',
    test: /^mini-hbut_.*_universal\.dmg$/i,
    expected: (v) => `Mini-HBUT_${v}_universal.dmg`,
  },
  {
    kind: 'apk',
    platform: 'android',
    format: 'APK',
    arch: 'arm64',
    test: /^mini-hbut_.*_arm64\.apk$/i,
    expected: (v) => `Mini-HBUT_${v}_arm64.apk`,
  },
  {
    kind: 'ipa',
    platform: 'ios',
    format: 'IPA',
    arch: 'arm64',
    test: /^mini-hbut_.*_ios\.ipa$/i,
    expected: (v) => `Mini-HBUT_${v}_iOS.ipa`,
  },
  {
    kind: 'appimage',
    platform: 'linux',
    format: 'AppImage',
    arch: 'amd64',
    test: /^mini-hbut_.*_amd64\.appimage$/i,
    expected: (v) => `Mini-HBUT_${v}_amd64.AppImage`,
  },
  {
    kind: 'deb',
    platform: 'linux',
    format: 'DEB',
    arch: 'amd64',
    test: /^mini-hbut_.*_amd64\.deb$/i,
  },
];

/* ====================================================================== */
/* URL / 镜像工具                                                          */
/* ====================================================================== */

export function uniqueUrls(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const url = String(item || '').trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

/** 用 URL 对象精确取 hostname，避免 includes 子串被 github.com.evil.com 绕过 */
export function urlHostname(rawUrl: string): string {
  try {
    return new URL(String(rawUrl || '').trim()).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isGithubHost(rawUrl: string): boolean {
  const host = urlHostname(rawUrl);
  return host === 'github.com' || host.endsWith('.github.com');
}

function isGithubApiOrWebUrl(url: string): boolean {
  return /^https:\/\/(?:api\.)?github\.com\//i.test(url);
}

const ALL_PROXY_PREFIXES: readonly string[] = uniqueUrls([
  ...API_PROXY_PREFIXES,
  ...DOWNLOAD_PROXY_PREFIXES,
]);

function isAlreadyProxied(url: string): boolean {
  const value = String(url || '').trim();
  if (!value) return false;
  return ALL_PROXY_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/** 从（可能已被代理包裹的）地址中取出 GitHub 原始地址 */
function extractGithubSourceUrl(rawUrl: string): string {
  const raw = String(rawUrl || '').trim();
  if (!raw) return '';
  const candidates = [raw];
  try {
    candidates.push(decodeURIComponent(raw));
  } catch {
    // 忽略解码失败
  }
  for (const candidate of candidates) {
    const githubIdx = candidate.indexOf('https://github.com/');
    if (githubIdx >= 0) return candidate.slice(githubIdx);
    const apiIdx = candidate.indexOf('https://api.github.com/');
    if (apiIdx >= 0) return candidate.slice(apiIdx);
  }
  return raw;
}

/**
 * 为 GitHub 地址生成「代理 + 直连」候选列表（旧版 buildGithubUrlCandidates）。
 * 非 GitHub 地址原样返回。
 */
export function buildGithubUrlCandidates(
  rawUrl: string,
  proxyOrder: readonly string[] = DOWNLOAD_PROXY_PREFIXES,
  directPosition: 'first' | 'last' = 'last',
): string[] {
  const normalized = extractGithubSourceUrl(rawUrl);
  if (!normalized) return [];
  if (isAlreadyProxied(normalized)) return [normalized];
  if (!isGithubApiOrWebUrl(normalized)) return [normalized];
  const proxied = proxyOrder.map((prefix) => `${prefix}${normalized}`);
  return directPosition === 'first'
    ? uniqueUrls([normalized, ...proxied])
    : uniqueUrls([...proxied, normalized]);
}

export function githubReleaseAssetUrl(tag: string, fileName: string): string {
  return `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(fileName)}`;
}

function mirrorKindOf(url: string): MirrorKind {
  const host = urlHostname(url);
  if (host === urlHostname(EDGEONE_CDN_BASE)) return 'cdn';
  if (host === urlHostname(GITHUB_PAGES_BASE)) return 'pages';
  if (isAlreadyProxied(url)) return 'proxy';
  if (isGithubHost(url)) return 'github';
  return 'cdn';
}

function toMirror(url: string): Mirror {
  const host = urlHostname(url).replace(/^www\./, '') || url;
  return { kind: mirrorKindOf(url), host, url };
}

/**
 * 生成某个资产的全部下载线路：
 * - 来源是 GitHub 地址：代理（ghfast → gh-proxy → hk.gh-proxy → ghproxy）→ GitHub 直连
 * - 来源是 CDN / Pages 清单：CDN 地址 → 同名文件的 GitHub 代理 → GitHub 直连
 *   （旧版只对 EdgeOne 做了补全，这里对 GitHub Pages 清单同样补全）
 */
export function buildAssetMirrors(primaryUrl: string, tag: string, fileName: string): Mirror[] {
  const primary = String(primaryUrl || '').trim();
  if (!primary) return [];
  const githubRelated = isGithubHost(primary) || isAlreadyProxied(primary);
  const urls = githubRelated
    ? buildGithubUrlCandidates(primary, DOWNLOAD_PROXY_PREFIXES, 'last')
    : uniqueUrls([
        primary,
        ...buildGithubUrlCandidates(githubReleaseAssetUrl(tag, fileName), DOWNLOAD_PROXY_PREFIXES, 'last'),
      ]);
  return urls.map(toMirror);
}

/** 发布页：官方 + 首选代理（旧版 proxiedReleasePage） */
export const RELEASE_PAGE_LINKS: readonly Mirror[] = [
  toMirror(GITHUB_RELEASES_PAGE),
  toMirror(`${DOWNLOAD_PROXY_PREFIXES[0]}${GITHUB_RELEASES_PAGE}`),
];

/* ====================================================================== */
/* 版本号                                                                  */
/* ====================================================================== */

export function normalizeVersion(versionOrTag: string): string {
  return String(versionOrTag || '').trim().replace(/^v/i, '');
}

type SemverParts = { major: number; minor: number; patch: number; pre: string };

export function parseSemver(input: string): SemverParts | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    String(input || '').trim(),
  );
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? '' };
}

/** a > b → 1；a < b → -1；相等 → 0。无法解析的版本视为最低 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  const pairs: Array<[number, number]> = [
    [pa.major, pb.major],
    [pa.minor, pb.minor],
    [pa.patch, pb.patch],
  ];
  for (const [x, y] of pairs) {
    if (x !== y) return x > y ? 1 : -1;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1; // 正式版 > 预发布
  if (!pb.pre) return -1;
  return pa.pre > pb.pre ? 1 : -1;
}

/* ====================================================================== */
/* 解析                                                                    */
/* ====================================================================== */

interface RawAsset {
  name: string;
  url: string;
  size?: number;
  sha256?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function parseDigest(value: unknown): string | undefined {
  const raw = str(value);
  const m = /^sha256:([0-9a-f]{64})$/i.exec(raw);
  return m ? m[1].toLowerCase() : undefined;
}

function buildRelease(input: {
  version: string;
  tag: string;
  date?: string;
  notes?: string;
  channel?: string;
  source: ReleaseSourceId;
  rawAssets: RawAsset[];
}): ReleaseInfo | null {
  const byKind = new Map<AssetKind, PlatformAsset>();

  for (const raw of input.rawAssets) {
    if (!raw.name || !raw.url) continue;
    const rule = ASSET_RULES.find((r) => r.test.test(raw.name));
    if (!rule || byKind.has(rule.kind)) continue;
    const mirrors = buildAssetMirrors(raw.url, input.tag, raw.name);
    if (!mirrors.length) continue;
    byKind.set(rule.kind, {
      platform: rule.platform,
      kind: rule.kind,
      fileName: raw.name,
      format: rule.format,
      arch: rule.arch,
      size: raw.size,
      sha256: raw.sha256,
      url: mirrors[0].url,
      mirrors,
      inferred: false,
    });
  }

  // 一个都没匹配上，视为无效来源（旧版：'no known asset matched'）
  if (byKind.size === 0) return null;

  // CDN 清单可能因单文件大小限制缺少大包：按命名规则回退到 GitHub Release 正式版直链（旧版同样行为）。
  // GitHub API 返回的是完整资产列表，缺失即不存在，不做推断，避免给出 404 链接。
  const fallbackTag = `v${input.version}`;
  for (const rule of ASSET_RULES) {
    if (input.source === 'github-api') break;
    if (byKind.has(rule.kind) || !rule.expected) continue;
    const fileName = rule.expected(input.version);
    const mirrors = buildAssetMirrors(githubReleaseAssetUrl(fallbackTag, fileName), fallbackTag, fileName);
    if (!mirrors.length) continue;
    byKind.set(rule.kind, {
      platform: rule.platform,
      kind: rule.kind,
      fileName,
      format: rule.format,
      arch: rule.arch,
      url: mirrors[0].url,
      mirrors,
      inferred: true,
    });
  }

  const assets: PlatformAsset[] = [];
  for (const rule of ASSET_RULES) {
    const asset = byKind.get(rule.kind);
    if (asset) assets.push(asset);
  }

  return {
    version: input.version,
    tag: input.tag,
    date: input.date || undefined,
    notes: input.notes || undefined,
    channel: input.channel || undefined,
    source: input.source,
    assets,
  };
}

/**
 * 解析 stable-latest.json：
 * `{ version, tag, downloadDir, channel, generatedAt, assets: { key: fileName }, release_notes }`
 * 资产地址：`${assetBase}/releases/${downloadDir}/${fileName}`
 */
export function parseStableManifest(
  json: unknown,
  assetBase: string,
  source: ReleaseSourceId,
): ReleaseInfo | null {
  if (!isRecord(json)) return null;
  const tag = str(json.tag);
  const assetMap = json.assets;
  if (!tag || !isRecord(assetMap)) return null;
  if (json.prerelease === true) return null;

  const version = normalizeVersion(str(json.version) || tag);
  if (!version) return null;
  const downloadDir = str(json.downloadDir) || tag;
  const base = assetBase.replace(/\/+$/, '');

  const rawAssets: RawAsset[] = [];
  for (const value of Object.values(assetMap)) {
    const name = str(value);
    if (!name) continue;
    rawAssets.push({
      name,
      url: `${base}/releases/${encodeURIComponent(downloadDir)}/${encodeURIComponent(name)}`,
    });
  }

  return buildRelease({
    version,
    tag,
    date: str(json.generatedAt),
    notes: str(json.release_notes),
    channel: str(json.channel),
    source,
    rawAssets,
  });
}

/** 解析 GitHub `releases/latest` 响应 */
export function parseGithubRelease(json: unknown): ReleaseInfo | null {
  if (!isRecord(json)) return null;
  if (json.draft === true || json.prerelease === true) return null;
  const tag = str(json.tag_name);
  if (!tag) return null;
  const version = normalizeVersion(tag);
  if (!version) return null;

  const rawAssets: RawAsset[] = [];
  if (Array.isArray(json.assets)) {
    for (const item of json.assets) {
      if (!isRecord(item)) continue;
      const name = str(item.name);
      const url = str(item.browser_download_url);
      if (!name || !url) continue;
      rawAssets.push({
        name,
        url,
        size: positiveNumber(item.size),
        sha256: parseDigest(item.digest),
      });
    }
  }

  return buildRelease({
    version,
    tag,
    date: str(json.published_at) || str(json.created_at),
    notes: str(json.body),
    channel: 'main',
    source: 'github-api',
    rawAssets,
  });
}

/* ====================================================================== */
/* 网络                                                                    */
/* ====================================================================== */

function abortError(): Error {
  try {
    return new DOMException('Aborted', 'AbortError');
  } catch {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return err;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

/** 带独立超时、并跟随父 signal 取消的 JSON 请求 */
async function fetchJson(
  url: string,
  parent: AbortSignal,
  timeoutMs: number,
  headers?: Record<string, string>,
): Promise<unknown> {
  if (parent.aborted) throw abortError();
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  parent.addEventListener('abort', onAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  try {
    const init: RequestInit = { signal: ctrl.signal, cache: 'no-store' };
    if (headers) init.headers = headers;
    const resp = await fetch(url, init);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} ${url}`);
    return (await resp.json()) as unknown;
  } catch (error) {
    // 单请求超时不是「用户取消」，转换成普通错误，避免上层把它当作卸载而忽略
    if (timedOut && !parent.aborted) throw new Error(`timeout ${timeoutMs}ms ${url}`);
    throw error;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', onAbort);
  }
}

async function fetchManifestFrom(
  url: string,
  assetBase: string,
  source: ReleaseSourceId,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<ReleaseInfo> {
  const json = await fetchJson(url, signal, timeoutMs);
  const release = parseStableManifest(json, assetBase, source);
  if (!release) throw new Error(`invalid manifest: ${url}`);
  return release;
}

/** API：代理优先（hk.gh-proxy → gh-proxy → ghfast → ghproxy）→ 官方直连，顺序请求 */
async function fetchFromGithubApi(signal: AbortSignal, timeoutMs: number): Promise<ReleaseInfo> {
  const endpoints = uniqueUrls([
    ...API_PROXY_PREFIXES.map((prefix) => `${prefix}${GITHUB_LATEST_API}`),
    GITHUB_LATEST_API,
  ]);
  // 整条链路的总时限，避免所有代理都慢时无限等待
  const deadline = Date.now() + timeoutMs * 2.5;
  let lastError: unknown = new Error('github api unavailable');
  for (const endpoint of endpoints) {
    if (signal.aborted) throw abortError();
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    try {
      const json = await fetchJson(endpoint, signal, Math.min(timeoutMs, remaining), {
        Accept: 'application/vnd.github+json',
      });
      const release = parseGithubRelease(json);
      if (release) return release;
      lastError = new Error(`invalid release json: ${endpoint}`);
    } catch (error) {
      if (signal.aborted) throw abortError();
      lastError = error;
    }
  }
  throw lastError;
}

function pickBest(results: ReadonlyArray<ReleaseInfo | undefined>): ReleaseInfo | null {
  let best: ReleaseInfo | null = null;
  for (const item of results) {
    if (!item) continue;
    // 严格大于才替换：同版本保留优先级更高（靠前）的来源
    if (!best || compareSemver(item.version, best.version) > 0) best = item;
  }
  return best;
}

/**
 * 并行等待多个来源：第一个成功后再给其它来源 graceMs 时间，然后取版本最高者。
 * 全部失败返回 null；外部取消时 reject AbortError。
 */
function settleBest(
  tasks: ReadonlyArray<Promise<ReleaseInfo>>,
  graceMs: number,
  signal: AbortSignal,
): Promise<ReleaseInfo | null> {
  return new Promise<ReleaseInfo | null>((resolve, reject) => {
    const results: Array<ReleaseInfo | undefined> = tasks.map(() => undefined);
    let pending = tasks.length;
    let done = false;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    function cleanup() {
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      signal.removeEventListener('abort', onAbort);
    }
    function finish() {
      if (done) return;
      done = true;
      cleanup();
      resolve(pickBest(results));
    }
    function onAbort() {
      if (done) return;
      done = true;
      cleanup();
      reject(abortError());
    }

    // 先挂上处理器，保证任何情况下都不会出现未处理的 rejection
    tasks.forEach((task, index) => {
      task
        .then(
          (release) => {
            results[index] = release;
            if (!done && graceTimer === undefined) graceTimer = setTimeout(finish, graceMs);
          },
          () => undefined,
        )
        .finally(() => {
          pending -= 1;
          if (pending === 0) finish();
        });
    });

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    if (pending === 0) finish();
  });
}

/**
 * 获取最新稳定版。
 *
 * 来源顺序（优先级从高到低，同版本时靠前者胜出）：
 * 1. EdgeOne CDN 清单   https://hbut.6661111.xyz/releases/stable-latest.json
 * 2. GitHub Pages 清单  https://superdaobo.github.io/mini-hbut/releases/stable-latest.json
 * 3. GitHub API         {hk.gh-proxy.org | gh-proxy.com | ghfast.top | ghproxy.net}/https://api.github.com/repos/superdaobo/mini-hbut/releases/latest → 官方直连
 * 1–3 并行请求，取 semver 最高者。
 * 4. 以上全部失败时：同源 withBase('/releases/stable-latest.json')（构建时快照，可能过期，仅作离线兜底）
 */
export async function fetchLatestRelease(
  signal?: AbortSignal,
  options: FetchReleaseOptions = {},
): Promise<ReleaseInfo> {
  const timeoutMs = options.timeoutMs ?? 6000;
  const graceMs = options.graceMs ?? 1500;

  const inner = new AbortController();
  const onOuterAbort = () => inner.abort();
  if (signal?.aborted) throw abortError();
  signal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    const tasks: Array<Promise<ReleaseInfo>> = [
      fetchManifestFrom(
        `${EDGEONE_CDN_BASE}${MANIFEST_PATH}`,
        EDGEONE_CDN_BASE,
        'edgeone',
        inner.signal,
        timeoutMs,
      ),
      fetchManifestFrom(
        `${GITHUB_PAGES_BASE}${MANIFEST_PATH}`,
        GITHUB_PAGES_BASE,
        'github-pages',
        inner.signal,
        timeoutMs,
      ),
      fetchFromGithubApi(inner.signal, timeoutMs),
    ];

    const best = await settleBest(tasks, graceMs, inner.signal);
    if (best) return best;

    // 离线兜底：同源快照。文件本身不带域名，资产按旧版逻辑指向 EdgeOne CDN（并附 GitHub 线路）
    return await fetchManifestFrom(
      withBase(MANIFEST_PATH),
      EDGEONE_CDN_BASE,
      'same-origin',
      inner.signal,
      timeoutMs,
    );
  } finally {
    inner.abort(); // 取消仍在进行的其它请求
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

/* ====================================================================== */
/* 查询 / 格式化                                                            */
/* ====================================================================== */

export function assetsForPlatform(
  release: ReleaseInfo | null | undefined,
  platform: Platform,
): PlatformAsset[] {
  if (!release) return [];
  return release.assets.filter((asset) => asset.platform === platform);
}

export interface PlatformHints {
  /** navigator.platform，例如 MacIntel / Win32 / Linux x86_64 / iPhone */
  platform?: string;
  /** navigator.userAgentData.platform，例如 macOS / Windows / Android / Chrome OS */
  uaDataPlatform?: string;
  /** navigator.maxTouchPoints，用于识别伪装成 Mac 的 iPadOS */
  maxTouchPoints?: number;
}

/** 仅在客户端（useEffect 内）调用。无法判断时返回 null */
export function detectPlatform(userAgent: string, hints: PlatformHints = {}): Platform | null {
  const ua = String(userAgent || '');
  const navPlatform = String(hints.platform || '');
  const dataPlatform = String(hints.uaDataPlatform || '');
  const touch = hints.maxTouchPoints ?? 0;

  // 鸿蒙 NEXT 无法安装 APK
  if (/OpenHarmony|ArkWeb/i.test(ua)) return null;
  if (/iPhone|iPad|iPod/i.test(ua) || /^(iPhone|iPad|iPod)/i.test(navPlatform) || /^iOS$/i.test(dataPlatform)) {
    return 'ios';
  }
  // iPadOS 13+ 默认使用桌面 UA（Macintosh），用触摸点区分
  if ((/Macintosh/i.test(ua) || /^MacIntel$/i.test(navPlatform)) && touch > 1) return 'ios';
  if (/Android/i.test(ua) || /^Android$/i.test(dataPlatform)) return 'android';
  if (/CrOS/i.test(ua) || /^Chrome OS$/i.test(dataPlatform)) return null;
  if (/Windows NT|Win64|Win32/i.test(ua) || /^Win/i.test(navPlatform) || /^Windows$/i.test(dataPlatform)) {
    return 'windows';
  }
  if (/Mac OS X|Macintosh/i.test(ua) || /^Mac/i.test(navPlatform) || /^macOS$/i.test(dataPlatform)) {
    return 'macos';
  }
  if (/Linux|X11/i.test(ua) || /^Linux/i.test(navPlatform) || /^Linux$/i.test(dataPlatform)) {
    return 'linux';
  }
  return null;
}

export function formatBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const digits = index === 0 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[index]}`;
}

/** ISO 时间 → 北京时间 YYYY-MM-DD；无效返回空串 */
export function formatReleaseDate(iso?: string): string {
  if (!iso) return '';
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  return new Date(time + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
