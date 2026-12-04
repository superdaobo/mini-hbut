'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, BookOpen, Search as SearchIcon, X } from 'lucide-react';
import {
  SEARCH_INDEX,
  SEARCH_SUGGESTIONS,
  normalize,
  tokenize,
  type SearchItem,
} from './searchIndex';

const CJK_RE = /[\u4e00-\u9fff]/;

const QUICK_ENTRY_URLS = ['/docs', '/docs/quick-start', '/docs/academic', '/releases'] as const;

const QUICK_ENTRIES: SearchItem[] = QUICK_ENTRY_URLS.map((url) =>
  SEARCH_INDEX.find((item) => item.url === url),
).filter((item): item is SearchItem => item !== undefined);

type ScoredResult = {
  item: SearchItem;
  score: number;
  highlightTerms: string[];
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getCategoryLabel(url: string): string {
  if (url === '/') return '首页';
  if (url === '/releases') return '版本';
  if (url === '/privacy') return '合规';
  if (url.startsWith('/docs/reference')) return '参考';
  if (url.startsWith('/docs')) return '文档';
  return '页面';
}

function runSearch(query: string): ScoredResult[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];

  const matches: ScoredResult[] = [];

  for (const item of SEARCH_INDEX) {
    const title = normalize(item.title);
    const description = normalize(item.description);
    const url = normalize(item.url);
    const normalizedKeywords = item.keywords.map(normalize);
    const keywordText = normalizedKeywords.join(' ');

    let score = 0;
    let matchedTokens = 0;
    const highlightSet = new Set<string>();

    for (const token of tokens) {
      let tokenScore = 0;

      if (title.includes(token)) tokenScore += 3;
      if (keywordText.includes(token)) tokenScore += 2;
      if (description.includes(token)) tokenScore += 1;
      if (url.includes(token)) tokenScore += 1;

      if (tokenScore > 0) {
        score += tokenScore;
        matchedTokens += 1;
        highlightSet.add(token);
      } else {
        // 中文无空格复合词（如「成绩查询」「课表导出」）回退匹配索引中的中文关键词
        let reverseScore = 0;
        for (const kw of normalizedKeywords) {
          if (kw.length >= 2 && CJK_RE.test(kw) && token.length > kw.length && token.includes(kw)) {
            reverseScore += 1;
            highlightSet.add(kw);
          }
        }
        if (reverseScore > 0) {
          score += reverseScore;
          matchedTokens += 1;
        }
      }
    }

    if (score > 0) {
      // 多词查询全部命中时额外加权，优先展示更精准的页面
      if (tokens.length > 1 && matchedTokens === tokens.length) {
        score += 2;
      }
      matches.push({
        item,
        score,
        highlightTerms: Array.from(highlightSet),
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score);
}

function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return <>{text}</>;

  const uniqueTerms = Array.from(new Set(terms.map((t) => t.trim()).filter(Boolean))).sort(
    (a, b) => b.length - a.length,
  );
  if (uniqueTerms.length === 0) return <>{text}</>;

  const regex = new RegExp(`(${uniqueTerms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(regex);

  return (
    <>
      {parts.map((part, index) => {
        if (!part) return null;
        if (index % 2 === 1) {
          return (
            <mark key={index} className="rounded bg-blue-500/15 px-0.5 font-medium text-ink">
              {part}
            </mark>
          );
        }
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </>
  );
}

export default function SearchClient() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() || '/search';
  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const urlQuery = (searchParams?.get('q') ?? searchParams?.get('query') ?? '').trim();
  const [input, setInput] = useState(urlQuery);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    setInput(urlQuery);
    setActiveIndex(-1);
  }, [urlQuery]);

  const trimmedQuery = input.trim();

  const results = useMemo(() => runSearch(trimmedQuery), [trimmedQuery]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [trimmedQuery]);

  useEffect(() => {
    document.title = trimmedQuery ? `搜索：${trimmedQuery} · Mini-HBUT` : '站内搜索 · Mini-HBUT';
  }, [trimmedQuery]);

  const activeOptionId =
    activeIndex >= 0 && activeIndex < results.length ? `${listboxId}-option-${activeIndex}` : undefined;

  useEffect(() => {
    if (!activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView({ block: 'nearest' });
  }, [activeOptionId]);

  const syncUrl = useCallback(
    (nextQuery: string) => {
      const trimmed = nextQuery.trim();
      const target = trimmed ? `${pathname}?q=${encodeURIComponent(trimmed)}` : pathname;
      router.replace(target, { scroll: false });
    },
    [pathname, router],
  );

  const handleClear = useCallback(() => {
    setInput('');
    setActiveIndex(-1);
    syncUrl('');
    inputRef.current?.focus();
  }, [syncUrl]);

  const handleSuggestionClick = useCallback(
    (keyword: string) => {
      setInput(keyword);
      setActiveIndex(-1);
      syncUrl(keyword);
      inputRef.current?.focus();
    },
    [syncUrl],
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (activeIndex >= 0 && activeIndex < results.length) {
      router.push(results[activeIndex].item.url);
      return;
    }
    syncUrl(input);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;

    if (event.key === 'ArrowDown') {
      if (results.length === 0) return;
      event.preventDefault();
      setActiveIndex((prev) => (prev < results.length - 1 ? prev + 1 : 0));
      return;
    }

    if (event.key === 'ArrowUp') {
      if (results.length === 0) return;
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
      return;
    }

    if (event.key === 'Enter') {
      if (activeIndex >= 0 && activeIndex < results.length) {
        event.preventDefault();
        router.push(results[activeIndex].item.url);
      }
      return;
    }

    if (event.key === 'Escape') {
      if (activeIndex >= 0) {
        event.preventDefault();
        setActiveIndex(-1);
      } else if (input.length > 0 || urlQuery.length > 0) {
        event.preventDefault();
        handleClear();
      }
    }
  };

  return (
    <div>
      <form onSubmit={handleSubmit} role="search" aria-label="站内搜索" className="relative">
        <SearchIcon
          className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-subtle"
          strokeWidth={1.5}
          aria-hidden
        />
        <input
          ref={inputRef}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setActiveIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          placeholder="搜索文档、功能或页面，例如：成绩、课表、Tauri、云同步"
          role="combobox"
          aria-label="搜索文档与页面"
          aria-autocomplete="list"
          aria-expanded={results.length > 0}
          aria-controls={results.length > 0 ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          className="w-full rounded-[15px] border border-black/[0.08] bg-white py-3.5 pl-12 pr-12 text-[15.5px] text-ink placeholder:text-ink-subtle shadow-[0_6px_10px_rgba(0,0,0,0.04),0_2px_4px_rgba(0,0,0,0.03)] transition-all focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
        />
        {input.length > 0 ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="清除搜索词"
            className="absolute right-3 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-black/[0.05] hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} aria-hidden />
          </button>
        ) : null}
      </form>

      {!trimmedQuery ? (
        <div className="mt-8 space-y-10">
          <section aria-label="推荐关键词">
            <h2 className="text-[13px] font-medium text-ink-subtle">常用搜索</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {SEARCH_SUGGESTIONS.map((keyword) => (
                <button
                  key={keyword}
                  type="button"
                  onClick={() => handleSuggestionClick(keyword)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3.5 text-[13.5px] text-ink-muted shadow-[0_2px_4px_rgba(0,0,0,0.02)] transition-colors hover:border-blue-600/40 hover:bg-blue-600/[0.06] hover:text-blue-600"
                >
                  <SearchIcon className="h-4 w-4 text-ink-subtle" strokeWidth={1.5} aria-hidden />
                  {keyword}
                </button>
              ))}
            </div>
          </section>

          <section aria-label="常用入口" className="border-t border-black/[0.08] pt-8">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-[13px] font-medium text-ink-subtle">常用入口</h2>
              <span className="text-[12.5px] tabular-nums text-ink-subtle">共索引 {SEARCH_INDEX.length} 个页面</span>
            </div>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {QUICK_ENTRIES.map((entry) => (
                <li key={entry.url}>
                  <Link
                    href={entry.url}
                    className="group block h-full rounded-[15px] border border-black/[0.06] bg-white p-5 shadow-[0_6px_10px_rgba(0,0,0,0.03),0_2px_4px_rgba(0,0,0,0.03)] transition-all duration-300 hover:border-blue-600/30 hover:shadow-[0_10px_24px_rgba(0,22,236,0.08)]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-[15.5px] font-semibold text-ink transition-colors group-hover:text-blue-600">
                        {entry.title}
                      </span>
                      <ArrowRight
                        className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-blue-600"
                        strokeWidth={1.5}
                        aria-hidden
                      />
                    </div>
                    <p className="mt-1.5 text-[14px] leading-relaxed text-ink-muted">{entry.description}</p>
                    <p className="mt-3 break-all font-mono text-[12px] text-blue-600">{entry.url}</p>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : (
        <div className="mt-8">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.08] pb-4">
            <p className="text-[14px] text-ink-muted" aria-live="polite">
              为「<span className="font-medium text-ink">{trimmedQuery}</span>」找到{' '}
              <span className="font-medium tabular-nums text-blue-600">{results.length}</span> 条结果
            </p>
            {results.length > 0 ? (
              <div className="hidden items-center gap-3 text-[12.5px] text-ink-subtle sm:flex" aria-hidden>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded border border-black/[0.12] bg-white px-1.5 py-0.5 font-mono text-[11px] text-ink-muted shadow-[0_1px_0_rgba(0,0,0,0.06)]">
                    ↑
                  </kbd>
                  <kbd className="rounded border border-black/[0.12] bg-white px-1.5 py-0.5 font-mono text-[11px] text-ink-muted shadow-[0_1px_0_rgba(0,0,0,0.06)]">
                    ↓
                  </kbd>
                  选择
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded border border-black/[0.12] bg-white px-1.5 py-0.5 font-mono text-[11px] text-ink-muted shadow-[0_1px_0_rgba(0,0,0,0.06)]">
                    Enter
                  </kbd>
                  打开
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded border border-black/[0.12] bg-white px-1.5 py-0.5 font-mono text-[11px] text-ink-muted shadow-[0_1px_0_rgba(0,0,0,0.06)]">
                    Esc
                  </kbd>
                  清除
                </span>
              </div>
            ) : null}
          </div>

          {results.length === 0 ? (
            <div className="rounded-[15px] border border-black/[0.06] bg-white px-6 py-12 text-center shadow-[0_6px_10px_rgba(0,0,0,0.03),0_2px_4px_rgba(0,0,0,0.03)]">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-black/[0.08] bg-off-white">
                <SearchIcon className="h-5 w-5 text-ink-subtle" strokeWidth={1.5} aria-hidden />
              </div>
              <p className="mt-4 text-[16px] font-medium text-ink">未找到与「{trimmedQuery}」相关的结果</p>
              <p className="mt-2 text-[14px] text-ink-muted">
                可以尝试缩短关键词、使用空格分隔多个词，或直接查看文档总览。
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Link href="/docs" className="btn btn-primary btn-sm">
                  <BookOpen className="h-4 w-4" strokeWidth={1.5} aria-hidden />
                  查看文档总览
                </Link>
                <button type="button" onClick={handleClear} className="btn btn-secondary btn-sm">
                  清空搜索词
                </button>
              </div>
            </div>
          ) : (
            <ul id={listboxId} role="listbox" aria-label="搜索结果" className="space-y-3">
              {results.map(({ item, highlightTerms }, index) => {
                const optionId = `${listboxId}-option-${index}`;
                const isActive = index === activeIndex;
                return (
                  <li key={item.url} id={optionId} role="option" aria-selected={isActive}>
                    <Link
                      href={item.url}
                      className={`group block rounded-[15px] border bg-white p-5 transition-all duration-200 ${
                        isActive
                          ? 'border-blue-600 shadow-[0_10px_24px_rgba(0,22,236,0.08)] ring-2 ring-blue-600/15'
                          : 'border-black/[0.06] shadow-[0_6px_10px_rgba(0,0,0,0.03),0_2px_4px_rgba(0,0,0,0.03)] hover:border-blue-600/30 hover:shadow-[0_10px_24px_rgba(0,22,236,0.08)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-[16.5px] font-semibold leading-snug transition-colors ${
                                isActive ? 'text-blue-600' : 'text-ink group-hover:text-blue-600'
                              }`}
                            >
                              <HighlightText text={item.title} terms={highlightTerms} />
                            </span>
                            <span className="inline-flex h-5 items-center rounded-full border border-black/[0.08] bg-off-white px-2 text-[11.5px] font-medium text-ink-subtle">
                              {getCategoryLabel(item.url)}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[14.5px] leading-relaxed text-ink-muted">
                            <HighlightText text={item.description} terms={highlightTerms} />
                          </p>
                          <p className="mt-3 break-all font-mono text-[12.5px] text-blue-600">
                            <HighlightText text={item.url} terms={highlightTerms} />
                          </p>
                        </div>
                        <ArrowRight
                          className={`mt-1 h-4 w-4 shrink-0 transition-all duration-200 ${
                            isActive
                              ? 'translate-x-0.5 text-blue-600'
                              : 'text-ink-subtle group-hover:translate-x-0.5 group-hover:text-blue-600'
                          }`}
                          strokeWidth={1.5}
                          aria-hidden
                        />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
