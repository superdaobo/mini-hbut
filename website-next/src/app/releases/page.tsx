import type { Metadata } from 'next';
import Releases from '@/views/Releases';

export const metadata: Metadata = {
  title: '版本记录',
  description: 'Mini-HBUT 所有发布版本与下载：Windows、macOS、Linux、Android、iOS 安装包，来自 GitHub Releases。',
};

export default function ReleasesPage() {
  return <Releases />;
}
