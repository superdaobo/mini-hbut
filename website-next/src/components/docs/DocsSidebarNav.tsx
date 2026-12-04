'use client';

import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import { DOCS_REPO_URL, docsNavSections, type DocsNavSection } from '@/content/docsNav';

type DocsSidebarNavProps = {
  /** 已规范化的当前路径 */
  pathname: string;
  /** 点击链接后的回调（移动端抽屉用来关闭自己） */
  onNavigate?: () => void;
};

/** 侧栏导航：快速筛选 + 分组链接 + 外部资源。桌面侧栏与移动抽屉共用。 */
export default function DocsSidebarNav({ pathname, onNavigate }: DocsSidebarNavProps) {
  const [query, setQuery] = useState('');
  const inputId = useId();
  const keyword = query.trim().toLowerCase();

  const sections = useMemo<DocsNavSection[]>(() => {
    if (!keyword) return docsNavSections;
    return docsNavSections
      .map((section) => {
        const sectionHit = section.title.toLowerCase().includes(keyword);
        return {
          ...section,
          links: sectionHit
            ? section.links
            : section.links.filter(
                (link) =>
                  link.label.toLowerCase().includes(keyword) || link.path.toLowerCase().includes(keyword),
              ),
        };
      })
      .filter((section) => section.links.length > 0);
  }, [keyword]);

  return (
    <div className="flex flex-col gap-7">
      <div className="relative">
        <label htmlFor={inputId} className="sr-only">
          筛选文档
        </label>
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle"
          strokeWidth={1.5}
          aria-hidden
        />
        <input
          id={inputId}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.stopPropagation();
              setQuery('');
            }
          }}
          placeholder="筛选文档"
          autoComplete="off"
          spellCheck={false}
          className="h-9 w-full rounded-[10px] border border-black/[0.08] bg-white pl-9 pr-9 text-[14px] text-ink placeholder:text-ink-subtle shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-black/[0.16] focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 [&::-webkit-search-cancel-button]:appearance-none"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="清除筛选"
            className="absolute right-1.5 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-black/[0.05] hover:text-ink"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
      </div>

      <nav aria-label="文档导航" className="flex flex-col gap-7">
        {sections.length === 0 ? (
          <p className="px-3 text-[14px] text-ink-subtle" role="status">
            没有匹配「{query.trim()}」的文档
          </p>
        ) : (
          sections.map((section) => (
            <div key={section.title}>
              <p className="mb-1.5 px-3 text-[12.5px] font-medium leading-5 text-ink-subtle">{section.title}</p>
              <ul className="flex flex-col gap-px">
                {section.links.map((link) => {
                  const active = link.path === pathname;
                  return (
                    <li key={link.path}>
                      <Link
                        href={link.path}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        className={`relative flex min-h-9 items-center rounded-[10px] py-1.5 pl-3 pr-2 text-[14.5px] leading-6 transition-colors duration-200 ${
                          active
                            ? 'bg-white font-medium text-blue-600 shadow-[0_2px_6px_rgba(0,0,0,0.04)]'
                            : 'text-ink-muted hover:bg-black/[0.03] hover:text-ink'
                        }`}
                      >
                        {active ? (
                          <span
                            className="absolute bottom-1.5 left-0 top-1.5 w-[2px] rounded-full bg-blue-600"
                            aria-hidden
                          />
                        ) : null}
                        <span className="min-w-0 truncate">{link.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </nav>

      <div className="border-t border-black/[0.08] pt-6">
        <p className="mb-1.5 px-3 text-[12.5px] font-medium leading-5 text-ink-subtle">相关链接</p>
        <ul className="flex flex-col gap-px">
          <li>
            <a
              href={DOCS_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex min-h-9 items-center justify-between gap-2 rounded-[10px] px-3 py-1.5 text-[14px] text-ink-muted transition-colors hover:bg-black/[0.03] hover:text-ink"
            >
              GitHub 仓库
              <ArrowUpRight
                className="h-3.5 w-3.5 shrink-0 text-ink-subtle transition-colors group-hover:text-blue-600"
                strokeWidth={1.5}
                aria-hidden
              />
            </a>
          </li>
          <li>
            <a
              href="https://hbut.edu.cn"
              target="_blank"
              rel="noopener noreferrer"
              className="group flex min-h-9 items-center justify-between gap-2 rounded-[10px] px-3 py-1.5 text-[14px] text-ink-muted transition-colors hover:bg-black/[0.03] hover:text-ink"
            >
              湖北工业大学官网
              <ArrowUpRight
                className="h-3.5 w-3.5 shrink-0 text-ink-subtle transition-colors group-hover:text-blue-600"
                strokeWidth={1.5}
                aria-hidden
              />
            </a>
          </li>
        </ul>
      </div>
    </div>
  );
}
