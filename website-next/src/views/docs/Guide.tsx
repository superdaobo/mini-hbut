import Link from 'next/link';
import {
  Callout,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PLATFORM_ARTIFACTS, PRODUCT_FACTS } from '@/content/docsFacts';

const topicPortals: Array<{ title: string; href: string; desc: string }> = [
  {
    title: '快速开始（3 分钟首次上手）',
    href: '/docs/quick-start',
    desc: '五端安装注意事项、App Store 合规解锁提示、9/10 位学号与教师工号首次登录。',
  },
  {
    title: '用户手册（界面、三布局与时间画布）',
    href: '/docs/user-guide',
    desc: '可逆经典/液态玻璃双主题、简约/此刻/单手三布局、本地课表直答与 AI 截图导课。',
  },
  {
    title: '教务服务全量指南（学生端）',
    href: '/docs/academic',
    desc: '成绩与 GPA、教师/科目双模给分记录、空教室学习时段规划、选课、评教与学籍迎新。',
  },
  {
    title: '教师端全量指南（教职工）',
    href: '/docs/teacher-guide',
    desc: '100% 只读安全白名单、课表主 Tab 三档内嵌网格及 18 项教学监考考务专属视图。',
  },
  {
    title: '校园生活全量指南',
    href: '/docs/campus-life',
    desc: '双计费寝室电费、双轨图书馆预约、双地图导览、小塔出行与原生校园网认证。',
  },
  {
    title: '扩展模块、游乐场与应用中心',
    href: '/docs/extensions',
    desc: '学习通 6 Tab 课程中心、湖工游乐场 12 款签名游戏（含联机五子棋）与第三方应用中心。',
  },
  {
    title: '社区通知与桌面小组件',
    href: '/docs/community-notifications',
    desc: '顶部绿点公告中心、WorkManager/BGTask 静默后台巡检与 Android/iOS 毛玻璃小组件。',
  },
  {
    title: '设置、数据备份与故障排查',
    href: '/docs/settings-data',
    desc: '中/英/日三语切换、跨端加密云同步、内存加密数据库备份与导出中心。',
  },
];

export default function Guide() {
  return (
    <>
      <DocHeader
        section="综合速查与历史兼容路由"
        title="安装与使用速查指南"
        lead={`本页保留固定路由 /docs/guide 兼容书签与站外链接，提供 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）五大平台安装包选型速查表，并引导跳转至按领域拆分的最新模块化用户专页。`}
      />

      <Callout tone="info" title="文档模块化升级说明">
        为避免单篇超长综合文档与各专题页双份维护导致内容滞后，原平铺式长文已升级拆分为 8 篇实时同步源码的用户专页。首次使用推荐直接从{' '}
        <Link href="/docs/quick-start">快速开始</Link> 阅读。
      </Callout>

      <DocSection id="five-platform-quick-table" title="1. 五大平台官方安装渠道速查表">
        <p>
          所有桌面与移动端安装包均可在 <Link href="/#download">官网首页下载区</Link>（EdgeOne 国内 CDN 直连与多源镜像自动回退）或{' '}
          <a href={`${ENDPOINT_FACTS.githubRepo}/releases`} target="_blank" rel="noopener noreferrer">
            GitHub Releases
          </a>{' '}
          免费获取：
        </p>
        <table>
          <thead>
            <tr>
              <th>操作系统</th>
              <th>推荐下载产物 / 商店渠道</th>
              <th>首次安装关键提示</th>
            </tr>
          </thead>
          <tbody>
            {PLATFORM_ARTIFACTS.map((row) => (
              <tr key={row.platform}>
                <td>
                  <strong>{row.platform}</strong>
                </td>
                <td>
                  <code>{row.artifacts.join(' / ')}</code>
                </td>
                <td>{row.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DocSection>

      <DocSection id="modular-user-docs" title="2. 按功能领域直达最新专页">
        <DocCardGrid>
          {topicPortals.map((card) => (
            <DocCard key={card.href} title={card.title} href={card.href}>
              {card.desc}
            </DocCard>
          ))}
        </DocCardGrid>
      </DocSection>
    </>
  );
}
