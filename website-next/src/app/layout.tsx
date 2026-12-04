import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { withBase } from '@/lib/basePath';
import { isLiveHmrMode } from '@/lib/liveApp';
import './globals.css';

const SITE_URL = 'https://hbut.6661111.xyz';
const SITE_NAME = 'Mini-HBUT';
const DESCRIPTION =
  '湖北工业大学开源跨平台校园客户端。课表、成绩、考试、电费、空教室与校园通知一处搞定，支持 Windows / macOS / Linux / Android / iOS。请求直连教务系统，数据本地存储。';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Mini-HBUT — 湖北工业大学校园客户端',
    template: '%s · Mini-HBUT',
  },
  description: DESCRIPTION,
  keywords: ['Mini-HBUT', '湖北工业大学', 'HBUT', '课表', '成绩查询', 'Tauri', '开源'],
  authors: [{ name: 'superdaobo', url: 'https://github.com/superdaobo' }],
  icons: {
    icon: [
      { url: withBase('/icon.svg'), type: 'image/svg+xml' },
      { url: withBase('/icon.png'), type: 'image/png' },
    ],
    apple: withBase('/icon.png'),
  },
  openGraph: {
    type: 'website',
    locale: 'zh_CN',
    url: SITE_URL,
    siteName: SITE_NAME,
    title: 'Mini-HBUT — 湖北工业大学校园客户端',
    description: DESCRIPTION,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#a0a5b1' },
    { media: '(prefers-color-scheme: dark)', color: '#14181f' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const shouldPrefetchDemoDoc = !isLiveHmrMode();

  return (
    <html lang="zh-CN" className="antialiased">
      {shouldPrefetchDemoDoc ? (
        <head>
          {/* 同源静态模式轻量空闲预热 /app-demo 文档，不抢占首屏主资源并兼容 GITHUB_PAGES basePath */}
          <link rel="prefetch" href={withBase('/app-demo/index.html')} as="document" />
        </head>
      ) : null}
      <body className="min-h-svh bg-off-white text-ink">{children}</body>
    </html>
  );
}
