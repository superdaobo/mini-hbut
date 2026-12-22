# HarmonyOS NEXT 隐私数据映射与合规自查清单（Mini-HBUT 1.5.0）

> 本文档对应华为应用市场（AGC）《应用隐私标签》填报与华为隐私合规自动化检测要求，与代码实现逐项对齐。

---

## 一、个人数据收集、处理、存储与删除全量映射表

| 数据项 | 来源 | 是否离端传输 | 接收方 | 本地存储方式 | 留存周期 | 用户可控开关 | 注销 / 彻底删除路径 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **学号 / 用户名** | 用户主动输入 | 仅非演示登录时发往校园认证网关 | 学校统一身份认证/教务系统 | 沙箱 SQLite + WebView `localStorage` | 直至用户退出或清空本地数据 | 随时退出登录 | 「隐私与数据管理」一键清空 |
| **校园账号密码（仅用户勾选记住密码时）** | 用户主动输入 | 仅登录认证瞬间发往校园认证网关 | 学校统一身份认证系统 | **HarmonyOS `@kit.AssetStoreKit` + `@kit.UniversalKeystoreKit`（HUKS TEE 硬件级加密）**，严禁明文写入 `localStorage` 或普通文件 | 直至取消记住密码、退出或卸载应用（缺省不持久跨卸载） | 默认可关闭记住密码 | 注销/清除本地数据调用 `delete_remembered_credential` 与 `AssetStore.removeSync` 彻底销毁 |
| **会话 Cookie / Token** | 校园系统返回 | 仅用于后续教务/校园查询鉴权 | 对应校园查询接口 | Rust 核心内存态 `HbutClient` + 沙箱 SQLite 会话存储 | 会话有效期内 | 退出登录即失效 | `logout` + 清空本地数据销毁 |
| **课表 / 成绩 / 考试 / 电费缓存** | 校园系统或本地演示夹具 | **不主动上传**（鸿蒙包禁用强制云同步） | 无 | 沙箱 SQLite + 本地缓存 | 缓存 TTL 或直至用户清除 | 可随时清空缓存 | 「清除全部本地数据」彻底清空 |
| **桌面服务卡片快照（今日课程 / 电费 / 考试）** | 本地缓存派生（仅展示摘要） | **不离端** | 无 | `@kit.ArkData` Preferences（`mini_hbut_widget_snapshots_v1`，不含密码/Token） | 直至注销或移除卡片 | 用户自行添加/移除桌面卡片 | 注销/清空本地数据调用 `clear_widget_snapshot` 重置所有卡片为空态 |
| **后台巡检上下文与状态** | 用户主动开启通知刷新后写入 | 仅按系统 `WorkScheduler` 约束请求校园成绩/考试/电费接口 | 对应校园查询接口 | `@kit.ArkData` Preferences（`mini_hbut_bg_work_v1`，**仅存学号 scope 与开关，绝不存密码/Cookie**） | 直至关闭后台刷新或注销 | 通知设置随时关闭 | 注销/清空本地数据调用 `clearBackgroundCheckContext()` 停止 `WorkScheduler` 并删除全部键值 |
| **系统代理提醒队列** | 本地课表/考试时间计算 | **不离端** | HarmonyOS 系统提醒代理 | `@kit.BackgroundTasksKit` `reminderAgentManager` + Preferences ID 映射表 | 至提醒触发或取消 | 通知设置随时关闭 | 注销/清空本地数据遍历全部 scope 台账调用 `cancelLocalReminders` 彻底撤销 |
| **验证码图片（登录需图形验证码时）** | 校园登录页 | 仅非演示登录时按需发往配置的 OCR HTTPS 识别端点 | 配置的 HTTPS OCR 服务 | 仅内存瞬态处理，不落盘 | 单次请求周期 | 可手工输入验证码 | 请求结束即释放 |
| **使用统计 / 遥测事件** | — | **鸿蒙商店包默认拦截阻断** | 无 | 首启未同意前不生成设备 ID | — | — | 清空本地数据一并清除 |
| **演示账号 `reviewer`** | 本地内置夹具 | **100% 离线，零网络请求** | 无 | 内存/会话标记 | 仅演示会话期间 | 随时退出 | 退出演示即清除 |

---

## 二、首启隐私协议硬拦截机制（防「未同意前收集信息 / 联网」驳回）

核心实现文件：
- `apps/client/src/utils/privacy_consent.ts`
- `apps/client/src/components/PrivacyConsentModal.vue`
- `apps/client/src/app/useAppRuntime.ts`
- `apps/client/src/utils/remote_config.ts`
- `apps/client/src/utils/usage_uploader.js`

硬性保证（已由 `apps/client/src/config/harmony_store_compliance.spec.ts` 自动化单测守护）：
1. 在 `VITE_HARMONY_STORE_BUILD=1`（及 HarmonyOS 运行时）下，`requiresStartupPrivacyConsent()` 返回 `true`。
2. 用户点击「同意并继续」写入明确同意记录前：
   - `hasPrivacyConsent()` 与 `isBackgroundNetworkAllowed()` 恒为 `false`；
   - `remote_config.ts` 不发起远程配置拉取；
   - `usage_uploader.js` 不生成匿名设备 ID、不发起任何统计上报；
   - `UpdateCoordinator.ts` 不触发版本更新检测；
   - `useAppRuntime.ts` 延后网络初始化与自动重登，待用户同意触发 `PRIVACY_CONSENT_ACCEPTED_EVENT` 后再平滑恢复。

---

## 三、HarmonyOS 权限最小化清单（`apps/harmony/entry/src/main/module.json5`）

| 权限名称 | 授权方式 | 使用场景与触发条件 | 是否必须 |
| :--- | :--- | :--- | :---: |
| `ohos.permission.INTERNET` | `system_grant` | 用户同意隐私政策并主动查询课表/成绩/考试/电费/图书馆时访问 HTTPS 接口 | 是 |
| `ohos.permission.GET_NETWORK_INFO` | `system_grant` | 供 ArkWeb 与应用内核感知设备网络在线/离线状态，避免误判离线并在恢复联网时自动刷新 | 是 |
| `ohos.permission.PUBLISH_AGENT_REMINDER` | `system_grant`（通知开关经 `@kit.NotificationKit` 动态征求用户同意） | 用户主动开启课前/考试定时提醒时，向系统登记 `reminderAgentManager` 代理提醒 | 按需 |

**明确不申请的敏感/宽权限**（受 `scripts/verify_harmony_project.mjs` 永久门禁拦截）：
- ❌ `ohos.permission.LOCATION` / `ohos.permission.APPROXIMATELY_LOCATION`
- ❌ `ohos.permission.READ_MEDIA` / `WRITE_MEDIA` / `READ_IMAGEVIDEO` / `WRITE_IMAGEVIDEO`（导出全部改走 `DocumentViewPicker` / `photoAccessHelper` 免宽权系统安全选择器）
- ❌ `ohos.permission.READ_CONTACTS` / 短信 / 通话记录 / 剪切板后台静默读取

---

## 四、一键彻底清空本地数据与账号注销闭环

核心实现：`apps/client/src/utils/local_data_wipe.ts`（`wipeAllLocalUserData()`）+ `PrivacyDataView.vue`。

单次点击依次完成以下 8 步闭环（已在 `harmony_store_compliance.spec.ts` 完成全链路单测）：
1. 调用原生 `logout` 销毁当前内存会话与 CookieJar；
2. 调用 `clear_widget_snapshot` 清空 3 类桌面卡片快照并主动刷新为空态；
3. 调用 `clear_runtime_logs` 清空本地运行诊断日志；
4. 遍历所有记住密码账号键调用 `delete_remembered_credential`，销毁 `Asset Store Kit` 中对应硬件加密凭据；
5. 调用 `platformBridge.clearBackgroundCheckContext()` 停止 `WorkScheduler` 调度并清除 `bg_config`/`bg_context`/`bg_state`/`bg_events`；
6. 遍历当前学号、活跃 scope 及全部 `hbu_local_reminder_ledger:*` 台账，调用 `clearRemindersForLogout()` 撤销全部已登记系统代理提醒；
7. 清空 WebView 全部 `localStorage` 与 `sessionStorage`；
8. 清理演示会话标记并调用 `revokePrivacyConsent()`，下次打开应用重新呈现首启隐私弹窗。
