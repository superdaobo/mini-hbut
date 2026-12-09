/**
 * 官网 Hero 嵌入用离线演示包构建配置。
 * 输出到 website/public/app-demo，base 使用相对路径以兼容 /app-demo 与 /mini-hbut/app-demo。
 */
import { defineConfig, mergeConfig } from 'vite'
import path from 'path'
import { fileURLToPath } from 'url'
import baseConfig from './vite.config'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.resolve(rootDir, '../../website/public/app-demo')

export default mergeConfig(
  baseConfig,
  defineConfig({
    base: './',
    define: {
      'import.meta.env.VITE_WEBSITE_DEMO': JSON.stringify('1'),
    },
    resolve: {
      alias: [
        {
          // 官网演示模式无原生桌面小组件，替换为空桩避免 33 KB widget_bridge 进入首屏预加载
          find: /^(?:\.\.?\/)+utils\/widget_bridge(?:\.ts)?$/,
          replacement: path.resolve(rootDir, 'src/utils/website_demo_widget_stub.ts'),
        },
        {
          // 官网演示模式不执行原生热更新、截图与远程调试桥接，编译期替换为轻量空桩
          find: /^(?:\.\.?\/)+utils\/(?:hot_update(?:\.js)?|capture_service(?:\.ts)?|debug_bridge(?:\.ts)?)$/,
          replacement: path.resolve(rootDir, 'src/utils/website_demo_noop_stubs.ts'),
        },
      ],
    },
    esbuild: {
      drop: ['console', 'debugger'],
    },
    build: {
      outDir,
      emptyOutDir: true,
      // 官网演示包直接发布至生产 CDN，任何情况下都强制压缩（禁止被 dev-build 的 MINI_HBUT_BUILD_PROFILE=dev-fast 透传关闭压缩）
      minify: 'esbuild',
      cssMinify: true,
      chunkSizeWarningLimit: 900,
      // 演示包体积可略大；仍关闭 sourcemap
      sourcemap: false,
      rollupOptions: {
        input: path.resolve(rootDir, 'app-demo.html'),
      },
    },
    // 允许写入 website/public（主配置 fs.deny 了 website）
    server: {
      fs: {
        strict: true,
        deny: ['**/android/**', '**/ios/**', '**/src-tauri/target/**'],
      },
    },
  }),
)
