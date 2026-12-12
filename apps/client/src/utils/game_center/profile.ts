/**
 * 游乐场玩家摘要读取（#905）。
 *
 * 只读既有本地缓存，**不新增任何持久化写入**，也不发起请求：
 * - `hbu_more_module_student_profile:<sid>`（模块中心写入）
 * - `cache:studentinfo:<sid>` / `cache:student_info:<sid>`（学生信息缓存，可能被 {data,timestamp} 包裹）
 * - `<gameId>_rank_context_v1`（各游戏排行榜上下文，含昵称/班级/学校快照）
 *
 * 注意：本模块**绝不**读取/返回学号用于展示；学号只作为查询键在调用方使用。
 *
 * 契约 D（身份收紧与游客态）：读取档案时以「会话是否已确认」（`sessionVerified`，
 * 由调用方从 `stores/auth` 的单一事实源读取后显式传入）为前提；未确认一律按空档案处理，`studentId` 的缓存身份（#355）不得用于游戏身份。
 */

export interface PlayerProfileSummary {
  name: string
  className: string
  schoolName: string
}

const safeText = (value: unknown): string => String(value ?? '').trim()

const safeParseJson = (raw: unknown): unknown => {
  try {
    return JSON.parse(String(raw ?? ''))
  } catch {
    return null
  }
}

const unwrapPayload = (payload: unknown): Record<string, unknown> => {
  if (!payload || typeof payload !== 'object') return {}
  const record = payload as Record<string, unknown>
  const data = record.data
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : record
}

const pickText = (...values: unknown[]): string => {
  for (const value of values) {
    const text = safeText(value)
    if (text) return text
  }
  return ''
}

const readStorage = (key: string): unknown => {
  try {
    return globalThis.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

const extractProfile = (payload: unknown): PlayerProfileSummary => {
  const source = unwrapPayload(payload)
  return {
    name: pickText(source.name, source.student_name, source.studentName, source.xm, source.XM, source.playerName),
    className: pickText(source.class_name, source.className, source.class, source.bjmc, source.BJMC),
    schoolName: pickText(source.school_name, source.schoolName)
  }
}

const mergeProfile = (
  target: PlayerProfileSummary,
  source: PlayerProfileSummary
): PlayerProfileSummary => ({
  name: target.name || source.name,
  className: target.className || source.className,
  schoolName: target.schoolName || source.schoolName
})

export const PROFILE_STORAGE_PREFIX = 'hbu_more_module_student_profile:'

/** 无会话（学号为空）时的空档案：**不携带任何身份字段**，调用方据此走「未登录」展示 */
export const EMPTY_PLAYER_PROFILE: Readonly<PlayerProfileSummary> = Object.freeze({
  name: '',
  className: '',
  schoolName: ''
})

/**
 * 读取某个游戏的设备级上下文身份：**只在归属校验通过时**返回（F1）。
 *
 * `<gameId>_rank_context_v1` 是设备级共享键（不区分会话），上下文里的 `studentId` 即
 * 「写入时的会话学号」（宿主注入 `student_id` → 模块 `writeStoredContext` 落盘，
 * SDK 侧同口径）。只有它与当前会话学号**严格一致**时，才可把这批昵称/班级当作
 * 「当前用户」展示 —— 换号竞态（恢复收口前用户已完成登录）、异常终止等场景下，
 * 键里可能仍是上一账号快照。
 *
 * 归属未知（学号缺失 / 类型异常）与归属不一致**一律不采纳**：宁可空档案，
 * 也不把他人身份挂到当前会话名下（这正是 P0 的隐私 / 数据归属要求）。
 */
const readOwnedGameContextProfile = (gameId: string, sid: string): PlayerProfileSummary | null => {
  const payload = safeParseJson(readStorage(`${gameId}_rank_context_v1`))
  const source = unwrapPayload(payload)
  const owner = pickText(source.studentId, source.student_id)
  if (!owner || owner !== sid) return null
  return extractProfile(payload)
}

/**
 * 读取玩家摘要（本地缓存合并；会话未确认 / 无会话时返回全空对象）。
 *
 * P0（隐私 / 数据归属）：**无会话（学号为空）时一律返回空档案**，不读取、不合并任何来源。
 * 根因是 `<gameId>_rank_context_v1` 属于**设备级共享键**（不区分会话），登出后仍残留上一位
 * 用户的昵称 / 班级 / 学校；若把它当作「当前用户」展示，就会在未登录页面上把上一用户身份
 * 呈现给下一位使用者。有会话时也只合并**归属当前会话**（`stored.studentId === sid`）的上下文。
 *
 * 契约 D（身份收紧与游客态）：`sessionVerified` 是「当前会话是否已确认」的单一事实源
 * （`stores/auth.sessionVerified` 的投影，调用方读取后传入，本模块保持纯函数）。
 * **未确认（离线冷启 / 恢复中）⇒ 游客态**：一律返回空档案 —— `studentId` 此时可能只是
 * #355 的离线缓存身份（上一用户落盘），不得用于游戏身份（展示 / 注入 / 提交）。
 * fail-closed：默认 `false`，调用方忘记显式传入时按游客态处理。
 */
export const readCachedPlayerProfile = (
  studentId: unknown,
  gameIds: readonly string[] = [],
  sessionVerified = false
): PlayerProfileSummary => {
  if (sessionVerified !== true) return { ...EMPTY_PLAYER_PROFILE }

  const sid = safeText(studentId)
  if (!sid) return { ...EMPTY_PLAYER_PROFILE }

  let merged: PlayerProfileSummary = { ...EMPTY_PLAYER_PROFILE }
  merged = mergeProfile(
    merged,
    extractProfile(safeParseJson(readStorage(`${PROFILE_STORAGE_PREFIX}${sid}`)))
  )
  merged = mergeProfile(merged, extractProfile(safeParseJson(readStorage(`cache:studentinfo:${sid}`))))
  merged = mergeProfile(merged, extractProfile(safeParseJson(readStorage(`cache:student_info:${sid}`))))

  for (const gameId of gameIds) {
    const id = safeText(gameId)
    if (!id) continue
    const owned = readOwnedGameContextProfile(id, sid)
    if (owned) merged = mergeProfile(merged, owned)
  }

  return merged
}
