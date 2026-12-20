import Link from 'next/link';
import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PORT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

interface ChaoxingFeature {
  id: string;
  title: string;
  entry: string;
  sources: string[];
  highlights: string[];
}

const chaoxingFeatures: ChaoxingFeature[] = [
  {
    id: 'chaoxing-hub',
    title: '1. 学习通课程中心（6 Tab / 16 维学习统计）',
    entry: '首页 → 学习通 → 学习通课程中心',
    sources: [
      'apps/client/src/components/ChaoxingHubView.vue',
      'apps/client/src/features/chaoxing/components/ChaoxingStudyRecord.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/online_learning/',
    ],
    highlights: [
      '支持按学期筛选与搜索全部超星课程，并行优化会话握手与接口请求后，首屏课程与详情加载缩短至约 2 秒。',
      '内置 6 大 Tab 与 16 个维度的可视化「学习记录」统计图表，集中展示章节完成进度、任务点、测验、作业与考试只读汇总，并支持章节视频与文档结构化浏览。',
    ],
  },
  {
    id: 'chaoxing-class-and-inbox',
    title: '2. 班级空间云盘与学习通收件箱',
    entry: '首页 → 学习通 → 班级空间 / 学习通收件箱',
    sources: [
      'apps/client/src/components/ChaoxingClassView.vue',
      'apps/client/src/components/ChaoxingInboxView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/chaoxing_class.rs',
    ],
    highlights: [
      '班级空间（ChaoxingClassView）：免去繁琐群聊翻找，按课程班级浏览教师上传的课件 PPT、实验指导书与复习资料并一键下载。',
      '学习通收件箱（ChaoxingInboxView）：聚合课程通知、作业催交提醒与站内通知，与教务「校内信箱」互补覆盖全部教学通知渠道。',
    ],
  },
  {
    id: 'chaoxing-checkin',
    title: '3. 学习通签到辅助（口令解锁扩展）',
    entry: '我的 → 更多模块 → 学习通签到（需输入模块访问口令解锁）',
    sources: [
      'apps/client/src/components/MoreChaoxingCheckinView.vue',
      'apps/client/src/utils/moduleAccess.ts',
      'apps/client/src-tauri/src/modules/chaoxing_checkin/',
    ],
    highlights: [
      '区分「进行中」与「已结束 / 已签」课堂签到活动，支持普通一键签到、经纬度位置签到、拍照上传签到、手势图案签到以及二维码链接/截图识别签到。',
      'Rust 后端严格执行超星官方域名与 hbut.jw.chaoxing.com 桥接域白名单校验；注：早期仓库中实验性的自动刷课页面未在正式用户导航开放，请遵守学校课堂考勤管理规定合理使用辅助工具。',
    ],
  },
];

interface SignedGameItem {
  id: string;
  name: string;
  desc: string;
  source: string;
}

/** 12 个已启用并由 Ed25519 签名发布的动态模块（11 款校园主题游戏 + 1 个游乐场总面板） */
const signedModules: SignedGameItem[] = [
  {
    id: 'hbut_gomoku',
    name: '湖工五子棋（支持在线双人联机）',
    desc: '十五路标准棋盘，既支持本地双人对弈/人机切磋，也已正式接入在线双人实时匹配与房间联机对战。',
    source: 'website/modules-src/hbut_gomoku/project/src/main.js',
  },
  {
    id: 'hecheng_hugongda',
    name: '合成湖工大',
    desc: '经典物理碰撞合成玩法：触控投放周边高校球体逐级合成直至「湖北工业大学」，结算自动同步排行榜。',
    source: 'website/modules-src/hecheng_hugongda/project/src/App.vue',
  },
  {
    id: 'jump_out_hbut',
    name: '跳出湖工大',
    desc: '3D 立体校园建筑跳一跳，按压蓄力精准落点触发连击加分，内置校园地标彩蛋与单局榜单。',
    source: 'website/modules-src/jump_out_hbut/project/src/App.vue',
  },
  {
    id: 'hbut_2048',
    name: '2048 湖工大版',
    desc: '键盘方向键或触控滑动合并数字方格冲击 2048+ 高分，自动保存本地最高纪录与云端排名。',
    source: 'website/modules-src/hbut_2048/project/src/game/GameManager.js',
  },
  {
    id: 'clumsy_bird_hbut',
    name: '笨鸟先飞',
    desc: '轻触屏幕控制角色穿越动态加速的校园障碍管道，考验节奏感与极限反应。',
    source: 'website/modules-src/clumsy_bird_hbut/project/src/game/FlappyGame.js',
  },
  {
    id: 'hbut_monopoly',
    name: '湖工大富翁',
    desc: '掷骰环游湖工大校园棋盘，平衡资金、绩点、精力与影响力，触发随机校园事件卡与建筑经营。',
    source: 'website/modules-src/hbut_monopoly/project/src/game/monopoly.js',
  },
  {
    id: 'hbut_miner',
    name: '湖工矿工',
    desc: '瞄准摆动抓钩抓取学分宝石与校园道具，在倒计时内达成关卡目标分逐关推进。',
    source: 'website/modules-src/hbut_miner/project/src/game/miner.js',
  },
  {
    id: 'hbut_memory_match',
    name: '湖工记忆牌',
    desc: '开局瞬时记忆校园图标排布并快速翻牌配对，按通关耗时与最低失误率结算得分。',
    source: 'website/modules-src/hbut_memory_match/project/src/game/memory.js',
  },
  {
    id: 'hbut_stack',
    name: '湖工叠塔',
    desc: '抓准移动时机逐层精准堆叠高塔方块，超出边缘部分会被削切，挑战最高校园天际线。',
    source: 'website/modules-src/hbut_stack/project/src/main.js',
  },
  {
    id: 'hbut_parking',
    name: '湖工挪车',
    desc: '校园高峰停车场滑块解谜：合理规划横纵车辆腾挪顺序，将目标车辆顺利驶出出口。',
    source: 'website/modules-src/hbut_parking/project/src/main.js',
  },
  {
    id: 'hbut_match3',
    name: '湖工消消乐',
    desc: '交换相邻校园元素达成三连及特殊连消特效，在限定步数内冲击高分连击。',
    source: 'website/modules-src/hbut_match3/project/src/main.js',
  },
  {
    id: 'more_panel',
    name: '湖工游乐场总面板',
    desc: '模块化游戏导航与能力聚合面板，与原生游乐场大厅共享统一 Game SDK v1 上下文与签名分发链路。',
    source: 'website/modules-src/more_panel/project/src/main.js',
  },
];

const securityAndAppCenter: Array<{ term: string; desc: string }> = [
  {
    term: '应用中心（AppCenterView）',
    desc: `通过「首页 → 推荐应用」或「我的 → 应用中心」进入纯净多列图标网格，统一汇聚内置「湖工游乐场」与远端已审核第三方校园应用（${ENDPOINT_FACTS.appCatalogEndpoint}）。桌面端点击第三方应用会开启零 Tauri IPC、按学号 SHA-256 哈希隔离 WebView 存储的受控子窗口，配合 Casdoor OIDC 实现免手动输密一键登录。`,
  },
  {
    term: 'Ed25519 验签与跨源沙箱',
    desc: `所有动态模块包均由发布流水线进行 Ed25519 清单签名、SHA-256 完整性锁定与 release_seq 单调防回放校验，并在独立回环端口（${PORT_FACTS.moduleContentOrigin}）配合受限 iframe sandbox 运行，与 ${PORT_FACTS.httpBridgeOrigin} 业务 Bridge 天然跨源隔离。`,
  },
  {
    term: '页面级权限选择与撤销',
    desc: `${PRODUCT_FACTS.versionTag} 新增模块页面级细粒度授权：模块若请求读取基础昵称或受控会话能力，会在首次打开时弹出权限勾选项，用户可随时在模块宿主顶栏查看、变更或一键撤销已授予的权限。`,
  },
  {
    term: '排行榜隐私脱敏契约',
    desc: '湖工游乐场总榜、单游戏排行榜与漂流瓶互动严格执行客户端 PII 白名单过滤，仅展示脱敏昵称、院系/年级标签与分数，严禁公开展示真实学号。',
  },
];

export default function Extensions() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="扩展模块、游乐场与应用中心指南"
        lead={`本页完整介绍 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）的三大扩展生态板块：学习通全套教学工具、湖工游乐场 V2（含 12 款 Ed25519 签名模块与在线联机五子棋）以及对接 Casdoor 统一认证的第三方应用中心。`}
      />

      <DocSection id="chaoxing-suite" title="学习通教学套件与签到辅助">
        {chaoxingFeatures.map((item) => (
          <div key={item.id} className="mb-8 last:mb-0">
            <h3 id={item.id}>{item.title}</h3>
            <p>
              <strong>客户端入口：</strong>
              {item.entry}
            </p>
            <p className="text-[14px] leading-7 text-ink-subtle">
              <strong>受控源码路径：</strong>
              {item.sources.map((path, i) => (
                <span key={path}>
                  {i > 0 ? '、' : null}
                  <code>{path}</code>
                </span>
              ))}
            </p>
            <ul>
              {item.highlights.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </div>
        ))}
      </DocSection>

      <DocSection id="game-center-v2" title="湖工游乐场 V2 与 12 款签名小游戏">
        <p>
          从首页「推荐应用 → 湖工游乐场」或「我的 → 更多模块」即可进入统一的 <strong>GameCenterView</strong> 大厅。游乐场采用能力驱动架构（同时校验远程灰度开关与服务端实时 <code>/meta.capabilities</code>），按开放状态呈现<strong>游戏大厅、每日任务、积分/等级/湖工币经济系统、全站总排行榜以及校园漂流瓶红包</strong>。
        </p>

        <div className="my-6 space-y-5">
          {signedModules.map((game) => (
            <div key={game.id} className="rounded-[15px] border border-black/[0.06] bg-white p-4">
              <h3 id={`module-${game.id}`} className="!mt-0 text-[16px]">
                {game.name}{' '}
                <code className="ml-1.5 text-[12.5px] font-normal text-ink-subtle">{game.id}</code>
              </h3>
              <p className="!my-1.5 text-[14.5px] text-ink-muted">{game.desc}</p>
              <p className="!mb-0 text-[13px] text-ink-subtle">
                源码入口：<code>{game.source}</code>
              </p>
            </div>
          ))}
        </div>

        <Callout tone="info" title="未启用归档模块说明（hugongda_escape）">
          仓库源码目录中另存有早期实验项目 <code>website/modules-src/hugongda_escape/module.json</code>（湖工大逃生），其清单显式标记为 <code>disabled: true</code>，构建脚本 <code>scripts/build_website_modules.mjs</code> 会自动跳过该目录，因此不会出现在线上游乐场目录中。
        </Callout>
      </DocSection>

      <DocSection id="app-center-and-sandbox" title="第三方应用中心与模块安全边界">
        <DefinitionList items={securityAndAppCenter} />
        <p>
          如果你是希望将自研校园 Web / 原生应用上架至「应用中心」并接入湖工大学生统一身份登录的社团或个人开发者，请直接参阅开发者文档中的{' '}
          <Link href="/docs/api">应用中心与开放接口</Link> 与 <Link href="/docs/identity-oidc">Casdoor OIDC 接入指南</Link>。
        </p>
      </DocSection>

      <DocSection id="source-evidence" title="源码证据索引">
        <ul>
          <li>
            <strong>游乐场与应用中心前端视图</strong>：<code>apps/client/src/components/GameCenterView.vue</code>、<code>apps/client/src/features/appCenter/AppCenterView.vue</code>、<code>apps/client/src/components/MoreView.vue</code>、<code>apps/client/src/components/MoreModuleHostView.vue</code>。
          </li>
          <li>
            <strong>模块验签、解包与跨源宿主内核</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/module_manifest.rs</code>、<code>apps/client/src-tauri/src/modules/module_bundle.rs</code>、<code>apps/client/src-tauri/src/modules/app_center_window.rs</code>。
          </li>
          <li>
            <strong>共享小游戏 SDK 与打包流水线</strong>：<code>website/modules-src/_sdk/</code>、<code>scripts/build_website_modules.mjs</code>、<code>scripts/module_manifest_signer.mjs</code>、<code>scripts/prune_website_module_versions.mjs</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="了解应用中心与开放接口" href="/docs/api">
          查看公开应用目录契约、桌面零 IPC 隔离窗口与第三方校园应用上架审核规范。
        </DocCard>
        <DocCard title="深入模块系统工程原理" href="/docs/module-system">
          面向开发者详解 127.0.0.1:4398 跨源沙箱、Ed25519 签名结构与 Game SDK v1。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
