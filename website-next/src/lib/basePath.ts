/** 静态导出 + GitHub Pages 子路径：public 资源与原生 fetch 需要手动拼 basePath */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export function withBase(path: string): string {
  if (!path.startsWith('/')) return path;
  return `${BASE_PATH}${path}`;
}
