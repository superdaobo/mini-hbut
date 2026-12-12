/**
 * iOS TestFlight 湖工游乐场加载链路回归契约：
 * 1. iOS 端对已验签的 `more_panel` 总面板优先走受白名单锁定的官方 HTTPS `open_url`（避免 WKWebView 4398 拦截白屏），
 *    桌面端保持本地 4398 优先零变化；
 * 2. 任何本地 4398 加载超时（4.5s）或错误均自动切至受信任官方 HTTPS 地址且防乒乓循环；
 * 3. `MoreView.vue` 缓存复用路径保留 Ed25519 签名元数据，消除首次 `MODULE_SIGNATURE_MISSING` 多余报错；
 * 4. Rust 4398 模块内容服务具备 `/module_bundle/health` 探针、`ensure_http_bridge` 联动自愈与 WebKit scheme-source CSP。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const readClient = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

describe('iOS 游乐场加载链路与缓存验签契约', () => {
  it('MoreModuleHostView 对 iOS more_panel 启用受信任 HTTPS-first，并具备本地 4398 超时/错误自愈兜底', () => {
    const src = readClient('src/components/MoreModuleHostView.vue')

    expect(src).toContain('isTrustedRemoteModuleUrl')
    expect(src).toContain("if (isIOSLike() && moduleId.value === 'more_panel')")
    expect(src).toContain('const trustedRemoteOpenUrl = computed(')
    expect(src).toContain('const tryTrustedRemoteFallback = (reason) =>')
    // 防乒乓：已从远端降级回本地时不得再切回远端
    expect(src).toContain('if (remoteFirstUrl.value && !remoteFirstActive.value) return false')
    // 4.5s 超时与 onerror 均接入受信任远端降级
    expect(src).toContain("if (tryTrustedRemoteFallback('加载超时（4.5s）')) return")
    expect(src).toContain("if (tryTrustedRemoteFallback('加载失败')) return")
  })

  it('MoreView 缓存复用路径保留 Ed25519 签名元数据，不再用缺签名的假快照触发 MODULE_SIGNATURE_MISSING', () => {
    const src = readClient('src/components/MoreView.vue')

    expect(src).toContain('readCachedManifestSnapshot')
    const canUseCacheBlock = src.slice(src.indexOf('if (canUseCache)'), src.indexOf('if (canUseCache)') + 900)
    expect(canUseCacheBlock).toContain('...cachedManifest')
    expect(canUseCacheBlock).toContain('...remoteManifest')
  })

  it('Rust 4398 模块内容服务支持 /module_bundle/health 探针、ensure_http_bridge 联动恢复与 WebKit CSP scheme-source', () => {
    const systemRs = readClient('src-tauri/src/http_server/routes/system.rs')
    const modRs = readClient('src-tauri/src/http_server/mod.rs')

    expect(systemRs).toContain('.route("/module_bundle/health", get(module_content_health))')
    expect(systemRs).toContain("frame-ancestors 'self' tauri: tauri://localhost")
    expect(systemRs).toContain('capacitor: capacitor://localhost')

    expect(modRs).toContain('pub async fn probe_module_content_health() -> bool')
    expect(modRs).toContain('async fn ensure_module_content_server(')
    expect(modRs).toMatch(/tokio::join!\(\s*ensure_primary\(state\.client\.clone\(\), app\.clone\(\)\),\s*ensure_module_content_server\(state\.client\.clone\(\), app\)/)
  })
})
