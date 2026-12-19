/**
 * format_appstore_notes.mjs 单元测试（含真实 RELEASE_v1.4.14.md / RELEASE_v1.5.0.md 样本回归）
 * 运行：node --test tools/ci/format_appstore_notes.test.mjs
 */

import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import {
  WHATS_NEW_MAX_LENGTH,
  clampWhatsNewText,
  formatReleaseNotesFromMarkdown,
  resolveWhatsNewFromRepo,
  stripMarkdownInline,
} from './format_appstore_notes.mjs'

const REPO_ROOT = resolve(import.meta.dirname, '..', '..')

test('stripMarkdownInline 去除 Markdown 标记、URL 与 PR/Issue 引用', () => {
  assert.equal(
    stripMarkdownInline(
      '修复**学习通**登录卡死（[#1461](https://github.com/a/b/issues/1461) / [PR #1462](https://github.com/a/b/pull/1462)）。',
    ),
    '修复学习通登录卡死。',
  )
  assert.equal(
    stripMarkdownInline(
      '读取超星问卷（关联 [#439](https://github.com/a/b/issues/439)，范围限于问卷读取）。',
    ),
    '读取超星问卷（范围限于问卷读取）。',
  )
  assert.equal(
    stripMarkdownInline('抽取 `hbut-domain` 并修复 [应用内浏览器](https://example.com)'),
    '抽取 hbut-domain 并修复 应用内浏览器',
  )
})

test('真实样本 RELEASE_v1.5.0.md 清洗为 App Store 纯文本：<=4000字、无Markdown、无审核高危词', () => {
  const md = readFileSync(join(REPO_ROOT, 'RELEASE_v1.5.0.md'), 'utf8')
  const res = formatReleaseNotesFromMarkdown(md, { versionName: '1.5.0', target: 'appstore' })

  assert.ok(res.text.length > 300, `清洗后文案过短：${res.text.length}`)
  assert.ok(res.text.length <= WHATS_NEW_MAX_LENGTH, `超出 4000 字上限：${res.text.length}`)

  // 必须保留核心 iOS 与通用功能亮点
  assert.match(res.text, /Mini-HBUT 1\.5\.0 更新内容/)
  assert.match(res.text, /液态玻璃/)
  assert.match(res.text, /空教室/)
  assert.match(res.text, /学习通/)
  assert.match(res.text, /SafariServices|应用内浏览器/)

  // 严禁残留 Markdown 与仓库链接
  assert.doesNotMatch(res.text, /\*\*|##|https?:\/\/|\[PR #\d+\]/)

  // 严禁泄露审核高危词与竞品平台描述
  assert.doesNotMatch(res.text, /VITE_APP_STORE_BUILD/i)
  assert.doesNotMatch(res.text, /审核演示|合规构建|自动恢复全功能/)
  assert.doesNotMatch(res.text, /\bAndroid\b|\bWindows\b|\bLinux\b/i)
  assert.doesNotMatch(res.text, /Keystore|AppImage|hbut-domain|RustSec/i)
  assert.doesNotMatch(res.text, /湖工游乐场|开放模块/)

  // 必须产出可审计的过滤清单
  assert.ok(res.filtered.length >= 5, '应记录被过滤的跨平台/工程/合规段落')
})

test('真实样本 RELEASE_v1.4.14.md（7621字）清洗后同样合法、无刷课/合规敏感词', () => {
  const md = readFileSync(join(REPO_ROOT, 'RELEASE_v1.4.14.md'), 'utf8')
  const res = formatReleaseNotesFromMarkdown(md, { versionName: '1.4.14', target: 'appstore' })

  assert.ok(res.text.length > 200)
  assert.ok(res.text.length <= WHATS_NEW_MAX_LENGTH)
  assert.match(res.text, /课表与考试/)
  assert.match(res.text, /成绩分布/)
  assert.doesNotMatch(res.text, /刷课|VITE_APP_STORE_BUILD|审核演示|Android|Linux|GitHub Release/i)
})

test('clampWhatsNewText 按行边界裁剪，不留下悬空空标题', () => {
  const sample = ['Mini-HBUT 2.0 更新内容', '', '【章节一】', '• 第一条内容', '', '【章节二】', '• ' + '很'.repeat(100)].join('\n')
  const clamped = clampWhatsNewText(sample, 45)
  assert.ok(clamped.length <= 45)
  assert.doesNotMatch(clamped, /【章节二】$/)
})

test('resolveWhatsNewFromRepo 按优先级选择：手动 > 专用文件 > RELEASE_vX.Y.Z.md', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'mhbut-notes-'))
  try {
    mkdirSync(join(tempDir, 'docs', 'app-store'), { recursive: true })
    writeFileSync(
      join(tempDir, 'RELEASE_v9.9.9.md'),
      '# Mini-HBUT v9.9.9\n\n## ✨ 版本概览\n\n- 通用修复与体验提升。\n',
      'utf8',
    )

    // 1) 无专用文件时自动读 RELEASE_v9.9.9.md
    const fromMd = resolveWhatsNewFromRepo({
      versionName: '9.9.9',
      target: 'appstore',
      repoRoot: tempDir,
    })
    assert.equal(fromMd.source, 'release-md')
    assert.equal(fromMd.sourcePath, 'RELEASE_v9.9.9.md')
    assert.match(fromMd.text, /通用修复与体验提升/)

    // 2) 存在专用文件时优先读专用文件
    writeFileSync(
      join(tempDir, 'docs', 'app-store', 'RELEASE_v9.9.9.txt'),
      '专用 App Store 精简说明\n- 优化首页体验',
      'utf8',
    )
    const fromDedicated = resolveWhatsNewFromRepo({
      versionName: '9.9.9',
      target: 'appstore',
      repoRoot: tempDir,
    })
    assert.equal(fromDedicated.source, 'dedicated-file')
    assert.equal(fromDedicated.sourcePath, 'docs/app-store/RELEASE_v9.9.9.txt')
    assert.equal(fromDedicated.text, '专用 App Store 精简说明\n- 优化首页体验')

    // 3) 手动输入覆盖一切并转义 \n
    const fromManual = resolveWhatsNewFromRepo({
      versionName: '9.9.9',
      manual: '第一行\\n第二行',
      target: 'appstore',
      repoRoot: tempDir,
    })
    assert.equal(fromManual.source, 'manual')
    assert.equal(fromManual.text, '第一行\n第二行')

    // 4) 缺失且 requireNotes=true 时明确报错
    assert.throws(
      () => resolveWhatsNewFromRepo({ versionName: '8.8.8', target: 'appstore', repoRoot: tempDir }),
      /找不到版本 8\.8\.8 的更新说明/,
    )

    // 5) requireNotes=false 时返回 null
    assert.equal(
      resolveWhatsNewFromRepo({
        versionName: '8.8.8',
        target: 'testflight',
        repoRoot: tempDir,
        requireNotes: false,
      }),
      null,
    )
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})
