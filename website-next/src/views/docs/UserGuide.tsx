import Link from 'next/link';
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

const homeLayouts: Array<{ term: string; desc: string }> = [
  {
    term: '简约（默认布局）',
    desc: '保留经典仪表盘全貌：顶部天气与周次、今日安排/授课进度卡、5 格自定义快捷入口、首页「推荐应用」以及底部分类功能宫格，适合习惯一屏浏览全量服务的用户。',
  },
  {
    term: '此刻（Glance）',
    desc: '极简意图驱动首屏：突出展示大号时间、下一节课名与上课教室，其余安排收纳于「今天 · N 项」折叠区按需展开（旧版独立日程首页用户升级后自动平滑迁移至此布局）。',
  },
  {
    term: '单手（Pocket）',
    desc: '专为手机单手握持优化：核心切换栏下沉至下半屏（常用 / 日程 / 全部），全局搜索框与匹配结果始终保持在拇指触达与软键盘可视区域内，避免顶栏够不着或被键盘遮挡。',
  },
];

const moduleGroups: ReadonlyArray<{ title: string; desc: string; login: string; to: string }> = [
  {
    title: '教务服务（12 项 + 智慧迎新）',
    desc: '涵盖成绩查询、给分记录（教师/科目双模式）、考试安排、绩点排名、学业完成情况、全校课表、选课中心、培养方案、学生评教、空教室与学习时段规划、校历及校内信箱；另有免登录「智慧迎新」面板。',
    login: '需学号登录（智慧迎新免登）',
    to: '/docs/academic',
  },
  {
    title: '学习通专区（5 项）',
    desc: '独立一级分类，包含学习通课程中心（6 Tab / 16 维学习统计与作业考试只读汇总）、学习通收件箱、班级空间云盘资料下载、原生图书馆预约（静音仓/研讨室/座位）及内嵌超星官方预约页。',
    login: '需超星 / 融合门户会话',
    to: '/docs/extensions',
  },
  {
    title: '一码通生活（5 项）',
    desc: '涵盖动态校园码、双计费宿舍电费（同楼层照明+空调自动合并与月度趋势）、一码通交易流水（含服务端「余额明细」分类筛选）与校园宽带查询；体育场馆因依赖校内专网默认隐藏避免外网死入口。',
    login: '需门户 / 一码通会话',
    to: '/docs/campus-life',
  },
  {
    title: '校园资源（6 项）',
    desc: '包含馆藏图书检索、照片版高清校园地图、腾讯地图版智慧校园导览（POI 语音/路线/校车/打卡明信片）、WebDAV 资料分享、小塔出行共享电动车地图（以上 5 项均免登录即用）以及多模型流式 AI 校园助手。',
    login: '5 项免登录 · AI 助手需登录',
    to: '/docs/campus-life',
  },
  {
    title: '推荐应用、游乐场与更多扩展',
    desc: '首页「推荐应用」与「我的 → 应用中心」承载经审核的校园第三方应用（支持 Casdoor 免点深链登录）；「湖工游乐场」提供 12 款签名小游戏、积分/湖工币与漂流瓶；「更多模块」提供口令保护的学习通签到助手。',
    login: '按具体应用与模块决定',
    to: '/docs/extensions',
  },
  {
    title: '教师端专属工作台（18 项只读视图）',
    desc: '教职工工号登录后自动切换至教师首页与「教务系统 / 学习通 / 校园资源」三分类，覆盖今日授课、课表主 Tab 三档内嵌网格、监考、考勤、工作量、成绩录入进度、工作流与教师一码通。',
    login: '需教职工融合门户登录',
    to: '/docs/teacher-guide',
  },
];

const commonStates: ReadonlyArray<{ name: string; desc: string }> = [
  {
    name: '全链路离线可用（Offline First）',
    desc: '当处于地下室弱网、未连校园网或教务夜间维护时，请求会在超时阈值内快速回退本地 SQLite 按账号/学期隔离的持久快照，顶部展示非阻塞离线提示横幅并标注上次同步时间（sync_time）；恢复联网后后台静默预热刷新。',
  },
  {
    name: 'SWR 秒开与跨日自动校准',
    desc: '高频主视图启用 KeepAlive 与 Stale-While-Revalidate 策略：切页或冷启动优先零闪烁渲染本地最新快照，同时检测跨日或换学期变更并在后台回源更新；选课/退课成功后自动触发课表与首页刷新。',
  },
  {
    name: '空状态与数据完整性保护',
    desc: '接口成功返回空列表（如本学期暂无考试、当前周无课、当月无消费）将展示友好空状态；在课表或考试数据尚未同步完整前，首页不会盲目推断个人空闲时段，防止误导自习规划。',
  },
  {
    name: '会话自动续期与重登引导',
    desc: '学校系统 Cookie 过期时，Rust 内核会优先使用系统原生 Keyring / AndroidKeyStore 中的凭据原子恢复会话；若遇密码修改、图形验证码连续拦截或临时扫码会话到期，页面会明确提示前往「我的」页重新验证。',
  },
];

const quickReference: ReadonlyArray<readonly [feature: string, entry: string, desc: string]> = [
  ['液态玻璃 / 首页布局', '首页编辑按钮 或 我的 → 设置中心 → 外观', '在「经典 / 液态玻璃」双主题与「简约 / 此刻 / 单手」三布局间无损切换。'],
  ['本地直答与全局搜索', '首页搜索框 / 桌面 Ctrl(Cmd) + K', '按名称/别名/拼音搜服务与课程，支持直接回答「明早有课吗」等课表短问句。'],
  ['时间画布与 AI 导课', '底部主 Tab → 课表（右上角抽屉）', '同轴查看课程、个人日程与红色「考」字卡；复制内置提示词由 AI 识别截图一键导课。'],
  ['给分记录（双模式）', '首页 → 教务服务 → 给分记录（或点课程详情教师名）', '按「教师」或「科目」双维度检索历年分数段与平均绩点分布。'],
  ['空教室与自习规划', '首页空档卡片 / 教务服务 → 空教室', '自动识别本周无课无考空档，按日期、教学周、连续节次与教学楼筛选空闲教室。'],
  ['双计费宿舍电费', '首页 → 一码通 → 电费查询', '自动合并同层照明与空调电表，展示双卡余额、月度趋势与低电量提醒。'],
  ['图书馆预约（双轨）', '首页 → 学习通 → 图书馆预约 / 预约', '原生界面速查静音仓、研讨室与座位余量；提交选座人工验证时平滑衔接官方内嵌页。'],
  ['湖工游乐场与应用中心', '首页 → 推荐应用 或 我的 → 应用中心 / 游乐场', '畅玩 12 款湖工小游戏（含五子棋在线对战），或在隔离窗口免密登录校园第三方应用。'],
  ['多语言与数据备份', '我的 → 设置中心 / 隐私与数据 / 导出中心', '切换中/英/日三语，导出 JSON / PNG 长图 / ICS 日历，或生成内存加密的 SQLite 备份。'],
];

export default function UserGuide() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="用户手册"
        lead={`本手册面向日常使用 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）的学生与教师，全面梳理四大底部主导航、液态玻璃双主题、三种首页布局、时间画布课表及全量功能分类地图。`}
      />

      <DocSection id="reading-path" title="按身份选择阅读路径">
        <ol>
          <li>
            <strong>本科生与研究生新用户</strong>：先看 <Link href="/docs/quick-start">快速开始</Link> 完成安装登录，随后阅读本页掌握首页三布局与时间画布课表，再按需查阅{' '}
            <Link href="/docs/academic">教务服务</Link> 与 <Link href="/docs/campus-life">校园生活</Link>。
          </li>
          <li>
            <strong>教职工用户</strong>：完成融合门户工号登录后，建议直接前往专门编写的{' '}
            <Link href="/docs/teacher-guide">教师端指南</Link>，了解三档应用内课表网格与 18 项只读教学考务功能。
          </li>
          <li>
            <strong>换机迁移、个性化与异常排查</strong>：需要跨设备云同步、导出日历/长图或管理授权记录请看{' '}
            <Link href="/docs/settings-data">设置与数据</Link>；遇到网络或权限提示请看{' '}
            <Link href="/docs/troubleshooting">故障排查</Link>。
          </li>
        </ol>
      </DocSection>

      <DocSection id="home-navigation" title="全局导航、液态玻璃与三种首页布局">
        <p>
          客户端主框架由底部固定<strong>四大主 Tab</strong>驱动：<strong>{CLIENT_SCALE_FACTS.mainTabs.join('、')}</strong>（早期旧版的底部「论坛」栏已下线移除，移动端安装包亦默认剔除隐藏论坛页以精简体积）。顶部右侧常驻带在线绿点的<strong>公告通知中心</strong>，从任意二级业务页点击左上角返回均可精准回到进入前的父视图。
        </p>

        <h3>可逆双主题：经典 vs 液态玻璃（Liquid Glass）</h3>
        <p>
          {PRODUCT_FACTS.versionTag} 将界面视觉精炼为<strong>「经典」</strong>与<strong>「液态玻璃」</strong>两套正交主题（移除了旧版繁杂的预设套装）：液态玻璃为底栏、天气、搜索与浮层赋予细腻的半透明折射质感，底栏支持跟手滑动高光、落点预览与中断回弹，同时严格保障正文对比度，并在低性能 WebView 或开启系统「减弱透明度 / 减弱动态效果」时自动优雅降级。切换主题<strong>不会改动</strong>你当前的首页布局、卡片密度或快捷入口排序。
        </p>

        <h3>三种首页布局：简约 / 此刻 / 单手</h3>
        <DefinitionList items={homeLayouts} />

        <h3>全局拼音别名搜索与本地课表直答</h3>
        <p>
          首页搜索框（桌面端支持快捷键 <code>Ctrl + K</code> / <code>Cmd + K</code>，在输入框或弹窗激活时自动礼让）实时索引本地服务、本周课程、功能别名与拼音首字母，并按当前学生/教师角色过滤可导航目标。你还可以直接输入<strong>「明早有课吗」「今天下午第几节有课」</strong>等简单问句，客户端会在本机即时计算课表并给出直答卡片。此外，设置中提供默认关闭的「分时段服务快捷方式学习」，开启后仅在本机保留近 14 天频次统计以智能推荐常用入口，随时可暂停或一键清除。
        </p>
      </DocSection>

      <DocSection id="time-canvas-schedule" title="时间画布课表与 AI 结构化导课">
        <p>
          底部<strong>「课表」</strong>主 Tab 已从传统静态课程表升级为统一的<strong>「时间画布（Time Canvas）」</strong>，在同一张周视图时间轴上融合三类时间实体：
        </p>
        <ul>
          <li>
            <strong>个人日程（Event）与三态筛选</strong>：点击课表任意空白时间格（两段式确认）即可新建支持任意起止分钟、跨节次的个人自习、社团或实验日程，顶部支持「全部 / 课表 / 日程」三态过滤，并支持七日日程触控与键盘快速预览。
          </li>
          <li>
            <strong>期末考试红卡同轴叠加</strong>：系统自动复用已同步的考试安排缓存，在考试所在教学周的时间轴右侧叠加醒目的红色<strong>「考」</strong>字卡片（时间待定场次以虚线占位卡呈现，顶部日期栏同步标出红点），点击即可弹出只读考场与座位详情。
          </li>
          <li>
            <strong>撞课视图切换与精细显隐</strong>：遇到选修撞课或单双周重叠时，支持在「合并折叠 / 并排平铺」两种视图间切换并持久化保存；教务导入课程支持单门隐藏与一键恢复，自定义课程支持精细选择「仅移除本周」或「移除整学期」；在课程详情弹窗中点击教师姓名可直接跳转查询该教师的<strong>给分记录</strong>。
          </li>
        </ul>

        <Callout tone="tip" title="AI 课表结构化导入（跨校选修 / 辅修 / 截图导课神器）">
          打开课表右上角管理抽屉进入<strong>「AI 导入」</strong>，按四步即可将外部图片或表格课表无损转为原生课程：
        </Callout>

        <Steps
          items={[
            '点击「复制 AI 提示词」（系统会自动将当前主题的 16 色色板与严格 JSON Schema 注入剪贴板）。',
            '打开任意多模态大模型（如 DeepSeek、通义千问、Kimi、ChatGPT 等），粘贴提示词并上传你的课表截图、PDF 或选课文本。',
            '复制大模型输出的 JSON 代码块，回到客户端粘贴或上传 JSON 文件——解析器会自动剥离 Markdown 围栏、执行同名同槽去重与现有课表冲突检测。',
            '在内存网格预览页逐门微调卡片配色与周次，确认无误后一键批量写入自定义课表（同步支持云端加密备份与 ICS 日历导出）。',
          ]}
        />
      </DocSection>

      <DocSection id="feature-map" title="全量功能分类地图">
        <DocCardGrid>
          {moduleGroups.map((group) => (
            <DocCard key={group.title} title={group.title} href={group.to}>
              <span className="mb-1 block text-[13px] font-medium text-blue-600">{group.login}</span>
              {group.desc}
            </DocCard>
          ))}
        </DocCardGrid>
      </DocSection>

      <DocSection id="common-states" title="通用运行状态与离线体验说明">
        <DefinitionList items={commonStates.map((s) => ({ term: s.name, desc: s.desc }))} />
      </DocSection>

      <DocSection id="quick-reference" title="高频能力入口速查表">
        <table>
          <thead>
            <tr>
              <th>能力 / 模块</th>
              <th>客户端进入路径</th>
              <th>核心亮点说明</th>
            </tr>
          </thead>
          <tbody>
            {quickReference.map(([feature, entry, desc]) => (
              <tr key={feature}>
                <td>
                  <strong>{feature}</strong>
                </td>
                <td>{entry}</td>
                <td>{desc}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>
    </>
  );
}
