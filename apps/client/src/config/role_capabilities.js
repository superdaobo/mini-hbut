/**
 * 身份能力表：按登录身份（学生 / 教师）控制功能可见性。
 *
 * ## 为什么用「白名单 + 默认拒绝」
 *
 * 本 App 的绝大多数功能都构建在**学生专属的教务接口**上（`/admin/xsd/**`、
 * 学生学籍、成绩、考试、学习通等）。教师账号访问这些接口会被教务直接拒绝
 * （例如 `/admin/xsd/xsjbxx/xskp` 返回「登录用户所属身份类型不是学生」），
 * 因此教师模式下必须隐藏，否则用户点进去只能看到报错。
 *
 * 用白名单而不是黑名单：新增模块时**默认对学生开放、对教师隐藏**，
 * 不会因为忘记登记而让教师看到不可用的入口。
 *
 * ## 教师端可用的模块
 *
 * 只保留与身份无关（或教师同样可用）的能力：
 * - `calendar` 校历 —— 已实测教师账号可访问 `/admin/xsd/jcsj/xlgl/getData/{学期}`
 * - `school_inbox` 学校消息、`library` 图书馆、`campus_map` 校园地图、
 *   `resource_share` 资源共享、`towergo`、`ai` 助手 —— 均为身份无关能力
 * - `qxzkb` 全校课表 —— 教师视角的公共查询
 *
 * 课表（`schedule`）是底部主 Tab，不受本表控制。
 */

/** 教师模式下可见的模块 id 白名单（其余一律隐藏）。 */
export const TEACHER_VISIBLE_MODULE_IDS = new Set([
  'calendar',
  'school_inbox',
  'qxzkb',
  'library',
  'campus_map',
  'resource_share',
  'towergo',
  'ai'
])

/** 教师模式下需要隐藏的快捷入口（首页快捷入口与模块清单是两份数据）。 */
export const isTeacherRole = (role) => String(role ?? '').trim().toLowerCase() === 'teacher'

/**
 * 判断某个模块在当前身份下是否可见。
 *
 * @param {string} moduleId 模块 id（如 `grades` / `exams` / `chaoxing_hub`）
 * @param {string} role 当前身份（`student` / `teacher`）
 * @returns {boolean}
 */
export const isModuleVisibleForRole = (moduleId, role) => {
  const id = String(moduleId ?? '').trim()
  if (!isTeacherRole(role)) return !TEACHER_ONLY_VIEW_IDS.has(id)
  return TEACHER_VISIBLE_MODULE_IDS.has(id)
}

/**
 * 按身份过滤模块列表（教师模式走白名单；学生模式排除教师独占视图后原样返回）。
 *
 * @template {{ id?: string }} T
 * @param {T[]} modules
 * @param {string} role
 * @returns {T[]}
 */
export const filterModulesForRole = (modules, role) => {
  if (!Array.isArray(modules)) return []
  if (!isTeacherRole(role)) {
    return modules.filter((module) => !TEACHER_ONLY_VIEW_IDS.has(String(module?.id ?? '').trim()))
  }
  return modules.filter((module) => TEACHER_VISIBLE_MODULE_IDS.has(String(module?.id ?? '')))
}

// ────────────────────────────────────────────────────────────────────────────
// 路由级角色门禁（Teacher Portal V2 / #1019）
//
// 与「模块可见性」（isModuleVisibleForRole，控制首页宫格）不同：
// 这里控制的是**路由能力** —— 深链、直达、启动快照都必须经此判断，
// 避免「首页隐藏了图标，但教师仍能直接跳到学生专属路由」。
//
// 原则：**默认拒绝**。教师身份只允许访问显式登记在 TEACHER_ALLOWED_VIEW_IDS 的视图；
// 新增教师模块必须先登记，否则一律拦截。学生/未知身份原样放行（学生端零回归）。
// ────────────────────────────────────────────────────────────────────────────

/** 底部主 Tab：任何身份都可访问（同一 App 四 Tab 体验）。 */
export const MAIN_TAB_VIEW_IDS = new Set(['home', 'schedule', 'notifications', 'me'])

/** 教师专属视图 id（E0 预注册，与 app/viewRegistry.ts 的 key 一一对应）。 */
export const TEACHER_VIEW_IDS = new Set([
  'teacherprofile',
  'teacherteaching',
  'teacherexams',
  'teachernotifications',
  'teacherworkflow',
  // goal-21：教师端 11 个新视图（与 viewRegistry 一一对应）
  'teacherattendance',
  'teacherworkload',
  'teacherexamaffairs',
  'teachercredits',
  'teacheradjustment',
  'teacherroster',
  'teachergradeentry',
  'teacherchaoxinganalytics',
  'teacherportal',
  'teacherclassschedule',
  'teacherroomschedule',
  // #1360：教师端一码通校园码只读展示（严禁付款码/支付）
  'teachercampuscode',
  // #1358：教师端一码通（仅教师可访问，拦截学生）
  'teacheronecode'
])

/** 严格仅教师可访问的视图集合（学生 / 非教师身份访问会被路由门禁显式拦截，如 #1360 / #1358）。 */
export const TEACHER_ONLY_VIEW_IDS = new Set(['teachercampuscode', 'teacheronecode'])

/**
 * 教师身份可访问的**共享视图**（同一份学生组件，不复制教师版）。
 *
 * 两类：
 * 1. E4（#1024）按真实身份分流后对教师开放的教务查询视图（`classroom` 空教室）；
 * 2. 身份无关的通用应用界面（设置 / 反馈 / 隐私数据 / 授权记录 / 官网 / 快捷链接 /
 *    校园网 / 更多中心）—— plan-teacher-portal-v2.md §1 要求「原样共用」。
 *
 * 因 E4 与各业务 Agent 无权修改本文件，故 E0 在此预置路由放行。
 */
export const TEACHER_SHARED_VIEW_IDS = new Set([
  // E4 共享适配视图
  'classroom',
  // 通用应用界面（身份无关）
  'settings',
  'official',
  'feedback',
  'privacy_data',
  'identity_auth_history',
  'school_website',
  'quick_links',
  'campus_network',
  'more',
  'more_module_host',
  'app_center',
  'config'
])

/** 教师身份允许访问的 view id 全集（主 Tab + 模块白名单 + 教师专属 + 共享适配视图）。 */
export const TEACHER_ALLOWED_VIEW_IDS = new Set([
  ...MAIN_TAB_VIEW_IDS,
  ...TEACHER_VISIBLE_MODULE_IDS,
  ...TEACHER_VIEW_IDS,
  ...TEACHER_SHARED_VIEW_IDS
])

/**
 * 路由级角色能力门禁。
 *
 * - 非教师身份（学生 / 未知 / 空）：若命中 [`TEACHER_ONLY_VIEW_IDS`]（如 #1360 教师校园码）
 *   则显式拦截返回 `false`；其余视图返回 `true`，完全交给既有策略层（**学生行为零回归**）。
 * - 教师身份：仅当 viewId 登记在 [`TEACHER_ALLOWED_VIEW_IDS`] 时放行；
 *   未登记的新视图默认拒绝。
 *
 * @param {string} viewId 视图 id（如 `grades` / `teacherteaching` / `teachercampuscode`）
 * @param {string} role 当前身份（`student` / `teacher`）
 * @returns {boolean}
 */
export const isViewAllowedForRole = (viewId, role) => {
  const id = String(viewId ?? '').trim()
  if (!isTeacherRole(role)) return !TEACHER_ONLY_VIEW_IDS.has(id)
  if (!id) return false
  return TEACHER_ALLOWED_VIEW_IDS.has(id)
}

/**
 * 应用中心单条目角色能力门禁（#1408）：
 *
 * - 非法/空条目：一律拒绝（fail closed）；
 * - 非教师身份（学生 / 未知 / 空）：内置条目校验目标视图非教师独占，其余放行；
 * - 教师身份：
 *   1) 凡 `source === 'casdoor'` 或 `loginMode === 'casdoor_oidc'` 的应用（底层 B1 授权强依赖学生学籍核验）一律返回 `false`；
 *   2) 内置条目按 `entry.builtinTargetView || 'more'` 委托 `isViewAllowedForRole` 校验；
 *   3) 免登录公共外部应用校验 `isViewAllowedForRole('app_center', role)`。
 *
 * @param {{ source?: unknown, loginMode?: unknown, isBuiltin?: unknown, builtinTargetView?: unknown } | null | undefined} entry
 * @param {string} role
 * @returns {boolean}
 */
export const isAppCenterEntryAllowedForRole = (entry, role) => {
  if (!entry || typeof entry !== 'object') return false
  const source = String(entry.source ?? '').trim().toLowerCase()
  const loginMode = String(entry.loginMode ?? '').trim().toLowerCase()
  const isBuiltin = Boolean(entry.isBuiltin) || source === 'builtin' || loginMode === 'builtin'

  if (!isTeacherRole(role)) {
    if (isBuiltin) {
      return isViewAllowedForRole(entry.builtinTargetView || 'more', role)
    }
    return true
  }

  if (source === 'casdoor' || loginMode === 'casdoor_oidc') {
    return false
  }
  if (isBuiltin) {
    return isViewAllowedForRole(entry.builtinTargetView || 'more', role)
  }
  return isViewAllowedForRole('app_center', role)
}

