import type { Platform } from '@/lib/releases';

/**
 * 单色平台字形（currentColor，默认 20px）。简化轮廓，不使用品牌色与 emoji。
 */
type Props = {
  platform: Platform;
  size?: number;
  className?: string;
};

export default function PlatformIcon({ platform, size = 20, className }: Props) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    'aria-hidden': true,
    focusable: false,
    className,
  } as const;

  switch (platform) {
    case 'windows':
      return (
        <svg {...common} fill="currentColor">
          <path d="M3 5.6 10.4 4.6v6.8H3zM11.6 4.4 21 3v8.4h-9.4zM3 12.6h7.4v6.8L3 18.4zM11.6 12.6H21V21l-9.4-1.4z" />
        </svg>
      );
    case 'macos':
    case 'ios':
      return (
        <svg {...common} fill="currentColor">
          <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
        </svg>
      );
    case 'android':
      return (
        <svg {...common} fill="none">
          <path
            fill="currentColor"
            fillRule="evenodd"
            d="M4 17a8 8 0 0 1 16 0zM9.8 14a1 1 0 1 1-2 0 1 1 0 0 1 2 0zM16.2 14a1 1 0 1 1-2 0 1 1 0 0 1 2 0z"
          />
          <path
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            d="M7.9 11.2 6.2 8.4M16.1 11.2l1.7-2.8"
          />
        </svg>
      );
    case 'linux':
      return (
        <svg {...common} fill="currentColor">
          <path
            fillRule="evenodd"
            d="M12 2.5c-2.2 0-3.6 1.8-3.6 4.2 0 1.2-.3 2-1 3.1C6.2 11.6 5 13.6 5 16c0 1 .3 1.9.8 2.6l-1.3 1.9c-.3.5 0 1 .6 1h4.1c.6 0 1-.3 1.2-.7h3.2c.2.4.6.7 1.2.7h4.1c.6 0 .9-.5.6-1l-1.3-1.9c.5-.7.8-1.6.8-2.6 0-2.4-1.2-4.4-2.4-6.2-.7-1.1-1-1.9-1-3.1 0-2.4-1.4-4.2-3.6-4.2zM12 10.5c-1.9 0-3.3 2.3-3.3 5s1.4 4 3.3 4 3.3-1.3 3.3-4-1.4-5-3.3-5zM10.9 6.4a.7.8 0 1 1-1.4 0 .7.8 0 0 1 1.4 0zM14.5 6.4a.7.8 0 1 1-1.4 0 .7.8 0 0 1 1.4 0z"
          />
        </svg>
      );
    default:
      return null;
  }
}
