// src/features/teacher/composables/useTeacherOneCode.ts
//
// 教师端一码通（#1358）状态编排组合函数。
//
// 职责：
//   1. 拉取一码通总览（`fetchTeacherOneCodeOverview`）：钱包聚合余额、实体/虚拟卡状态、
//      交易类型配置、校园通知、水电网费绑定状态；
//   2. 按需拉取本人交易流水（`fetchTeacherOneCodeTrades`）：支持余额明细 / 消费流水切换、
//      日期范围（快捷预设 + 自定义区间）与交易类型筛选；
//   3. 进程内快照缓存（5 分钟 TTL + 过期后台再验证 + 请求序号防串包）；
//   4. 校园通知已读标记仅保存在教师作用域本地存储，绝不发远端写请求。

import { computed, ref } from 'vue'

import {
  fetchTeacherOneCodeOverview,
  fetchTeacherOneCodeTrades
} from '../api/teacherApi'
import type {
  TeacherDataError,
  TeacherDataErrorKind,
  TeacherLoadState
} from '../types'
import {
  isTeacherOffline,
  resolveTeacherSyncStatus,
  type TeacherSyncStatus
} from '../cache/teacher_sync_status'
import {
  buildTeacherScopedKey,
  canPersistTeacherState,
  normalizeScopeAccountId
} from '../utils/teacher_scope'
import {
  buildTeacherOneCodeReadKey,
  computeUnreadNoticeCount,
  isValidOneCodeDate,
  normalizeTeacherOneCodeOverview,
  normalizeTeacherOneCodeTrades,
  resolveOneCodeDatePreset,
  shouldShowSubsidyHint,
  type TeacherOneCodeBalance,
  type TeacherOneCodeDatePreset,
  type TeacherOneCodeNotice,
  type TeacherOneCodeOverviewData,
  type TeacherOneCodeProfile,
  type TeacherOneCodeTradeDomain,
  type TeacherOneCodeTradesData,
  type TeacherOneCodeTradeTypeOption,
  type TeacherOneCodeUtilities
} from '../utils/teacherOneCodeNormalize'

/** 错误 kind → i18n key（视图按 key 渲染，不直出原始错误消息）。 */
export const teacherOneCodeErrorKey = (kind: TeacherDataErrorKind): string =>
  `teacher.error.${kind}`

// ────────────────────────────────────────────────────────────────
// 进程内快照缓存（5 分钟 TTL）
// ────────────────────────────────────────────────────────────────

interface OneCodeOverviewSnapshot {
  syncedAt: string
  data: TeacherOneCodeOverviewData
}

export const TEACHER_ONECODE_CACHE_TTL_MS = 5 * 60 * 1000
const ONECODE_SNAPSHOT_MAX_ENTRIES = 16
const overviewSnapshots = new Map<string, OneCodeOverviewSnapshot>()

const readOverviewSnapshot = (
  key: string,
  now: number = Date.now()
): { data: TeacherOneCodeOverviewData; syncedAt: string; stale: boolean } | null => {
  const snap = overviewSnapshots.get(key)
  if (!snap) return null
  const syncedAtMs = Date.parse(snap.syncedAt)
  const stale = !Number.isFinite(syncedAtMs) || now - syncedAtMs > TEACHER_ONECODE_CACHE_TTL_MS
  return { data: snap.data, syncedAt: snap.syncedAt, stale }
}

const writeOverviewSnapshot = (
  key: string,
  data: TeacherOneCodeOverviewData,
  syncedAt: string
): void => {
  overviewSnapshots.set(key, { syncedAt, data })
  while (overviewSnapshots.size > ONECODE_SNAPSHOT_MAX_ENTRIES) {
    const oldest = overviewSnapshots.keys().next().value
    if (oldest === undefined) break
    overviewSnapshots.delete(oldest)
  }
}

/** 清空教师一码通进程内快照（账号切换 / 登出或测试隔离时调用）。 */
export const clearTeacherOneCodeSnapshots = (): void => {
  overviewSnapshots.clear()
}

// ────────────────────────────────────────────────────────────────
// 校园通知本地已读存储（教师作用域隔离，绝不写服务端）
// ────────────────────────────────────────────────────────────────

const readLocalNoticeIds = (key: string): string[] => {
  if (!key) return []
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map((v) => String(v)).filter(Boolean) : []
  } catch {
    return []
  }
}

const writeLocalNoticeIds = (key: string, ids: string[]): void => {
  if (!key) return
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(ids))
  } catch {
    // 存储不可用时仅保留内存态
  }
}

export interface UseTeacherOneCodeOptions {
  /** 当前教师工号 getter（用于缓存与本地已读作用域隔离）。 */
  accountId?: () => string
}

const EMPTY_PROFILE: TeacherOneCodeProfile = {
  userName: '',
  idSerial: '',
  deptName: '',
  identityName: '',
  hasCard: false,
  hasVirCard: false,
  showPhysicalCard: false,
  showLossEntry: false
}

const EMPTY_BALANCE: TeacherOneCodeBalance = {
  available: false,
  total: null,
  totalText: '—',
  mainBalance: null,
  mainBalanceText: '—',
  subsidyBalance: null,
  subsidyBalanceText: '—',
  hasSubsidyWallet: false,
  wallets: []
}

const EMPTY_UTILITIES: TeacherOneCodeUtilities = {
  broadbandAvailable: false,
  broadband: null,
  waterElectricBound: false,
  waterElectricStatus: 'unbound',
  openEntries: [],
  rawTypes: []
}

export const useTeacherOneCode = (options: UseTeacherOneCodeOptions = {}) => {
  // 总览状态
  const overviewState = ref<TeacherLoadState<TeacherOneCodeOverviewData>>({
    status: 'idle',
    data: null,
    error: null
  })
  const overviewSeq = ref(0)
  const lastSuccessfulSyncAt = ref('')
  const fromCache = ref(false)
  const snapshotStale = ref(false)

  // 交易流水状态与筛选条件
  const initialRange = resolveOneCodeDatePreset('90d')
  const tradeDomain = ref<TeacherOneCodeTradeDomain>('balance')
  const datePreset = ref<TeacherOneCodeDatePreset>('90d')
  const startDate = ref(initialRange.startDate)
  const endDate = ref(initialRange.endDate)
  const selectedTradeType = ref('')
  const tradesState = ref<TeacherLoadState<TeacherOneCodeTradesData>>({
    status: 'idle',
    data: null,
    error: null
  })
  const tradesSeq = ref(0)

  // 校园通知本地已读集合
  const localReadIds = ref<Set<string>>(new Set())

  const accountId = computed(() => normalizeScopeAccountId(options.accountId?.() ?? ''))
  const scopeKey = computed(() => buildTeacherScopedKey('onecode', accountId.value, 'all'))
  const snapshotKey = computed(() =>
    canPersistTeacherState(accountId.value) ? scopeKey.value : ''
  )
  const noticeReadKey = computed(() => buildTeacherOneCodeReadKey(accountId.value))

  // 派生视图模型
  const overview = computed(() => overviewState.value.data)
  const profile = computed<TeacherOneCodeProfile>(() => overview.value?.profile ?? EMPTY_PROFILE)
  const balance = computed<TeacherOneCodeBalance>(() => overview.value?.balance ?? EMPTY_BALANCE)
  const utilities = computed<TeacherOneCodeUtilities>(() => overview.value?.utilities ?? EMPTY_UTILITIES)
  const showSubsidyHint = computed(() => shouldShowSubsidyHint(balance.value))
  const sectionErrors = computed(() => overview.value?.sectionErrors ?? {})

  const currentTradeTypeOptions = computed<TeacherOneCodeTradeTypeOption[]>(() => {
    const cfg = overview.value?.tradeConfig
    if (!cfg) return []
    return tradeDomain.value === 'consume' ? cfg.consumeTypes : cfg.balanceTypes
  })

  const notices = computed<TeacherOneCodeNotice[]>(() =>
    (overview.value?.notices.items ?? []).map((item) => ({
      ...item,
      isRead: item.isRead || localReadIds.value.has(item.id)
    }))
  )

  const unreadNoticeCount = computed(() =>
    computeUnreadNoticeCount(
      overview.value?.notices.items ?? [],
      localReadIds.value,
      overview.value?.notices.unreadCount ?? 0
    )
  )

  const isLoading = computed(() => overviewState.value.status === 'loading')
  const isError = computed(() => overviewState.value.status === 'error')
  const hasOverviewData = computed(() => overviewState.value.data !== null)
  const errorKey = computed(() =>
    overviewState.value.error ? teacherOneCodeErrorKey(overviewState.value.error.kind) : ''
  )

  const tradesLoading = computed(() => tradesState.value.status === 'loading')
  const tradesError = computed<TeacherDataError | null>(() => tradesState.value.error)
  const tradesErrorKey = computed(() =>
    tradesState.value.error ? teacherOneCodeErrorKey(tradesState.value.error.kind) : ''
  )
  const tradesData = computed(() => tradesState.value.data)

  const syncStatus = computed<TeacherSyncStatus>(() =>
    resolveTeacherSyncStatus({
      phase: overviewState.value.status,
      hasData: hasOverviewData.value,
      fromCache: fromCache.value,
      stale: snapshotStale.value,
      hasSyncTime: Boolean(lastSuccessfulSyncAt.value),
      offline: isTeacherOffline(),
      errorKind: overviewState.value.error?.kind ?? null
    })
  )

  const loadLocalReadIds = (): void => {
    localReadIds.value = new Set(readLocalNoticeIds(noticeReadKey.value))
  }

  /** 仅本地标记通知已读，绝不发远端写请求。 */
  const markNoticeLocalRead = (noticeId: string): void => {
    const id = String(noticeId || '').trim()
    if (!id) return
    const next = new Set(localReadIds.value)
    next.add(id)
    localReadIds.value = next
    writeLocalNoticeIds(noticeReadKey.value, [...next])
  }

  const isNoticeRead = (notice: TeacherOneCodeNotice): boolean =>
    notice.isRead || localReadIds.value.has(notice.id)

  const revalidateOverview = async (
    scope: string,
    account: string,
    key: string
  ): Promise<void> => {
    const seq = ++overviewSeq.value
    overviewState.value = {
      status: 'loading',
      data: overviewState.value.data,
      error: null
    }
    const result = await fetchTeacherOneCodeOverview({ scope: account })
    if (seq !== overviewSeq.value || scope !== scopeKey.value) return

    if (result.status === 'ready' && result.data) {
      const normalized = normalizeTeacherOneCodeOverview(result.data)
      const syncedAt = new Date().toISOString()
      lastSuccessfulSyncAt.value = syncedAt
      fromCache.value = false
      snapshotStale.value = false
      if (key) writeOverviewSnapshot(key, normalized, syncedAt)
      overviewState.value = { status: 'ready', data: normalized, error: null }
      return
    }

    if (result.status === 'empty') {
      lastSuccessfulSyncAt.value = new Date().toISOString()
      fromCache.value = false
      snapshotStale.value = false
      overviewState.value = {
        status: 'empty',
        data: null,
        error: { kind: 'empty', message: '' }
      }
      return
    }

    overviewState.value = {
      status: 'error',
      data: overviewState.value.data,
      error: result.error
    }
  }

  /** 加载总览（优先命中未过期快照）。 */
  const loadOverview = async (opts: { force?: boolean } = {}): Promise<void> => {
    loadLocalReadIds()
    const scope = scopeKey.value
    const account = accountId.value
    const key = snapshotKey.value

    if (!opts.force && key) {
      const snap = readOverviewSnapshot(key)
      if (snap) {
        lastSuccessfulSyncAt.value = snap.syncedAt
        fromCache.value = true
        snapshotStale.value = snap.stale
        overviewState.value = { status: 'ready', data: snap.data, error: null }
        if (!snap.stale) return
      }
    }
    await revalidateOverview(scope, account, key)
  }

  /** 拉取当前筛选条件下的本人交易流水。 */
  const loadTrades = async (): Promise<void> => {
    const seq = ++tradesSeq.value
    const scope = scopeKey.value
    const account = accountId.value
    tradesState.value = {
      status: 'loading',
      data: tradesState.value.data,
      error: null
    }

    const validStart = isValidOneCodeDate(startDate.value) ? startDate.value : undefined
    const validEnd = isValidOneCodeDate(endDate.value) ? endDate.value : undefined
    const result = await fetchTeacherOneCodeTrades(
      {
        domain: tradeDomain.value,
        startDate: validStart,
        endDate: validEnd,
        tradeType: selectedTradeType.value || undefined,
        pageNo: 1,
        pageSize: 50
      },
      { scope: account }
    )
    if (seq !== tradesSeq.value || scope !== scopeKey.value) return

    if (result.status === 'ready' && result.data) {
      const normalized = normalizeTeacherOneCodeTrades(result.data)
      tradesState.value = { status: 'ready', data: normalized, error: null }
      return
    }
    if (result.status === 'empty') {
      tradesState.value = {
        status: 'empty',
        data: null,
        error: { kind: 'empty', message: '' }
      }
      return
    }
    tradesState.value = {
      status: 'error',
      data: tradesState.value.data,
      error: result.error
    }
  }

  /** 切换流水域（余额明细 / 消费流水），重置交易类型筛选并重新拉取。 */
  const setTradeDomain = async (domain: TeacherOneCodeTradeDomain): Promise<void> => {
    if (tradeDomain.value === domain && tradesState.value.status !== 'idle') return
    tradeDomain.value = domain
    selectedTradeType.value = ''
    await loadTrades()
  }

  /** 应用快捷日期范围并重新拉取流水。 */
  const setDatePreset = async (preset: TeacherOneCodeDatePreset): Promise<void> => {
    datePreset.value = preset
    if (preset !== 'custom') {
      const range = resolveOneCodeDatePreset(preset)
      startDate.value = range.startDate
      endDate.value = range.endDate
      await loadTrades()
    }
  }

  /** 应用自定义日期区间并拉取流水。 */
  const applyCustomDateRange = async (start: string, end: string): Promise<void> => {
    if (!isValidOneCodeDate(start) || !isValidOneCodeDate(end)) return
    datePreset.value = 'custom'
    startDate.value = start <= end ? start : end
    endDate.value = start <= end ? end : start
    await loadTrades()
  }

  /** 切换交易类型筛选并重新拉取。 */
  const setTradeType = async (tradeType: string): Promise<void> => {
    selectedTradeType.value = tradeType
    await loadTrades()
  }

  /** 初始加载：总览与首屏流水并行拉取。 */
  const loadInitial = async (): Promise<void> => {
    await Promise.all([loadOverview(), loadTrades()])
  }

  /** 强制刷新总览与当前流水。 */
  const refreshAll = async (): Promise<void> => {
    await Promise.all([loadOverview({ force: true }), loadTrades()])
  }

  return {
    accountId,
    scopeKey,
    overviewState,
    overview,
    profile,
    balance,
    utilities,
    showSubsidyHint,
    sectionErrors,
    notices,
    unreadNoticeCount,
    isLoading,
    isError,
    hasOverviewData,
    errorKey,
    lastSuccessfulSyncAt,
    fromCache,
    snapshotStale,
    syncStatus,
    tradeDomain,
    datePreset,
    startDate,
    endDate,
    selectedTradeType,
    currentTradeTypeOptions,
    tradesState,
    tradesData,
    tradesLoading,
    tradesError,
    tradesErrorKey,
    loadOverview,
    loadTrades,
    loadInitial,
    refreshAll,
    setTradeDomain,
    setDatePreset,
    applyCustomDateRange,
    setTradeType,
    markNoticeLocalRead,
    isNoticeRead
  }
}
