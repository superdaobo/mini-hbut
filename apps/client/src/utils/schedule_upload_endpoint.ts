import { shallowRef } from 'vue'
import { useAppSettings } from './app_settings'
import { readRemoteConfigSnapshot } from './remote_config'

// 已应用的地址只保留在本次运行中。冷启动复用已有配置，不另存一份上传地址。
const remoteEndpoint = shallowRef<string>()

export function applyRemoteScheduleUploadEndpoint(endpoint: string) {
  remoteEndpoint.value = endpoint.trim()
}

export function getScheduleUploadEndpoint(): string {
  const backend = useAppSettings().backend
  if (!backend.useRemoteConfig) return backend.tempUploadEndpoint.trim()
  if (remoteEndpoint.value !== undefined) return remoteEndpoint.value
  const cached = readRemoteConfigSnapshot()?.temp_file_server?.schedule_upload_endpoint
  return typeof cached === 'string' ? cached.trim() : ''
}
