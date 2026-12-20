import {
  Callout,
  DefinitionList,
  DocCard,
  DocCardGrid,
  DocHeader,
  DocSection,
} from '@/components/docs/Doc';
import { ENDPOINT_FACTS, PRODUCT_FACTS } from '@/content/docsFacts';

interface LifeModule {
  id: string;
  title: string;
  entry: string;
  loginRequirement: string;
  sources: string[];
  usage: string[];
  states: string[];
}

const lifeModules: LifeModule[] = [
  {
    id: 'electricity',
    title: '1. 双计费宿舍电费与用电趋势',
    entry: '首页 → 一码通 → 电费查询（或快捷入口 / 手机桌面电费小组件）',
    loginRequirement: '需融合门户 / 一码通会话',
    sources: [
      'apps/client/src/components/ElectricityView.vue',
      'apps/client/src/utils/dorm_selection.ts',
      'apps/client/src/utils/static_resource_cache.js',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/electricity.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/electricity.rs',
    ],
    usage: [
      '首次进入按校区与楼栋选择寝室后，客户端会自动识别并合并同一楼层的「照明 N 层」与「空调 N 层」房间映射，同屏并列展示照明电表与空调电表实时余额、剩余度数及状态标签。',
      '支持查看近期用电变化与月度趋势统计，低于设定阈值时高亮预警；已绑定的可读房间名会自动同步给后台低电量提醒任务与毛玻璃桌面小组件。',
      `全校宿舍楼栋字典通过远程静态资源清单（${ENDPOINT_FACTS.dormitoryManifestUrl}）按需拉取并缓存在本地，无需等待客户端发版即可热更新新校区或调整后的楼栋树。`,
    ],
    states: [
      '宿舍字典采用「内存 → 本地持久化缓存 → 远程 app-resources 清单」三级回退；电费余额写入 SQLite electricity_cache，弱网或一卡通夜间结算时展示上次成功快照与 sync_time。',
      '单电表老宿舍楼仅展示照明卡片，不会强行渲染空白空调电表。',
    ],
  },
  {
    id: 'campus-code-and-transactions',
    title: '2. 动态校园码、交易流水与校园宽带',
    entry: '首页 → 一码通 → 校园码 / 交易记录 / 校园宽带',
    loginRequirement: '需融合门户 / 一码通会话',
    sources: [
      'apps/client/src/components/CampusCodeView.vue',
      'apps/client/src/components/TransactionHistory.vue',
      'apps/client/src/components/BroadbandView.vue',
      'apps/client/src-tauri/src/modules/one_code.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/transaction.rs',
    ],
    usage: [
      '动态校园码（CampusCodeView）：生成食堂档口、门禁与消费机可用的一卡通动态二维码，实时显示卡余额、扫码支付结果反馈与一键手动刷新（注：教师端另有独立的禁用付款码身份核验视图）。',
      `一码通交易流水（TransactionHistory）：按月拉取消费与充值账单，自动按食堂、商超、淋浴、打印等场景匹配语义图标；${PRODUCT_FACTS.versionTag} 新增服务端「余额明细」独立 Tab 与分类筛选，账目核对更清晰。`,
      '教育网校园宽带（BroadbandView）：每次打开基于当前一码通会话实时签发一次性未消费票据（tid），支持应用内一键跳转官方宽带充值查询页或生成专属二维码供手机扫码办理。',
    ],
    states: [
      '交易记录支持 transaction_cache 离线回退与导出中心按月汇总导出；校园宽带的 tid 票据具有一次性时效，重新进入页面会自动重新签发。',
      '原「体育场馆（SportsVenueView）」因强依赖校内专网 172.16.54.20 且外网无法直达，首页默认隐藏以杜绝外网死入口。',
    ],
  },
  {
    id: 'library-search-and-dual-reserve',
    title: '3. 馆藏图书检索与「原生 + 超星」双轨图书馆预约',
    entry: '首页 → 校园资源 → 图书查询；首页 → 学习通 → 图书馆预约 / 预约',
    loginRequirement: '馆藏检索免登录 · 选座与空间预约需超星/门户登录',
    sources: [
      'apps/client/src/components/LibraryView.vue',
      'apps/client/src/components/LibraryReserveView.vue',
      'apps/client/src/components/ChaoxingReserveView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/library.rs',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/library_reserve.rs',
      'apps/client/src-tauri/src/modules/library_reserve_embed.rs',
    ],
    usage: [
      '馆藏检索（LibraryView，免登录）：按书名、作者或 ISBN 检索图书馆 OPAC 目录，查看索书号、馆藏楼层架位与在馆可借册数（带 library_public_cache 缓存兜底）。',
      '原生图书馆预约（LibraryReserveView）：采用清爽原生四 Tab 面板——完整支持「静音仓」与「研讨室」从时段选择、同伴填表到提交预约的全流程，「座位预约」实时余量查询，以及「我的预约」统一查看与取消。',
      '内嵌官方预约（ChaoxingReserveView）：由于座位快速预约最终提交强制要求真人点击超星行为验证码（cxCaptcha），客户端同步提供直达官方座位/静音仓/研讨室页面的内嵌模块——桌面端走独立 Rust 子 WebView、iOS 走本地 Bridge 反向代理沙箱、Android 按需无缝唤起浏览器，两条轨道优势互补。',
    ],
    states: [
      '查看与取消本人预约统一收敛在原生「图书馆预约 → 我的预约」面板，避免双入口状态割裂；未建立超星会话时页面会展示一键登录引导。',
    ],
  },
  {
    id: 'dual-campus-maps',
    title: '4. 双地图体系：高清照片地图 vs 腾讯智慧校园导览',
    entry: '首页 → 校园资源 → 校园地图 / 校园导览',
    loginRequirement: '全部免登录即用',
    sources: [
      'apps/client/src/components/CampusPhotoMapView.vue',
      'apps/client/src/components/CampusMapView.vue',
      'apps/client/src/features/campus-guide/views/CampusGuideShell.vue',
    ],
    usage: [
      '照片版校园地图（CampusPhotoMapView）：提供高分辨率手绘/航拍静态地图，支持双指无级缩放、拖拽定位教学楼与实验楼，首次打开后自动缓存图片至本机，地下室无网亦可秒开查楼。',
      '腾讯地图版校园导览（CampusGuideShell，含 20+ 专属子视图）：完整接入矢量交互地图，支持分类检索教学楼/食堂/快递点 POI 详情与语音讲解、多主题游览路线、校内摆渡车站点路线、校园活动日历、云游解谜线索以及地标打卡生成专属纪念明信片/校友卡。',
    ],
    states: [
      '两套地图在首页「校园资源」并列独立呈现：查楼号平面图选「校园地图」最快，需要实时 GPS 定位寻路、听语音导览或新生逛校打卡选「校园导览」。',
    ],
  },
  {
    id: 'towergo',
    title: '5. 小塔出行（共享电动车实时找车）',
    entry: '首页 → 校园资源 → 小塔出行',
    loginRequirement: '免登录即用（定位权限按需开启）',
    sources: [
      'apps/client/src/components/TowerGoView.vue',
      'apps/client/src/components/towergo/useTowerGoMap.ts',
      'apps/client/src/utils/towergo_api.ts',
      'apps/client/src/utils/towergo_map.ts',
    ],
    usage: [
      '在应用内直接查看校园周边「小塔出行」共享电动车实时分布、剩余电量/续航里程与服务区电子围栏（禁停区/还车点）。',
      '移动端配备跟手三档吸附底部抽屉（桌面端自适应双栏分屏），可在「实时地图 / 附近车辆距离排序列表 / 服务围栏说明」三个面板间自由切换，选中车辆后支持步行寻车路线指引。',
    ],
    states: [
      '未授予系统定位权限时默认以湖工大校园中心坐标拉取车辆，不阻断找车浏览；开启系统定位后可一键刷新身边最近可用车辆。',
    ],
  },
  {
    id: 'campus-network-and-links',
    title: '6. 校园网原生认证、学校官网与常用导航',
    entry: '我的 → 校园网认证 / 学校官网 / 常用链接',
    loginRequirement: '按需使用（支持本地密钥环记住宽带口令）',
    sources: [
      'apps/client/src/components/CampusNetworkView.vue',
      'apps/client/src/components/SchoolWebsiteView.vue',
      'apps/client/src/components/QuickLinksView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/modules/campus_network/',
      'apps/client/src-tauri/src/modules/school_website_embed.rs',
    ],
    usage: [
      '校园网原生认证（CampusNetworkView）：连接宿舍有线网或校内 Wi-Fi（HBUT-WLAN）后，无需等待系统艰难弹出 Captive Portal 网页，客户端可直接探测网关在线态，原生支持锐捷 ePortal 与深澜 Srun 双认证协议及校园网/电信/联通/移动多运营商后缀一键登录下线。',
      '学校官网与常用导航（SchoolWebsiteView / QuickLinksView）：内置学校主页内嵌浏览与融合门户、学习通、教务系统、图书馆等高频官方站点一键直达卡片。',
    ],
    states: [
      '校园网账号密码同样通过系统原生 Keyring 安全记住，非校园网环境下探测会清晰告知「当前未处于校园网认证网关环境」。',
    ],
  },
  {
    id: 'resource-share-and-ai',
    title: '7. WebDAV 资料分享与多模型 AI 校园助手',
    entry: '首页 → 校园资源 → 资料分享 / 校园助手',
    loginRequirement: '资料分享免登录 · AI 校园助手需登录',
    sources: [
      'apps/client/src/components/ResourceShareView.vue',
      'apps/client/src/components/AiChatView.vue',
      'apps/client/src-tauri/crates/mini-hbut-core/src/http_client/ai.rs',
      'apps/client/src-tauri/src/modules/ai.rs',
    ],
    usage: [
      '资料分享（ResourceShareView）：对接远程配置下发的公开学习资料源，支持多级目录浏览、图片/PDF/音视频/文本/Office 按类型在线预览与高速直链下载。',
      'AI 校园助手（AiChatView）：支持多会话管理、流式 Markdown 回复及附件文档解析（支持上传 docx、pdf、txt、md，单文件上限 20 MB），适合课程复习总结与校园问答。',
    ],
    states: [
      'AI 会话历史缓存在本地 ai_session_cache 中以便离线查阅过往笔记；流式连接遇到网络抖动时自动在本地 HTTP Bridge 与原生 Tauri 命令通道间优雅回退。',
    ],
  },
];

const quickSummary: Array<{ term: string; desc: string }> = [
  {
    term: '五大免登录公共工具',
    desc: '馆藏图书查询、照片版校园地图、腾讯地图校园导览、WebDAV 资料分享、小塔出行均无需登录教务账号，安装后开箱即用。',
  },
  {
    term: '静态资源热更新契约',
    desc: '宿舍电费楼栋房间映射通过官网 CDN 的 app-resources/dormitory/manifest.json 分发并做本地版本化缓存，兼顾离线秒开与零发版数据订正。',
  },
  {
    term: '校内专网边界诚实收敛',
    desc: '对于必须处于校园内网才能访问的系统（如校园网认证网关探测、已默认隐藏的内网场馆接口），客户端均执行前置探测并给出明确网络指引。',
  },
];

export default function CampusLife() {
  return (
    <>
      <DocHeader
        section="用户文档"
        title="校园生活全量指南"
        lead={`本页覆盖 ${PRODUCT_FACTS.name}（${PRODUCT_FACTS.versionTag}）中围绕一码通、图书馆、地图出行、校园网与学习资源的全部生活服务模块，详细说明每项能力的操作方式、免登录边界与离线降级行为。`}
      />

      <DocSection id="overview" title="免登录边界与静态资源机制">
        <DefinitionList items={quickSummary} />
        <Callout tone="tip" title="绑定一次寝室，多端联动提醒">
          首次在「电费查询」中选定宿舍房间后，客户端会自动记住照明与空调双电表映射——此后无论是打开桌面端/手机端电费小组件，还是开启「通知」Tab 的低电量后台巡检，都会直接复用该房间配置。
        </Callout>
      </DocSection>

      <DocSection id="modules" title="七大校园生活场景详解">
        {lifeModules.map((module) => (
          <div key={module.id} className="mb-10 last:mb-0">
            <h3 id={module.id}>{module.title}</h3>
            <p>
              <strong>客户端入口：</strong>
              {module.entry}
              <span className="ml-3 inline-block rounded-full bg-blue-600/[0.08] px-2.5 py-0.5 text-[12.5px] font-medium text-blue-600">
                {module.loginRequirement}
              </span>
            </p>
            <p className="text-[14px] leading-7 text-ink-subtle">
              <strong>受控源码路径：</strong>
              {module.sources.map((path, i) => (
                <span key={path}>
                  {i > 0 ? '、' : null}
                  <code>{path}</code>
                </span>
              ))}
            </p>
            <h4>使用方法与功能亮点</h4>
            <ul>
              {module.usage.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <h4>运行状态与异常兜底</h4>
            <ul>
              {module.states.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </DocSection>

      <DocSection id="source-evidence" title="源码与静态资源契约索引">
        <ul>
          <li>
            <strong>首页「一码通 / 学习通 / 校园资源」分组定义</strong>：<code>apps/client/src/config/dashboard_modules.ts</code>。
          </li>
          <li>
            <strong>远程宿舍树静态资源清单</strong>：<code>website-next/public/app-resources/dormitory/manifest.json</code>（线上部署于官网根路径，供原生客户端拉取）。
          </li>
          <li>
            <strong>一码通与电费 Rust 模块</strong>：<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/electricity.rs</code>、<code>apps/client/src-tauri/src/modules/one_code.rs</code>、<code>apps/client/src-tauri/crates/mini-hbut-core/src/modules/transaction.rs</code>。
          </li>
          <li>
            <strong>双轨图书馆预约与校园导览目录</strong>：<code>apps/client/src/components/library-reserve/</code>、<code>apps/client/src/features/campus-guide/views/</code>、<code>apps/client/src/components/towergo/</code>。
          </li>
        </ul>
      </DocSection>

      <DocCardGrid>
        <DocCard title="继续阅读社区与通知" href="/docs/community-notifications">
          了解顶部公告中心、后台静默巡检（成绩/课表/考试/电费）与毛玻璃桌面小组件。
        </DocCard>
        <DocCard title="阅读扩展模块与游乐场" href="/docs/extensions">
          查看学习通 6 Tab 课程中心、湖工游乐场 12 款签名游戏与第三方应用中心。
        </DocCard>
      </DocCardGrid>
    </>
  );
}
