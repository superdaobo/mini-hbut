// Tauri v2 命令参数键契约：前端 invoke 的顶层键必须能被 Rust 命令按 camelCase 取到。
//
// 背景：Tauri v2 的 #[tauri::command] 默认 rename_all = "camelCase"（tauri-macros 源码 ArgumentCase::Camel），
// Rust 参数 `active_id` 只认前端键 `activeId`。只传 `active_id` 时，必填参数直接报 missing key，
// 可选参数会被静默丢掉。2026-12 实测：超星签到、评教、二维码图片识别等 18 处调用因此失效。
// 本用例静态扫描全部调用点：传了 snake_case 键、却没有一起传 Rust 期望的 camelCase 键，就失败。
// （同时传两种键是仓库既有写法：camelCase 给 Tauri，snake_case 给测试账号模拟 / HTTP Bridge。）
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const CLIENT_ROOT = process.cwd()
const RUST_ROOT = join(CLIENT_ROOT, 'src-tauri', 'src')
const FRONT_ROOT = join(CLIENT_ROOT, 'src')

const walk = (dir: string, exts: string[]): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return walk(full, exts)
    return exts.some((ext) => name.endsWith(ext)) ? [full] : []
  })

const toCamel = (key: string): string => key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase())

/** 取从 start 开始、深度为 1 的括号内容（start 指向开括号之后） */
const takeBalanced = (text: string, start: number, open: string, close: string): string => {
  let depth = 1
  let i = start
  while (i < text.length && depth > 0) {
    if (text[i] === open) depth += 1
    else if (text[i] === close) depth -= 1
    i += 1
  }
  return text.slice(start, i - 1)
}

/** Rust：命令名 → 前端应传的键（按 rename_all 规则换算），跳过 State / AppHandle 等注入参数 */
const collectCommands = (): Map<string, Set<string>> => {
  const commands = new Map<string, Set<string>>()
  const attr = /#\[tauri::command(?:\(([^)]*)\))?\]\s*(?:#\[[^\]]*\]\s*)*pub(?:\([^)]*\))?\s+(?:async\s+)?fn\s+(\w+)\s*(?:<[^>]*>)?\s*\(/g
  for (const file of walk(RUST_ROOT, ['.rs'])) {
    const text = readFileSync(file, 'utf8')
    for (const m of text.matchAll(attr)) {
      const snake = (m[1] || '').includes('snake_case')
      const params = takeBalanced(text, (m.index ?? 0) + m[0].length, '(', ')')
      const keys = new Set<string>()
      for (const part of params.split(/,(?![^<>]*>)/)) {
        const pm = /^\s*(?:mut\s+)?(\w+)\s*:\s*([\s\S]+)$/.exec(part.trim())
        if (!pm || /\b(State|AppHandle|Window|WebviewWindow|Webview|Channel)\b/.test(pm[2])) continue
        keys.add(snake ? pm[1] : toCamel(pm[1]))
      }
      commands.set(m[2], keys)
    }
  }
  return commands
}

/** 前端：对象字面量深度 1 的键 */
const topLevelKeys = (body: string): string[] => {
  const keys: string[] = []
  let depth = 0
  for (const seg of body.match(/[{}[\]()]|[^{}[\]()]+/g) || []) {
    if ('{[('.includes(seg)) depth += 1
    else if ('}])'.includes(seg)) depth -= 1
    else if (depth === 0) {
      for (const km of seg.matchAll(/(?:^|,)\s*['"]?([A-Za-z_$][\w$]*)['"]?\s*(?=:|,|$)/g)) keys.push(km[1])
    }
  }
  return keys
}

describe('Tauri v2 命令参数键（camelCase）契约', () => {
  it('Rust 命令表能扫出来（防止扫描规则失效后空跑通过）', () => {
    const commands = collectCommands()
    expect(commands.size).toBeGreaterThan(200)
    expect([...(commands.get('chaoxing_checkin_submit_common') || [])]).toEqual(['activeId'])
    expect([...(commands.get('identity_school_login_approve') || [])].sort()).toEqual(['code', 'requestId'])
  })

  it('前端每个 snake_case 顶层键都同时带上 Rust 期望的 camelCase 键', () => {
    const commands = collectCommands()
    const call = /(?:invokeNative|invoke|invokeCommand)\s*(?:<[^>]*>)?\s*\(\s*['"](\w+)['"]\s*,\s*\{/g
    const findings: string[] = []
    let scanned = 0
    for (const file of walk(FRONT_ROOT, ['.ts', '.js', '.vue', '.mjs'])) {
      if (file.includes('.spec.')) continue
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(call)) {
        const expected = commands.get(m[1])
        if (!expected) continue
        scanned += 1
        const keys = topLevelKeys(takeBalanced(text, (m.index ?? 0) + m[0].length, '{', '}'))
        const present = new Set(keys)
        for (const key of keys) {
          const camel = toCamel(key)
          if (key.includes('_') && !expected.has(key) && expected.has(camel) && !present.has(camel)) {
            const line = text.slice(0, m.index).split('\n').length
            findings.push(`${relative(CLIENT_ROOT, file).replace(/\\/g, '/')}:${line} ${m[1]} 只传了 ${key}，缺 ${camel}`)
          }
        }
      }
    }
    expect(scanned).toBeGreaterThan(100)
    expect(findings).toEqual([])
  })
})
