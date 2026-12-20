// 教师端一码通校园码只读展示（#1360）：组合函数、权限门禁、实体卡隐藏与源码级只读契约测试。
//
// 覆盖：
//   1. `normalizeCampusCodePayload` 与 `useTeacherCampusCode` 的状态机（ready / unactivated / empty / error / cache / retry / 账号作用域隔离）；
//   2. `hasCard === false`（或未知）时严格隐藏任何实体卡务入口（`showPhysicalCardSection === false` + 模板门禁断言）；
//   3. 角色门禁 `role_capabilities.js`：教师允许访问 `teachercampuscode`，学生与匿名身份显式拦截；
//   4. 目录与首页接线：`teacher_feature_catalog.ts`、`useTeacherHome.ts`、`viewRegistry.ts`、`App.vue`；
//   5. 源码级安全红线契约：Rust 模块与前端代码零出现五大禁调支付/付款码路径，且仅允许三个只读 POST 接口；
//   6. 三语 i18n（zh-CN / en / ja）key 完整覆盖且集合一致。

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import {
  TEACHER_ONLY_VIEW_IDS,
  TEACHER_VIEW_IDS,
  isViewAllowedForRole
} from '../../../config/role_capabilities.js'
import { TEACHER_FEATURE_CATALOG } from '../../../config/teacher_feature_catalog'
import { buildTeacherHomeModules, useTeacherHome } from '../composables/useTeacherHome'
import { TEACHER_DASHBOARD_VIEW_IDS, VIEW_COMPONENTS, VIEW_PREFETCHERS } from '../../../app/viewRegistry'
import { ensureLocaleMessages, messages } from '../../../utils/app_i18n'

const { fetchTeacherCampusCodeMock } = vi.hoisted(() => ({
  fetchTeacherCampusCodeMock: vi.fn()
}))

vi.mock('../api/teacherApi', () => ({
  fetchTeacherCampusCode: fetchTeacherCampusCodeMock
}))

const {
  clearTeacherCampusCodeSnapshots,
  isVirtualCardUnactivated,
  normalizeCampusCodePayload,
  parseOptionalBoolean,
  parsePositiveInteger,
  shouldShowPhysicalCardEntry,
  teacherCampusCodeErrorKey,
  useTeacherCampusCode
} = await import('../composables/useTeacherCampusCode')

const root = process.cwd()
const readSource = (relativePath: string): string =>
  readFileSync(path.join(root, relativePath), 'utf8')

/** 脱敏教师一码通只读载荷（含刷新周期 60 秒、已开通虚拟卡、无实体卡）。 */
const sampleActiveTeacherPayload = {
  readOnly: true,
  qrcodeStatus: '1',
  qrcodeEnabled: true,
  hasVirCard: true,
  hasCard: false,
  positionName: '教职工',
  enableOffline: true,
  refreshSecond: 60,
  ticketAvailable: true,
  ticketStatus: '有效',
  ticketType: '校园通行票据',
  expireTime: '2026-12-31 23:59:59',
  remainingCount: 1,
  ticketMeta: {
    scene: 'campus-gate',
    accessToken: 'must-be-stripped',
    paySecret: 'must-be-stripped'
  },
  partialWarnings: []
}

beforeEach(() => {
  fetchTeacherCampusCodeMock.mockReset()
  clearTeacherCampusCodeSnapshots()
})

describe('useTeacherCampusCode · 数据归一化与实体卡门禁（#1360）', () => {
  it('正常解析虚拟卡状态、刷新周期与票据只读摘要，并剥离敏感元数据键', () => {
    const normalized = normalizeCampusCodePayload(sampleActiveTeacherPayload)

    expect(normalized.readOnly).toBe(true)
    expect(normalized.qrcodeStatus).toBe('1')
    expect(normalized.qrcodeEnabled).toBe(true)
    expect(normalized.hasVirCard).toBe(true)
    expect(normalized.hasCard).toBe(false)
    expect(normalized.positionName).toBe('教职工')
    expect(normalized.enableOffline).toBe(true)
    expect(normalized.refreshSecond).toBe(60)
    expect(normalized.ticketAvailable).toBe(true)
    expect(normalized.ticketStatus).toBe('有效')
    expect(normalized.ticketType).toBe('校园通行票据')
    expect(normalized.expireTime).toBe('2026-12-31 23:59:59')
    expect(normalized.remainingCount).toBe(1)

    const metaKeys = normalized.ticketMeta.map((item) => item.key)
    expect(metaKeys).toContain('scene')
    expect(metaKeys).not.toContain('accessToken')
    expect(metaKeys).not.toContain('paySecret')
  })

  it('hasCard === false 或缺失时必须隐藏任何实体卡务入口', () => {
    expect(shouldShowPhysicalCardEntry({ hasCard: false })).toBe(false)
    expect(shouldShowPhysicalCardEntry({ hasCard: null })).toBe(false)
    expect(shouldShowPhysicalCardEntry(null)).toBe(false)
    expect(shouldShowPhysicalCardEntry(undefined)).toBe(false)
    expect(shouldShowPhysicalCardEntry({ hasCard: true })).toBe(true)
  })

  it('hasVirCard === false 时识别为未开通虚拟卡，不伪造刷新周期', () => {
    const normalized = normalizeCampusCodePayload({
      qrcodeStatus: '0',
      hasVirCard: false,
      hasCard: false,
      positionName: '教师'
    })

    expect(isVirtualCardUnactivated(normalized)).toBe(true)
    expect(shouldShowPhysicalCardEntry(normalized)).toBe(false)
    expect(normalized.refreshSecond).toBeNull()
    expect(normalized.enableOffline).toBeNull()
    expect(normalized.ticketAvailable).toBe(false)
  })

  it('辅助解析器对边界值保持严格（不将 0 / 负数 / 未知字符串误判）', () => {
    expect(parseOptionalBoolean(true)).toBe(true)
    expect(parseOptionalBoolean(false)).toBe(false)
    expect(parseOptionalBoolean(1)).toBe(true)
    expect(parseOptionalBoolean(0)).toBe(false)
    expect(parseOptionalBoolean('false')).toBe(false)
    expect(parseOptionalBoolean('unknown')).toBeNull()

    expect(parsePositiveInteger(60)).toBe(60)
    expect(parsePositiveInteger('120')).toBe(120)
    expect(parsePositiveInteger(0)).toBeNull()
    expect(parsePositiveInteger(-10)).toBeNull()
    expect(parsePositiveInteger('abc')).toBeNull()
  })
})

describe('useTeacherCampusCode · 状态机、错误态与缓存隔离（#1360）', () => {
  it('加载成功后进入 ready；hasCard=false 时隐藏实体卡区块，hasCard=true 时展示', async () => {
    fetchTeacherCampusCodeMock.mockResolvedValueOnce({
      status: 'ready',
      data: sampleActiveTeacherPayload,
      error: null
    })

    const vm = useTeacherCampusCode({ accountId: () => 'T20260001' })
    await vm.load()

    expect(vm.isReady.value).toBe(true)
    expect(vm.hasData.value).toBe(true)
    expect(vm.virtualCardUnactivated.value).toBe(false)
    expect(vm.showPhysicalCardSection.value).toBe(false)
    expect(vm.data.value?.refreshSecond).toBe(60)

    fetchTeacherCampusCodeMock.mockResolvedValueOnce({
      status: 'ready',
      data: { ...sampleActiveTeacherPayload, hasCard: true },
      error: null
    })
    await vm.retry()

    expect(fetchTeacherCampusCodeMock).toHaveBeenCalledTimes(2)
    expect(vm.showPhysicalCardSection.value).toBe(true)
  })

  it('未开通虚拟卡（hasVirCard=false）走友好空态标记且不暴露实体卡入口', async () => {
    fetchTeacherCampusCodeMock.mockResolvedValueOnce({
      status: 'ready',
      data: {
        readOnly: true,
        qrcodeStatus: '0',
        qrcodeEnabled: false,
        hasVirCard: false,
        hasCard: false,
        positionName: '教职工',
        enableOffline: null,
        refreshSecond: null,
        ticketAvailable: false
      },
      error: null
    })

    const vm = useTeacherCampusCode({ accountId: () => 'T20260002' })
    await vm.load()

    expect(vm.isReady.value).toBe(true)
    expect(vm.virtualCardUnactivated.value).toBe(true)
    expect(vm.showPhysicalCardSection.value).toBe(false)
  })

  it('无权限与会话过期分别映射到对应 errorKind 与 i18n errorKey', async () => {
    fetchTeacherCampusCodeMock.mockResolvedValueOnce({
      status: 'error',
      data: null,
      error: { kind: 'unauthorized', message: '当前会话不是教师身份' }
    })

    const vm = useTeacherCampusCode({ accountId: () => 'T20260003' })
    await vm.load()

    expect(vm.isError.value).toBe(true)
    expect(vm.errorKind.value).toBe('unauthorized')
    expect(vm.errorKey.value).toBe(teacherCampusCodeErrorKey('unauthorized'))

    fetchTeacherCampusCodeMock.mockResolvedValueOnce({
      status: 'error',
      data: null,
      error: { kind: 'expired', message: '会话已过期，请重新登录' }
    })
    await vm.retry()

    expect(vm.isError.value).toBe(true)
    expect(vm.errorKind.value).toBe('expired')
    expect(vm.errorKey.value).toBe('teacher.error.expired')
  })

  it('不同教师工号之间严格隔离进程内快照，避免串号', async () => {
    const activeAccount = ref('T100001')
    const vm = useTeacherCampusCode({ accountId: () => activeAccount.value })

    fetchTeacherCampusCodeMock.mockResolvedValueOnce({
      status: 'ready',
      data: { ...sampleActiveTeacherPayload, positionName: '教师甲' },
      error: null
    })
    await vm.load()
    expect(vm.data.value?.positionName).toBe('教师甲')

    // 同一账号 TTL 内命中快照，不重复请求
    await vm.load()
    expect(fetchTeacherCampusCodeMock).toHaveBeenCalledTimes(1)

    // 切换账号后必须重新拉取，不得复用上一账号缓存
    activeAccount.value = 'T100002'
    fetchTeacherCampusCodeMock.mockResolvedValueOnce({
      status: 'ready',
      data: { ...sampleActiveTeacherPayload, positionName: '教师乙' },
      error: null
    })
    await vm.load()
    expect(fetchTeacherCampusCodeMock).toHaveBeenCalledTimes(2)
    expect(vm.data.value?.positionName).toBe('教师乙')
  })
})

describe('教师端一码通校园码 · 角色门禁与接线注册（#1360）', () => {
  it('role_capabilities：仅教师可访问 teachercampuscode，显式拦截学生与匿名身份', () => {
    expect(TEACHER_VIEW_IDS.has('teachercampuscode')).toBe(true)
    expect(TEACHER_ONLY_VIEW_IDS.has('teachercampuscode')).toBe(true)

    expect(isViewAllowedForRole('teachercampuscode', 'teacher')).toBe(true)
    expect(isViewAllowedForRole('teachercampuscode', 'student')).toBe(false)
    expect(isViewAllowedForRole('teachercampuscode', '')).toBe(false)
    expect(isViewAllowedForRole('teachercampuscode', undefined)).toBe(false)

    // 学生原有校园码视图不受影响，教师侧仍拦截学生 campus_code
    expect(isViewAllowedForRole('campus_code', 'student')).toBe(true)
    expect(isViewAllowedForRole('campus_code', 'teacher')).toBe(false)
  })

  it('已启用注册到教师目录、教师首页图标表与 viewRegistry', () => {
    const entry = TEACHER_FEATURE_CATALOG.find((item) => item.viewId === 'teachercampuscode')
    expect(entry).toBeDefined()
    expect(entry?.enabled).toBe(true)
    expect(entry?.nameKey).toBe('teacher.home.item.campusCode')

    const teacherModules = buildTeacherHomeModules('teacher')
    expect(teacherModules.some((item) => item.id === 'teachercampuscode')).toBe(true)
    expect(buildTeacherHomeModules('student')).toEqual([])

    const home = useTeacherHome({ role: ref('teacher') })
    expect(home.featureIcons.value.teachercampuscode).toBeTruthy()
    expect(home.featureIconColors.value.teachercampuscode).toBeTruthy()

    expect(VIEW_COMPONENTS.teachercampuscode).toBeTruthy()
    expect(VIEW_PREFETCHERS.teachercampuscode).toBeTypeOf('function')
    expect(TEACHER_DASHBOARD_VIEW_IDS.has('teachercampuscode')).toBe(true)
  })
})

describe('教师端一码通校园码 · 源码级安全红线与三语 i18n 契约（#1360）', () => {
  const FORBIDDEN_PAYMENT_PATHS = [
    ['qrcode', 'Online'].join(''),
    ['qrcode', 'Offline'].join(''),
    ['qrcode', 'Ticket'].join(''),
    ['scan', 'Pay'].join(''),
    ['pay', 'Money'].join('')
  ]

  it('Rust 模块与前端文件零出现五大禁调支付/付款码路径', () => {
    const inspectedFiles = [
      'src-tauri/crates/mini-hbut-core/src/http_client/academic/teacher/campus_code.rs',
      'src-tauri/crates/mini-hbut-core/src/http_client/academic/teacher/readonly.rs',
      'src/features/teacher/composables/useTeacherCampusCode.ts',
      'src/features/teacher/views/TeacherCampusCodeView.vue',
      'src/features/teacher/api/teacherApi.ts'
    ]
    const violations: string[] = []
    for (const relPath of inspectedFiles) {
      const lower = readSource(relPath).toLowerCase()
      for (const forbidden of FORBIDDEN_PAYMENT_PATHS) {
        if (lower.includes(forbidden.toLowerCase())) {
          violations.push(`${relPath}: ${forbidden}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('Rust 只读白名单仅登记三个允许的 /server/* 接口，且前端不直接调学生校园码支付接口', () => {
    const readonlySource = readSource('src-tauri/crates/mini-hbut-core/src/http_client/academic/teacher/readonly.rs')
    expect(readonlySource).toContain('"/server/user/info"')
    expect(readonlySource).toContain('"/server/virtualCard/config"')
    expect(readonlySource).toContain('"/server/virtualCard/getTicketInfo"')

    const viewSource = readSource('src/features/teacher/views/TeacherCampusCodeView.vue')
    // 实体卡务区块必须受 showPhysicalCardSection 门控（hasCard === false 时隐藏）
    expect(viewSource).toContain('v-if="showPhysicalCardSection"')
    // 禁止渲染付款二维码或调用学生端校园码接口
    expect(viewSource).not.toContain('qrcode.toDataURL')
    expect(viewSource).not.toContain('/v2/campus_code/')
    expect(viewSource).not.toContain('query_campus_code_qrcode')
    expect(viewSource).not.toContain('query_campus_code_order_status')
  })

  it('视图引用的全部 teacher.campusCode.* 与目录 key 在 zh-CN / en / ja 三语完全一致', async () => {
    await ensureLocaleMessages('en')
    await ensureLocaleMessages('ja')

    const viewSource = readSource('src/features/teacher/views/TeacherCampusCodeView.vue')
    const keys = new Set<string>(['teacher.home.item.campusCode'])
    for (const match of viewSource.matchAll(/['"](teacher\.campusCode\.[a-zA-Z0-9_.]+)['"]/g)) {
      keys.add(match[1])
    }
    expect(keys.size).toBeGreaterThanOrEqual(20)

    for (const locale of ['zh-CN', 'en', 'ja'] as const) {
      const dict = messages[locale]
      const missing = [...keys].filter((key) => !dict[key])
      expect(missing, `${locale} 缺少 i18n key`).toEqual([])
    }
  })
})
