# 云端数据热备与全量同步引擎 (cloud_sync.js)

## 1. 模块定位与职责

`cloud_sync.ts` 处理登录后的自动同步、课表手动备份与恢复。使用前需要当前账号在本机明确同意。选择、统计队列和微信授权不会随云端设置一起恢复。

### 隐私选择与验收记录（#1600，关联 #1598、#1268）

基线 `4fd3c025b` 的服务配置可触发同步，隐私页只写关闭标记。现在两个开关分别记录本机当前账号的选择。旧版关闭标记继续作为尚未选择时的拒绝记录。未设置、存储不可读、登出、演示或首启协议未通过时，都不执行可选操作。重新开启仍受服务配置和平台限制。切号不沿用上个账号的同意。

- 云同步关闭后，登录、恢复、通知或日程变更、强制上传下载均不得发起传输。关闭或切号会尝试中止在途请求，丢弃迟到结果，阻断重试。已送达的数据无法追回，已有副本保留，可通过反馈申请删除。已开始的本地单学期课表替换会完成，避免先删后加中途留下残缺数据。
- 统计关闭后停止事件、时长、设备信息、导览搜索词上报、心跳、个人统计请求和定时上传。重新同意生成新统计设备标识。网页和原生队列只上传账号与标识都匹配的记录，不重新认领匿名记录或补传撤销前的旧批次。校方查询、本地操作和验证码识别独立可用。

### 微信小程序读取契约

`privacy_options.ts` 导出 `getWechatSyncPolicy(grant?)`。账号变化或云同步选择变化后，接入方可通过 `onPrivacyChange('cloudSync', listener)` 重新读取，返回的函数用于取消订阅。退出登录只结束本机会话，不能据此删除云端历史。

1. 关闭时 `cloudSyncEnabled` 和 `wechatReadAllowed` 都为假，`consentId` 为空。再次开启会生成新编号，旧授权失效。
2. 只有服务端已核验的独立授权满足 `granted === true`、`studentId` 匹配当前账号且 `consentId` 匹配本次开启，客户端才允许显示可读。编号不能作为登录凭据。禁止把开启、登录或账号绑定当作微信授权。
3. 本机关闭时单独保存待暂停的标记。M10 接入方通过 pendingWechatPause 读取本人意图，重新联网或回前台时先查关联再暂停。仅在远端确认暂停或无关联后调用 acknowledgeWechatPause，不能用旧请求的回复清掉新选择。离线或存储不可读时显示未确认，不能宣称已完成远端撤权。重新启用同步也不自动恢复微信读取。

### 隔离复核

在 `apps/client` 使用锁文件离线安装，测试替换网络、原生桥和存储。所有账号和队列为合成数据，单项运行限时 60 秒。

```powershell
npm ci --offline --ignore-scripts --no-fund --no-audit
npm run test:ci -- --maxWorkers=3 privacy_options PrivacyDataView privacy_about_ui_contract cloud_sync usage_tracking_contract harmony_store_compliance accountSwitch sessionOnlineState sessionGate sessionNetworkFastFail GradeCoordinator useScheduleSync statistics_environment logout_game_identity_resilience website_game_text_safety i18n_coverage app_i18n backend_defaults_contract remote_config_app_store
npm run typecheck
cargo build --tests --offline --locked --manifest-path src-tauri/Cargo.toml -p mini-hbut-core -j 3
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml -p mini-hbut-core --lib usage_privacy_tests -j 3
```

| 操作 | 隔离观测 |
| --- | --- |
| 未设置或旧版关闭，触发前后台、登录、强制刷新 | 云下载、上传、统计请求均为 0 |
| 只开云同步并模拟登录，再关闭并重试 | 开启时下载 1 次、上传 1 次，另有 2 次挑战请求。关闭后新增 0 次 |
| 只开统计，混入其他账号的 201 条记录 | 只上传本账号本次同意的记录，其他账号同名事件保留 |
| 统计挑战未返回时关闭，推进 31 分钟，重启和重新开启 | 旧批次上传 0 次，新心跳可发送 |
| 跨窗口关闭、确认中关闭再开启、切号再切回 | 旧请求与旧确认失效，未把迟到结果应用到新会话 |
| Vue 隔离渲染并点击两个开关、清缓存、重新进入与切号 | 状态随当前账号恢复，登出后无法开启 |

未联调真实登录、真机、生产服务或小程序。回退时应继续保留拒绝逻辑，直接退回旧客户端会恢复忽略选择的行为。

## 2. 同步状态机与冷却管理

为了防止用户频繁点击“强制同步”压垮免费的云端容器，或者在后台自动拉取死循环。模块定义了严格基于时间戳的防抖冷却 (Cooldown) 状态：

```mermaid
stateDiagram-v2
    [*] --> Idle
    
    Idle --> CheckCoolDown
    CheckCoolDown --> Blocked : date.now() - last_success < cooldown_Sec
    Blocked --> Idle: 截断(Reason: Cooldown)
    
    CheckCoolDown --> BuildSnapshot : 冷却通过
    BuildSnapshot --> Uploading : [Action: Upload]
    BuildSnapshot --> Downloading : [Action: Download]
    
    Uploading --> Success : API_BASE/v2/cloud_sync
    Success --> UpdateCooldownState : 写入 localStorage (LAST_UPLOAD_SUCCESS)
    UpdateCooldownState --> Idle
    
    Downloading --> Error : 远端无数据或Token失效
    Error --> UpdateCooldownState : 允许重试，不写入长时间封禁
    UpdateCooldownState --> Idle
```

## 3. 核心机制设计

### 3.1 指纹溯源系统 (Fingerprint & Versioning)
缓存是以 `cache:xxxx:studentId` 保存在本地的，它是一个扁平化的 KV 结构。
要进行同步前，需要**构建全局快照**(`buildGradeSnapshot`, `buildRankingSnapshot`)，遍历收集各种带有后缀（如学期 `2023-2024-1`）的 Cache Key。
对于历史成绩同步，最难解决的是结构变迁去重。模块对每条明细数据提供了一套哈希指纹：

```javascript
const makeGradeFingerprint = (item, semester = '') => {
  // 从多种脏数据字段中正则剥离
  const sem = toSafeText(semester) || deriveGradeSemester(item)
  const name = toSafeText(item?.course_name || item?.name || item?.kcmc)
  const score = toSafeText(item?.score || item?.final_score || item?.zcj || item?.cj)
  const credit = toSafeText(item?.credit || item?.xf || item?.course_credit)
  const code = toSafeText(item?.course_code || item?.kch || item?.id)
  
  // 组装不可反演但唯一的字符串
  return `${sem}|${code}|${name}|${score}|${credit}`
}
```
凡是指纹撞车的成绩项，如果在缓存提取过程中合并时会遭到剪裁(`seen.has(fp)`)，保证推送到云端永远是去重的最小体积集合。

### 3.2 自定义课程隔离收集 (`fetchAllCustomCourses`)
除了教务系统的正规课程，用户手动添加的考研辅导班等课程不会包含在原生缓存快照内。
该模块利用 `axios` （或者由于是 Tauri 本地的话，走 axios adapter 隐式映射给 Rust）发起虚拟请求 `api/v2/schedule/custom/list`。将所有手工修补数据也整合进云端包内。

## 4. 远程下发设置 (Remote Config Hook)
注意到 `cloud_sync.js` 依赖于 `app_settings`，其本身其实又是一个远控中心。
`getCloudSyncRuntimeConfig()` 甚至能从远端下发的最新的 JSON 配置里读取 `cooldownSec` 和 `proxyEndpoint`（如果当前云同步后端死掉，开发者更改了云端存储库域，应用能自我发现并接驳到新域名上，具有强健的自愈能力）。
