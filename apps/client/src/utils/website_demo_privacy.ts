// 官网的离线体验没有用户账号和设备证明。即使宿主存有相同键，也不读写选择和队列。
export const legacyPrivacyKeys = {
  cloudSync: 'hbu_cloud_sync_user_disabled',
  usageStats: 'hbu_usage_stats_user_disabled'
}
export const canEnablePrivacyOptions = () => false
export const getPrivacyChoice = () => false
export const setPrivacyChoice = () => false
export const capturePrivacySession = () => null
export const setPrivacyAccount = () => {}
export const setUsageAccount = () => {}
export const onPrivacyChange = () => () => {}
export const pendingWechatPause = () => null
export const acknowledgeWechatPause = () => false
export const getWechatSyncPolicy = () => ({
  cloudSyncEnabled: false, consentId: null, wechatReadAllowed: false
})
export async function fetchPrivateText(): Promise<never> {
  throw new Error('Optional data transfer is disabled in the offline demo')
}
