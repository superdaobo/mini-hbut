import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.cwd(), '../..')
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), 'utf8').replace(/\r\n?/g, '\n')

describe('PR fast gate', () => {
  const workflow = read('.github/workflows/ci.yml')

  it('runs change-scope detection before conditional frontend/rust jobs', () => {
    expect(workflow).toContain('changes:')
    expect(workflow).toContain('dorny/paths-filter@v3')
    expect(workflow).toContain("'apps/client/src/**'")
    expect(workflow).toContain("'apps/client/src-tauri/**'")
    expect(workflow).toContain("frontend: ${{ github.event_name == 'pull_request' && steps.filter.outputs.frontend || 'true' }}")
    expect(workflow).toContain("rust: ${{ github.event_name == 'pull_request' && steps.filter.outputs.rust || 'true' }}")
  })

  it('keeps frontend/rust jobs conditional on PR but always active on push', () => {
    expect(workflow).toContain("if: github.event_name != 'pull_request' || needs.changes.outputs.frontend == 'true'")
    expect(workflow).toContain("if: github.event_name != 'pull_request' || needs.changes.outputs.rust == 'true'")
    // changes job 必须始终运行（不能在非 PR 事件 skip），否则 needs 链会把下游
    // job 一并跳过，导致 push main 全量验证静默失效
    expect(workflow).toContain("frontend: ${{ github.event_name == 'pull_request' && steps.filter.outputs.frontend || 'true' }}")
    expect(workflow).toContain("rust: ${{ github.event_name == 'pull_request' && steps.filter.outputs.rust || 'true' }}")
  })

  it('matches standalone changes to the client build or test inputs', () => {
    const filter = workflow.match(/\n +frontend:\n([\s\S]+?)\n +rust:\n/)?.[1] ?? ''
    const patterns = [...filter.matchAll(/- '([^']+)'/g)].map(([, pattern]) => pattern)
    const runsFrontend = (file: string) => patterns.some((pattern) => path.posix.matchesGlob(file, pattern))
    for (const file of [
      'apps/client/index.html',
      'apps/client/app-demo.html',
      'apps/client/tsconfig.json',
      'apps/client/tsconfig.ci.json',
      'apps/client/vitest.ci.config.ts',
      'apps/client/vite.website-demo.config.ts',
      'apps/client/scripts/check-frontend-safety.mjs',
      'apps/client/public/favicon.svg',
      'apps/client/packages/example/package.json',
    ]) {
      expect(runsFrontend(file), file).toBe(true)
    }
    expect(runsFrontend('apps/client/src-tauri/src/lib.rs')).toBe(false)
    expect(runsFrontend('website/src/app/layout.tsx')).toBe(false)
  })

  it('triggers test-website on website-next, edgeone.json, deploy workflows, and demo inputs (#1426)', () => {
    expect(workflow).toContain("website: ${{ github.event_name == 'pull_request' && steps.filter.outputs.website || 'true' }}")
    expect(workflow).toContain("if: github.event_name != 'pull_request' || needs.changes.outputs.website == 'true'")
    const filter = workflow.match(/\n +website:\n([\s\S]+?)\n\n +(?:#|secret-guard:)/)?.[1] ?? ''
    const patterns = [...filter.matchAll(/- '([^']+)'/g)].map(([, pattern]) => pattern)
    const runsWebsite = (file: string) => patterns.some((pattern) => path.posix.matchesGlob(file, pattern))
    for (const file of [
      'website-next/src/app/page.tsx',
      'edgeone.json',
      'scripts/ci/deploy_website_pages.sh',
      '.github/actions/build-website-next/action.yml',
      '.github/workflows/sync-website.yml',
      'apps/client/vite.website-demo.config.ts',
      'apps/client/src/main.ts',
    ]) {
      expect(runsWebsite(file), file).toBe(true)
    }
    expect(runsWebsite('apps/client/src-tauri/src/lib.rs')).toBe(false)
    expect(runsWebsite('website/src/app/layout.tsx')).toBe(false)
  })

  it('provides a Windows-only cargo check without packaging an installer', () => {
    expect(workflow).toContain('test-rust-windows:')
    expect(workflow).toContain('runs-on: windows-latest')
    expect(workflow).toContain('cargo check --manifest-path apps/client/src-tauri/Cargo.toml --lib')
    expect(workflow).not.toContain('--bundles nsis')
  })

  it('always reports a stable PR Gate that only accepts success or skipped', () => {
    expect(workflow).toContain('pr-gate:')
    // check 显示名必须与 branch protection required context 精确一致（大小写敏感）
    expect(workflow).toContain('name: PR Gate')
    expect(workflow).toContain('if: always()')
    expect(workflow).toContain('success|skipped')
    // 禁止 continue-on-error 把真实失败伪装成成功（#598 非目标）
    expect(workflow).not.toContain('continue-on-error')
  })

  it.each([
    'changes', 'test-frontend', 'test-website', 'test-rust', 'test-rust-windows',
    'test-rust-macos', 'test-identity', 'secret-guard'
  ])('checks the result of %s, including when it fails', (job) => {
    const gate = workflow.slice(workflow.indexOf('\n  pr-gate:'))
    const dependencies = gate.match(/needs: \[([^\]]+)\]/)?.[1].split(', ')
    const envResults = [...gate.matchAll(/(\w+): \$\{\{ needs\.([\w-]+)\.result \}\}/g)]
    const checkedVariables = gate.match(/for gate in (.+); do/)?.[1] ?? ''
    expect(dependencies).toContain(job)
    expect(envResults.find(([, variable, dependency]) => (
      dependency === job && checkedVariables.includes(`"$${variable}"`)
    ))).toBeDefined()
  })

  it('locks website-next /app-demo build to minified release profile even under dev-fast', () => {
    const demoConfig = read('apps/client/vite.website-demo.config.ts')
    expect(demoConfig).toContain("minify: 'esbuild'")
    expect(demoConfig).toContain('cssMinify: true')

    const syncScript = read('website-next/scripts/sync-app-demo.mjs')
    expect(syncScript).toContain("MINI_HBUT_BUILD_PROFILE: 'release'")
    expect(syncScript).not.toContain('process.env.MINI_HBUT_BUILD_PROFILE')

    const websiteAction = read('.github/actions/build-website-next/action.yml')
    expect(websiteAction).toContain('MINI_HBUT_BUILD_PROFILE: release')
  })
})
