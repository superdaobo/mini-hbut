// src/features/teacher/composables/useTeacherCampusCode.ts
//
// 教师端一码通校园码只读展示组合函数（#1360）。
//
// 职责：
//   1. 调用 `fetchTeacherCampusCode` 获取后端归一后的只读快照（来自三个只读接口：
//      `/server/user/info`、`/server/virtualCard/config`、`/server/virtualCard/getTicketInfo`）；
//   2. 严格区分「未开通虚拟卡（hasVirCard === false）」与「已开通」，以及
//      「无实体校园卡（hasCard === false）时隐藏实体卡务入口」的视图门禁；
//   3. 按教师工号作用域隔离进程内快照缓存，丢弃过期/串号响应，维护诚实同步状态。
//
// 安全红线：
//   - 严格只读：不生成付款码、不发起任何支付/扣款操作；
//   - 禁止写入 localStorage/sessionStorage/indexedDB，快照仅驻留进程内 Map。

import { computed, ref } from 'vue'

import { fetchTeacherCampusCode } from '../api/teacherApi'
import type { TeacherDataErrorKind, TeacherLoadState } from '../types'
import { asArray, asRecord, asString, normalizeTeacherText } from '../utils/normalizeTeacherData'
import {
  buildTeacherScopedKey,
  canPersistTeacherState,
  normalizeScopeAccountId
} from '../utils/teacher_scope'
import {
  isTeacherOffline,
  resolveTeacherSyncStatus,
  type TeacherSyncStatus
} from '../cache/teacher_sync_status'

/** 错误 kind → i18n key（视图按 key 取词，不直接裸展示原始错误文本）。 */
export const teacherCampusCodeErrorKey = (kind: TeacherDataErrorKind): string =>
  `teacher.error.${kind}`

/** 票据只读元数据中需要二次防御性过滤的敏感键片段（小写匹配）。 */
const SENSITIVE_TICKET_META_KEYS = [
  'token',
  'secret',
  'password',
  'passwd',
  'sign',
  'auth',
  'cookie',
  'barcode',
  'qrvalue',
  'codevalue',
  'ticketcode',
  'pay'
] as const

/** 单条安全票据只读元数据。 */
export interface TeacherCampusCodeTicketMetaItem {
  key: string
  value: string
}

/** 教师端一码通校园码只读视图模型。 */
export interface TeacherCampusCodeData {
  /** 固定只读标识（绝不提供付款码生成或支付能力）。 */
  readOnly: true
  /** 上游 `qrcodeStatus` 原始状态文本（缺失为空串）。 */
  qrcodeStatus: string
  /** 校园码是否处于启用/可用状态（null 表示上游未返回可判定的状态）。 */
  qrcodeEnabled: boolean | null
  /** 是否开通虚拟校园卡（`hasVirCard`；false 时前端展示未开通友好空态）。 */
  hasVirCard: boolean | null
  /** 是否持有实体校园卡（`hasCard`；false 时明确隐藏任何实体卡务入口）。 */
  hasCard: boolean | null
  /** 岗位/身份名称（`positionName`）。 */
  positionName: string
  /** 是否支持离线/高能模式（`enableOffline`）。 */
  enableOffline: boolean | null
  /** 校园码刷新周期（秒，`refreshSecond`，如 60；null 表示未返回）。 */
  refreshSecond: number | null
  /** 票据只读状态信息是否可用。 */
  ticketAvailable: boolean
  /** 票据只读状态文本。 */
  ticketStatus: string
  /** 票据类型名称。 */
  ticketType: string
  /** 票据有效期文本。 */
  expireTime: string
  /** 票据剩余次数（非负整数或 null）。 */
  remainingCount: number | null
  /** 经敏感字段过滤后的票据只读扩展信息列表。 */
  ticketMeta: TeacherCampusCodeTicketMetaItem[]
  /** 非致命次级接口降级提示（仅用于状态感知，不裸展上游原文）。 */
  partialWarnings: string[]
}

/** 严格解析可选布尔标志（兼容 bool / 0 / 1 / 'true' / 'false'；未知值返回 null）。 */
export const parseOptionalBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (value === 1) return true
    if (value === 0) return false
    return null
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase()
    if (['true', '1', 'yes', 'y', 'on', 'open', 'enabled'].includes(lower)) return true
    if (['false', '0', 'no', 'n', 'off', 'closed', 'disabled'].includes(lower)) return false
  }
  return null
}

/** 解析正整数（用于 `refreshSecond` 刷新周期；<=0 或非法值返回 null）。 */
export const parsePositiveInteger = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value)
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed)
  }
  return null
}

/** 解析非负整数（用于票据剩余次数）。 */
const parseNonNegativeInteger = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value)
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim())
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed)
  }
  return null
}

const isSensitiveTicketMetaKey = (key: string): boolean => {
  const lower = key.toLowerCase()
  return SENSITIVE_TICKET_META_KEYS.some((needle) => lower.includes(needle))
}

/** 是否允许展示实体卡务入口：仅当 `hasCard === true` 时返回 true；`false` 或未知一律隐藏。 */
export const shouldShowPhysicalCardEntry = (
  data: Pick<TeacherCampusCodeData, 'hasCard'> | null | undefined
): boolean => data?.hasCard === true

/** 当前教师是否明确未开通虚拟校园卡（`hasVirCard === false`）。 */
export const isVirtualCardUnactivated = (
  data: Pick<TeacherCampusCodeData, 'hasVirCard'> | null | undefined
): boolean => data?.hasVirCard === false

/** 将后端返回的只读快照归一为前端强类型视图模型（不臆造缺失字段）。 */
export const normalizeCampusCodePayload = (raw: unknown): TeacherCampusCodeData => {
  const record = asRecord(raw)
  const qrcodeStatus = normalizeTeacherText(record.qrcodeStatus)
  const qrcodeEnabled =
    parseOptionalBoolean(record.qrcodeEnabled) ?? parseOptionalBoolean(record.qrcodeStatus)
  const hasVirCard = parseOptionalBoolean(record.hasVirCard)
  const hasCard = parseOptionalBoolean(record.hasCard)
  const positionName = normalizeTeacherText(record.positionName)
  const enableOffline = parseOptionalBoolean(record.enableOffline)
  const refreshSecond = parsePositiveInteger(record.refreshSecond)

  const ticketStatus = normalizeTeacherText(record.ticketStatus)
  const ticketType = normalizeTeacherText(record.ticketType)
  const expireTime = normalizeTeacherText(record.expireTime)
  const remainingCount = parseNonNegativeInteger(record.remainingCount)

  const rawMeta = asRecord(record.ticketMeta)
  const ticketMeta: TeacherCampusCodeTicketMetaItem[] = []
  for (const [key, val] of Object.entries(rawMeta)) {
    if (!key || isSensitiveTicketMetaKey(key)) continue
    if (typeof val === 'string' && val.trim() !== '') {
      ticketMeta.push({ key, value: normalizeTeacherText(val) })
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      ticketMeta.push({ key, value: String(val) })
    } else if (typeof val === 'boolean') {
      ticketMeta.push({ key, value: val ? 'true' : 'false' })
    }
  }

  const ticketAvailable =
    parseOptionalBoolean(record.ticketAvailable) === true ||
    Boolean(ticketStatus || ticketType || expireTime || remainingCount !== null || ticketMeta.length > 0)

  const partialWarnings = asArray(record.partialWarnings)
    .map((item) => asString(item))
    .filter(Boolean)

  return {
    readOnly: true,
    qrcodeStatus,
    qrcodeEnabled,
    hasVirCard,
    hasCard,
    positionName,
    enableOffline,
    refreshSecond,
    ticketAvailable,
    ticketStatus,
    ticketType,
    expireTime,
    remainingCount,
    ticketMeta,
    partialWarnings
  }
}

// ────────────────────────────────────────────────────────────────
// 进程内快照缓存（TTL 60 秒；按账号作用域隔离，登出可整体清空）
// ────────────────────────────────────────────────────────────────

interface CampusCodeSnapshot {
  syncedAt: string
  data: TeacherCampusCodeData
}

/** 快照缓存 TTL：60 秒（与常见校园码刷新周期一致）。 */
export const CAMPUS_CODE_CACHE_TTL_MS = 60 * 1000

const campusCodeSnapshots = new Map<string, CampusCodeSnapshot>()
const CAMPUS_CODE_SNAPSHOT_MAX_ENTRIES = 32

const readCampusCodeSnapshot = (
  key: string,
  now: number = Date.now()
): { data: TeacherCampusCodeData; syncedAt: string; stale: boolean } | null => {
  const snapshot = campusCodeSnapshots.get(key)
  if (!snapshot) return null
  const syncedAtMs = Date.parse(snapshot.syncedAt)
  const stale = !Number.isFinite(syncedAtMs) || now - syncedAtMs > CAMPUS_CODE_CACHE_TTL_MS
  return { data: snapshot.data, syncedAt: snapshot.syncedAt, stale }
}

const writeCampusCodeSnapshot = (
  key: string,
  data: TeacherCampusCodeData,
  syncedAt: string
): void => {
  campusCodeSnapshots.set(key, { syncedAt, data })
  while (campusCodeSnapshots.size > CAMPUS_CODE_SNAPSHOT_MAX_ENTRIES) {
    const oldest = campusCodeSnapshots.keys().next().value
    if (oldest === undefined) break
    campusCodeSnapshots.delete(oldest)
  }
}

/** 清空本模块全部进程内快照（账号切换 / 登出 / 单测隔离时调用）。 */
export const clearTeacherCampusCodeSnapshots = (): void => {
  campusCodeSnapshots.clear()
}

export interface UseTeacherCampusCodeOptions {
  /** 当前教师工号 getter；用于作用域键隔离不同账号的进程内快照。 */
  accountId?: () => string
}

export const useTeacherCampusCode = (options: UseTeacherCampusCodeOptions = {}) => {
  const state = ref<TeacherLoadState<TeacherCampusCodeData>>({
    status: 'idle',
    data: null,
    error: null
  })

  const requestSeq = ref(0)
  const lastSuccessfulSyncAt = ref('')
  const fromCache = ref(false)
  const snapshotStale = ref(false)

  const accountId = computed(() => normalizeScopeAccountId(options.accountId?.() ?? ''))
  const scopeKey = computed(() =>
    buildTeacherScopedKey('campus-code', accountId.value, 'all')
  )
  const snapshotKey = computed(() =>
    canPersistTeacherState(accountId.value) ? scopeKey.value : ''
  )

  const data = computed<TeacherCampusCodeData | null>(() => state.value.data)
  const hasData = computed(() => state.value.data !== null)
  /** 明确未开通虚拟校园卡（`hasVirCard === false`）。 */
  const virtualCardUnactivated = computed(() => isVirtualCardUnactivated(state.value.data))
  /** 是否允许展示实体卡务区块（`hasCard === false` 或未知时严格隐藏）。 */
  const showPhysicalCardSection = computed(() => shouldShowPhysicalCardEntry(state.value.data))

  const isLoading = computed(() => state.value.status === 'loading')
  const isEmpty = computed(() => state.value.status === 'empty')
  const isReady = computed(() => state.value.status === 'ready')
  const isError = computed(() => state.value.status === 'error')
  const errorKind = computed<TeacherDataErrorKind | null>(() => state.value.error?.kind ?? null)
  const errorKey = computed(() =>
    state.value.error ? teacherCampusCodeErrorKey(state.value.error.kind) : ''
  )

  const syncStatus = computed<TeacherSyncStatus>(() =>
    resolveTeacherSyncStatus({
      phase: state.value.status,
      hasData: state.value.data !== null,
      fromCache: fromCache.value,
      stale: snapshotStale.value,
      hasSyncTime: Boolean(lastSuccessfulSyncAt.value),
      offline: isTeacherOffline(),
      errorKind: errorKind.value
    })
  )

  const applySnapshot = (snapshot: CampusCodeSnapshot, stale: boolean): void => {
    lastSuccessfulSyncAt.value = snapshot.syncedAt
    fromCache.value = true
    snapshotStale.value = stale
    state.value = { status: 'ready', data: snapshot.data, error: null }
  }

  const revalidate = async (scope: string, account: string, key: string): Promise<void> => {
    const seq = ++requestSeq.value
    state.value = { status: 'loading', data: state.value.data, error: null }
    const result = await fetchTeacherCampusCode({ scope: account })
    if (seq !== requestSeq.value || scope !== scopeKey.value) return

    if (result.status === 'ready' && result.data) {
      const normalized = normalizeCampusCodePayload(result.data)
      const syncedAt = new Date().toISOString()
      lastSuccessfulSyncAt.value = syncedAt
      fromCache.value = false
      snapshotStale.value = false
      if (key) writeCampusCodeSnapshot(key, normalized, syncedAt)
      state.value = { status: 'ready', data: normalized, error: null }
      return
    }

    if (result.status === 'empty') {
      lastSuccessfulSyncAt.value = new Date().toISOString()
      fromCache.value = false
      snapshotStale.value = false
      state.value = { status: 'empty', data: null, error: { kind: 'empty', message: '' } }
      return
    }

    state.value = { status: 'error', data: state.value.data, error: result.error }
  }

  const load = async (opts: { force?: boolean } = {}): Promise<void> => {
    const scope = scopeKey.value
    const account = accountId.value
    const key = snapshotKey.value
    if (!opts.force && key) {
      const snapshot = readCampusCodeSnapshot(key)
      if (snapshot) {
        applySnapshot({ syncedAt: snapshot.syncedAt, data: snapshot.data }, snapshot.stale)
        if (!snapshot.stale) return
      }
    }
    await revalidate(scope, account, key)
  }

  /** 强制绕过缓存重新拉取。 */
  const retry = (): Promise<void> => load({ force: true })

  return {
    accountId,
    scopeKey,
    state,
    data,
    hasData,
    virtualCardUnactivated,
    showPhysicalCardSection,
    isLoading,
    isEmpty,
    isReady,
    isError,
    errorKind,
    errorKey,
    lastSuccessfulSyncAt,
    fromCache,
    snapshotStale,
    syncStatus,
    load,
    retry
  }
}
