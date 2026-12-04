/**
 * 文档内容页公共组件（Lusion #f0f1fa 画廊浅底 + #ffffff 卡片 + #0016ec 电光蓝）。
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AlertTriangle, ArrowUpRight, Info, Lightbulb } from 'lucide-react';

/** 页面头部：分组眉题 + 标题 + 导语 */
export function DocHeader({ section, title, lead }: { section: string; title: string; lead?: ReactNode }) {
  return (
    <header className="not-prose mb-10 border-b border-black/[0.08] pb-8">
      <p className="eyebrow">{section}</p>
      <h1 className="mt-4 font-[family-name:var(--font-display)] text-[clamp(2rem,4vw,2.75rem)] font-medium leading-[1.12] tracking-[-0.03em] text-ink">
        {title}
      </h1>
      {lead ? <p className="lead mt-4 max-w-[62ch]">{lead}</p> : null}
    </header>
  );
}

/** 带锚点的二级章节（id 供右侧本页目录收集） */
export function DocSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

/** 提示框 */
export function Callout({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'tip' | 'warn';
  title?: string;
  children: ReactNode;
}) {
  const Icon = tone === 'warn' ? AlertTriangle : tone === 'tip' ? Lightbulb : Info;
  const toneClass =
    tone === 'warn'
      ? 'border-warn/30 bg-warn/[0.08] text-warn'
      : tone === 'tip'
        ? 'border-ok/30 bg-ok/[0.07] text-ok'
        : 'border-blue-600/20 bg-blue-600/[0.05] text-blue-600';
  return (
    <div className={`not-prose my-6 flex gap-3 rounded-[15px] border px-4 py-3.5 ${toneClass}`}>
      <Icon className="mt-[3px] h-[18px] w-[18px] shrink-0" strokeWidth={1.6} aria-hidden />
      <div className="min-w-0 text-[15px] leading-7 text-ink-muted">
        {title ? <p className="mb-1 font-semibold text-ink">{title}</p> : null}
        {children}
      </div>
    </div>
  );
}

/** 卡片网格 */
export function DocCardGrid({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 }) {
  return (
    <div className={`not-prose my-6 grid gap-3.5 ${cols === 3 ? 'sm:grid-cols-2 lg:grid-cols-3' : 'sm:grid-cols-2'}`}>
      {children}
    </div>
  );
}

/** 单张卡片（Lusion 15px 圆角纯白卡片，悬停切入电光蓝边框与箭头） */
export function DocCard({ title, href, children }: { title: string; href?: string; children?: ReactNode }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[15.5px] font-semibold leading-6 text-ink transition-colors group-hover:text-blue-600">
          {title}
        </h3>
        {href ? (
          <ArrowUpRight
            className="mt-[3px] h-4 w-4 shrink-0 text-ink-subtle transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-blue-600"
            strokeWidth={1.6}
            aria-hidden
          />
        ) : null}
      </div>
      {children ? <div className="mt-1.5 text-[14.5px] leading-6 text-ink-muted">{children}</div> : null}
    </>
  );
  const cls =
    'group block rounded-[15px] border border-black/[0.06] bg-white p-5 shadow-[0_6px_10px_rgba(0,0,0,0.03),0_2px_4px_rgba(0,0,0,0.03)] transition-all duration-300 hover:border-blue-600/30 hover:shadow-[0_10px_24px_rgba(0,22,236,0.08)]';
  if (!href) return <div className={cls}>{body}</div>;
  if (/^https?:\/\//.test(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={cls}>
        {body}
      </a>
    );
  }
  return (
    <Link href={href} className={cls}>
      {body}
    </Link>
  );
}

/** 有序步骤 */
export function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="not-prose my-6 space-y-0">
      {items.map((item, i) => (
        <li key={i} className="relative flex gap-4 pb-6 last:pb-0">
          <span className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-black/15 bg-white font-mono text-[12.5px] font-semibold tabular-nums text-ink">
            {i + 1}
          </span>
          {i < items.length - 1 ? (
            <span className="absolute left-[13.5px] top-7 bottom-0 w-px bg-black/[0.1]" aria-hidden />
          ) : null}
          <div className="min-w-0 pt-0.5 text-[15.5px] leading-7 text-ink-muted">{item}</div>
        </li>
      ))}
    </ol>
  );
}

/** 键值说明列表 */
export function DefinitionList({ items }: { items: Array<{ term: ReactNode; desc: ReactNode }> }) {
  return (
    <dl className="not-prose my-6 divide-y divide-black/[0.08] border-y border-black/[0.08]">
      {items.map((it, i) => (
        <div key={i} className="grid gap-1 py-4 sm:grid-cols-[180px_1fr] sm:gap-6">
          <dt className="text-[15px] font-semibold text-ink">{it.term}</dt>
          <dd className="text-[15px] leading-7 text-ink-muted">{it.desc}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 代码块（#14151a 炭黑质感代码框，与画廊浅底形成高级反差） */
export function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  return (
    <div className="not-prose my-6 overflow-hidden rounded-[15px] border border-black/[0.08] bg-stage">
      {lang ? (
        <div className="border-b border-white/[0.08] px-4 py-2 font-mono text-[12px] uppercase tracking-wider text-fg-subtle">
          {lang}
        </div>
      ) : null}
      <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[13.5px] leading-7 text-[#eef1f8]">
        <code>{code}</code>
      </pre>
    </div>
  );
}
