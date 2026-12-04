/**
 * 教师端一码通（#1358）前端单元测试与安全契约测试。
 *
 * 覆盖：
 *   1. 脱敏 fixture 下的钱包分项聚合（主账户 0.00 + 补助钱包有余额提示、整数分精度兜底、空态诚实呈现）；
 *   2. 无实体卡过滤（`hasCard === false` 或缺失时 fail-closed 隐藏实体卡/挂失入口）；
 *   3. 本人交易流水归一化、快捷日期区间、校园通知 HTML 清洗与本地已读角标计数；
 *   4. 水电网费筛选（教师水电未绑定说明 + 仅开放已绑定网费 `broadband`）；
 *   5. `useTeacherOneCode` 组合函数联调（筛选参数透传、本地标记已读、账号作用域隔离）；
 *   6. 角色隔离（仅教师可访问 `teacheronecode`，学生/未知身份拦截）；
 *   7. 三语 i18n（zh-CN / en / ja）完整性与源码只读红线。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import {
  TEACHER_ALLOWED_VIEW_IDS,
  TEACHER_ONLY_VIEW_IDS,
  filterModulesForRole,
  isModuleVisibleForRole,
  isViewAllowedForRole
} from '../../../config/role_capabilities.js'
import { TEACHER_FEATURE_CATALOG } from '../../../config/teacher_feature_catalog'
import { ensureLocaleMessages, messages } from '../../../utils/app_i18n'
import { readContractSource, readVueContractSource } from '../../../utils/contract_source_test'
import { buildTeacherHomeModules, useTeacherHome } from '../composables/useTeacherHome'
import {
  clearTeacherOneCodeSnapshots,
  useTeacherOneCode
} from '../composables/useTeacherOneCode'
import {
  buildTeacherOneCodeReadKey,
  computeUnreadNoticeCount,
  formatOneCodeAmount,
  isValidOneCodeDate,
  normalizeTeacherOneCodeOverview,
  normalizeTeacherOneCodeTrades,
  resolveOneCodeDatePreset,
  shouldShowSubsidyHint
} from '../utils/teacherOneCodeNormalize'

// ── Mock teacherApi（隔离网络，验证 composable 编排）──────────────────
const mockFetchOverview = vi.fn()
const mockFetchTrades = vi.fn()

vi.mock('../api/teacherApi', () => ({
  fetchTeacherOneCodeOverview: (...args: unknown[]) => mockFetchOverview(...args),
  fetchTeacherOneCodeTrades: (...args: unknown[]) => mockFetchTrades(...args)
}))

/** 脱敏教师一码通总览 fixture（复现 #1358 实测特征：主账户 0.00、余额在补助钱包、无实体卡、仅网费绑定）。 */
const SANITIZED_OVERVIEW_FIXTURE = {
  profile: {
    userName: '示例教师',
    idSerial: 'T20260001',
    deptName: '示例学院',
    identityName: '教职工',
    hasCard: false,
    hasVirCard: true,
    showPhysicalCard: false,
    showLossEntry: false
  },
  balance: {
    available: true,
    total: 328.45,
    totalText: '328.45',
    mainBalance: 0,
    mainBalanceText: '0.00',
    subsidyBalance: 328.45,
    subsidyBalanceText: '328.45',
    hasSubsidyWallet: true,
    wallets: [
      {
        code: '1',
        name: '主账户',
        balance: 0,
        balanceText: '0.00',
        isPrimary: true,
        isSubsidy: false
      },
      {
        code: '2',
        name: '补助钱包',
        balance: 328.45,
        balanceText: '328.45',
        isPrimary: false,
        isSubsidy: true
      }
    ]
  },
  tradeConfig: {
    balanceTypes: [
      { value: '11', label: '充值' },
      { value: '12', label: '消费' },
      { value: '13', label: '补助发放' }
    ],
    consumeTypes: [
      { value: '1', label: '餐饮' },
      { value: '2', label: '商超' }
    ]
  },
  notices: {
    items: [
      {
        id: 'notice-101',
        title: '<span class="tag">通知</span>教职工补助发放提醒',
        summary: '<b>本月</b>补助已发放到补助钱包。',
        content: '<script>alert(1)</script><p>本月补助已发放到补助钱包，请在食堂窗口使用。</p>',
        publishTime: '2026-11-01 09:00:00',
        isRead: false
      },
      {
        id: 'notice-102',
        title: '网络维护公告',
        summary: '凌晨短暂维护。',
        content: '凌晨短暂维护。',
        publishTime: '2026-10-25 18:00:00',
        isRead: true
      }
    ],
    unreadCount: 1
  },
  utilities: {
    broadbandAvailable: true,
    broadband: { code: 'broadband', name: '教育网网费' },
    waterElectricBound: false,
    waterElectricStatus: 'unbound',
    openEntries: [{ code: 'broadband', name: '教育网网费' }],
    rawTypes: [
      { code: 'broadband', name: '教育网网费', kind: 'broadband', bound: true },
      { code: 'electric', name: '宿舍电费', kind: 'electric', bound: false },
      { code: 'water', name: '宿舍水费', kind: 'water', bound: false }
    ]
  },
  sectionErrors: {}
}

/** 脱敏本人交易流水 fixture。 */
const SANITIZED_TRADES_FIXTURE = {
  domain: 'balance',
  startDate: '2026-09-01',
  endDate: '2026-11-30',
  tradeType: '11,12,13',
  pageNo: 1,
  pageSize: 50,
  total: 2,
  summary: {
    income: 350,
    incomeText: '350.00',
    expense: 21.55,
    expenseText: '21.55'
  },
  items: [
    {
      id: 'tx-1',
      date: '2026-11-02 12:10:00',
      amount: -21.55,
      amountText: '-21.55',
      isIncome: false,
      merchantName: '教工餐厅',
      summary: '午餐消费',
      balanceAfter: '328.45',
      tradeType: '12',
      walletName: '补助钱包',
      domain: 'balance'
    },
    {
      id: 'tx-2',
      date: '2026-11-01 08:00:00',
      amount: 350,
      amountText: '+350.00',
      isIncome: true,
      merchantName: '财务处',
      summary: '月度餐补发放',
      balanceAfter: '350.00',
      tradeType: '13',
      walletName: '补助钱包',
      domain: 'balance'
    }
  ]
}

describe('teacherOneCodeNormalize · 钱包聚合与无实体卡过滤（#1358）', () => {
  it('正确展示主账户 0.00 + 补助钱包聚合总余额与钱包分项', () => {
    const overview = normalizeTeacherOneCodeOverview(SANITIZED_OVERVIEW_FIXTURE)

    expect(overview.balance.available).toBe(true)
    expect(overview.balance.total).toBe(328.45)
    expect(overview.balance.totalText).toBe('328.45')
    expect(overview.balance.mainBalance).toBe(0)
    expect(overview.balance.subsidyBalance).toBe(328.45)
    expect(overview.balance.hasSubsidyWallet).toBe(true)
    expect(overview.balance.wallets).toHaveLength(2)
    expect(overview.balance.wallets[0]).toMatchObject({ name: '主账户', isPrimary: true, isSubsidy: false })
    expect(overview.balance.wallets[1]).toMatchObject({ name: '补助钱包', isSubsidy: true, balanceText: '328.45' })
    expect(shouldShowSubsidyHint(overview.balance)).toBe(true)
  })

  it('总余额缺失时按钱包分项以整数分精度兜底汇总', () => {
    const overview = normalizeTeacherOneCodeOverview({
      balance: {
        available: true,
        wallets: [
          { code: '1', name: '主账户', balance: 0.1, isPrimary: true, isSubsidy: false },
          { code: '2', name: '补助钱包', balance: 0.2, isPrimary: false, isSubsidy: true }
        ]
      }
    })

    expect(overview.balance.total).toBe(0.3)
    expect(overview.balance.totalText).toBe('0.30')
    expect(overview.balance.mainBalanceText).toBe('0.10')
    expect(overview.balance.subsidyBalanceText).toBe('0.20')
    expect(shouldShowSubsidyHint(overview.balance)).toBe(false)
  })

  it('无余额数据时保持诚实空态（显示 —，不伪造 0.00）', () => {
    const overview = normalizeTeacherOneCodeOverview({})
    expect(overview.balance.available).toBe(false)
    expect(overview.balance.total).toBeNull()
    expect(overview.balance.totalText).toBe('—')
    expect(formatOneCodeAmount(null)).toBe('—')
    expect(formatOneCodeAmount(undefined)).toBe('—')
    expect(shouldShowSubsidyHint(overview.balance)).toBe(false)
  })

  it('hasCard === false 或缺失时强制隐藏实体卡与挂失入口（fail-closed）', () => {
    const tampered = normalizeTeacherOneCodeOverview({
      profile: {
        hasCard: false,
        hasVirCard: true,
        // 即使上游误传 true，前端归一化也必须以 hasCard 为唯一事实源
        showPhysicalCard: true,
        showLossEntry: true
      }
    })
    expect(tampered.profile.hasCard).toBe(false)
    expect(tampered.profile.hasVirCard).toBe(true)
    expect(tampered.profile.showPhysicalCard).toBe(false)
    expect(tampered.profile.showLossEntry).toBe(false)

    const missing = normalizeTeacherOneCodeOverview({ profile: {} })
    expect(missing.profile.hasCard).toBe(false)
    expect(missing.profile.showPhysicalCard).toBe(false)
    expect(missing.profile.showLossEntry).toBe(false)

    const bound = normalizeTeacherOneCodeOverview({ profile: { hasCard: true, hasVirCard: true } })
    expect(bound.profile.showPhysicalCard).toBe(true)
    expect(bound.profile.showLossEntry).toBe(true)
  })

  it('水电网费防御性过滤：openEntries 仅保留 broadband，拒绝泄露水电入口', () => {
    const normalized = normalizeTeacherOneCodeOverview({
      utilities: {
        broadbandAvailable: true,
        broadband: { code: 'broadband', name: '教育网网费' },
        waterElectricBound: false,
        openEntries: [
          { code: 'electric', name: '宿舍电费' },
          { code: 'water', name: '宿舍水费' },
          { code: 'broadband', name: '教育网网费' }
        ]
      }
    })

    expect(normalized.utilities.waterElectricBound).toBe(false)
    expect(normalized.utilities.waterElectricStatus).toBe('unbound')
    expect(normalized.utilities.broadbandAvailable).toBe(true)
    expect(normalized.utilities.openEntries).toEqual([{ code: 'broadband', name: '教育网网费' }])
  })

  it('校园通知清洗危险 HTML 并正确计算本地已读后的未读角标数', () => {
    const overview = normalizeTeacherOneCodeOverview(SANITIZED_OVERVIEW_FIXTURE)
    expect(overview.notices.items).toHaveLength(2)
    expect(overview.notices.items[0].title).toBe('通知教职工补助发放提醒')
    expect(overview.notices.items[0].content).not.toContain('<script>')
    expect(overview.notices.unreadCount).toBe(1)

    expect(computeUnreadNoticeCount(overview.notices.items, new Set(), 1)).toBe(1)
    expect(computeUnreadNoticeCount(overview.notices.items, new Set(['notice-101']), 1)).toBe(0)
  })

  it('交易流水与日期预设计算正确', () => {
    const trades = normalizeTeacherOneCodeTrades(SANITIZED_TRADES_FIXTURE)
    expect(trades.domain).toBe('balance')
    expect(trades.items).toHaveLength(2)
    expect(trades.items[0].walletName).toBe('补助钱包')
    expect(trades.summary.incomeText).toBe('350.00')
    expect(trades.summary.expenseText).toBe('21.55')

    const anchor = new Date(2026, 10, 30) // 2026-11-30
    expect(resolveOneCodeDatePreset('30d', anchor)).toEqual({
      startDate: '2026-10-31',
      endDate: '2026-11-30'
    })
    expect(isValidOneCodeDate('2026-11-30')).toBe(true)
    expect(isValidOneCodeDate('2026/11/30')).toBe(false)
  })

  it('教师本地已读存储键按工号隔离且缺失工号 fail-closed', () => {
    const keyA = buildTeacherOneCodeReadKey('T20260001')
    const keyB = buildTeacherOneCodeReadKey('T20260002')
    expect(keyA).toContain('teacher:T20260001:')
    expect(keyA).not.toBe(keyB)
    expect(buildTeacherOneCodeReadKey('')).toBe('')
    expect(buildTeacherOneCodeReadKey(undefined)).toBe('')
  })
})

describe('useTeacherOneCode · 组合函数状态编排与筛选透传', () => {
  beforeEach(() => {
    clearTeacherOneCodeSnapshots()
    mockFetchOverview.mockReset()
    mockFetchTrades.mockReset()
  })

  it('并行拉取总览与流水，正确响应域切换/类型筛选/自定义日期与本地标记已读', async () => {
    mockFetchOverview.mockResolvedValue({
      status: 'ready',
      data: SANITIZED_OVERVIEW_FIXTURE,
      error: null
    })
    mockFetchTrades.mockResolvedValue({
      status: 'ready',
      data: SANITIZED_TRADES_FIXTURE,
      error: null
    })

    const oc = useTeacherOneCode({ accountId: () => 'T20260001' })
    await oc.loadInitial()

    expect(oc.hasOverviewData.value).toBe(true)
    expect(oc.balance.value.totalText).toBe('328.45')
    expect(oc.showSubsidyHint.value).toBe(true)
    expect(oc.profile.value.showLossEntry).toBe(false)
    expect(oc.unreadNoticeCount.value).toBe(1)
    expect(oc.syncStatus.value).toBe('synced')
    expect(oc.currentTradeTypeOptions.value.map((x) => x.value)).toEqual(['11', '12', '13'])

    // 本地标记已读：未读数归零且不发额外网络请求
    const callsBefore = mockFetchOverview.mock.calls.length + mockFetchTrades.mock.calls.length
    oc.markNoticeLocalRead('notice-101')
    expect(oc.unreadNoticeCount.value).toBe(0)
    expect(mockFetchOverview.mock.calls.length + mockFetchTrades.mock.calls.length).toBe(callsBefore)

    // 切换交易类型筛选
    await oc.setTradeType('13')
    expect(mockFetchTrades).toHaveBeenLastCalledWith(
      expect.objectContaining({ domain: 'balance', tradeType: '13' }),
      { scope: 'T20260001' }
    )

    // 切换到消费流水域（自动清空已选类型并切换类型选项字典）
    await oc.setTradeDomain('consume')
    expect(oc.selectedTradeType.value).toBe('')
    expect(oc.currentTradeTypeOptions.value.map((x) => x.value)).toEqual(['1', '2'])
    expect(mockFetchTrades).toHaveBeenLastCalledWith(
      expect.objectContaining({ domain: 'consume', tradeType: undefined }),
      { scope: 'T20260001' }
    )

    // 自定义日期区间（反向起止自动归正）
    await oc.applyCustomDateRange('2026-10-31', '2026-10-01')
    expect(oc.startDate.value).toBe('2026-10-01')
    expect(oc.endDate.value).toBe('2026-10-31')
    expect(mockFetchTrades).toHaveBeenLastCalledWith(
      expect.objectContaining({
        domain: 'consume',
        startDate: '2026-10-01',
        endDate: '2026-10-31'
      }),
      { scope: 'T20260001' }
    )
  })
})

describe('教师一码通 · 角色隔离与接线契约（#1358）', () => {
  it('路由与模块门禁：仅教师可访问 teacheronecode，拦截学生与未知身份', () => {
    expect(TEACHER_ONLY_VIEW_IDS.has('teacheronecode')).toBe(true)
    expect(TEACHER_ALLOWED_VIEW_IDS.has('teacheronecode')).toBe(true)

    expect(isViewAllowedForRole('teacheronecode', 'teacher')).toBe(true)
    expect(isViewAllowedForRole('teacheronecode', 'student')).toBe(false)
    expect(isViewAllowedForRole('teacheronecode', '')).toBe(false)
    expect(isViewAllowedForRole('teacheronecode', undefined)).toBe(false)
    expect(isViewAllowedForRole('teacheronecode', null)).toBe(false)

    expect(isModuleVisibleForRole('teacheronecode', 'student')).toBe(false)
    const filteredForStudent = filterModulesForRole(
      [{ id: 'grades' }, { id: 'teacheronecode' }],
      'student'
    )
    expect(filteredForStudent.map((m) => m.id)).toEqual(['grades'])
  })

  it('教师首页目录已启用 teacher_one_code 且学生端不可见', () => {
    const entry = TEACHER_FEATURE_CATALOG.find((item) => item.id === 'teacher_one_code')
    expect(entry).toMatchObject({
      id: 'teacher_one_code',
      viewId: 'teacheronecode',
      category: 'resource',
      flagKey: 'teacher.feature.one_code',
      enabled: true,
      nameKey: 'teacher.home.item.oneCode'
    })

    const teacherModules = buildTeacherHomeModules('teacher')
    expect(teacherModules.some((m) => m.id === 'teacheronecode')).toBe(true)
    expect(buildTeacherHomeModules('student')).toEqual([])

    const home = useTeacherHome({ role: ref('teacher') })
    expect(home.featureIcons.value.teacheronecode).toBeTruthy()
    expect(home.featureIconColors.value.teacheronecode).toBeTruthy()
  })

  it('三语字典（zh-CN / en / ja）包含全部教师一码通文案 key', async () => {
    await ensureLocaleMessages('en')
    await ensureLocaleMessages('ja')

    const zhKeys = Object.keys(messages['zh-CN']).filter(
      (k) => k === 'teacher.home.item.oneCode' || k.startsWith('teacher.oneCode.')
    )
    expect(zhKeys.length).toBeGreaterThanOrEqual(50)

    for (const key of zhKeys) {
      expect(messages['zh-CN'][key], `zh-CN 缺少 ${key}`).toBeTruthy()
      expect(messages.en[key], `en 缺少 ${key}`).toBeTruthy()
      expect(messages.ja[key], `ja 缺少 ${key}`).toBeTruthy()
    }
  })

  it('前端源码遵守只读与禁区红线（无 bllt/merchant/iotdevice、无未守卫挂失入口、仅网费入口）', () => {
    const viewSrc = readVueContractSource('src/features/teacher/views/TeacherOneCodeView.vue')
    const tradesSrc = readVueContractSource('src/features/teacher/components/TeacherOneCodeTradesPanel.vue')
    const utilSrc = readVueContractSource('src/features/teacher/components/TeacherOneCodeUtilitiesPanel.vue')
    const composableSrc = readContractSource('src/features/teacher/composables/useTeacherOneCode.ts')
    const combined = `${viewSrc}\n${tradesSrc}\n${utilSrc}\n${composableSrc}`

    for (const forbidden of ['bllt/', 'merchant/', 'iotdevice/']) {
      expect(combined).not.toContain(forbidden)
    }

    // 视图层必须用 profile.showPhysicalCard && profile.hasCard 守卫实体卡状态
    expect(viewSrc).toContain('profile.showPhysicalCard && profile.hasCard')
    // 缴费组件仅允许打开 broadband 官方入口
    expect(utilSrc).toContain("appCode: 'broadband'")
  })
})
