/**
 * i18n 完整性契约测试（issue #785，epic #784 的基建）。
 *
 * 供 #784 各批次代理（A-J）使用：每迁移完一个文件（消灭其中全部硬编码中文），
 * 就把该文件追加进下方 I18N_MIGRATED_FILES 白名单，本测试随即开始看守它——
 * 一旦有人往已迁移文件里写回硬编码中文（注释除外），测试立刻失败。
 *
 * ── 如何往白名单追加文件 ──
 * 1. 将目标文件里的用户可见中文全部改为 t('域.页面.元素')；
 * 2. 在 zh-CN.ts / en.ts / ja.ts 三侧同步补齐 key（测试 2 强制校验集合一致）；
 * 3. 把文件相对 apps/client/src 的路径（正斜杠，如 'components/HomeView.vue'）
 *    追加进 I18N_MIGRATED_FILES，跑 npx vitest run src/utils/i18n_coverage.spec.ts 验证。
 *
 * 豁免规则（不算违规）：
 * - JS/TS 行注释（// …）、块注释（/* … *\/）与 .vue/.html 中 <!-- --> 注释里的中文；
 * - 语言名称等按惯例保留原文的 value（在字典 .ts 内，不在扫描范围）；
 * - 本 spec 及其他 *.spec.ts 测试文件（不在白名单即不检查）；
 * - 白名单外的文件完全不检查（未迁移的页面由后续批次逐个接管）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { messages, ensureLocaleMessages } from './app_i18n'

/**
 * 已迁移文件白名单（相对 apps/client/src 的 POSIX 路径，正斜杠分隔）。
 * 初始仅含 #785 基建本批完成迁移的文件；#784 各批次迁移完成后逐批追加。
 *
 * #787：SettingsView.vue / SettingsView.html 已完成设置中心全量 sections 文案迁移
 * （header/tab/语言 section 之外的主题、个性化、套装、字体、后端、安全、调试全部接入 t()），
 * 纳入白名单由契约测试看守，防止硬编码中文回写。
 */
const I18N_MIGRATED_FILES: string[] = [
  // #785：toast.js 无内置中文文案（文案由调用方传入），纳入白名单防止回退
  'utils/toast.js',
  // #785：本批接入 t() 的公共组件（内置默认文案 / 无障碍标签已全部 t() 化）
  'components/templates/TEmptyState.vue',
  'components/templates/TModal.vue',
  // #787：设置中心全量 sections 文案英文化（含外置模板与全部数据驱动文案）
  'components/SettingsView.vue',
  'templates/views/SettingsView.html',
  // #788 批次 C：课表域（ScheduleView 入口 + Schedule 系列组件 + 组合函数/常量/工具）
  'components/ScheduleView.vue',
  'components/GlobalScheduleView.vue',
  'features/schedule/constants.ts',
  'features/schedule/utils/i18n_text.ts',
  'features/schedule/components/ScheduleTopbar.vue',
  'features/schedule/components/ScheduleGrid.vue',
  'features/schedule/components/ScheduleDrawer.vue',
  'features/schedule/components/ScheduleBanners.vue',
  'features/schedule/components/ScheduleConfirmDialog.vue',
  'features/schedule/components/ScheduleCourseDetail.vue',
  'features/schedule/components/ScheduleAddCourseDialog.vue',
  // #836：统一「添加安排」创建器（课程/日程切换）及其字段区、日程表单与日程领域层
  'features/schedule/components/ScheduleAddArrangementDialog.vue',
  'features/schedule/components/ScheduleCourseForm.vue',
  'features/schedule/components/ScheduleEventForm.vue',
  'features/schedule/composables/useScheduleEvents.ts',
  'features/schedule/utils/eventTypes.ts',
  // #838：个人日程详情 surface（独立于课程详情语义）与详情状态编排
  'features/schedule/components/ScheduleEventDetail.vue',
  // 课表考试叠加层：考试卡 / 考试详情 / 数据层 / 领域纯函数（文案全部走 t()，中文仅在注释里）
  'features/schedule/components/ScheduleExamCard.vue',
  'features/schedule/components/ScheduleExamDetail.vue',
  'features/schedule/composables/useScheduleExamData.ts',
  'features/schedule/utils/examTypes.ts',
  'features/schedule/composables/useScheduleEventDetail.ts',
  'features/schedule/components/ScheduleManageCoursesDialog.vue',
  'features/schedule/components/ScheduleWeekPicker.vue',
  'features/schedule/composables/useScheduleEditor.ts',
  'features/schedule/composables/useScheduleMenu.ts',
  'features/schedule/composables/useScheduleSemester.ts',
  'components/NotificationView.vue',
  'components/SchoolInboxView.vue',
  'components/ChaoxingInboxView.vue',
  'utils/local_reminder_scheduler.ts',
  'utils/notify_center_checks.ts',
  'utils/notify_center_inbox.ts',
  'utils/notify_center_electricity.ts',
  'components/ElectricityView.vue',
  'components/BroadbandView.vue',
  'components/CampusNetworkView.vue',
  'components/CampusCodeView.vue',
  'features/identity/components/IdentityApprovalOverlay.vue',
  'features/identity/components/IdentityDeviceSettings.vue',
  'features/identity/components/IdentityClientCard.vue',
  'features/identity/components/IdentityScopeList.vue',
  'features/identity/components/IdentityResultState.vue',
  'features/identity/views/IdentityAuthHistoryView.vue',
  'features/identity/qr/IdentityQrLoginEntry.vue',
  'features/identity/qr/IdentityQrScanner.vue',
  'features/identity/identityService.ts',
  'components/ExportCenterView.vue',
  'components/CourseSelectionView.vue',
  'templates/views/CourseSelectionView.html',
  'components/ForumView.vue',
  'templates/views/ForumView.html',
  'templates/views/AiChatView.html',
  'components/AiChatView.vue',
  'templates/views/ResourceShareView.html',
  'components/ResourceShareView.vue',
  'components/MeView.vue',
  'components/UpdateDialog.vue',
  'components/SplashScreen.vue',
  'components/FeedbackView.vue',
  'components/ServiceStatsView.vue',
  'components/ExamView.vue',
  'components/TransactionHistory.vue',
  'components/RankingView.vue',
  'components/OfficialView.vue',
  'components/SchoolWebsiteView.vue',
  'components/PrivacyDataView.vue',
  'components/TeachingEvalView.vue',
  'components/ConfigEditor.vue',
  // #1055：图书馆预约视图（座位 / 静音仓 / 研讨室 + 我的预约），全量文案走 i18n
  'components/LibraryReserveView.vue',
  // #1057：座位预约查询面板与其领域层（全量文案走 i18n，中文仅出现在注释里）
  'components/library-reserve/ReserveSeatPanel.vue',
  'components/library-reserve/seatCatalog.ts',
  // #1081：房间模式领域层与页面内签名模块（同样无用户可见硬编码中文）
  'components/library-reserve/roomCatalog.ts',
  'components/library-reserve/seatSigner.ts',
  // #1081：官方页内嵌三分支（桌面浮层 / 桥代理 iframe / 系统浏览器降级）与其模式判定
  'components/library-reserve/LibraryReserveEmbed.vue',
  'utils/library_reserve_embed.ts',
  // A15：预约模块（内嵌官方页）视图，文案全部走 i18n
  'components/ChaoxingReserveView.vue'
]

/** CJK 统一表意文字 + 扩展A 区段（中文标点不在区段内，目标是消灭表意文字本身） */
const CJK_PATTERN = /[\u4e00-\u9fff\u3400-\u4dbf]/

const clientSrcRoot = resolve(process.cwd(), 'src')

/**
 * 剥离注释后返回逐行内容（保持行号）。
 * .vue 文件同时包含模板区（HTML 注释）与脚本区（JS 注释），两类注释都要剥离：
 * 用空格遮盖 HTML 与 JS 块注释，保留换行和两侧文本的间隔，再逐行截断 // 行注释。
 * 注意 // 截断对 "https://" 字符串的误伤：截断只会丢弃 CJK 检查范围，
 * 且 URL 中不含 CJK，不会产生假阴性/假阳性风险（URL 出现中文本身也该被查出）。
 */
const stripComments = (source: string): string[] => {
  const text = source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, block =>
    block.replace(/[^\r\n]/g, ' ')
  )
  // 再逐行截断行注释
  return text.split('\n').map((line) => {
    const idx = line.indexOf('//')
    return idx >= 0 ? line.slice(0, idx) : line
  })
}

describe('i18n 完整性契约（#785，#784 各批次共同看守）', () => {
  it('多行注释保留行号，注释两侧的斜杠不会拼成行注释', () => {
    const lines = stripComments('<!-- 甲\n乙 -->\n/<!-- 丙 -->/中文\n/* 丁\n戊 */结束')
    expect(lines.map(line => line.trim())).toEqual(['', '', expect.stringMatching(/^\/ +\/中文$/), '', '结束'])
  })

  it('测试 3：白名单内文件必须存在（防止文件改名/删除后白名单腐化）', () => {
    expect(I18N_MIGRATED_FILES.length).toBeGreaterThan(0)

    const missing = I18N_MIGRATED_FILES.filter((rel) => {
      // 统一 POSIX → 平台路径；resolve 基于 apps/client/src
      const full = resolve(clientSrcRoot, ...rel.split('/'))
      return !existsSync(full)
    })

    expect(missing).toEqual([])
  })

  it('测试 1：白名单内文件源码（注释豁免后）不得含 CJK 硬编码', () => {
    const violations: string[] = []

    for (const rel of I18N_MIGRATED_FILES) {
      const full = resolve(clientSrcRoot, ...rel.split('/'))
      const source = readFileSync(full, 'utf8')
      const codeLines = stripComments(source)

      codeLines.forEach((line, i) => {
        if (CJK_PATTERN.test(line)) {
          violations.push(`${rel}:${i + 1}: ${line.trim().slice(0, 80)}`)
        }
      })
    }

    expect(violations).toEqual([])
  })

  it('测试 2：zh-CN / en / ja 字典 key 集合完全一致', async () => {
    // #993：en / ja 字典改为按需动态加载，断言前必须显式预热，
    // 否则会读到空对象而误判「全部 key 缺失」。
    await ensureLocaleMessages('en')
    await ensureLocaleMessages('ja')
    const zhKeys = Object.keys(messages['zh-CN']).sort()
    const enKeys = Object.keys(messages.en).sort()
    const jaKeys = Object.keys(messages.ja).sort()

    const missingInEn = zhKeys.filter((k) => !enKeys.includes(k))
    const missingInZh = enKeys.filter((k) => !zhKeys.includes(k))
    const missingInJa = zhKeys.filter((k) => !jaKeys.includes(k))
    const extraInJa = jaKeys.filter((k) => !zhKeys.includes(k))

    expect({ missingInEn, missingInZh, missingInJa, extraInJa }).toEqual({
      missingInEn: [],
      missingInZh: [],
      missingInJa: [],
      extraInJa: []
    })
    expect(enKeys).toEqual(zhKeys)
    expect(jaKeys).toEqual(zhKeys)
  })
})
