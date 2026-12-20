/** 组件和跨语言接线。权限、来源和异步竞态的行为由 useModuleAccess.spec.ts 验证。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(path, 'utf8')
const host = read('src/components/MoreModuleHostView.vue')
const access = read('src/features/more/useModuleAccess.ts')

describe('模块受控请求的宿主接线', () => {
  it('只有实际加载了文档才检查能力，组件销毁时撤销', () => {
    const load = host.slice(host.indexOf('const handleLoad ='), host.indexOf('const handleLoad =') + 700)
    expect(load).toContain('registerModuleInstance()')
    const mount = host.slice(host.indexOf('onMounted(() =>'), host.indexOf('onBeforeUnmount(() =>'))
    expect(mount).toContain("addEventListener('message', handleModuleFetchMessage)")
    expect(mount).not.toContain('registerModuleInstance()')
    const unmount = host.slice(host.indexOf('onBeforeUnmount(() =>'))
    expect(unmount).toContain('unregisterModuleInstance()')
    expect(unmount).toContain("removeEventListener('message', handleModuleFetchMessage)")
    expect(host).toContain('clearModuleInstances: clearAllModuleInstances')
  })

  it('只在已确认的真实会话下提供账号范围，权限选择交给宿主而非 iframe', () => {
    expect(host).toContain('authStore.sessionVerified && !isTestAccountSession()')
    expect(host).toContain("accountScope: sessionVerified.value ? safeText(authStore.verifiedStudentId) : ''")
    expect(host).toContain('frameUrl: frameSrc.value')
    expect(host).toContain('@save="savePermissions"')
    expect(access).not.toContain('localStorage')
    expect(access).not.toContain('Math.random')
  })

  it('缓存包和官网直开页面都必须经过原生验签和逐次授权校验', () => {
    const command = read('src-tauri/src/transport/tauri/module_fetch.rs')
    expect(command).toContain('read_verified_cached_manifest')
    expect(command).not.toContain('request.trusted')
    expect(command).toContain('request.remote_manifest.take()')
    const bundle = read('src-tauri/crates/mini-hbut-core/src/modules/module_bundle.rs')
    expect(bundle).toContain('verify_remote_entry')
    expect(bundle).toContain('verify_manifest_signature(&manifest)')
    const fetch = read('src-tauri/crates/mini-hbut-core/src/modules/module_session_fetch.rs')
    expect(fetch).toContain('registry().authorize(')
    expect(fetch).toContain('registry().ensure_current(')
  })

  it('声明从模块准备结果传入宿主，未验证前不视为已授权', () => {
    const view = read('src/components/MoreView.vue')
    for (const field of ['trusted', 'permissions', 'remote_manifest']) {
      expect(view).toContain(`prepared?.${field}`)
      expect(host).toContain(`props.session?.${field}`)
    }
    expect(host).toContain('moduleId: moduleId.value')
    expect(host).toContain('channel: moduleChannel.value')
    expect(host).toContain('version: moduleVersion.value')
  })
})
