#!/usr/bin/env node
/**
 * 同步 Tauri「应用命令」的授权基线（#1169 收尾 / IPC 根治）。
 *
 * 背景：Tauri v2 默认把 `invoke_handler` 注册的应用命令开放给**所有** webview，
 * 包括承载远程内容的模块窗口/内嵌页。要收窄必须两步：
 *   1. `build.rs` 里用 `tauri_build::AppManifest::new().commands(&[...])` 声明命令清单
 *      → Tauri 自动生成 `allow-<command>` / `deny-<command>` 权限；
 *   2. `capabilities/main.json` 里为每个命令显式授权。
 * 本脚本负责把这两处按 `lib.rs` 的 `generate_handler!` **重新生成**，保持单一事实源。
 *
 * 用法：
 *   node scripts/sync_tauri_command_grants.mjs           # 写入
 *   node scripts/sync_tauri_command_grants.mjs --check   # 只校验（CI 用），有差异退出 1
 *
 * 生成规则：
 *   - 命令名取 `generate_handler![...]` 条目的**最后一段**（`a::b::cmd` → `cmd`）；
 *   - 去重 + 字典序排序，保证幂等；
 *   - build.rs 只改写 `// BEGIN APP_COMMANDS` 与 `// END APP_COMMANDS` 之间的块；
 *   - main.json 只增删「自定义应用命令」授权（`allow-<cmd>` 且 cmd 属于本次清单），
 *     保留 `core:*` / 插件权限等既有条目与它们的顺序。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(HERE, '..')
const LIB_RS = path.join(APP_ROOT, 'src-tauri', 'src', 'lib.rs')
const BUILD_RS = path.join(APP_ROOT, 'src-tauri', 'build.rs')
const CAPABILITY = path.join(APP_ROOT, 'src-tauri', 'capabilities', 'main.json')

const BEGIN = '// BEGIN APP_COMMANDS'
const END = '// END APP_COMMANDS'

/** 从 `generate_handler![ ... ]` 里抽出命令名（最后一段标识符）。 */
export const extractCommands = (source) => {
  const start = source.indexOf('generate_handler![')
  if (start < 0) throw new Error('未找到 generate_handler!')
  // 括号配对找到结尾（宏参数里不含字符串里的方括号，这里按字符扫描最稳）
  let depth = 0
  let end = -1
  for (let i = source.indexOf('[', start); i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '[') depth += 1
    else if (ch === ']') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  if (end < 0) throw new Error('generate_handler! 括号未闭合')
  const body = source.slice(start, end)
  const names = new Set()
  // 逐行处理，跳过 `#[cfg(...)]` 之类的属性行
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('//') || line.startsWith('#[') || line.startsWith('//!')) continue
    const matches = line.matchAll(/([A-Za-z_][A-Za-z0-9_:]*)\s*,?/g)
    for (const match of matches) {
      const full = match[1]
      // 过滤宏自身与路径分隔符残留
      if (!full.includes('::') && full === 'generate_handler') continue
      const name = full.split('::').pop()
      if (!name || name === 'generate_handler') continue
      names.add(name)
    }
  }
  return [...names].sort()
}

/** Preserve platform-specific build steps and the checkout's line endings. */
export const syncBuildRs = (source, commands) => {
  const lines = source.split('\n')
  const marker = (name) => {
    const positions = lines.flatMap((line, i) => line.trim() === name ? [i] : [])
    if (positions.length !== 1) throw new Error(`build.rs 必须包含唯一标记 ${name}`)
    return positions[0]
  }
  const start = marker(BEGIN)
  const end = marker(END)
  if (end <= start) throw new Error('build.rs 的 APP_COMMANDS 标记顺序错误')
  const indent = lines[start].match(/^\s*/)[0]
  const cr = lines[start].endsWith('\r') ? '\r' : ''
  const body = [
    'let app_commands: &[&str] = &[',
    ...commands.map((name) => `    "${name}",`),
    '];'
  ].map(line => indent + line + cr)
  lines.splice(start + 1, end - start - 1, ...body)
  return lines.join('\n')
}

/**
 * 命令名 → 权限名：Tauri 在 `autogenerate_command_permissions` 里把命令名做
 * `replace('_', '-')`（snake_case → kebab-case），权限标识符只允许小写 ASCII 与连字符。
 * 因此 `add_schedule_event` 对应的授权条目是 `allow-add-schedule-event`。
 */
export const commandToPermission = (name) => `allow-${name.replace(/_/g, '-')}`

/** 权限名 → 命令名（反向，供守门脚本与幂等过滤使用）。 */
export const permissionToCommand = (permission) =>
  permission.replace(/^allow-/, '').replace(/-/g, '_')

const syncCapability = (source, commands) => {
  const data = JSON.parse(source)
  const wanted = new Set(commands.map(commandToPermission))
  // 保留非「应用命令授权」的条目（core:*、plugin:* 等，全部带冒号前缀）。
  //
  // 应用命令授权一律是**无前缀**的 `allow-<kebab>`；因此这里直接丢弃所有无前缀
  // `allow-*` 再按当前清单重建 —— 否则**删除命令**时旧授权会永久残留，而
  // `check_tauri_command_grants.mjs` 会把它报成「C-B：授权了但 AppManifest 没有」。
  const kept = (data.permissions || []).filter((item) => !item.startsWith('allow-'))
  const merged = [...kept, ...wanted]
  data.permissions = merged
  return JSON.stringify(data, null, 2) + '\n'
}

// Git 在 Windows 上可将 LF 检出为 CRLF。仅统一换行符，仍逐字符校验授权及顺序。
export const matchesGeneratedFile = (source, generated) =>
  source.replace(/\r\n/g, '\n') === generated

const main = () => {
  const checkOnly = process.argv.includes('--check')
  const libSource = readFileSync(LIB_RS, 'utf8')
  const commands = extractCommands(libSource)
  const currentBuild = readFileSync(BUILD_RS, 'utf8')
  const nextBuild = syncBuildRs(currentBuild, commands)
  const currentCapability = readFileSync(CAPABILITY, 'utf8')
  const nextCapability = syncCapability(currentCapability, commands)

  const problems = []
  if (currentBuild !== nextBuild) problems.push('build.rs 的 APP_COMMANDS 块与 lib.rs 不一致')
  if (!matchesGeneratedFile(currentCapability, nextCapability)) problems.push('capabilities/main.json 的应用命令授权与 lib.rs 不一致')

  if (checkOnly) {
    if (problems.length) {
      console.error(`❌ 应用命令授权不同步（共 ${commands.length} 条命令）：`)
      for (const item of problems) console.error(`   - ${item}`)
      console.error('   修复：node scripts/sync_tauri_command_grants.mjs')
      process.exit(1)
    }
    console.log(`✅ 应用命令授权已同步（${commands.length} 条命令）`)
    return
  }

  if (!problems.length) {
    console.log(`✅ 无需改动（${commands.length} 条命令）`)
    return
  }
  if (currentBuild !== nextBuild) writeFileSync(BUILD_RS, nextBuild)
  if (!matchesGeneratedFile(currentCapability, nextCapability)) writeFileSync(CAPABILITY, nextCapability)
  console.log(`✅ 已同步 ${commands.length} 条应用命令授权到 build.rs + capabilities/main.json`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main()
}
