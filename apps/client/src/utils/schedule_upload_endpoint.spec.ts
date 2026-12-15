import { describe, expect, it, vi } from 'vitest'
import { applyRemoteScheduleUploadEndpoint, getScheduleUploadEndpoint } from './schedule_upload_endpoint'

const backend = vi.hoisted(() => ({
  useRemoteConfig: true,
  tempUploadEndpoint: 'https://local.example/upload',
  cloudSyncSecretRef: 'example-reference'
}))
vi.mock('./app_settings', () => ({ useAppSettings: () => ({ backend }) }))
vi.mock('./remote_config', () => ({
  readRemoteConfigSnapshot: () => ({
    temp_file_server: { schedule_upload_endpoint: 'https://cached.example/upload' }
  })
}))

describe('课表上传地址', () => {
  it('冷启动读快照，切换模式隔离地址，远程撤回后不复用旧值', () => {
    expect(getScheduleUploadEndpoint()).toBe('https://cached.example/upload')
    applyRemoteScheduleUploadEndpoint(' https://active.example/upload ')
    expect(getScheduleUploadEndpoint()).toBe('https://active.example/upload')
    backend.useRemoteConfig = false
    expect(getScheduleUploadEndpoint()).toBe('https://local.example/upload')
    backend.tempUploadEndpoint = ''
    expect(getScheduleUploadEndpoint()).toBe('')
    backend.useRemoteConfig = true
    expect(getScheduleUploadEndpoint()).toBe('https://active.example/upload')
    applyRemoteScheduleUploadEndpoint('')
    expect(getScheduleUploadEndpoint()).toBe('')
  })
})
