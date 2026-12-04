import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ReleasesTimeline from '@/views/_parts/secondary/ReleasesTimeline';

export default function Releases() {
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
            <p className="eyebrow">版本记录</p>
            <h1 className="display-lg mt-4 text-ink">版本历史</h1>
            <p className="lead mt-4">所有发布版本 · 来自 GitHub Releases</p>
          </header>

          <ReleasesTimeline />
        </div>
      </main>
      <Footer />
    </div>
  );
}
