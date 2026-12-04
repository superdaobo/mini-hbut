import type { Metadata } from 'next';
import Overview from '@/views/docs/Overview';

export const metadata: Metadata = { title: '文档中心' };

export default function DocsOverviewPage() {
  return <Overview />;
}
