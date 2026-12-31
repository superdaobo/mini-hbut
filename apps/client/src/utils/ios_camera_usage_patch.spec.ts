// iOS 相机/相册权限 usage 描述确定性注入契约测试（修复 TestFlight 133 扫码必崩）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'

import {
  CAMERA_USAGE_KEY,
  CAMERA_USAGE_TEXT,
  PHOTO_LIBRARY_USAGE_KEY,
  hasCameraUsage,
  upsertCameraUsage
} from '../../scripts/patch_ios_camera_usage.mjs'

const repoRoot = process.cwd()
const scriptPath = path.join(repoRoot, 'scripts', 'patch_ios_camera_usage.mjs')

const BASE_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
\t<key>CFBundleIdentifier</key>
\t<string>com.hbut.mini</string>
</dict>
</plist>
`

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('upsertCameraUsage', () => {
  it('普通 iOS 构建与 TestFlight 使用相同的扫码权限声明', () => {
    const xml = fs.readFileSync(path.join(repoRoot, 'src-tauri/Info.ios.plist'), 'utf8')
    expect(hasCameraUsage(xml)).toBe(true)
    expect(upsertCameraUsage(xml).changed).toBe(false)
  })
  it('注入相机与相册用途说明且保留原有键', () => {
    const { xml, changed } = upsertCameraUsage(BASE_PLIST)
    expect(changed).toBe(true)
    expect(hasCameraUsage(xml)).toBe(true)
    expect(xml).toContain(CAMERA_USAGE_TEXT)
    expect(xml).toContain(PHOTO_LIBRARY_USAGE_KEY)
    expect(xml).toContain('com.hbut.mini')
  })

  it('幂等且 --check 能拦截缺失权限的 plist', () => {
    const first = upsertCameraUsage(BASE_PLIST)
    const second = upsertCameraUsage(first.xml)
    expect(second.changed).toBe(false)
    expect(second.xml).toBe(first.xml)

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-cam-'))
    tempDirs.push(dir)
    fs.mkdirSync(path.join(dir, 'src-tauri/gen/apple/x_iOS'), { recursive: true })
    const p = path.join(dir, 'src-tauri/gen/apple/x_iOS/Info.plist')
    fs.writeFileSync(p, BASE_PLIST)
    const checkMissing = spawnSync(process.execPath, [scriptPath, '--check'], { cwd: dir, encoding: 'utf8' })
    expect(checkMissing.status).toBe(1)
    expect(checkMissing.stderr).toContain(CAMERA_USAGE_KEY)

    const write = spawnSync(process.execPath, [scriptPath], { cwd: dir, encoding: 'utf8' })
    expect(write.status).toBe(0)
    const checkOk = spawnSync(process.execPath, [scriptPath, '--check'], { cwd: dir, encoding: 'utf8' })
    expect(checkOk.status).toBe(0)
  })
})

describe('ios-testflight.yml 相机权限门禁', () => {
  it('tauri.conf.json 声明实时扫码与原生相册识码所需的系统框架', () => {
    const config = JSON.parse(fs.readFileSync(path.join(repoRoot, 'src-tauri/tauri.conf.json'), 'utf8'))
    expect(config.bundle.iOS.frameworks).toEqual(expect.arrayContaining(['AVFoundation', 'PhotosUI', 'Vision']))
  })

  it('在 ios init 后注入并在归档二进制 Info.plist 校验 NSCameraUsageDescription', () => {
    const workflow = fs.readFileSync(path.resolve(repoRoot, '../../.github/workflows/ios-testflight.yml'), 'utf8')
    expect(workflow).toContain('node scripts/patch_ios_camera_usage.mjs')
    expect(workflow).toContain('node scripts/patch_ios_camera_usage.mjs --check')
    expect(workflow.indexOf('node scripts/patch_ios_camera_usage.mjs')).toBeGreaterThan(
      workflow.indexOf('npm exec -- tauri ios init')
    )
    expect(workflow).toContain('NSCameraUsageDescription')
    expect(workflow).toContain('NSPhotoLibraryUsageDescription')
    // 归档校验必须出现在 archive 之后
    expect(workflow.lastIndexOf('NSCameraUsageDescription')).toBeGreaterThan(workflow.indexOf('xcodebuild archive'))
  })
})
