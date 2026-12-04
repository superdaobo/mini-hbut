import { Suspense } from 'react';
import type { Metadata } from 'next';
import Search from '@/views/Search';

export const metadata: Metadata = {
  title: '站内搜索',
  description: '搜索 Mini-HBUT 使用文档、开发者指南、API 参考与历史版本下载。',
};

function SearchFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-svh items-center justify-center bg-[#f0f1fa] text-[14px] text-[#4b5162]"
    >
      正在加载搜索…
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<SearchFallback />}>
      <Search />
    </Suspense>
  );
}
