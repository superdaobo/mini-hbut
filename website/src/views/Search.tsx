'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { Search as SearchIcon, ArrowLeft } from 'lucide-react';
import Navbar from '@/components/Navbar';
import { searchSite } from '@/data/site-search.mjs';

export default function Search() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '/search';
  const query = (searchParams?.get('q') || searchParams?.get('query') || '').trim();
  const [input, setInput] = useState(query);

  useEffect(() => {
    setInput(query);
  }, [query]);

  useEffect(() => {
    document.title = query ? `搜索：${query} - Mini-HBUT` : '站内搜索 - Mini-HBUT';
  }, [query]);

  const results = useMemo(() => searchSite(query), [query]);

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const next = input.trim();
    if (!next) {
      router.push(pathname);
      return;
    }
    router.push(`${pathname}?q=${encodeURIComponent(next)}`);
  };

  return (
    <div className="min-h-screen bg-black text-white">
      <Navbar />

      <div className="pt-28 pb-20 max-w-4xl mx-auto px-4 sm:px-6">
        <div className="flex items-center gap-3 mb-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-cyan hover:text-cyan-300 transition-colors text-sm font-mono"
          >
            <ArrowLeft className="w-4 h-4" />
            返回首页
          </Link>
        </div>

        <div className="glass rounded-2xl border border-cyan/20 p-6 sm:p-8">
          <h1 className="text-3xl sm:text-4xl font-bold mb-3 bg-gradient-to-r from-cyan to-purple bg-clip-text text-transparent">
            站内搜索
          </h1>
          <p className="text-gray-400 text-sm mb-6">
            输入关键词快速定位文档、版本下载与功能说明。
          </p>

          <form onSubmit={onSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <SearchIcon className="w-4 h-4 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="例如：成绩、课表、下载、OCR"
                className="w-full bg-black/60 border border-gray-700 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-cyan/50"
              />
            </div>
            <button
              type="submit"
              className="cyber-btn px-5 py-2.5 text-xs font-mono"
            >
              开始搜索
            </button>
          </form>
        </div>

        <div className="mt-8 space-y-4">
          {query && (
            <div className="text-sm text-gray-400">
              为「<span className="text-cyan">{query}</span>」找到 {results.length} 条结果
            </div>
          )}

          {!query && (
            <div className="text-sm text-gray-500">
              你可以尝试：成绩查询、课表导出、安装、远程配置、云同步
            </div>
          )}

          {query && results.length === 0 && (
            <div className="glass rounded-xl border border-gray-800 p-6 text-gray-400 text-sm">
              暂无匹配结果，建议换个关键词或查看文档总览。
            </div>
          )}

          {results.map((item) => (
            <Link
              key={item.url}
              href={item.url}
              className="block glass rounded-xl border border-gray-800 hover:border-cyan/40 p-5 transition-colors"
            >
              <div className="text-white font-semibold mb-1">
                {item.title}
              </div>
              <div className="text-sm text-gray-400 mb-2">
                {item.description}
              </div>
              <div className="text-xs text-cyan">{item.url}</div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
