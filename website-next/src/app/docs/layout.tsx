import type { ReactNode } from 'react';
import './docs.css';
import DocsLayout from '@/components/docs/DocsLayout';

export default function DocsRootLayout({ children }: { children: ReactNode }) {
  return <DocsLayout>{children}</DocsLayout>;
}
