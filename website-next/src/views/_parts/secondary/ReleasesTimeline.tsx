'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  ChevronDown,
  Download,
  ExternalLink,
  FlaskConical,
  Link2,
  Monitor,
  Package,
  RefreshCw,
  Smartphone,
  Tag,
} from 'lucide-react';
import {
  DEV_CDN_DIR,
  REPO,
  buildProxiedCandidates,
  devAssetPlatformInfo,
  fetchDevManifest,
  fetchReleasesJson,
  formatDate,
  formatSize,
  getHostLabel,
  getPlatformInfo,
  installAssets,
  totalDownloads,
  type DevManifest,
  type PlatformKind,
  type Release,
  type ReleaseAsset,
} from './releaseData';
import { MarkdownNotes } from './markdown';

// ──── 小组件 ────

function PlatformIcon({ kind, className }: { kind: PlatformKind; className?: string }) {
  const cls = className ?? 'h-4 w-4';
  if (kind === 'desktop') return <Monitor className={cls} strokeWidth={1.5} aria-hidden />;
  if (kind === 'mobile') return <Smartphone className={cls} strokeWidth={1.5} aria-hidden />;
  return <Package className={cls} strokeWidth={1.5} aria-hidden />;
}

function Badge({ tone, children }: { tone: 'brand' | 'warn'; children: ReactNode }) {
  const cls =
    tone === 'brand'
      ? 'border-blue-600/20 bg-blue-600/[0.08] text-blue-600'
      : 'border-warn/30 bg-warn/[0.08] text-warn';
  return (
    <span className={`inline-flex h-6 shrink-0 items-center rounded-full border px-2.5 text-[12px] font-medium ${cls}`}>
      {children}
    </span>
  );
}

const NOTES_LONG_CHARS = 1200;
const NOTES_LONG_LINES = 18;

/** 发布说明：过长时默认折叠 */
function ReleaseNotes({ body }: { body: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const lineCount = body.split('\n').filter((l) => l.trim()).length;
  const isLong = body.length > NOTES_LONG_CHARS || lineCount > NOTES_LONG_LINES;
  const clamped = isLong && !open;
  const fade = 'linear-gradient(to bottom, #000 65%, transparent)';

  return (
    <div className="rounded-[15px] border border-black/[0.06] bg-off-white/80 px-4 py-4 sm:px-5">
      <div
        id={id}
        className={clamped ? 'max-h-[22rem] overflow-hidden' : undefined}
        style={clamped ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
      >
        <MarkdownNotes body={body} />
      </div>
      {isLong ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={id}
          className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-blue-600 transition-colors hover:text-blue-500"
        >
          {open ? '收起说明' : '展开完整说明'}
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
            strokeWidth={1.5}
            aria-hidden
          />
        </button>
      ) : null}
    </div>
  );
}

/** 某个安装包的下载线路：GitHub 直连 + 代理加速 */
function MirrorLinks({ asset }: { asset: ReleaseAsset }) {
  const candidates = buildProxiedCandidates(asset.browser_download_url);
  const rowCls =
    'flex min-h-11 items-center justify-between gap-3 rounded-[10px] border px-3.5 py-2 text-[14px] transition-colors';
  return (
    <ul className="mt-3 space-y-2">
      <li>
        <a
          href={asset.browser_download_url}
          target="_blank"
          rel="noopener noreferrer"
          className={`${rowCls} border-blue-600/25 bg-blue-600/[0.06] text-ink hover:border-blue-600/50 hover:bg-blue-600/[0.1]`}
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <Download className="h-4 w-4 text-blue-600" strokeWidth={1.5} aria-hidden />
            GitHub 直连
          </span>
          <span className="truncate text-[13px] text-ink-subtle">github.com</span>
        </a>
      </li>
      {candidates.slice(0, -1).map((url, idx) => (
        <li key={url}>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={`${rowCls} border-black/[0.08] bg-white text-ink-muted hover:border-blue-600/35 hover:bg-blue-600/[0.03] hover:text-ink`}
          >
            <span className="inline-flex items-center gap-2">
              <Link2 className="h-4 w-4" strokeWidth={1.5} aria-hidden />
              代理加速 {idx + 1}
            </span>
            <span className="truncate text-[13px] text-ink-subtle">{getHostLabel(url)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** 版本下载区：平台选择 chip + 展开的下载线路 */
function ReleaseDownloads({ release }: { release: Release }) {
  const assets = installAssets(release);
  const [selected, setSelected] = useState<string | null>(null);
  if (assets.length === 0) return null;
  const selectedAsset = assets.find((a) => a.name === selected) ?? null;

  return (
    <section aria-label={`下载 ${release.tag_name}`}>
      <h3 className="text-[15px] font-semibold text-ink">下载此版本</h3>
      <p className="mt-1 text-[14px] text-ink-subtle">选择适合你平台的安装包（通过 GitHub 下载）</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {assets.map((asset) => {
          const info = getPlatformInfo(asset.name);
          const isSelected = selected === asset.name;
          return (
            <button
              key={asset.name}
              type="button"
              onClick={() => setSelected(isSelected ? null : asset.name)}
              aria-pressed={isSelected}
              title={asset.name}
              className={`inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13.5px] transition-colors ${
                isSelected
                  ? 'border-blue-600/40 bg-blue-600/[0.08] text-blue-600'
                  : 'border-black/[0.1] bg-off-white/60 text-ink-muted hover:border-blue-600/35 hover:bg-white hover:text-ink'
              }`}
            >
              <PlatformIcon kind={info.kind} />
              <span className="font-medium">{info.label}</span>
              <span className={`tabular-nums ${isSelected ? 'text-blue-600/75' : 'text-ink-subtle'}`}>
                {formatSize(asset.size)}
              </span>
            </button>
          );
        })}
      </div>
      {selectedAsset ? (
        <div className="mt-4 rounded-[15px] border border-black/[0.08] bg-off-white/70 p-4">
          <p className="break-all font-mono text-[12.5px] leading-6 text-ink-muted">
            {selectedAsset.name} · <span className="tabular-nums">{formatSize(selectedAsset.size)}</span>
            {selectedAsset.download_count > 0 ? (
              <span className="tabular-nums"> · {selectedAsset.download_count} 次下载</span>
            ) : null}
          </p>
          <MirrorLinks asset={selectedAsset} />
        </div>
      ) : null}
    </section>
  );
}

// ──── 测试版本 ────

function DevBuildCard({ manifest }: { manifest: DevManifest }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const entries = Object.entries(manifest.assets);

  return (
    <div className="surface mb-12 overflow-hidden border-warn/30">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center justify-between gap-4 p-5 text-left transition-colors hover:bg-black/[0.02] sm:px-6"
      >
        <span className="block min-w-0">
          <span className="flex flex-wrap items-center gap-2.5">
            <FlaskConical className="h-[18px] w-[18px] shrink-0 text-warn" strokeWidth={1.5} aria-hidden />
            <span className="text-[17px] font-semibold text-ink">测试版本</span>
            <Badge tone="warn">
              <span className="tabular-nums">{manifest.version}</span>
            </Badge>
          </span>
          <span className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-ink-subtle">
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
              <time dateTime={manifest.generatedAt} className="tabular-nums">
                {formatDate(manifest.generatedAt)}
              </time>
            </span>
            <span className="tabular-nums">{entries.length} 个安装包</span>
          </span>
        </span>
        <ChevronDown
          className={`h-5 w-5 shrink-0 text-ink-subtle transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
          strokeWidth={1.5}
          aria-hidden
        />
      </button>

      {open ? (
        <div id={panelId} className="border-t border-black/[0.08] px-5 pb-5 sm:px-6">
          <p className="mt-4 flex gap-2.5 rounded-[12px] border border-warn/30 bg-warn/[0.08] px-3.5 py-2.5 text-[14px] leading-6 text-ink-muted">
            <AlertTriangle className="mt-[3px] h-4 w-4 shrink-0 text-warn" strokeWidth={1.5} aria-hidden />
            此版本为自动构建的开发测试版，可能包含未完成功能或已知问题
          </p>
          <ul className="mt-4 space-y-2">
            {entries.map(([key, filename]) => {
              const info = devAssetPlatformInfo(key);
              if (!info) return null;
              const cdnUrl = `${DEV_CDN_DIR}/${filename}`;
              const ghUrl = `https://github.com/${REPO}/releases/download/dev-latest/${filename}`;
              return (
                <li
                  key={key}
                  className="flex flex-col gap-3 rounded-[12px] border border-black/[0.08] bg-off-white/50 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <PlatformIcon kind={info.kind} className="h-[18px] w-[18px] shrink-0 text-ink-subtle" />
                    <div className="min-w-0">
                      <div className="text-[14.5px] font-medium text-ink">{info.label}</div>
                      <div className="break-all font-mono text-[12px] text-ink-subtle">{filename}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <a href={cdnUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                      <Download className="h-4 w-4" strokeWidth={1.5} aria-hidden />
                      CDN
                    </a>
                    <a href={ghUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                      <ExternalLink className="h-4 w-4" strokeWidth={1.5} aria-hidden />
                      GitHub
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// ──── 时间线条目 ────

function ReleaseItem({
  release,
  isLatest,
  isExpanded,
  onToggle,
}: {
  release: Release;
  isLatest: boolean;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const panelId = useId();
  const assets = installAssets(release);
  const downloads = totalDownloads(release);

  const dotCls = isLatest
    ? 'border-blue-600 bg-blue-600 ring-4 ring-blue-600/15'
    : isExpanded
      ? 'border-blue-600 bg-off-white'
      : 'border-black/25 bg-off-white';

  return (
    <li className="relative pb-6 pl-9 last:pb-0 sm:pl-11">
      <span
        className={`absolute left-[1px] top-[26px] z-10 h-[13px] w-[13px] rounded-full border-2 ${dotCls}`}
        aria-hidden
      />
      <article className={`surface overflow-hidden ${isLatest ? 'border-blue-600/25' : ''}`}>
        <h2>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isExpanded}
          aria-controls={panelId}
          className="flex w-full items-center justify-between gap-4 p-5 text-left transition-colors hover:bg-black/[0.02] sm:px-6"
        >
          <span className="block min-w-0">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <Tag className="h-4 w-4 shrink-0 text-blue-600" strokeWidth={1.5} aria-hidden />
              <span className="text-[18px] font-semibold tabular-nums tracking-[-0.01em] text-ink">{release.tag_name}</span>
              {release.name && release.name !== release.tag_name ? (
                <span className="min-w-0 truncate text-[14.5px] font-normal text-ink-muted">{release.name}</span>
              ) : null}
              {isLatest ? <Badge tone="brand">最新</Badge> : null}
              {release.prerelease ? <Badge tone="warn">预发布</Badge> : null}
            </span>
            <span className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] font-normal text-ink-subtle">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
                <time dateTime={release.published_at} className="tabular-nums">
                  {formatDate(release.published_at)}
                </time>
              </span>
              {downloads > 0 ? (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
                  {downloads.toLocaleString()} 次下载
                </span>
              ) : null}
              {assets.length > 0 ? <span className="tabular-nums">{assets.length} 个安装包</span> : null}
            </span>
          </span>
          <ChevronDown
            className={`h-5 w-5 shrink-0 text-ink-subtle transition-transform duration-300 ${isExpanded ? 'rotate-180' : ''}`}
            strokeWidth={1.5}
            aria-hidden
          />
        </button>
        </h2>

        {isExpanded ? (
          <div id={panelId} className="space-y-6 border-t border-black/[0.08] px-5 pb-6 pt-5 sm:px-6">
            {release.body ? <ReleaseNotes body={release.body} /> : null}
            <ReleaseDownloads release={release} />
            <div>
              <a
                href={release.html_url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary btn-sm"
              >
                <ExternalLink className="h-4 w-4" strokeWidth={1.5} aria-hidden />
                GitHub Release
              </a>
            </div>
          </div>
        ) : null}
      </article>
    </li>
  );
}

// ──── 状态 ────

function TimelineSkeleton() {
  return (
    <div role="status" aria-live="polite" className="relative">
      <span className="sr-only">正在获取版本信息...</span>
      <span className="absolute bottom-2 left-[7px] top-2 w-px bg-black/[0.1]" aria-hidden />
      <ol className="relative">
        {[0, 1, 2].map((i) => (
          <li key={i} className="relative pb-6 pl-9 last:pb-0 sm:pl-11" aria-hidden>
            <span className="absolute left-[1px] top-[26px] h-[13px] w-[13px] rounded-full border-2 border-black/15 bg-off-white" />
            <div className="surface animate-pulse p-5 sm:px-6">
              <div className="flex items-center gap-3">
                <div className="h-5 w-24 rounded-full bg-black/[0.08]" />
                <div className="h-5 w-12 rounded-full bg-black/[0.05]" />
              </div>
              <div className="mt-3 h-3.5 w-56 max-w-full rounded-full bg-black/[0.05]" />
              {i === 0 ? (
                <div className="mt-6 space-y-2.5">
                  <div className="h-3 w-full rounded-full bg-black/[0.05]" />
                  <div className="h-3 w-11/12 rounded-full bg-black/[0.05]" />
                  <div className="h-3 w-2/3 rounded-full bg-black/[0.05]" />
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ──── 主组件 ────

export default function ReleasesTimeline() {
  const [releases, setReleases] = useState<Release[]>([]);
  const [devManifest, setDevManifest] = useState<DevManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const requestRef = useRef(0);

  const loadReleases = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError('');
    try {
      const [data, dev] = await Promise.all([fetchReleasesJson(), fetchDevManifest()]);
      if (requestId !== requestRef.current) return;
      const published = data.filter((r) => !r.draft && r.tag_name !== 'dev-latest');
      setReleases(published);
      setDevManifest(dev);
      setExpanded(published.length > 0 ? new Set([published[0].id]) : new Set());
    } catch (e) {
      if (requestId !== requestRef.current) return;
      setError(e instanceof Error ? e.message : '加载失败');
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReleases();
    return () => {
      // 卸载后丢弃仍在进行中的请求结果
      requestRef.current++;
    };
  }, [loadReleases]);

  const toggle = (id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div>
      <div className="mb-8 flex items-center justify-between gap-4 border-b border-black/[0.08] pb-5">
        <p className="text-[14px] text-ink-subtle" aria-live="polite">
          {loading ? '正在获取版本信息...' : error ? '加载失败' : <span className="tabular-nums">共 {releases.length} 个版本</span>}
        </p>
        <button
          type="button"
          onClick={() => void loadReleases()}
          disabled={loading}
          className="btn btn-secondary btn-sm disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} aria-hidden />
          {loading ? '加载中' : '刷新'}
        </button>
      </div>

      {loading ? <TimelineSkeleton /> : null}

      {!loading && error ? (
        <div role="alert" className="surface px-6 py-10 text-center">
          <AlertCircle className="mx-auto h-7 w-7 text-bad" strokeWidth={1.5} aria-hidden />
          <p className="mt-3 text-[15px] text-ink">{error}</p>
          <p className="mt-1 text-[14px] text-ink-subtle">请检查网络后重试。</p>
          <button type="button" onClick={() => void loadReleases()} className="btn btn-secondary btn-sm mt-5">
            <RefreshCw className="h-4 w-4" strokeWidth={1.5} aria-hidden />
            重试
          </button>
        </div>
      ) : null}

      {!loading && !error && releases.length === 0 && !devManifest ? (
        <div className="surface px-6 py-10 text-center">
          <Tag className="mx-auto h-7 w-7 text-ink-subtle" strokeWidth={1.5} aria-hidden />
          <p className="mt-3 text-[15px] text-ink-muted">暂无发布版本</p>
        </div>
      ) : null}

      {!loading && devManifest ? <DevBuildCard manifest={devManifest} /> : null}

      {!loading && releases.length > 0 ? (
        <div className="relative">
          <span className="absolute bottom-2 left-[7px] top-2 w-px bg-black/[0.1]" aria-hidden />
          <ol className="relative">
            {releases.map((release, index) => (
              <ReleaseItem
                key={release.id}
                release={release}
                isLatest={index === 0}
                isExpanded={expanded.has(release.id)}
                onToggle={() => toggle(release.id)}
              />
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
