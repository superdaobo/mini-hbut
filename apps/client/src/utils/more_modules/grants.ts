/** 只允许用户在当前文档中明确同意、并经宿主识别的能力。旧版本的全局自动授权不再读取。 */
export const MODULE_PERMISSION_KEYS = {
  'school.portal_client_ip': 'more.permissions.clientIp',
  'school.portal_page_view': 'more.permissions.pageView'
} as const

export type ModulePermission = keyof typeof MODULE_PERMISSION_KEYS

export const supportedPermissions = (raw: unknown): ModulePermission[] => {
  if (!Array.isArray(raw)) return []
  return (Object.keys(MODULE_PERMISSION_KEYS) as ModulePermission[]).filter((id) => raw.includes(id))
}

export const computeGrantedCapabilities = (
  selected: readonly string[] | null | undefined,
  declared: unknown
) => {
  const available = supportedPermissions(declared)
  const allowed = new Set(supportedPermissions(selected))
  return {
    granted: available.filter((id) => allowed.has(id)),
    needsConsent: available.filter((id) => !allowed.has(id))
  }
}
