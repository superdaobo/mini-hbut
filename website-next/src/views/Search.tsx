import { Suspense } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import SearchClient from '@/views/_parts/secondary/SearchClient';

const SKELETON_CHIP_WIDTHS = ['w-24', 'w-24', 'w-16', 'w-24', 'w-20'] as const;

function SearchSkeleton() {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">正在加载搜索…</span>
      <div
        className="h-[52px] w-full animate-pulse rounded-[15px] border border-black/[0.08] bg-white shadow-[0_6px_10px_rgba(0,0,0,0.03)]"
        aria-hidden
      />
      <div className="flex flex-wrap gap-2" aria-hidden>
        {SKELETON_CHIP_WIDTHS.map((widthClass, index) => (
          <div
            key={index}
            className={`h-9 animate-pulse rounded-full border border-black/[0.06] bg-white ${widthClass}`}
          />
        ))}
      </div>
    </div>
  );
}

export default function Search() {
  return (
    <div className="min-h-svh bg-off-white text-ink">
      <Navbar solid />
      <main className="container-page pb-24 pt-[120px]">
        <div className="mx-auto max-w-[860px]">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-[14px] text-ink-muted transition-colors hover:text-blue-600"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden />
            返回首页
          </Link>

          <header className="mb-10 mt-8">
            <p className="eyebrow">站内搜索</p>
            <h1 className="display-lg mt-4 text-ink">搜索文档与页面</h1>
            <p className="lead mt-4">输入关键词，快速定位使用文档、开发者资料与版本下载。</p>
          </header>

          <Suspense fallback={<SearchSkeleton />}>
            <SearchClient />
          </Suspense>
        </div>
      </main>
      <Footer />
    </div>
  );
}
