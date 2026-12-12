import { invokeNative, isTauriRuntime } from '../platform/native'
import { pushDebugLog } from './debug_logger'
import { buildLedgerEventKey, hasLedgerEntry } from './notification_event_ledger'
import { t } from './app_i18n'
import { isTeacherNotificationContext } from './notify_teacher_scope.js'
import type { CheckResult, NoticeItem } from './notify_center_types'
import {
  type NotifySettingsFull,
  chaoxingInboxStateKeyFor,
  mergeInboxDedupeIds,
  normalizeInboxDedupeState,
  nowIso,
  readJSON,
  resolveLoginMode,
  schoolInboxStateKeyFor,
  toSafeText,
  UNTRUSTED_DOWNGRADE_THRESHOLD,
  writeJSON
} from './notify_center_util.js'

export const isSchoolInboxItemRead = (item: unknown): boolean => {
  const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
  return !!(raw?.is_read ?? raw?.isRead)
}

// #1106：读取旧版/缺失快照时统一走 schema v2 归一化
// （initialized 缺失 → false、ids 非数组 → 空数组、streak 缺失 → 0）。
/** 收件箱去重快照的内部形态（含 #1106 的「连续不可信抓取」计数）。 */
interface InboxDedupeSnapshot {
  initialized: boolean
  ids: string[]
  untrustedStreak: number
}

const readInboxSnapshotByKey = (
  keyFor: (studentId: string) => string,
  studentId: string
): InboxDedupeSnapshot => {
  const state = normalizeInboxDedupeState(readJSON<unknown>(keyFor(studentId), null))
  return {
    initialized: state?.initialized ?? false,
    ids: state?.ids ?? [],
    untrustedStreak: state?.untrustedStreak ?? 0
  }
}

/** 对外保持旧形状：notify_center.markSchoolInboxNotified 只关心 initialized / ids。 */
const readInboxStateByKey = (
  keyFor: (studentId: string) => string,
  studentId: string
): { initialized: boolean; ids: string[] } => {
  const { initialized, ids } = readInboxSnapshotByKey(keyFor, studentId)
  return { initialized, ids }
}

export const readSchoolInboxState = (studentId: string): { initialized: boolean; ids: string[] } =>
  readInboxStateByKey(schoolInboxStateKeyFor, studentId)

const readSchoolInboxSnapshot = (studentId: string): InboxDedupeSnapshot =>
  readInboxSnapshotByKey(schoolInboxStateKeyFor, studentId)

// #715：学习通通知独立去重快照（与学校消息互不串扰）
const readChaoxingInboxSnapshot = (studentId: string): InboxDedupeSnapshot =>
  readInboxSnapshotByKey(chaoxingInboxStateKeyFor, studentId)

// ============================================================
// #1106：收件箱去重「基线规划」
// ------------------------------------------------------------
// 一次检查只回答三件事：本轮推不推、推哪些、快照写成什么。
// 关键约束（issue #1101 的根因）：
//   · ids 只增不减 —— 一次变短的抓取不得抹掉已知 id。旧实现用「本次抓到的
//     id」整体覆盖快照，学习通翻页中断 / 浅抓深抓切换 / 空结果都会把基线洗短，
//     下一次完整抓取便把短缺那段整段判成「新消息」→ 重登即爆炸式重发；
//   · 只有「可信完整抓取」才把 initialized 置 true（旧实现是只要抓成功就置位，
//     连空结果也置位 → 首次基线被永久点亮）；
//   · 连续 UNTRUSTED_DOWNGRADE_THRESHOLD 次不可信时一次性降级为「已初始化」，
//     避免某类账号永远拿不到完整抓取而彻底收不到通知；
//   · 只在「列表头部窗口」内判新 —— 新消息总在列表最前面，深抓补回来的历史
//     只会追加在尾部；对整个列表判新会让一次深抓（最多 1000 条）把历史全量
//     当成新消息（issue #1101 的另一条爆发路径）。
// ============================================================

/** #1106：单轮「新消息」判定只看列表前 N 条（新消息总在头部；尾部是历史回填）。 */
const MAX_NEW_INBOX_CANDIDATES = 50

interface InboxPlan {
  /** 本轮候选入队条目（已知 id / 已读已排除；ledger 去重由调用方完成）。 */
  candidates: unknown[]
  /** 需要写回的快照。 */
  nextState: InboxDedupeSnapshot
  /** 本轮是否为首次同步（只建基线、不推送）。 */
  baseline: boolean
  /** 是否触发了「连续不可信」降级。 */
  downgraded: boolean
}

/** #1106：抓取可信度。`complete` 缺失（旧 Rust / 门户旧语义）按可信处理，避免永不推送。 */
const isInboxFetchTrusted = (response: { complete?: unknown } | null | undefined): boolean => {
  const flag = response?.complete
  if (flag === undefined || flag === null) return true
  return !(flag === false || flag === 'false')
}

const planInboxSnapshot = (input: {
  items: unknown[]
  state: InboxDedupeSnapshot
  trusted: boolean
}): InboxPlan => {
  const { items, state, trusted } = input
  const allIds = items
    .map((item) => {
      const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      return toSafeText(raw?.id)
    })
    .filter(Boolean)
  // ids 只增：新 ∪ 旧（上限 INBOX_DEDUPE_ID_CAP，超出淘汰最旧）
  const mergedIds = mergeInboxDedupeIds(allIds, state.ids)

  if (!trusted) {
    const streak = state.untrustedStreak + 1
    if (streak < UNTRUSTED_DOWNGRADE_THRESHOLD) {
      // 不可信：不推进 initialized、不推送，**也不推进已知 id**。
      // 若在这里把本次抓到的 id 并入基线，抓到的新消息会被永久标成"已知"
      // 而再也没机会通知（静默丢通知）；下次可信抓取再来判新即可。
      return {
        candidates: [],
        nextState: { initialized: state.initialized, ids: state.ids, untrustedStreak: streak },
        baseline: state.initialized,
        downgraded: false
      }
    }
    // 降级护栏：连续多次不可信 → 把当前并集设为基线，恢复后续通知能力（本轮不推）
    return {
      candidates: [],
      nextState: { initialized: true, ids: mergedIds, untrustedStreak: 0 },
      baseline: true,
      downgraded: true
    }
  }

  const isFirstSync = !state.initialized
  const knownSet = new Set(state.ids)
  const candidates = isFirstSync
    ? []
    : items.slice(0, MAX_NEW_INBOX_CANDIDATES).filter((item) => {
        const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
        const id = toSafeText(raw?.id)
        if (!id || knownSet.has(id)) return false
        return !isSchoolInboxItemRead(item)
      })
  return {
    candidates,
    nextState: { initialized: true, ids: mergedIds, untrustedStreak: 0 },
    baseline: isFirstSync,
    downgraded: false
  }
}

/** 写回快照（schema v2）；与读取端的 normalizeInboxDedupeState 字段名保持一致。 */
const persistInboxSnapshot = (
  keyFor: (studentId: string) => string,
  studentId: string,
  next: InboxDedupeSnapshot
): void => {
  writeJSON(keyFor(studentId), {
    schema: 2,
    initialized: next.initialized,
    ids: next.ids,
    untrustedStreak: next.untrustedStreak,
    updated_at: nowIso()
  })
}

// #616：旧 Capacitor Headless 专用的 hbu_bg_* 后台预写函数已随 Headless 退役
// 整体删除；前台去重快照（schoolInboxStateKeyFor）继续生效。

const snapshotChaoxingNoticeCookie = async (loginMode: unknown): Promise<void> => {
  const mode = toSafeText(loginMode).toLowerCase()
  if (!mode.startsWith('chaoxing') || !isTauriRuntime()) return
  try {
    const cookies = await invokeNative('get_cookies')
    if (cookies) {
      localStorage.setItem('hbu_chaoxing_notice_cookie', String(cookies))
    }
  } catch {
    // ignore
  }
}

export interface SchoolInboxResult extends CheckResult {
  enabled: boolean
  total: number
  triggered: number
  source?: string
  checkedAt?: string
  baseline?: boolean
  reason?: string
  error?: string
}

export const checkSchoolInbox = async (
  studentId: string,
  settings: NotifySettingsFull,
  queue: NoticeItem[]
): Promise<SchoolInboxResult> => {
  const sid = toSafeText(studentId)
  // E3 #1023：教师通知由只读视图直接消费，不写入学生域去重快照 / ledger。
  if (isTeacherNotificationContext()) {
    return { success: true, enabled: false, total: 0, triggered: 0, reason: 'teacher-scope' }
  }
  if (!sid) {
    return { success: false, enabled: false, total: 0, triggered: 0, reason: 'missing-student-id' }
  }
  if (!settings.enableSchoolInbox) {
    return { success: true, enabled: false, total: 0, triggered: 0 }
  }
  if (!isTauriRuntime()) {
    return {
      success: false,
      enabled: true,
      total: 0,
      triggered: 0,
      error: t('notify.error.schoolInboxDesktopOnly')
    }
  }

  // #1103：学习通登录方式下，学习通列表由「学习通通知」渠道独占。
  // 旧实现两个渠道各拉同一份列表、各用自己的快照与 ledger domain 判定，
  // 同一条新消息会被弹两次（且去重状态互不相干，关掉一个开关也挡不住另一个）。
  //
  // 只在「学习通渠道确实在跑」时让位：若用户关掉了学习通通知开关，学校消息
  // 渠道必须接回这份来源，否则该账号会一条收件箱通知都收不到（静默漏推）。
  // 任一时刻只有一个渠道处理同一来源，所以不会重新引入双发。
  const loginMode = resolveLoginMode()
  const chaoxingChannelActive = !!settings.enableChaoxingInbox
  if (loginMode.toLowerCase().startsWith('chaoxing') && chaoxingChannelActive) {
    pushDebugLog('Notify', 'school inbox skipped: chaoxing source owned by chaoxing channel', 'debug', {
      loginMode
    })
    return {
      success: true,
      enabled: false,
      total: 0,
      triggered: 0,
      reason: 'chaoxing-source-owned-by-chaoxing-channel'
    }
  }

  try {
    const response = (await invokeNative('school_inbox_fetch', { loginMode })) as {
      items?: unknown[]
      source?: unknown
      fetchedAt?: unknown
      complete?: unknown
      offline?: unknown
    } | null
    const items = Array.isArray(response?.items) ? response.items : []
    const actualSource = toSafeText(response?.source).toLowerCase()
    const expectedSource = loginMode.toLowerCase().startsWith('chaoxing') ? 'chaoxing' : 'portal'

    // #1382：离线降级快照只供页面只读兜底，绝不参与新消息判定或推送
    if (response?.offline === true) {
      pushDebugLog('Notify', 'school inbox skipped: offline cache snapshot', 'debug', {
        source: actualSource,
        loginMode
      })
      return {
        success: true,
        enabled: true,
        total: items.length,
        triggered: 0,
        source: actualSource || expectedSource,
        checkedAt: toSafeText(response?.fetchedAt),
        baseline: false,
        reason: 'offline-snapshot'
      }
    }

    // #1382：严格校验响应来源，防止跨来源串台击穿本渠道去重基线
    if (actualSource && actualSource !== expectedSource) {
      pushDebugLog(
        'Notify',
        `school inbox skipped: source mismatch expected=${expectedSource} actual=${actualSource}`,
        'warn',
        { loginMode }
      )
      return {
        success: false,
        enabled: true,
        total: 0,
        triggered: 0,
        source: actualSource,
        reason: 'source-mismatch'
      }
    }

    const state = readSchoolInboxSnapshot(sid)
    // #1106：抓取是否可信 —— 旧实现不看完整性，任何「成功但变短」的抓取都会
    // 覆盖掉已知 id，下一次完整抓取便把短缺那段整段当成新消息。
    const trusted = isInboxFetchTrusted(response)
    const plan = planInboxSnapshot({ items, state, trusted })

    // #615：按 provider + message ID 生成稳定 eventKey 进统一 ledger 去重——
    // 后台（native school_message 事件）已通知过的消息，前台不再重复弹（#614 联动）。
    const notYetNotified = []
    for (const item of plan.candidates) {
      const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      const id = toSafeText(raw?.id)
      const eventKey = id ? buildLedgerEventKey('school-message', id) : ''
      if (eventKey && hasLedgerEntry(sid, eventKey)) continue
      notYetNotified.push({ item, eventKey })
    }

    for (const { item, eventKey } of notYetNotified) {
      const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      queue.push({
        title: toSafeText(raw?.title) || t('notify.notice.schoolTitle'),
        body: toSafeText(raw?.summary) || t('notify.notice.schoolBody'),
        targetView: 'notifications',
        eventKey: eventKey || undefined,
        domain: 'school-message'
      })
    }

    persistInboxSnapshot(schoolInboxStateKeyFor, sid, plan.nextState)
    await snapshotChaoxingNoticeCookie(loginMode)

    pushDebugLog(
      'Notify',
      `school inbox check done total=${items.length} trigger=${notYetNotified.length} first=${plan.baseline ? '1' : '0'} trusted=${trusted ? '1' : '0'} union=${plan.nextState.ids.length} downgraded=${plan.downgraded ? '1' : '0'}`,
      'info',
      { source: toSafeText(response?.source), loginMode }
    )

    return {
      success: true,
      enabled: true,
      total: items.length,
      triggered: notYetNotified.length,
      source: toSafeText(response?.source),
      checkedAt: toSafeText(response?.fetchedAt),
      baseline: plan.baseline
    }
  } catch (error) {
    const message = toSafeText((error as Error | undefined)?.message || error)
    pushDebugLog('Notify', `school inbox check failed: ${message}`, 'warn')
    return {
      success: false,
      enabled: true,
      total: 0,
      triggered: 0,
      error: message || t('notify.error.schoolInboxCheck')
    }
  }
}

// #715：「学习通通知」独立渠道——固定 chaoxing 源（复用 school_inbox_fetch 的
// loginMode 门控，与 ChaoxingInboxView 同一取数路径），与「学校消息」（教务）
// 并行检测；已读基线快照与 ledger domain 独立（chaoxing-inbox），互不串扰。
export const checkChaoxingInbox = async (
  studentId: string,
  settings: NotifySettingsFull,
  queue: NoticeItem[]
): Promise<SchoolInboxResult> => {
  const sid = toSafeText(studentId)
  // E3 #1023：教师身份不使用学习通渠道（教师端不提供学习通入口）。
  if (isTeacherNotificationContext()) {
    return { success: true, enabled: false, total: 0, triggered: 0, reason: 'teacher-scope' }
  }
  if (!sid) {
    return { success: false, enabled: false, total: 0, triggered: 0, reason: 'missing-student-id' }
  }
  if (!settings.enableChaoxingInbox) {
    return { success: true, enabled: false, total: 0, triggered: 0 }
  }
  if (!isTauriRuntime()) {
    return {
      success: false,
      enabled: true,
      total: 0,
      triggered: 0,
      error: t('notify.error.chaoxingClientOnly')
    }
  }

  try {
    const response = (await invokeNative('school_inbox_fetch', {
      loginMode: 'chaoxing'
    })) as {
      items?: unknown[]
      source?: unknown
      fetchedAt?: unknown
      complete?: unknown
      offline?: unknown
    } | null
    const items = Array.isArray(response?.items) ? response.items : []
    const actualSource = toSafeText(response?.source).toLowerCase()

    // #1382：离线快照不参与学习通新消息判定，避免历史快照被误判为新消息
    if (response?.offline === true) {
      pushDebugLog('Notify', 'chaoxing inbox skipped: offline cache snapshot', 'debug', {
        source: actualSource
      })
      return {
        success: true,
        enabled: true,
        total: items.length,
        triggered: 0,
        source: actualSource || 'chaoxing',
        checkedAt: toSafeText(response?.fetchedAt),
        baseline: false,
        reason: 'offline-snapshot'
      }
    }

    // #1382：学习通渠道只接受 chaoxing 来源，拒绝 portal 串台数据污染去重基线
    if (actualSource && actualSource !== 'chaoxing') {
      pushDebugLog(
        'Notify',
        `chaoxing inbox skipped: source mismatch expected=chaoxing actual=${actualSource}`,
        'warn'
      )
      return {
        success: false,
        enabled: true,
        total: 0,
        triggered: 0,
        source: actualSource,
        reason: 'source-mismatch'
      }
    }

    const state = readChaoxingInboxSnapshot(sid)
    // #1106：与「学校消息」同构 —— 只有可信完整抓取才推进 initialized；
    // 学习通翻页中断（complete=false）不再把部分列表当成完整基线。
    const trusted = isInboxFetchTrusted(response)
    const plan = planInboxSnapshot({ items, state, trusted })

    // ledger 去重：与「学校消息」的 domain 隔离（chaoxing-inbox），互不串扰
    const notYetNotified = []
    for (const item of plan.candidates) {
      const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      const id = toSafeText(raw?.id)
      const eventKey = id ? buildLedgerEventKey('chaoxing-inbox', id) : ''
      if (eventKey && hasLedgerEntry(sid, eventKey)) continue
      notYetNotified.push({ item, eventKey })
    }

    for (const { item, eventKey } of notYetNotified) {
      const raw = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
      queue.push({
        title: toSafeText(raw?.title) || t('notify.notice.chaoxingTitle'),
        body: toSafeText(raw?.summary) || t('notify.notice.chaoxingBody'),
        targetView: 'notifications',
        eventKey: eventKey || undefined,
        domain: 'chaoxing-inbox'
      })
    }

    persistInboxSnapshot(chaoxingInboxStateKeyFor, sid, plan.nextState)
    await snapshotChaoxingNoticeCookie('chaoxing')

    pushDebugLog(
      'Notify',
      `chaoxing inbox check done total=${items.length} trigger=${notYetNotified.length} first=${plan.baseline ? '1' : '0'} trusted=${trusted ? '1' : '0'} union=${plan.nextState.ids.length} downgraded=${plan.downgraded ? '1' : '0'}`,
      'info'
    )

    return {
      success: true,
      enabled: true,
      total: items.length,
      triggered: notYetNotified.length,
      source: toSafeText(response?.source) || 'chaoxing',
      checkedAt: toSafeText(response?.fetchedAt),
      baseline: plan.baseline
    }
  } catch (error) {
    const message = toSafeText((error as Error | undefined)?.message || error)
    pushDebugLog('Notify', `chaoxing inbox check failed: ${message}`, 'warn')
    return {
      success: false,
      enabled: true,
      total: 0,
      triggered: 0,
      error: message || t('notify.error.chaoxingCheck')
    }
  }
}
