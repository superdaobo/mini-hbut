import { isViewAllowed } from '../../config/app_store_policy'
import { isTeacherRole, isViewAllowedForRole } from '../../config/role_capabilities'
import { isHomeModuleHardDisabled } from '../../utils/moduleAccess'
import { messages } from '../../utils/app_i18n'

const CHAOXING_MODULE_IDS = new Set([
  'grades', 'classroom', 'exams', 'ranking', 'calendar', 'school_inbox', 'academic',
  'qxzkb', 'course_selection', 'training', 'teaching_eval', 'library', 'campus_map', 'campus_guide', 'resource_share',
  'chaoxing_hub', 'chaoxing_inbox', 'chaoxing_class', 'broadband', 'sports_venue', 'towergo', 'library_reserve',
  'chaoxing_reserve'
])

export function scopeHomeModules<T extends { id: string }>(modules: T[], loginMethod: string) {
  return loginMethod.trim().startsWith('chaoxing')
    ? modules.filter(module => CHAOXING_MODULE_IDS.has(module.id))
    : modules
}

export interface HomeEntry {
  id: string
  name: string
  desc?: string
  iconKey?: string
  available?: boolean
  enabled?: boolean
  requiresLogin?: boolean
}

type Session = { isLoggedIn?: boolean; isDemoSession?: boolean }
type Translate = (key: string) => string

/** 目录、搜索、快捷入口共用显隐条件。执行动作时仍走在线会话和路由校验。 */
export const isListed = (item: HomeEntry) =>
  item.available !== false && item.enabled !== false && !isHomeModuleHardDisabled(item.id)

export function orderHomeModules<T extends HomeEntry>(modules: readonly T[], order: readonly string[]): T[] {
  const remaining = new Map(modules.filter(isListed).map(item => [item.id, item]))
  const result: T[] = []
  for (const id of order) {
    const item = remaining.get(id)
    if (item) result.push(item)
    remaining.delete(id)
  }
  // 新增模块和不在学生偏好里的教师模块维持目录顺序，不能因旧版布局缺键而丢失。
  return result.concat([...remaining.values()])
}

// 搜索只追加真实可达、有固定目的地的视图。权限管理、调试工具等无条目。
const shortcuts: HomeEntry[] = [
  { id: 'schedule', name: 'tab.schedule', desc: 'home.search.subtitleSchedule' },
  { id: 'notifications', name: 'tab.notifications' },
  { id: 'me', name: 'tab.me' },
  { id: 'settings', name: 'settings.title' },
  { id: 'privacy_data', name: 'me.grid.privacy' },
  { id: 'identity_auth_history', name: 'me.grid.authHistory', requiresLogin: true },
  { id: 'export_center', name: 'me.grid.export', requiresLogin: true },
  { id: 'school_website', name: 'me.grid.schoolWebsite', requiresLogin: true },
  { id: 'quick_links', name: 'me.grid.quickLinks', requiresLogin: true },
  { id: 'campus_network', name: 'me.grid.campusNetwork', requiresLogin: true },
  { id: 'service_stats', name: 'me.grid.serviceStats', requiresLogin: true },
  { id: 'app_center', name: 'appCenter.title' },
  { id: 'official', name: 'me.grid.official' },
  { id: 'feedback', name: 'me.grid.feedback' }
]

export function getSearchShortcuts(role: string, session: Session): HomeEntry[] {
  const profile = isTeacherRole(role)
    ? { id: 'teacherprofile', name: 'teacher.profile.title' }
    : { id: 'studentinfo', name: 'studentinfo.title' }
  return [...shortcuts, { ...profile, requiresLogin: true }].filter(item =>
    (!item.requiresLogin || session.isLoggedIn) &&
    isViewAllowedForRole(item.id, role) && isViewAllowed(item.id, session)
  )
}

const displayText = (key: string | undefined, t: Translate) => {
  if (!key) return ''
  if (!/^[a-zA-Z]+\./.test(key)) return key
  const translated = t(key)
  return translated === key ? '' : translated
}

/** 在语言、入口或权限变化时重建一次；输入时不重复翻译整张目录。 */
export function localizeSearchCatalog(items: readonly HomeEntry[], t: Translate) {
  return items.filter(isListed).map(item => ({
    ...item,
    name: displayText(item.name, t),
    desc: displayText(item.desc, t),
    aliases: [messages['zh-CN'][item.name]].filter(Boolean)
  })).filter(item => item.name)
}
