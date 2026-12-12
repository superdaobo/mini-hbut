import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const read = (relativePath: string) =>
  fs.readFileSync(path.join(root, relativePath), 'utf8')
const readTree = (relativePath: string, extensionPattern: RegExp) => {
  const absoluteRoot = path.join(root, relativePath)
  if (!fs.existsSync(absoluteRoot)) return ''
  const files: string[] = []
  const walk = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(absolute)
      else if (entry.isFile() && extensionPattern.test(entry.name)) files.push(absolute)
    }
  }
  walk(absoluteRoot)
  return files.sort().map((file) => fs.readFileSync(file, 'utf8')).join('\n')
}

const bridge = readTree('src-tauri/src/http_server', /\.rs$/)
const vite = read('vite.config.ts')
const capacitor = read('capacitor.config.ts')
const app = read('src/App.vue') + '\n' + readTree('src/app', /\.(?:ts|vue)$/)
const ai = read('src/features/ai/aiBridge.ts')
const externalSmoke = read('scripts/test_bridge_http_contract.mjs')

describe('Phase 2A Bridge runtime compatibility', () => {
  it('keeps public navigation resources read-only while protecting mutations', () => {
    expect(bridge).toContain('path.starts_with("/exports/")')
    expect(bridge).toContain('path.starts_with("/module_bundle/content/")')
    expect(bridge).toContain('path.starts_with("/school-website/")')
    expect(bridge).toContain('BridgeRoutePolicy::PublicEmbed')
    expect(bridge).toContain('matches!(*method, Method::GET | Method::HEAD)')
    expect(bridge).toContain('bridge_route_policy("/module_bundle/prepare")')
    expect(bridge).toContain('BridgeRoutePolicy::Protected')
  })

  it('supports Tauri, Vite and Capacitor loopback contexts only', () => {
    expect(bridge).toContain('"tauri" | "capacitor" => host == "localhost"')
    expect(bridge).toContain('"localhost" | "127.0.0.1" | "::1" | "tauri.localhost"')
    expect(vite).toContain("'/bridge'")
    expect(vite).toContain("target: 'http://127.0.0.1:4399'")
    expect(capacitor).toContain("androidScheme: 'https'")
    expect(capacitor).toContain("iosScheme: 'https'")
    expect(app).toContain("hasTauri ? 'http://127.0.0.1:4399' : '/bridge'")
  })

  it('keeps OPTIONS and event-stream request requirements in the CORS contract', () => {
    expect(bridge).toContain('Method::OPTIONS')
    expect(bridge).toContain('AllowHeaders::mirror_request()')
    const stream = ai.slice(ai.indexOf('const requestStreamOnce ='))
    expect(ai).toContain('AI_BRIDGE_PATHS as paths')
    expect(stream).toContain('base + paths.stream')
    expect(stream).toContain('fetchEventSource(url,')
    expect(stream).toContain("method: 'POST'")
    expect(stream).toContain("'Content-Type': 'application/json'")
    expect(stream).toContain("Accept: 'text/event-stream'")
    expect(stream).toContain("bridgeFetch(url, { ...init, redirect: 'error' })")
  })

  it('keeps external automation on explicit Bearer authentication', () => {
    expect(externalSmoke).toContain('HBUT_BRIDGE_TOKEN')
    expect(externalSmoke).toContain('Authorization: `Bearer ${bridgeToken}`')
    expect(externalSmoke).toContain("Origin: 'https://attacker.example'")
    expect(externalSmoke).toContain("'Access-Control-Request-Method': 'POST'")
  })
})
