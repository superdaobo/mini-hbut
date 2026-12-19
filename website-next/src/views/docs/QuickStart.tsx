import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
  Steps,
} from '@/components/docs/Doc';
import { CLIENT_SCALE_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const platformInstall: ReadonlyArray<{ name: string; detail: string }> = [
  {
    name: 'iOS / iPadOS（推荐 App Store）',
    detail: `已正式上架 Apple App Store（App ID：${PRODUCT_FACTS.appStoreId}），直接在 App Store 搜索「Mini-HBUT」即可免费安装与自动更新，也可加入官方 TestFlight 获取先行版；无需每 7 天续签证书。GitHub Releases 同时保留未签名 .ipa 供有特殊需求的用户通过 SideStore / AltStore 备选安装。`,
  },
  {
    name: 'Android（arm64）',
    detail:
      '从官网下载区（EdgeOne 国内 CDN 直连加速）或 GitHub Releases 下载 Mini-HBUT_<版本>_arm64.apk 安装。同一官方签名渠道直接覆盖升级时，完整保留 AndroidKeyStore 登录态、离线缓存与个人日程。',
  },
  {
    name: 'Windows（x64）',
    detail:
      '提供 NSIS 安装包（_x64-setup.exe）与简体中文 WiX 安装包（_x64_zh-CN.msi）。首次运行若弹出 Windows SmartScreen 未知发布者拦截，确认安装包来自官网或官方 GitHub Release 后点击「更多信息 → 仍要运行」即可。',
  },
  {
    name: 'macOS（Universal）',
    detail:
      '下载通用架构镜像（_universal.dmg，同时原生支持 Apple Silicon 与 Intel 芯片），将应用拖入 Applications。首次启动若提示「无法验证开发者」，前往「系统设置 → 隐私与安全性」底部点击「仍要打开」。',
  },
  {
    name: 'Linux（x86_64）',
    detail:
      '当前正式发布仅构建便携式 AppImage 包（Mini-HBUT_<版本>_amd64.AppImage），执行 chmod +x 赋予可执行权限后即可直接运行。Ubuntu / Debian 系若提示缺少 WebKit 运行库，请先安装 libwebkit2gtk-4.1-0。',
  },
];

const loginMethods: ReadonlyArray<{ title: string; desc: string }> = [
  {
    title: '融合门户统一身份认证（主力推荐）',
    desc: '全面兼容 10 位本科生学号、9 位研究生学号，以及顶部切换至「教师端」模式后的教职工工号登录。遇到图形验证码时客户端会自动调用主备双域 OCR 服务完成识别；密码安全加密存储在操作系统原生 Keyring / AndroidKeyStore 中，永不上传第三方服务器。',
  },
  {
    title: '融合门户扫码登录（学生 / 教师通用）',
    desc: '支持使用已登录门户的手机端扫描客户端二维码完成快速授权。适合在实验室或公共电脑上临时查课查分（使用完毕后建议在「我的」页点击退出登录清理本地会话）。',
  },
  {
    title: '超星学习通登录（仅学生端）',
    desc: '支持使用已绑定湖工大学号的学习通手机号密码或学习通 App 扫码登录，适合融合门户临时维护但急需查看学习通课程、章节进度或图书馆预约的场景。注：教师端模式统一限定走融合门户认证。',
  },
];

const firstUseFlow: string[] = [
  '安装后启动客户端。即使暂未登录，你也可以直接在首页浏览「智慧迎新」「图书查询」「校园地图」「校园导览」「资料分享」「小塔出行」等免登录公共服务。',
  '前往底部「我的」页（或点击任一需身份模块的引导按钮）完成首次登录。若拥有多个账号（如本硕账号或师生测试号），可在账号管理中保存并随时在线无感切换。',
  `熟悉底部四大主导航栏：「${CLIENT_SCALE_FACTS.mainTabs.join(' / ')}」。首页顶部右侧设有带在线绿点的「公告中心」，搜索框（桌面端支持 Ctrl/Cmd + K）支持按课程名、服务名、拼音检索，还能直接本地回答「明早有课吗」等简单问句。`,
  `按喜好定制外观与首页：默认启用「经典外观 + 简约布局」，你可以在首页编辑或「我的 → 设置中心 → 外观」中随时切换可逆的「液态玻璃」主题，以及「${CLIENT_SCALE_FACTS.homeLayouts.join(' / ')}」三种首页布局与中/英/日界面语言。`,
  '进入底部「课表」主 Tab 确认当前学年学期与教学周：你可以点击空白格添加跨节次「个人日程」，通过课表抽屉的「AI 导入」功能用大模型识别截图批量导课，或导出 .ics 日历文件到系统日历。',
  '前往「宿舍电费」绑定一次寝室房间（自动合并同楼层照明与空调双计费电表），随后在「通知」Tab 开启成绩出分、考前提醒与低电量静默检查，并将毛玻璃小组件添加到手机桌面。',
];

const routeCards: ReadonlyArray<{ title: string; to: string; desc: string }> = [
  {
    title: '用户手册（界面、三布局与时间画布）',
    to: '/docs/user-guide',
    desc: '深入了解液态玻璃主题、简约/此刻/单手三套首页布局、时间画布课表与 AI 结构化导课操作细节。',
  },
  {
    title: '教务服务全量指南（学生端）',
    to: '/docs/academic',
    desc: '逐项查阅成绩与 GPA、教师/科目双模给分记录、选课中心、空教室学习时段规划、学评教与培养方案。',
  },
  {
    title: '教师端全量指南（教职工）',
    to: '/docs/teacher-guide',
    desc: '查看教职工工号登录、100% 只读白名单承诺、课表三档内嵌网格及 18 项教学考务专属功能。',
  },
  {
    title: '故障排查与常见异常恢复',
    to: '/docs/troubleshooting',
    desc: '遇到验证码识别失败、教务夜间维护离线横幅、后台通知不触发或系统安装拦截时按步骤快速定位。',
  },
];

export default function QuickStart() {
  return (
    <>
      <DocHeader
        section="开始"
        title="快速开始"
        lead={`只需 3 分钟，完成 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）在任意设备上的下载安装、账号登录、首页布局定制与核心提醒配置。`}
      />

      <DocSection id="install" title="1. 下载与安装">
        <p>
          推荐优先从官网首页下载区（自动选择 EdgeOne 国内 CDN 或最优 GitHub 加速镜像）及 Apple App Store 获取最新正式版安装包。各平台升级新版本时默认直接覆盖安装，本地会话、离线快照与自定义日程均会自动保留。
        </p>
        <DefinitionList items={platformInstall.map((item) => ({ term: item.name, desc: item.detail }))} />

        <Callout tone="info" title="iOS App Store / TestFlight 合规可见性说明">
          为严格遵守商店审核规范，App Store 与 TestFlight 渠道构建在<strong>未登录状态与审核演示账号下</strong>会默认隐藏「推荐应用」「湖工游乐场」「学习通」「一码通」及写操作入口；当你使用<strong>本人真实湖工大学号或工号</strong>完成门户验证登录后，所有对应角色能力即会自动完整解锁。
        </Callout>
      </DocSection>

      <DocSection id="first-login" title="2. 首次登录与会话恢复">
        <p>
          客户端采用「本机直连学校系统 + 系统原生密钥环持久化」机制。登录成功后，多域会话 Cookie 加密保存在本地 SQLite{' '}
          <code>auth_cookie_v2</code> 表中，冷启动秒开缓存并在后台静默续期；仅当学校侧密码修改或票据彻底失效且无法重登时，才会引导你重新验证。
        </p>
        <DefinitionList items={loginMethods.map((m) => ({ term: m.title, desc: m.desc }))} />
      </DocSection>

      <DocSection id="dashboard" title="3. 六步上手日常核心工作流">
        <p>
          学生端首页按高频校园场景组织为<strong>教务服务、学习通、一码通、校园资源</strong>四大分类（共{' '}
          {CLIENT_SCALE_FACTS.studentDashboardModuleCount} 个首页模块），并附带可自由排序的快捷入口与「推荐应用」专区；教师端登录后则自动呈现专属教学与资源工作台。
        </p>
        <Steps items={firstUseFlow} />
      </DocSection>

      <DocSection id="next-reading" title="4. 继续阅读路径">
        <DocCardGrid>
          {routeCards.map((card) => (
            <DocCard key={card.to} title={card.title} href={card.to}>
              {card.desc}
            </DocCard>
          ))}
        </DocCardGrid>
      </DocSection>
    </>
  );
}
