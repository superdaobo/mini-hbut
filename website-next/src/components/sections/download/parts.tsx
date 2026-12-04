'use client';

import type { MouseEvent, ReactNode } from 'react';
import clsx from 'clsx';
import { APP_STORE_LINKS, resolveAppStoreOpenUrl } from '@/content/home';

/** 加载占位条 */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={clsx('block animate-pulse rounded-full bg-white/[0.09]', className)} />;
}

/**
 * App Store 按钮：保留真实 href（无 JS / 新标签页可用），
 * 点击时按设备选择 itms-apps 深链或网页商店页（旧版行为）。
 */
export function AppStoreLink({ className, children }: { className?: string; children: ReactNode }) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.location.href = resolveAppStoreOpenUrl();
  };
  return (
    <a href={APP_STORE_LINKS.https} onClick={onClick} rel="noopener noreferrer" className={className}>
      {children}
    </a>
  );
}

/** 外部下载链接（新标签打开，与旧版一致，失败时不会离开本页） */
export function ExternalLink({
  href,
  className,
  children,
  title,
}: {
  href: string;
  className?: string;
  children: ReactNode;
  title?: string;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className} title={title}>
      {children}
    </a>
  );
}

/** 不可用状态按钮：禁用、无对勾 */
export function UnavailableButton({ label, small = false }: { label: string; small?: boolean }) {
  return (
    <button
      type="button"
      disabled
      aria-disabled="true"
      className={clsx('btn btn-secondary cursor-not-allowed opacity-45', small && 'btn-sm')}
    >
      {label}
    </button>
  );
}

/** 文字链接样式（静态类名，适配纯黑与 #14151a 深色章节） */
export const TEXT_LINK_CLASS =
  'text-sm text-fg-muted underline-offset-4 transition-colors duration-200 hover:text-white hover:underline';
