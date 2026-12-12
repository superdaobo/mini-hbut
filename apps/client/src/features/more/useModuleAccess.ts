import { computed, ref, watch } from 'vue'
import { invokeNative } from '../../platform/native'
import { isGameFrameOriginAllowed } from '../../utils/game_center/launch'
import {
  MODULE_FETCH_REQUEST_TYPE,
  buildModuleFetchResponse,
  moduleFetchErrorText,
  normalizeModuleFetchMessage,
  parseModuleFetchError
} from '../../utils/module_controlled_request'
import {
  computeGrantedCapabilities, supportedPermissions, type ModulePermission
} from '../../utils/more_modules/grants'

export type AccessStatus = 'none' | 'guest' | 'unverified' | 'checking' | 'available' | 'error'

interface ModuleContext {
  moduleId: string
  channel: string
  version: string
  frameUrl: string
  accountScope: string
  trusted: boolean
  remoteManifest?: unknown
  permissions: unknown
}

interface AccessOptions {
  context: () => ModuleContext
  frame: () => Window | null | undefined
  allowedOrigins: () => readonly string[]
}

interface NativeResponse {
  status: number
  content_type: string
  body: string
}

function newInstanceId() {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return 'inst_' + Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function exactOrigin(src: string): string {
  try {
    const url = new URL(src)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : ''
  } catch {
    return ''
  }
}

const unregisterNative = (instanceId: string) => {
  if (instanceId) void invokeNative('module_instance_unregister', { instanceId }).catch(() => {})
}

/** 每次文档加载和用户重新授权都有独立代次，保证导航、撤权、切号立即使旧请求失效。 */
export function useModuleAccess(options: AccessOptions) {
  const context = computed(options.context)
  const status = ref<AccessStatus>('none')
  const available = ref<ModulePermission[]>([])
  const granted = ref<ModulePermission[]>([])
  const permissionsOpen = ref(false)
  let generation = 0
  let activeId = ''

  function revoke() {
    generation += 1
    const previous = activeId
    activeId = ''
    granted.value = []
    unregisterNative(previous)
  }

  function unregisterModuleInstance() {
    revoke()
    available.value = []
    permissionsOpen.value = false
    status.value = 'none'
  }

  function clearAllModuleInstances() {
    unregisterModuleInstance()
    void invokeNative('module_instances_clear', {}).catch(() => {})
  }

  // 不依赖组件下一帧渲染，在账号、模块、地址或版本被替换时立即撤销。
  watch(context, unregisterModuleInstance, { flush: 'sync', deep: true })
  watch(options.frame, unregisterModuleInstance, { flush: 'sync' })

  async function verify(selection: readonly string[]) {
    revoke()
    const current = context.value
    const frame = options.frame()
    const revision = generation
    const stillCurrent = () => generation === revision && frame === options.frame()
    const requested = supportedPermissions(current.permissions)
    const { granted: next } = computeGrantedCapabilities(selection, available.value)
    status.value = 'checking'
    let instanceId = ''
    try {
      instanceId = newInstanceId()
      // 第一次用空选择向 Rust 查询已验签的权限上限，此时原生层不会创建授权。
      const declared = await invokeNative<string[]>('module_instance_register', {
        request: {
          instanceId, moduleId: current.moduleId, channel: current.channel, version: current.version,
          accountScope: current.accountScope, frameUrl: current.frameUrl,
          remoteManifest: current.remoteManifest, capabilities: next
        }
      })
      if (!stillCurrent()) {
        unregisterNative(instanceId)
        return false
      }
      if (!Array.isArray(declared)) throw new Error('Invalid module permissions')
      available.value = computeGrantedCapabilities(requested, declared).granted
      granted.value = computeGrantedCapabilities(next, available.value).granted
      if (granted.value.length) activeId = instanceId
      else if (next.length) unregisterNative(instanceId)
      status.value = available.value.length ? 'available' : 'none'
      return granted.value.length === next.length
    } catch (error) {
      unregisterNative(instanceId)
      if (stillCurrent()) {
        available.value = []
        status.value = parseModuleFetchError(error).code === 'MODULE_NOT_TRUSTED' ? 'unverified' : 'error'
      }
      return false
    }
  }

  async function registerModuleInstance() {
    unregisterModuleInstance()
    const current = context.value
    if (!Array.isArray(current.permissions) || !current.permissions.length) return
    if (!supportedPermissions(current.permissions).length) {
      status.value = 'unverified'
      return
    }
    if (!current.accountScope) {
      status.value = 'guest'
      return
    }
    if ((!current.trusted && !current.remoteManifest) || !options.frame() || !exactOrigin(current.frameUrl)) {
      status.value = 'unverified'
      return
    }
    await verify([])
  }

  async function savePermissions(selection: readonly string[]) {
    if (status.value !== 'available') return
    const { granted: next } = computeGrantedCapabilities(selection, available.value)
    if (!next.length) {
      revoke()
      permissionsOpen.value = false
    } else if (await verify(next)) {
      permissionsOpen.value = false
    }
  }

  async function handleModuleFetchMessage(event: MessageEvent) {
    const frameWindow = options.frame()
    if (!frameWindow || event.source !== frameWindow) return
    const origin = exactOrigin(context.value.frameUrl)
    if (!origin || origin !== event.origin || !isGameFrameOriginAllowed(origin, options.allowedOrigins())) return
    if (event.data?.type !== MODULE_FETCH_REQUEST_TYPE) return
    const request = normalizeModuleFetchMessage(event.data)
    if (!request) return
    const revision = generation
    const reply = (outcome: Parameters<typeof buildModuleFetchResponse>[1]) => {
      if (generation !== revision || options.frame() !== frameWindow) return
      try {
        frameWindow.postMessage(buildModuleFetchResponse(request.request_id, outcome), origin)
      } catch {
        // 页面在投递时关闭，不透传异常或数据。
      }
    }
    const reject = (reason: unknown) => {
      const error = parseModuleFetchError(reason)
      reply({ ok: false, error: { code: error.code, message: moduleFetchErrorText(error) } })
    }
    if (status.value === 'unverified' || (!context.value.trusted && !context.value.remoteManifest)) {
      reject('MODULE_NOT_TRUSTED: unverified')
      return
    }
    if (!activeId || !granted.value.some((permission) => permission === request.capability)) {
      reject('MODULE_CAPABILITY_DENIED: not granted')
      return
    }
    try {
      const result = await invokeNative<NativeResponse>('module_session_fetch', {
        request: {
          ...request, instance_id: activeId, account_scope: context.value.accountScope
        }
      })
      reply({ ok: true, status: result.status, content_type: result.content_type, body: result.body })
    } catch (error) {
      reject(error)
    }
  }

  return {
    status, available, granted, permissionsOpen, registerModuleInstance, unregisterModuleInstance,
    clearAllModuleInstances, savePermissions, handleModuleFetchMessage
  }
}
