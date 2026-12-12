import { BASE_MODULES, buildModuleCategories } from '../../config/dashboard_modules'
import { filterAllowedModules } from '../../config/app_store_policy'
import { filterModulesForRole } from '../../config/role_capabilities'
import type { HomeModuleSession } from '../../utils/home_module_sessions'
import { orderHomeModules, scopeHomeModules } from './homeCatalog'

export type OrderItem = { key: string; title: string }

// Match the dashboard's login, role and publication rules. Teacher entries
// come from a different directory and cannot use a student's ordering keys.
export function getEditableModuleGroups(order: string[], loginMethod: string, session: HomeModuleSession) {
  const scoped = scopeHomeModules(BASE_MODULES, loginMethod)
  const allowed = filterModulesForRole(filterAllowedModules(scoped, session), 'student')
  const modules = orderHomeModules(allowed, order).filter(item => order.includes(item.id))
  return buildModuleCategories(modules).filter(group => group.modules.length > 0)
}

// Replace only the slots represented by this category. Hidden modules,
// other categories and preferences added while the editor was open stay put.
export function replaceVisibleOrder<T extends string>(order: readonly T[], edited: readonly string[]): T[] {
  const existing = new Set<string>(order)
  const unique = new Set(edited.filter((key): key is T => existing.has(key)))
  const replacement = [...unique]
  let index = 0
  return order.map(key => unique.has(key) ? replacement[index++] ?? key : key)
}

export function moveOrderItem(order: string[], key: string, target: string): string[] {
  const from = order.indexOf(key)
  const to = order.indexOf(target)
  if (from < 0 || to < 0 || from === to) return order
  const moved = [...order]
  moved.splice(from, 1)
  moved.splice(to, 0, key)
  return moved
}
