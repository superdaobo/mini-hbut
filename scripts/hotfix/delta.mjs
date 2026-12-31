import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { isUtf8 } from 'node:buffer'

const ASSET = /^\/assets\/[A-Za-z0-9_-][A-Za-z0-9_.-]*-[A-Za-z0-9_-]{8}\.(?:css|js)$/
const allowed = path => ASSET.test(path) && !path.includes('..') && path.lastIndexOf('.') - 8 <= 160
const stem = name => name.replace(/-[A-Za-z0-9_-]{8}\.(css|js)$/, '.$1')
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export const MAX_DOWNLOAD = 2 * 1024 * 1024
const MiB = 1024 * 1024

function inventory(dir) {
  if (!lstatSync(dir).isDirectory()) throw new Error('构建目录无效')
  const files = new Map()
  function walk(prefix) {
    for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
      const path = prefix + '/' + entry.name
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files.set(path, readFileSync(join(dir, path)))
      else throw new Error('构建目录不能包含符号链接或特殊文件')
    }
  }
  walk('')
  if (!files.has('/index.html')) throw new Error('缺少构建入口 index.html')
  return files
}

export function baseline(dir) {
  const files = inventory(dir)
  const names = [...files.keys()].filter(allowed).sort()
  if (names.length === 0) throw new Error('缺少 Vite 静态资源')
  return { files, names, base: sha256(names.join('\n')) }
}

// 发布端做索引，手机只线性执行有界的复制和插入。按字节处理多字节字符和文件内偏移。
export function parts(source, target) {
  const block = 48
  const starts = new Map()
  for (let i = 0; i + block <= source.length; i += block) {
    const word = source.readUInt32LE(i)
    const offsets = starts.get(word) || []
    if (offsets.length < 8) offsets.push(i)
    starts.set(word, offsets)
  }
  const result = []
  let cursor = 0
  let last = 0
  const insert = end => {
    if (end > last) result.push(target.subarray(last, end).toString('base64url'))
  }
  while (cursor + block <= target.length) {
    const offsets = starts.get(target.readUInt32LE(cursor))
    let start = 0
    let length = 0
    for (const offset of offsets || []) {
      let size = 4
      while (offset + size < source.length && cursor + size < target.length &&
        source[offset + size] === target[cursor + size]) size++
      if (size > length) {
        start = offset
        length = size
      }
    }
    if (length < block) {
      cursor++
      continue
    }
    while (start > 0 && cursor > last && source[start - 1] === target[cursor - 1]) {
      start--
      cursor--
      length++
    }
    insert(cursor)
    result.push([start, length])
    cursor += length
    last = cursor
  }
  insert(target.length)
  return result
}

function entryLinks(before, after, changed) {
  const extract = html => [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
    .map(match => match[1]).filter(allowed)
  const original = extract(before)
  const next = extract(after)
  const links = []
  if (original.length !== next.length) throw new Error('入口引用结构改变，需整包发布')
  for (const [i, old] of original.entries()) {
    const name = next[i]
    if (old === name) continue
    if (!changed.has(name) || stem(old) !== stem(name)) throw new Error('入口引用不匹配')
    links.push([old, name])
    for (const attr of ['src', 'href']) {
      before = before.replaceAll(attr + '="' + old + '"', attr + '="' + name + '"')
    }
  }
  if (before !== after) throw new Error('不允许更改入口 HTML 或内联脚本，需整包发布')
  if (!links.length || links.length > 32) throw new Error('没有可发布的入口变更或引用过多')
  return links
}

export function createDelta(base, nextDir) {
  const next = inventory(nextDir)
  // 同一构建里可以有多个 index-*.js。排除未变化的同名分块，避免把 600 KiB
  // 的入口错误地与几十字节的懒加载模块比较，导致整个入口被当成新数据发送。
  const previous = new Map()
  for (const name of base.names) {
    if (next.has(name)) continue
    const key = stem(name)
    if (!previous.has(key)) previous.set(key, [])
    previous.get(key).push(name)
  }
  const changed = new Set()
  let outputSize = 0
  for (const name of new Set([...base.files.keys(), ...next.keys()])) {
    if (name === '/index.html' || (next.has(name) && base.files.get(name)?.equals(next.get(name)))) continue
    if (!allowed(name) || (base.files.has(name) && next.has(name))) {
      throw new Error('存在非散列 JS/CSS 变更，需整包发布：' + name)
    }
    if (next.has(name)) {
      changed.add(name)
      outputSize += next.get(name).length
    }
  }
  if (changed.size > 384 || outputSize > 8 * MiB) throw new Error('变更范围太大，需整包发布')
  const links = entryLinks(base.files.get('/index.html').toString(), next.get('/index.html').toString(), changed)
  const entries = new Map(links.map(([old, name]) => [name, old]))
  const changes = []
  const files = []
  let count = 0
  for (const to of [...changed].sort()) {
    const bytes = next.get(to)
    const candidates = previous.get(stem(to)) ?? []
    const distance = name => Math.abs(base.files.get(name).length - bytes.length)
    const from = entries.get(to) ?? candidates.reduce((best, name) =>
      !best || distance(name) < distance(best) ? name : best, null)
    if (!isUtf8(bytes)) throw new Error('资源不是有效的 UTF-8 文件')
    const ops = parts(base.files.get(from) || Buffer.alloc(0), bytes)
    count += ops.length
    if (count > 65536) throw new Error('差量指令过多，需整包发布')
    changes.push({ to, from, parts: ops })
    files.push([to, bytes.toString()])
  }
  const recipe = Buffer.from(JSON.stringify({ links, changes }))
  const cache = Buffer.from(JSON.stringify({ links, files }))
  const blob = gzipSync(recipe, { level: 9 })
  if (recipe.length > 12 * MiB || cache.length > 12 * MiB || blob.length > MAX_DOWNLOAD) {
    throw new Error('补丁超过客户端限制，需整包发布')
  }
  return { blob, output: sha256(cache), outputSize, count: changed.size }
}
