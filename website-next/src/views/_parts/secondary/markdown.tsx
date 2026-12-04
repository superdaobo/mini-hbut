/**
 * 发布说明的安全 Markdown 渲染器（不使用 dangerouslySetInnerHTML）。
 * 支持：# 标题、- / * / + 无序列表、1. 有序列表、> 引用、``` 代码块、--- 分隔线、
 *       **粗体**、`代码`、[链接](url)、裸露的 http(s) 链接。
 * 链接只放行 http(s) 与相对地址；javascript: / data: / vbscript: 等其它协议一律降级为纯文本。
 */
import type { ReactNode } from 'react';
import { withBase } from '@/lib/basePath';

/** 返回可安全使用的 href；不安全时返回 null */
export function sanitizeHref(raw: string): string | null {
  const href = raw.trim();
  if (!href) return null;
  // 浏览器解析 URL 时会忽略控制字符与空白（如 "java\tscript:"），检测协议前先去掉
  const compact = href.replace(/[\u0000-\u0020\u007f]+/g, '');
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  if (scheme) {
    const s = scheme[1].toLowerCase();
    return s === 'http' || s === 'https' ? href : null;
  }
  // 拒绝反斜杠伪协议相对路径（/\evil.com）
  if (compact.startsWith('/\\')) return null;
  // 协议相对地址（//host/path）沿用当前页面协议（http/https）
  if (compact.startsWith('//')) return href;
  // 同源绝对路径需要拼接 basePath
  if (href.startsWith('/')) return withBase(href);
  // 其它相对地址（./x、../x、?q、#hash）
  return href;
}

function isExternal(href: string): boolean {
  return /^https?:\/\//i.test(href) || href.startsWith('//');
}

const linkClass =
  'text-blue-600 underline decoration-blue-600/35 underline-offset-[3px] transition-colors hover:decoration-blue-600';

function SafeLink({ href, children }: { href: string; children: ReactNode }) {
  const safe = sanitizeHref(href);
  if (!safe) return <>{children}</>;
  if (isExternal(safe)) {
    return (
      <a href={safe} target="_blank" rel="noopener noreferrer" className={linkClass}>
        {children}
      </a>
    );
  }
  return (
    <a href={safe} className={linkClass}>
      {children}
    </a>
  );
}

const TRAILING_PUNCT = /[.,;:!?'"，。；：！？、）》」』]+$/;

export function renderInline(text: string, keyPrefix = 'i'): ReactNode {
  // 每次调用新建正则，避免递归时共享 lastIndex
  const regex =
    /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(https?:\/\/[^\s<>()[\]{}"'`]+)/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const key = `${keyPrefix}-${match.index}`;
    let consumed = match[0].length;

    if (match[1] !== undefined) {
      parts.push(
        <strong key={key} className="font-semibold text-ink">
          {renderInline(match[1], key)}
        </strong>,
      );
    } else if (match[2] !== undefined) {
      parts.push(
        <code
          key={key}
          className="rounded-[6px] border border-blue-600/10 bg-blue-600/[0.06] px-[0.4em] py-[0.12em] font-mono text-[0.86em] text-ink"
        >
          {match[2]}
        </code>,
      );
    } else if (match[3] !== undefined && match[4] !== undefined) {
      parts.push(
        <SafeLink key={key} href={match[4]}>
          {match[3]}
        </SafeLink>,
      );
    } else if (match[5] !== undefined) {
      const url = match[5].replace(TRAILING_PUNCT, '');
      consumed = url.length;
      parts.push(
        <SafeLink key={key} href={url}>
          <span className="break-all">{url}</span>
        </SafeLink>,
      );
      regex.lastIndex = match.index + consumed;
    }
    lastIndex = match.index + consumed;
  }

  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : <>{parts}</>;
}

export function MarkdownNotes({ body }: { body: string }) {
  if (!body) return null;

  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const elements: ReactNode[] = [];
  let listItems: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let quoteLines: string[] = [];

  const flushList = () => {
    if (!listItems.length || !listType) return;
    const k = `list-${elements.length}`;
    const items = listItems.map((item, i) => (
      <li key={i} className="pl-1 marker:text-ink-subtle">
        {renderInline(item, `${k}-${i}`)}
      </li>
    ));
    elements.push(
      listType === 'ol' ? (
        <ol key={k} className="list-decimal space-y-1 pl-5">
          {items}
        </ol>
      ) : (
        <ul key={k} className="list-disc space-y-1 pl-5">
          {items}
        </ul>
      ),
    );
    listItems = [];
    listType = null;
  };

  const flushQuote = () => {
    if (!quoteLines.length) return;
    const k = `quote-${elements.length}`;
    elements.push(
      <blockquote key={k} className="border-l-2 border-blue-600 pl-4 text-ink-muted">
        {quoteLines.map((q, i) => (
          <p key={i}>{renderInline(q, `${k}-${i}`)}</p>
        ))}
      </blockquote>,
    );
    quoteLines = [];
  };

  const flushAll = () => {
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 代码块
    if (/^\s*```/.test(line)) {
      flushAll();
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      elements.push(
        <pre
          key={`pre-${i}`}
          className="overflow-x-auto rounded-[12px] border border-black/[0.08] bg-stage px-4 py-3 font-mono text-[13px] leading-6 text-[#eef1f8]"
        >
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // 标题
    const headerMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (headerMatch) {
      flushAll();
      const level = headerMatch[1].length;
      const content = renderInline(headerMatch[2], `h-${i}`);
      if (level === 1) {
        elements.push(
          <h3 key={i} className="pt-2 text-[17px] font-semibold leading-7 text-ink">
            {content}
          </h3>,
        );
      } else if (level === 2) {
        elements.push(
          <h4 key={i} className="pt-2 text-[15.5px] font-semibold leading-7 text-ink">
            {content}
          </h4>,
        );
      } else {
        elements.push(
          <h5 key={i} className="pt-1 text-[14.5px] font-semibold leading-6 text-ink">
            {content}
          </h5>,
        );
      }
      continue;
    }

    // 分隔线
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushAll();
      elements.push(<hr key={i} className="border-0 border-t border-black/[0.08]" />);
      continue;
    }

    // 引用
    const quoteMatch = /^\s*>\s?(.*)$/.exec(line);
    if (quoteMatch) {
      flushList();
      if (quoteMatch[1].trim()) quoteLines.push(quoteMatch[1]);
      continue;
    }

    // 无序列表
    const ulMatch = /^\s*[-*+]\s+(.+)/.exec(line);
    if (ulMatch) {
      flushQuote();
      if (listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(ulMatch[1]);
      continue;
    }

    // 有序列表
    const olMatch = /^\s*\d+[.)]\s+(.+)/.exec(line);
    if (olMatch) {
      flushQuote();
      if (listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(olMatch[1]);
      continue;
    }

    // 空行
    if (!line.trim()) {
      flushAll();
      continue;
    }

    // 普通段落
    flushAll();
    elements.push(<p key={i}>{renderInline(line, `p-${i}`)}</p>);
  }

  flushAll();
  return <div className="space-y-2.5 text-[14.5px] leading-7 text-ink-muted [overflow-wrap:anywhere]">{elements}</div>;
}
