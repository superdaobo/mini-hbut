import type { NextConfig } from 'next';

// GitHub Pages 项目站部署在 /mini-hbut 子路径下；自有域名部署时为空
const basePath = process.env.GITHUB_PAGES === 'true' ? '/mini-hbut' : '';

const nextConfig: NextConfig = {
  output: 'export',
  distDir: 'dist',
  basePath,
  assetPrefix: basePath || undefined,
  trailingSlash: false,
  images: { unoptimized: true },
  transpilePackages: ['three'],
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
};

export default nextConfig;
