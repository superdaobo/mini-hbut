import path from 'node:path'
import { runCheckPlan, runCommand, runNpm, rustChecksEnabled, repoRoot } from './check_runner.mjs'

// 客户端已迁移至 apps/client（#641）：客户端聚合器（check:all / audit:dependencies /
// check:release-config）与 cargo check 均在 apps/client 视角执行。
// 正式官网已切换至 website-next（#1493），旧 website/ 目录保持只读禁改。
const clientDir = path.join(repoRoot, 'apps/client')
const websiteDir = path.join(repoRoot, 'website-next')
const steps = [
  // check:all 通过 apps/client 的 npm script（node ../../scripts/check_all.mjs）执行
  () => runNpm('Full project checks', ['run', 'check:all'], { cwd: clientDir })
]

if (rustChecksEnabled()) {
  steps.push(() => runCommand({
    label: 'Rust release check',
    command: 'cargo',
    args: ['check', '--release', '--manifest-path', 'apps/client/src-tauri/Cargo.toml', '--lib'],
    timeoutMs: 40 * 60 * 1000
  }))
}

steps.push(
  () => runNpm('Website docs contract', ['run', 'verify:docs'], { cwd: websiteDir }),
  () => runNpm('Website docs contract tests', ['run', 'test:docs'], { cwd: websiteDir }),
  () => runNpm('Website budget guard tests', ['run', 'test:budget'], { cwd: websiteDir }),
  () => runNpm('Website typecheck', ['run', 'typecheck'], { cwd: websiteDir }),
  () => runNpm('Website production build', ['run', 'build'], {
    cwd: websiteDir,
    timeoutMs: 30 * 60 * 1000,
    // 锁定官网构建 profile 为 release，阻断外部 dev-fast 环境变量关闭压缩导致预算门禁误报
    env: { MINI_HBUT_BUILD_PROFILE: 'release' }
  }),
  () => runNpm('All npm lockfile audits', ['run', 'audit:dependencies'], { cwd: clientDir, timeoutMs: 30 * 60 * 1000 }),
  () => runNpm('Release configuration verification', ['run', 'check:release-config'], { cwd: clientDir })
)

runCheckPlan(steps)
