'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { MouseEvent, ReactNode } from 'react';
import { scrollToId } from '@/components/SmoothScroll';

/**
 * 站内 / 站外统一链接：
 * - `http(s)://` → 新标签打开（noopener noreferrer）
 * - `/#id` 且当前在首页 → 阻止默认跳转，平滑滚动到 #id
 * - `/` 且当前在首页 → 平滑滚动到顶部（Hero 的 id="top"）
 * - 其它站内路径 → next/link（自动处理 basePath）
 */

type SmartLinkProps = {
  href: string;
  children: ReactNode;
  className?: string;
  /** 点击后的回调（如关闭移动端菜单），在任意分支都会调用 */
  onNavigate?: () => void;
  /** 是否允许 Next.js 自动预取目标路由，默认关闭以避免首屏并发拉取次级页分片 */
  prefetch?: boolean;
  'aria-current'?: 'page' | undefined;
  'aria-label'?: string;
  tabIndex?: number;
};

export function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

export default function SmartLink({
  href,
  children,
  className,
  onNavigate,
  prefetch = false,
  ...aria
}: SmartLinkProps) {
  const pathname = usePathname();
  const isHome = pathname === '/' || pathname === '';

  if (isExternalHref(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className} onClick={onNavigate} {...aria}>
        {children}
      </a>
    );
  }

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    // 保留 Ctrl/⌘/Shift/中键 的「新标签打开」等原生行为
    const modified = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
    const targetId = href.startsWith('/#') ? href.slice(2) : href === '/' ? 'top' : null;

    // 先执行回调（如关闭菜单、解除滚动锁定），再在下一帧滚动，避免与 body 锁定冲突
    onNavigate?.();

    if (isHome && !modified && targetId) {
      e.preventDefault();
      requestAnimationFrame(() => scrollToId(targetId));
    }
  };

  return (
    <Link href={href} prefetch={prefetch} className={className} onClick={handleClick} data-smart-link="true" {...aria}>
      {children}
    </Link>
  );
}
