// src/features/teacher/utils/teacherOneCodeNormalize.ts
//
// 教师端一码通（#1358）纯领域类型与数据归一化工具。
//
// 职责与安全边界：
//   1. **钱包聚合兜底**：展示总余额与各钱包分项（含补助钱包），全程以整数「分」做兜底汇总；
//   2. **无实体卡强制隐藏**：`hasCard !== true` 时强制 `showPhysicalCard = false`、`showLossEntry = false`；
//   3. **仅网费开放**：`utilities.openEntries` 仅保留 `code === 'broadband'`，绝不放行未绑定水电；
//   4. **通知纯文本清洗**：所有通知标题/摘要/正文经 `stripTeacherHtml` 剥离危险标记；
//   5. **本地已读隔离**：教师已读键通过 `buildTeacherScopedKey` 按工号隔离，缺失工号 fail-closed。

import {
  asArray,
  asNumber,
  asRecord,
  asString,
  normalizeTeacherText,
  stripTeacherHtml
} from './normalizeTeacherData'
import { buildTeacherScopedKey, canPersistTeacherState } from './teacher_scope'

/** 单个一码通钱包分项。 */
export interface TeacherOneCodeWallet {
  code: string
  name: string
  balance: number
  balanceText: string
  isPrimary: boolean
  isSubsidy: boolean
}

/** 教师一码通基础资料（只读）。 */
export interface TeacherOneCodeProfile {
  userName: string
  idSerial: string
  deptName: string
  identityName: string
  /** 是否有实体校园卡（false 时隐藏一切实体卡/挂失入口）。 */
  hasCard: boolean
  /** 是否有虚拟一码通卡。 */
  hasVirCard: boolean
  /** 视图层派生：是否允许展示实体卡信息（仅 `hasCard === true` 时为 true）。 */
  showPhysicalCard: boolean
  /** 视图层派生：是否允许展示挂失入口（仅 `hasCard === true` 时为 true）。 */
  showLossEntry: boolean
}

/** 教师一码通聚合余额。 */
export interface TeacherOneCodeBalance {
  available: boolean
  total: number | null
  totalText: string
  mainBalance: number | null
  mainBalanceText: string
  subsidyBalance: number | null
  subsidyBalanceText: string
  hasSubsidyWallet: boolean
  wallets: TeacherOneCodeWallet[]
}

/** 交易类型筛选选项（来自 `POST /server/user/tradeListConfig`）。 */
export interface TeacherOneCodeTradeTypeOption {
  value: string
  label: string
}

/** 校园通知条目（来自 `POST /server/home/noticeList`）。 */
export interface TeacherOneCodeNotice {
  id: string
  title: string
  summary: string
  content: string
  publishTime: string
  isRead: boolean
}

/** 可开放的缴费入口（#1358：教师仅开放已绑定网费 `broadband`）。 */
export interface TeacherOneCodeUtilityEntry {
  code: 'broadband'
  name: string
}

/** 原始缴费类型描述（只读展示绑定状态）。 */
export interface TeacherOneCodeUtilityRawType {
  code: string
  name: string
  kind: 'broadband' | 'electric' | 'water' | 'other'
  bound: boolean | null
}

/** 水电网费状态（明确区分水电未绑定与网费已绑定）。 */
export interface TeacherOneCodeUtilities {
  broadbandAvailable: boolean
  broadband: TeacherOneCodeUtilityEntry | null
  waterElectricBound: boolean
  waterElectricStatus: 'bound' | 'unbound'
  openEntries: TeacherOneCodeUtilityEntry[]
  rawTypes: TeacherOneCodeUtilityRawType[]
}

/** 一码通总览聚合模型。 */
export interface TeacherOneCodeOverviewData {
  profile: TeacherOneCodeProfile
  balance: TeacherOneCodeBalance
  tradeConfig: {
    balanceTypes: TeacherOneCodeTradeTypeOption[]
    consumeTypes: TeacherOneCodeTradeTypeOption[]
  }
  notices: {
    items: TeacherOneCodeNotice[]
    unreadCount: number
  }
  utilities: TeacherOneCodeUtilities
  sectionErrors: Record<string, string>
}

/** 流水域：余额明细（`balanceTradeList`）或消费流水（`tradeList`）。 */
export type TeacherOneCodeTradeDomain = 'balance' | 'consume'

/** 快捷日期范围预设。 */
export type TeacherOneCodeDatePreset = '30d' | '90d' | '365d' | 'custom'

/** 单条本人交易流水。 */
export interface TeacherOneCodeTradeItem {
  id: string
  date: string
  amount: number
  amountText: string
  isIncome: boolean
  merchantName: string
  summary: string
  balanceAfter: string | null
  tradeType: string
  walletName: string
  domain: TeacherOneCodeTradeDomain
}

/** 交易流水查询载荷。 */
export interface TeacherOneCodeTradesData {
  domain: TeacherOneCodeTradeDomain
  startDate: string
  endDate: string
  tradeType: string
  pageNo: number
  pageSize: number
  total: number
  summary: {
    income: number
    incomeText: string
    expense: number
    expenseText: string
  }
  items: TeacherOneCodeTradeItem[]
}

const toCents = (value: number): number => Math.round(value * 100)

const centsToYuan = (cents: number): number => cents / 100

/** 金额格式化：无有效数值时一律显示「—」（不伪造 0.00）。 */
export const formatOneCodeAmount = (value: number | null | undefined): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value.toFixed(2)
}

const parseStrictBoolean = (value: unknown): boolean => value === true

const normalizeWallet = (raw: unknown, index: number): TeacherOneCodeWallet | null => {
  const rec = asRecord(raw)
  const balance = asNumber(rec.balance)
  if (balance === undefined) return null
  const isSubsidy = rec.isSubsidy === true
  const isPrimary = !isSubsidy && rec.isPrimary === true
  const code = asString(rec.code) || `wallet_${index + 1}`
  const name = normalizeTeacherText(rec.name) || code
  const balanceText = asString(rec.balanceText) || formatOneCodeAmount(balance)
  return {
    code,
    name,
    balance,
    balanceText,
    isPrimary,
    isSubsidy
  }
}

const normalizeTradeTypeOption = (raw: unknown): TeacherOneCodeTradeTypeOption | null => {
  const rec = asRecord(raw)
  const value = asString(rec.value)
  if (!value || value.includes(',')) return null
  const label = normalizeTeacherText(rec.label) || value
  return { value, label }
}

const normalizeNotice = (raw: unknown, index: number): TeacherOneCodeNotice | null => {
  const rec = asRecord(raw)
  const title = stripTeacherHtml(rec.title)
  const summary = stripTeacherHtml(rec.summary)
  const content = stripTeacherHtml(rec.content) || summary
  if (!title && !summary && !content) return null
  const publishTime = asString(rec.publishTime)
  const id = asString(rec.id) || `notice|${publishTime}|${title}|${index}`
  return {
    id,
    title,
    summary: summary || content.slice(0, 120),
    content,
    publishTime,
    isRead: rec.isRead !== false
  }
}

const normalizeUtilityKind = (value: unknown): TeacherOneCodeUtilityRawType['kind'] => {
  const text = asString(value).toLowerCase()
  if (text === 'broadband' || text === 'electric' || text === 'water') return text
  return 'other'
}

/** 归一化教师一码通总览载荷。 */
export const normalizeTeacherOneCodeOverview = (raw: unknown): TeacherOneCodeOverviewData => {
  const root = asRecord(raw)

  // 1) 身份与卡状态：严格 fail-closed，hasCard !== true 时隐藏任何实体卡与挂失入口
  const profileRec = asRecord(root.profile)
  const hasCard = parseStrictBoolean(profileRec.hasCard)
  const hasVirCard = parseStrictBoolean(profileRec.hasVirCard)
  const profile: TeacherOneCodeProfile = {
    userName: normalizeTeacherText(profileRec.userName),
    idSerial: asString(profileRec.idSerial),
    deptName: normalizeTeacherText(profileRec.deptName),
    identityName: normalizeTeacherText(profileRec.identityName),
    hasCard,
    hasVirCard,
    showPhysicalCard: hasCard,
    showLossEntry: hasCard
  }

  // 2) 钱包聚合余额（若后端未直接填汇总，则按整数分聚合 wallets[]）
  const balRec = asRecord(root.balance)
  const wallets = asArray(balRec.wallets)
    .map(normalizeWallet)
    .filter((item): item is TeacherOneCodeWallet => item !== null)

  let balance: TeacherOneCodeBalance
  if (wallets.length === 0 && balRec.available !== true) {
    balance = {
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
  } else {
    const totalFromWallets =
      wallets.length > 0
        ? centsToYuan(wallets.reduce((sum, wallet) => sum + toCents(wallet.balance), 0))
        : null
    const total = asNumber(balRec.total) ?? totalFromWallets

    const primaryWallets = wallets.filter((wallet) => wallet.isPrimary)
    const mainFromWallets =
      primaryWallets.length > 0
        ? centsToYuan(primaryWallets.reduce((sum, wallet) => sum + toCents(wallet.balance), 0))
        : null
    const mainBalance = asNumber(balRec.mainBalance) ?? mainFromWallets

    const subsidyWallets = wallets.filter((wallet) => wallet.isSubsidy)
    const hasSubsidyWallet = balRec.hasSubsidyWallet === true || subsidyWallets.length > 0
    const subsidyFromWallets =
      subsidyWallets.length > 0
        ? centsToYuan(subsidyWallets.reduce((sum, wallet) => sum + toCents(wallet.balance), 0))
        : null
    const subsidyBalance = hasSubsidyWallet ? (asNumber(balRec.subsidyBalance) ?? subsidyFromWallets) : null

    balance = {
      available: total !== null || wallets.length > 0,
      total,
      totalText: asString(balRec.totalText) || formatOneCodeAmount(total),
      mainBalance,
      mainBalanceText:
        mainBalance !== null
          ? asString(balRec.mainBalanceText) || formatOneCodeAmount(mainBalance)
          : '—',
      subsidyBalance,
      subsidyBalanceText:
        subsidyBalance !== null
          ? asString(balRec.subsidyBalanceText) || formatOneCodeAmount(subsidyBalance)
          : '—',
      hasSubsidyWallet,
      wallets
    }
  }

  // 3) 交易类型字典
  const cfgRec = asRecord(root.tradeConfig)
  const balanceTypes = asArray(cfgRec.balanceTypes)
    .map(normalizeTradeTypeOption)
    .filter((item): item is TeacherOneCodeTradeTypeOption => item !== null)
  const consumeTypes = asArray(cfgRec.consumeTypes)
    .map(normalizeTradeTypeOption)
    .filter((item): item is TeacherOneCodeTradeTypeOption => item !== null)

  // 4) 校园通知
  const noticesRec = asRecord(root.notices)
  const noticeItems = asArray(noticesRec.items)
    .map(normalizeNotice)
    .filter((item): item is TeacherOneCodeNotice => item !== null)
  const countedUnread = noticeItems.filter((item) => !item.isRead).length
  const explicitUnread = asNumber(noticesRec.unreadCount)
  const unreadCount = Math.max(
    countedUnread,
    explicitUnread !== undefined && explicitUnread >= 0 ? Math.floor(explicitUnread) : 0
  )

  // 5) 水电网费：强制只允许 broadband 进入 openEntries
  const utilRec = asRecord(root.utilities)
  const rawBroadband = asRecord(utilRec.broadband)
  const rawOpenBroadband = asArray(utilRec.openEntries)
    .map((entry) => asRecord(entry))
    .find((entry) => asString(entry.code).toLowerCase() === 'broadband')
  const broadbandSource =
    asString(rawBroadband.code).toLowerCase() === 'broadband'
      ? rawBroadband
      : rawOpenBroadband
  const broadbandAvailable = utilRec.broadbandAvailable === true && Boolean(broadbandSource)
  const broadband: TeacherOneCodeUtilityEntry | null = broadbandAvailable
    ? {
        code: 'broadband',
        name: normalizeTeacherText(broadbandSource?.name)
      }
    : null
  const waterElectricBound = utilRec.waterElectricBound === true
  const rawTypes: TeacherOneCodeUtilityRawType[] = asArray(utilRec.rawTypes).map((entry) => {
    const item = asRecord(entry)
    return {
      code: asString(item.code),
      name: normalizeTeacherText(item.name),
      kind: normalizeUtilityKind(item.kind),
      bound: typeof item.bound === 'boolean' ? item.bound : null
    }
  })

  // 6) 局部降级错误（仅记录存在与否，视图走 i18n key）
  const rawErrors = asRecord(root.sectionErrors)
  const sectionErrors: Record<string, string> = {}
  for (const [key, value] of Object.entries(rawErrors)) {
    const text = asString(value)
    if (text) sectionErrors[key] = text
  }

  return {
    profile,
    balance,
    tradeConfig: { balanceTypes, consumeTypes },
    notices: { items: noticeItems, unreadCount },
    utilities: {
      broadbandAvailable,
      broadband,
      waterElectricBound,
      waterElectricStatus: waterElectricBound ? 'bound' : 'unbound',
      openEntries: broadband ? [broadband] : [],
      rawTypes
    },
    sectionErrors
  }
}

/** 归一化教师一码通流水载荷。 */
export const normalizeTeacherOneCodeTrades = (raw: unknown): TeacherOneCodeTradesData => {
  const root = asRecord(raw)
  const domain: TeacherOneCodeTradeDomain = asString(root.domain) === 'consume' ? 'consume' : 'balance'
  const summaryRec = asRecord(root.summary)

  const items: TeacherOneCodeTradeItem[] = asArray(root.items).map((entry, index) => {
    const rec = asRecord(entry)
    const amount = asNumber(rec.amount) ?? 0
    const isIncome = typeof rec.isIncome === 'boolean' ? rec.isIncome : amount >= 0
    const amountText =
      asString(rec.amountText) || (amount > 0 ? `+${amount.toFixed(2)}` : amount.toFixed(2))
    const balanceAfterRaw = asString(rec.balanceAfter)
    return {
      id: asString(rec.id) || `${asString(rec.date)}|${amountText}|${index}`,
      date: asString(rec.date),
      amount,
      amountText,
      isIncome,
      merchantName: normalizeTeacherText(rec.merchantName),
      summary: normalizeTeacherText(rec.summary),
      balanceAfter: balanceAfterRaw || null,
      tradeType: asString(rec.tradeType),
      walletName: normalizeTeacherText(rec.walletName),
      domain
    }
  })

  const income =
    asNumber(summaryRec.income) ??
    centsToYuan(items.filter((i) => i.amount > 0).reduce((s, i) => s + toCents(i.amount), 0))
  const expense =
    asNumber(summaryRec.expense) ??
    centsToYuan(items.filter((i) => i.amount < 0).reduce((s, i) => s + Math.abs(toCents(i.amount)), 0))

  return {
    domain,
    startDate: asString(root.startDate),
    endDate: asString(root.endDate),
    tradeType: asString(root.tradeType),
    pageNo: asNumber(root.pageNo) ?? 1,
    pageSize: asNumber(root.pageSize) ?? 50,
    total: asNumber(root.total) ?? items.length,
    summary: {
      income,
      incomeText: asString(summaryRec.incomeText) || formatOneCodeAmount(income),
      expense,
      expenseText: asString(summaryRec.expenseText) || formatOneCodeAmount(expense)
    },
    items
  }
}

/** 是否应展示「主账户为 0、余额位于补助钱包」提示。 */
export const shouldShowSubsidyHint = (balance: TeacherOneCodeBalance): boolean =>
  balance.available &&
  balance.hasSubsidyWallet &&
  (balance.mainBalance === 0 || balance.mainBalance === null) &&
  (balance.subsidyBalance ?? 0) > 0

const pad2 = (value: number): string => String(value).padStart(2, '0')

const formatLocalDate = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`

/** 根据快捷日期预设计算 `[startDate, endDate]`（`YYYY-MM-DD`）。 */
export const resolveOneCodeDatePreset = (
  preset: Exclude<TeacherOneCodeDatePreset, 'custom'>,
  today: Date = new Date()
): { startDate: string; endDate: string } => {
  const days = preset === '30d' ? 30 : preset === '365d' ? 365 : 90
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - days)
  return {
    startDate: formatLocalDate(start),
    endDate: formatLocalDate(end)
  }
}

/** 校验 `YYYY-MM-DD` 日期串是否合法。 */
export const isValidOneCodeDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value.trim())

/** 计算结合本地已读标记后的未读校园通知数（绝不出现负数）。 */
export const computeUnreadNoticeCount = (
  items: readonly TeacherOneCodeNotice[],
  localReadIds: ReadonlySet<string>,
  upstreamUnread: number = 0
): number => {
  const unreadInList = items.filter((item) => !item.isRead && !localReadIds.has(item.id)).length
  const newlyMarkedInList = items.filter((item) => !item.isRead && localReadIds.has(item.id)).length
  const adjustedUpstream = Math.max(0, Math.floor(upstreamUnread) - newlyMarkedInList)
  return Math.max(unreadInList, adjustedUpstream)
}

/**
 * 教师一码通校园通知本地已读存储键：`teacher:{accountId}:all:onecode-notices-read`。
 *
 * 账号标识不可用时返回空串（fail-closed），避免跨教师账号串用已读态。
 */
export const buildTeacherOneCodeReadKey = (accountId: unknown): string =>
  canPersistTeacherState(accountId)
    ? buildTeacherScopedKey('onecode-notices-read', accountId, 'all')
    : ''
