// iOS ATS 本地网络例外（NSAppTransportSecurity.NSAllowsLocalNetworking = true）确定性注入脚本契约。
//
// 锁住：
// 1. 缺失 ATS / 已有其它 ATS 键 / 已有 false 值时的幂等注入行为，且绝不写入宽泛的 NSAllowsArbitraryLoads；
// 2. CLI 写入与 --check 模式端到端；
// 3. ios-testflight.yml 在 tauri ios init 之后调用脚本并校验归档二进制 Info.plist。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'

import {
  ATS_KEY,
  LOCAL_NETWORKING_KEY,
  hasLocalNetworkingEnabled,
  upsertLocalNetworking
} from '../../scripts/patch_ios_local_networking.mjs'

const repoRoot = process.cwd()
const scriptPath = path.join(repoRoot, 'scripts', 'patch_ios_local_networking.mjs')

const PLIST_WITHOUT_ATS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleIdentifier</key>
\t<string>com.hbut.mini</string>
</dict>
</plist>
`

const PLIST_WITH_EXISTING_ATS = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>CFBundleIdentifier</key>
\t<string>com.hbut.mini</string>
\t<key>NSAppTransportSecurity</key>
\t<dict>
\t\t<key>NSExceptionDomains</key>
\t\t<dict/>
\t</dict>
</dict>
</plist>
`

const PLIST_WITH_FALSE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>NSAppTransportSecurity</key>
\t<dict>
\t\t<key>NSAllowsLocalNetworking</key>
\t\t<false/>
\t</dict>
</dict>
</plist>
`

const tempDirs: string[] = []
const makeTempProject = (plist: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-ats-'))
  tempDirs.push(dir)
  fs.mkdirSync(path.join(dir, 'src-tauri', 'gen', 'apple', 'hbut-helper_iOS'), {
    recursive: true
  })
  const plistPath = path.join(dir, 'src-tauri', 'gen', 'apple', 'hbut-helper_iOS', 'Info.plist')
  fs.writeFileSync(plistPath, plist)
  return { dir, plistPath }
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('upsertLocalNetworking：幂等写入且绝不放宽 NSAllowsArbitraryLoads', () => {
  it('缺失 NSAppTransportSecurity 时插入完整 dict，再次调用幂等', () => {
    const first = upsertLocalNetworking(PLIST_WITHOUT_ATS)
    expect(first.changed).toBe(true)
    expect(hasLocalNetworkingEnabled(first.xml)).toBe(true)
    expect(first.xml).toContain(`<key>${ATS_KEY}</key>`)
    expect(first.xml).toContain(`<key>${LOCAL_NETWORKING_KEY}</key>`)
    expect(first.xml).not.toContain('NSAllowsArbitraryLoads')

    const second = upsertLocalNetworking(first.xml)
    expect(second.changed).toBe(false)
    expect(second.xml).toBe(first.xml)
  })

  it('已有 NSAppTransportSecurity 时保留原有键并补齐 NSAllowsLocalNetworking', () => {
    const { xml, changed } = upsertLocalNetworking(PLIST_WITH_EXISTING_ATS)
    expect(changed).toBe(true)
    expect(hasLocalNetworkingEnabled(xml)).toBe(true)
    expect(xml).toContain('<key>NSExceptionDomains</key>')
    expect(xml.match(/<key>NSAppTransportSecurity<\/key>/g)).toHaveLength(1)
  })

  it('已有 NSAllowsLocalNetworking=false 时修正为 true', () => {
    const { xml, changed } = upsertLocalNetworking(PLIST_WITH_FALSE)
    expect(changed).toBe(true)
    expect(hasLocalNetworkingEnabled(xml)).toBe(true)
    expect(xml).not.toContain('<false/>')
  })

  it('缺失根 </dict> 时抛错（fail closed）', () => {
    expect(() => upsertLocalNetworking('<plist><dict>')).toThrow()
  })
})

describe('patch_ios_local_networking.mjs CLI 端到端', () => {
  it('写入、幂等跳过与 --check 校验均符合预期', () => {
    const { dir, plistPath } = makeTempProject(PLIST_WITHOUT_ATS)

    const preCheck = spawnSync(process.execPath, [scriptPath, '--check'], {
      cwd: dir,
      encoding: 'utf8'
    })
    expect(preCheck.status).toBe(1)

    const write1 = spawnSync(process.execPath, [scriptPath], { cwd: dir, encoding: 'utf8' })
    expect(write1.status, write1.stderr).toBe(0)
    expect(hasLocalNetworkingEnabled(fs.readFileSync(plistPath, 'utf8'))).toBe(true)

    const after1 = fs.readFileSync(plistPath)
    const write2 = spawnSync(process.execPath, [scriptPath], { cwd: dir, encoding: 'utf8' })
    expect(write2.status, write2.stderr).toBe(0)
    expect(write2.stdout).toContain('幂等跳过')
    expect(fs.readFileSync(plistPath)).toEqual(after1)

    const postCheck = spawnSync(process.execPath, [scriptPath, '--check'], {
      cwd: dir,
      encoding: 'utf8'
    })
    expect(postCheck.status, postCheck.stderr).toBe(0)
  })
})

describe('ios-testflight.yml 契约：已挂接 ATS 注入与归档二进制校验', () => {
  it('在 tauri ios init 之后调用 patch_ios_local_networking.mjs，并在归档校验检查 NSAllowsLocalNetworking', () => {
    const workflowPath = path.resolve(process.cwd(), '../../.github/workflows/ios-testflight.yml')
    const workflow = fs.readFileSync(workflowPath, 'utf8')
    expect(workflow).toContain('node scripts/patch_ios_local_networking.mjs')
    expect(workflow).toContain('node scripts/patch_ios_local_networking.mjs --check')
    expect(workflow).toContain('NSAllowsLocalNetworking')
    expect(workflow.indexOf('node scripts/patch_ios_local_networking.mjs')).toBeGreaterThan(
      workflow.indexOf('npm exec -- tauri ios init')
    )
  })
})
