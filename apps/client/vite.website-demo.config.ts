/**
 * 官网 Hero 嵌入用离线演示包构建配置。
 * 输出到 website/public/app-demo，base 使用相对路径以兼容 /app-demo 与 /mini-hbut/app-demo。
 */
import { defineConfig, mergeConfig, normalizePath } from 'vite'
import path from 'path'
import { fileURLToPath } from 'url'
import baseConfig from './vite.config'
import { messages } from './src/utils/i18n/messages/zh-CN'

const rootDir = path.dirname(fileURLToPath(import.meta.url))
const outDir = path.resolve(rootDir, '../../website/public/app-demo')
const dictionary = normalizePath(path.resolve(rootDir, 'src/utils/i18n/messages/zh-CN.ts'))

// 只拆官网演示包。首页、全局弹层和服务标题同步可用，其他页面首次打开时补齐。
const homeNamespaces = [
  'home', 'tab', 'app', 'workspace', 'splash', 'common', 'select', 'identity', 'notify',
  'appCenter', 'teacher.home', 'teacher.category', 'me.grid', 'reminder', 'update',
  'smartOrientation', 'classroom', 'electricity', 'map', 'official', 'config', 'campusnet',
  'schedule.weekPicker', 'schedule.weekday'
]
const neededOnHome = (key: string) =>
  key.endsWith('.title') || key === 'schedule.exam.badge' || key === 'schedule.exam.timeTbd' ||
  homeNamespaces.some(namespace => key.startsWith(namespace + '.'))

export default mergeConfig(
  baseConfig,
  defineConfig({
    base: './',
    plugins: [{
      name: 'website-demo-messages',
      load(id) {
        if (id !== dictionary && id !== dictionary + '?demo-views') return
        const initial = id === dictionary
        const entries = Object.entries(messages).filter(([key]) => neededOnHome(key) === initial)
        return `export const messages = ${JSON.stringify(Object.fromEntries(entries))}`
      }
    }],
    define: {
      'import.meta.env.VITE_WEBSITE_DEMO': JSON.stringify('1'),
    },
    resolve: {
      alias: [
        {
          // 仅官网离线演示包。这里不载入真实账号的同步、统计和微信授权状态。
          find: /^(?:@\/utils\/|(?:\.\.?\/)+utils\/|\.\/)privacy_options(?:\.ts)?$/,
          replacement: path.resolve(rootDir, 'src/utils/website_demo_privacy.ts'),
        },
        {
          // 官网演示模式无原生桌面小组件，替换为空桩避免 33 KB widget_bridge 进入首屏预加载
          find: /^(?:\.\/|(?:\.\.?\/)+utils\/)widget_bridge(?:\.ts)?$/,
          replacement: path.resolve(rootDir, 'src/utils/website_demo_widget_stub.ts'),
        },
        {
          // 官网演示模式不执行原生热更新、截图与远程调试桥接，编译期替换为轻量空桩
          find: /^(?:\.\.?\/)+utils\/(?:hot_update(?:\.js)?|capture_service(?:\.ts)?|debug_bridge(?:\.ts)?)$/,
          replacement: path.resolve(rootDir, 'src/utils/website_demo_noop_stubs.ts'),
        },
        {
          // 官网演示模式用轻量内存日志替代原生轮询 + 全量脱敏正则日志器，避免预加载包膨胀
          find: /^(?:@\/utils\/|(?:\.\.?\/)+utils\/|(?:\.\.?\/)+)debug_logger(?:\.ts)?$/,
          replacement: path.resolve(rootDir, 'src/utils/website_demo_debug_logger_stub.ts'),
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
