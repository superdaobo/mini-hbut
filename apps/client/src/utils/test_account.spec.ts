import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const repoPath = (relativePath: string) => resolve(process.cwd(), relativePath)
const importModule = async <T = Record<string, unknown>>(relativePath: string): Promise<T> => {
  const fullPath = repoPath(relativePath)
  expect(existsSync(fullPath)).toBe(true)
  return await import(pathToFileURL(fullPath).href) as T
}

describe('TestFlight 演示账号工具', () => {
  it('只接受 reviewer / Test2026 作为测试账号凭据', async () => {
    const mod = await importModule<{
      TEST_ACCOUNT: { username: string; password: string; studentId: string }
      isTestAccountCredentials: (username: string, password: string) => boolean
      isTestAccountStudentId: (studentId: string) => boolean
    }>('src/utils/test_account.js')

    expect(mod.TEST_ACCOUNT).toMatchObject({
      username: 'reviewer',
      password: 'Test2026',
      studentId: '2026000001'
    })
    expect(mod.isTestAccountCredentials(' reviewer ', 'Test2026')).toBe(true)
    expect(mod.isTestAccountCredentials('reviewer', 'wrong')).toBe(false)
    expect(mod.isTestAccountCredentials('2510231106', 'Test2026')).toBe(false)
    expect(mod.isTestAccountStudentId('2026000001')).toBe(true)
    expect(mod.isTestAccountStudentId('2510231106')).toBe(false)
  })

  it('登录后可一次性种入核心校园模块缓存', async () => {
    const account = await importModule<{
      TEST_ACCOUNT: { studentId: string }
    }>('src/utils/test_account.js')
    const fixtures = await importModule<{
      seedTestAccountCaches: (setCachedData: (key: string, data: unknown) => void, studentId?: string) => string[]
    }>('src/utils/test_account_fixtures.js')

    const written = new Map<string, unknown>()
    const keys = fixtures.seedTestAccountCaches((key, data) => written.set(key, data), account.TEST_ACCOUNT.studentId)

    expect(keys).toEqual(expect.arrayContaining([
      `grades:${account.TEST_ACCOUNT.studentId}`,
      `schedule:${account.TEST_ACCOUNT.studentId}`,
      `studentinfo:${account.TEST_ACCOUNT.studentId}`,
      `exams:${account.TEST_ACCOUNT.studentId}:current`,
      `ranking:${account.TEST_ACCOUNT.studentId}:current`,
      `calendar:${account.TEST_ACCOUNT.studentId}:current`,
      `academic:${account.TEST_ACCOUNT.studentId}:1`,
      `training:options:${account.TEST_ACCOUNT.studentId}`,
      `electricity:${account.TEST_ACCOUNT.studentId}:light`
    ]))
    expect(keys).not.toContain('semesters')
    expect(keys).not.toContain('classroom:buildings')
    expect(written.has('semesters')).toBe(false)
    expect(written.has('classroom:buildings')).toBe(false)
    expect(written.get(`grades:${account.TEST_ACCOUNT.studentId}`)).toMatchObject({ success: true })
    expect(written.get(`schedule:${account.TEST_ACCOUNT.studentId}`)).toMatchObject({ success: true })
  })

  it('为缓存、HTTP 和原生命令提供演示响应，敏感动作返回禁用态', async () => {
    const fixtures = await importModule<{
      resolveTestAccountCachePayload: (key: string) => unknown
      resolveTestAccountHttpResponse: (method: string, url: string, data?: Record<string, unknown>) => unknown
      resolveTestAccountNativeResponse: (command: string, args?: Record<string, unknown>) => unknown
      resolveTestAccountForumResponse: (path: string, options?: Record<string, unknown>) => unknown
    }>('src/utils/test_account_fixtures.js')

    expect(fixtures.resolveTestAccountCachePayload('grades:2026000001')).toMatchObject({ success: true })
    expect(fixtures.resolveTestAccountHttpResponse('post', '/api/v2/start_login', {
      username: 'reviewer',
      password: 'Test2026'
    })).toMatchObject({ success: true, data: { student_id: '2026000001' } })
    expect(fixtures.resolveTestAccountHttpResponse('post', '/api/v2/course_selection/select', {})).toMatchObject({
      success: false,
      demo_disabled: true
    })
    expect(fixtures.resolveTestAccountNativeResponse('fetch_student_info')).toMatchObject({
      success: true,
      student_id: '2026000001'
    })
    expect(fixtures.resolveTestAccountNativeResponse('resource_share_direct_url_native')).toMatchObject({
      success: false,
      demo_disabled: true
    })
    expect(fixtures.resolveTestAccountForumResponse('/threads')).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ title: 'TestFlight 演示帖' })
      ])
    })
    expect(fixtures.resolveTestAccountForumResponse('/unknown')).toMatchObject({
      success: false,
      demo_disabled: true
    })
  })

  it('测试账号全局缓存只读 fixture，不覆盖真实全局缓存', async () => {
    vi.resetModules()
    const store = new Map<string, string>([
      ['cache:semesters', '{"data":{"real":true},"timestamp":1}'],
      ['hbu_training_options', '{"real":true}'],
      ['hbu_schedule_meta', '{"real":true}']
    ])
    vi.stubGlobal('localStorage', {
      get length() { return store.size },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, String(value)),
      removeItem: (key: string) => store.delete(key)
    })

    const account = await importModule<{
      markTestAccountSession: () => void
      clearTestAccountSession: () => void
    }>('src/utils/test_account.js')
    account.markTestAccountSession()
    const api = await importModule<{
      fetchWithCache: (key: string, fetcher: () => Promise<unknown>, ttl?: number) => Promise<{ data: unknown; demo?: boolean }>
    }>('src/utils/api.ts')

    const result = await api.fetchWithCache('semesters', async () => {
      throw new Error('测试账号不应请求真实学期接口')
    })

    expect(result).toMatchObject({ demo: true })
    expect(store.get('cache:semesters')).toBe('{"data":{"real":true},"timestamp":1}')
    expect(store.get('hbu_training_options')).toBe('{"real":true}')
    expect(store.get('hbu_schedule_meta')).toBe('{"real":true}')
    account.clearTestAccountSession()
    expect(store.get('cache:semesters')).toBe('{"data":{"real":true},"timestamp":1}')
    expect(store.get('hbu_training_options')).toBe('{"real":true}')
    expect(store.get('hbu_schedule_meta')).toBe('{"real":true}')
    vi.unstubAllGlobals()
  })

  it('测试账号会话标记可被写入和清理，且不删除真实全局缓存', async () => {
    const mod = await importModule<{
      markTestAccountSession: () => void
      clearTestAccountSession: () => void
      isTestAccountSession: () => boolean
    }>('src/utils/test_account.js')

    const store = new Map<string, string>([
      ['hbu_training_options', '{"real":true}'],
      ['hbu_schedule_meta', '{"real":true}'],
      ['hbut_resource_dir_cache_v4', '{"real":true}'],
      ['cache:semesters', '{"real":true}'],
      ['cache:classroom:buildings', '{"real":true}']
    ])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, String(value)),
      removeItem: (key: string) => store.delete(key)
    })

    mod.markTestAccountSession()
    expect(mod.isTestAccountSession()).toBe(true)
    mod.clearTestAccountSession()
    expect(mod.isTestAccountSession()).toBe(false)
    expect(store.get('hbu_training_options')).toBe('{"real":true}')
    expect(store.get('hbu_schedule_meta')).toBe('{"real":true}')
    expect(store.get('hbut_resource_dir_cache_v4')).toBe('{"real":true}')
    expect(store.get('cache:semesters')).toBe('{"real":true}')
    expect(store.get('cache:classroom:buildings')).toBe('{"real":true}')
    vi.unstubAllGlobals()
  })
})

describe('演示账号宿舍树与电费夹具', () => {
  type DormNode = { value: string; label: string; children?: DormNode[] }

  it('内置双计费宿舍树结构完整，默认寝室可选且每次返回独立副本', async () => {
    const fixtures = await importModule<{
      getTestAccountDormitoryDataset: () => DormNode[]
    }>('src/utils/test_account_fixtures.js')

    const tree = fixtures.getTestAccountDormitoryDataset()
    expect(tree.map((area) => area.value)).toEqual(['nanhu', 'xunsihe'])

    const nanhu = tree.find((area) => area.value === 'nanhu')
    expect(nanhu?.children?.map((building) => building.value)).toEqual([
      'dongyuan-1',
      'xiyuan-3',
      'zhongqu-5'
    ])

    // 双计费楼栋：每层拆成「照明N层 / 空调N层」，供 mergeLevels 合并出四级选择路径
    const dongyuan = nanhu?.children?.find((building) => building.value === 'dongyuan-1')
    expect(dongyuan?.children?.map((level) => level.value)).toEqual([
      'dy1-l2',
      'dy1-ac2',
      'dy1-l3',
      'dy1-ac3',
      'dy1-l4',
      'dy1-ac4'
    ])
    expect(dongyuan?.children?.[0].children?.map((room) => room.value)).toEqual([
      'dy1-l2-201',
      'dy1-l2-202',
      'dy1-l2-203',
      'dy1-l2-204',
      'dy1-l2-205',
      'dy1-l2-206'
    ])

    // 单计费楼栋保持纯照明三层结构
    const zhongqu = nanhu?.children?.find((building) => building.value === 'zhongqu-5')
    expect(zhongqu?.children?.map((level) => level.value)).toEqual(['zq5-f2', 'zq5-f3'])

    // 默认演示寝室必须存在，否则电费四级选择器会选不到房间
    const level3Rooms = dongyuan?.children?.find((level) => level.value === 'dy1-l3')?.children ?? []
    expect(level3Rooms.some((room) => room.value === 'dy1-l3-302')).toBe(true)

    // 副本隔离：改动返回值不能污染下一次调用
    tree[0].label = 'mutated'
    expect(fixtures.getTestAccountDormitoryDataset()[0].label).toBe('南湖校区')
  })

  it('照明与空调分表返回不同余额，301 房间触发低电量预警', async () => {
    const fixtures = await importModule<{
      resolveTestAccountElectricityBalance: (keyOrPayload?: unknown) => {
        success: boolean
        balance: string
        quantity: string
        status: string
      }
    }>('src/utils/test_account_fixtures.js')

    // 302 照明表（缓存键形式）
    const light302 = fixtures.resolveTestAccountElectricityBalance('electricity:2026000001:dy1-l3-302')
    expect(light302).toMatchObject({
      success: true,
      balance: '39.67',
      quantity: '68.40',
      status: '正常'
    })

    // 302 空调表（房间 verify 形式）
    const ac302 = fixtures.resolveTestAccountElectricityBalance('dy1-ac3-302')
    expect(ac302).toMatchObject({
      success: true,
      balance: '65.42',
      quantity: '112.80',
      status: '正常'
    })

    // 双计费卡片需要照明/空调两张表数值不同
    expect(light302.quantity).not.toBe(ac302.quantity)

    // 301 为低电量预警房（低于 10 度）
    const lowRoom = fixtures.resolveTestAccountElectricityBalance({ room_id: 'dy1-l3-301' })
    expect(lowRoom).toMatchObject({ success: true, status: '余额偏低' })
    expect(Number(lowRoom.quantity)).toBeLessThan(10)

    // 其余房间按房间号稳定派生，多次调用结果一致
    const other = fixtures.resolveTestAccountElectricityBalance('dy1-l2-203')
    expect(other.success).toBe(true)
    expect(fixtures.resolveTestAccountElectricityBalance('dy1-l2-203').quantity).toBe(other.quantity)
  })

  it('electricity_usage_stats 返回近 7 天与近 6 个月升序趋势', async () => {
    const fixtures = await importModule<{
      resolveTestAccountNativeResponse: (command: string, args?: Record<string, unknown>) => {
        success: boolean
        room_name: string
        today_use: string
        points: Array<{ label: string; date: string; value: number; unit: string }>
        month_points: Array<{ label: string; date: string; value: number; unit: string }>
      }
    }>('src/utils/test_account_fixtures.js')

    const res = fixtures.resolveTestAccountNativeResponse('electricity_usage_stats', {
      roomPath: ['nanhu', 'dongyuan-1', 'dy1-l3', 'dy1-l3-302'],
      roomVerify: 'dy1-l3-302',
      roomLabel: '南湖校区 东苑1栋 3层 302房间'
    })

    expect(res.success).toBe(true)
    expect(res.room_name).toBe('南湖校区 东苑1栋 3层 302房间')
    expect(res.points).toHaveLength(7)
    expect(res.month_points).toHaveLength(6)

    // 单位统一为「度」
    expect(res.points.every((point) => point.unit === '度')).toBe(true)
    expect(res.month_points.every((point) => point.unit === '度')).toBe(true)

    // 日期标签为 YYYY-MM-DD / YYYY-MM，字典序即时间序
    const dailyLabels = res.points.map((point) => point.label)
    expect([...dailyLabels].sort()).toEqual(dailyLabels)
    const monthlyLabels = res.month_points.map((point) => point.label)
    expect([...monthlyLabels].sort()).toEqual(monthlyLabels)

    // 末位分别是今天与本月，today_use 与最后一天一致
    const now = new Date()
    const pad = (value: number) => String(value).padStart(2, '0')
    expect(dailyLabels[dailyLabels.length - 1]).toBe(
      `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    )
    expect(monthlyLabels[monthlyLabels.length - 1]).toBe(
      `${now.getFullYear()}-${pad(now.getMonth() + 1)}`
    )
    expect(res.today_use).toBe(res.points[res.points.length - 1].value.toFixed(1))
  })
})

