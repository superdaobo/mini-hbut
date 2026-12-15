# 首页布局与端侧验证记录

本次评审以 `refactor/liquid-glass-core` 的 `44032c0` 为起点，交互基线为 `e79b3b6`，首页排序与主题设置更新至 `7352984`。涉及[首页、搜索与开放平台 #1455](https://github.com/superdaobo/mini-hbut/issues/1455)及[后端与移动端 #1456](https://github.com/superdaobo/mini-hbut/issues/1456)的部分工作。旧版性能基准另见[重构记录](liquid-glass-refactor.md)。

## 两种首页与原有简约模式

可在「首页 → 编辑 → 首页样式」选好后保存，也可在「我的 → 设置中心 → 外观」选择界面主题、首页样式及明暗模式。默认仍为经典外观和简约首页。主题只保留「经典」和「液态玻璃」，已移除风格套装和重复的材质开关。切换主题不修改首页布局、密度或动画。

| 首页 | 适合的时刻 | 检查方法 |
| --- | --- | --- |
| 此刻 `glance` | 走到楼下，想知道下一节在哪 | 主页保留大号时间、课名和教室，省去横排日期。点课程看详情，点「今天 · 2 项」展开当天安排。点「查看课表」或搜「明早有课吗」查看其他日期。 |
| 单手 `pocket` | 拿着书走路，只能用一只手 | 在下半屏切换常用、日程和全部。搜「电费」或 `dianfei`，在有两块电表时检查两行摘要。安卓按返回应先收起键盘，再收起搜索。 |

旧的独立日程首页已移除。原来选它的用户自动转到「此刻」，主题、动画和常用功能不变。单手版的「日程」仍能选择日期、找空档和查空教室。两个首页共用课程数据与页面跳转，校园导航不占用首屏推荐。

## 代码边界

- `src/features/home/agenda.ts` 整理七天内的课程和个人日程，`agendaNow.ts` 判断当前焦点，`agendaQuestion.ts` 只处理能识别的短问句。通用搜索继续覆盖名称、拼音和别名。桌面主页面支持 Ctrl / Cmd + K，输入、弹层和编辑状态下让出快捷键。
- `studyPeriods.ts` 结合课表、日程和考试，剔除冲突与剩余不足半小时的节次。午间、晚间和课间已有安排会隔开连续时段。数据不足时不推断空闲。个人有空只代表可以发起查询。
- `src/domain/classroomSlot.ts` 核对日期、周次和连续节次。只有用户主动查找才向学校请求空教室，结果还需校验教务响应中的日期和节次。缓存按账号、角色、日期和筛选隔离，修改筛选、过期或断网时撤下失效结果。跨页传入的条件只影响本次查询。
- `homeRoutine.ts` 的分时段推荐默认关闭。启用后仅在本机保留近 14 天、四个时段内白名单服务是否用过。过去至少三个不同日期且近七天用过才有机会推荐。跳过已固定和当天同时段用过的服务，不记录查询内容、定位或精确访问时间。暂停推荐、关闭记录与退出账号分别处理。
- Liquid Glass 用在底栏、天气、搜索和浮层等交互区域，内容区优先保持文字对比度。保留拖动和回弹，稳定后停止逐帧改写样式，共用可复用的折射纹理。新布局支持经典外观。开屏动画沿用原来的资源与时序。
- Android 键盘适配集中在 `scripts/patch_android_safe_area.py` 和对应的前端搜索层。[Android WebView 窗口边衬说明](https://developer.android.com/develop/ui/views/layout/webapps/understand-window-insets)解释了宿主与网页重复处理键盘高度的风险。原生返回按可见层级分发，关闭后释放监听。
- `src-tauri/crates/hbut-domain` 提供不读取宿主状态的业务计算。教务、学习通、电表等请求复用会话及必要的进行中任务，阻止切号后的旧结果回写。Android 凭据通过 Keystore 保护。后台工作、模块授权和应用安装各有独立校验边界。通知页先显示近期动态，配置放在二级页面。

## 本地复现

在已安装项目依赖的环境，从 `apps/client` 执行。下方使用 POSIX shell 写法，Windows PowerShell 可用 `$env:变量名='值'` 设置对应环境变量。

```sh
npm run typecheck
npm run typecheck:js-sfc
npm run check:architecture
npm run check:god-files:strict
npm run check:module-platform
npm run check:dependency-alignment
TZ=Asia/Shanghai npm run test:ci -- --maxWorkers=5 --testTimeout=15000 --hookTimeout=15000
VITE_EXCLUDE_HIDDEN_VIEWS=1 MINI_HBUT_BUILD_PROFILE=release npm run build
node scripts/ci/home_smoke.mjs
node --test scripts/report_bundle_sizes.test.mjs
python scripts/patch_android_background_test.py
python scripts/patch_android_widget_test.py
python scripts/patch_android_release_test.py
python scripts/patch_android_native_test.py
cd src-tauri
cargo fmt --all -- --check
cargo test --locked -p hbut-domain
cargo test --locked -p tauri-plugin-hbut-background
```

`home_smoke.mjs` 默认使用 `identity-platform/e2e` 的 Playwright 和已安装的 Chromium。可用 `PLAYWRIGHT_PACKAGE` 指向另一份已装好 Playwright 的 package.json，用 `CHROME_PATH` 指定浏览器，用 `SCREENSHOT_DIR` 保存截图。不传参数运行全部场景。排查时单独传入 `--layouts`、`--agenda`、`--gestures`、`--study`、`--questions`、`--profiles`、`--routine`、`--material` 或 `--overlays` 中的一项。

按语言检查外观、登录和旧设置迁移时，分别运行 `--appearance-zh-CN`、`--appearance-en`、`--appearance-ja`。每次只传入一个分组参数。

## 学生空教室与首页联调（49d32e0）

Windows 独立测试窗口使用已登录的学生会话，通过客户端的原生查询命令验证。旧接口返回 HTTP 400。切换到[学生教务页面的查询流程](../apps/client/src-tauri/docs/modules/classroom.md)后，默认校区的全部楼栋和指定楼栋都返回了实时结果。核对了校历日期、查询范围和结果完整性。另在同一楼栋查询两个时段和它们的组合，组合结果等于两个单独结果的交集。

| 查询 | 接口更换后 | 分页优化后 |
| --- | ---: | ---: |
| 楼栋目录 | 1.18 秒 | 0.65 秒 |
| 默认校区，不限楼栋 | 6.15 秒 | 2.89 秒 |
| 指定一栋楼 | 1.99 秒 | 0.70 秒 |

每种条件在两个版本上各测一次。不限楼栋有三页，首批校验通过后，剩下两页并发读取、按页合并。楼栋目录和单页查询不经过并发分页。网络、缓存状态和学校端负载都可能影响耗时，不据此推算固定加速比。时间只覆盖原生查询，不包含界面绘制。

- Android 14 模拟器上安装了独立签名的 ARM64 联调版和无网络权限的首页预览版。用离线演示数据验证了从首页空档传递日期与节次、切换楼栋及日期后撤下旧结果、重新查询、滚动和系统返回。切换主题时保留首页及查询条件。「此刻」和「单手」均从首页编辑器检查。
- 前端 509 个文件共 5,319 项测试通过，生产构建、类型检查和 31 个浏览器场景通过。Windows 和 WSL Linux 的 Rust 主库各通过 1,208 项，各忽略 3 项，分别过滤 5 项和 4 项涉及系统凭据的测试。格式检查通过，两端 Clippy 完成，仍有警告。
- Windows 缺少建立符号链接的权限。ARM64 原生库编译完成后由 Gradle 离线组装，已核对 APK 内的库与编译输出哈希一致。未使用正式签名，未在安卓真机或教师账号上做本轮实时验证。

## 旧设置迁移与真实窗口尺寸（7352984）

- `--layouts` 的 12 个场景覆盖 396 × 758 窗口和保存过「常用功能在前」的情况。该排序只适用于简约首页。「此刻」先显示课程，「单手」保留下半屏切换区。
- `--profiles` 分别检查经典和液态玻璃主题下导航、密度的保存及重载，确认它们不会改变首页样式、界面主题和动画速度。旧设置迁移时优先保留已有的明确主题。
- 三种语言的外观分组分别通过 3、2、2 个场景。用离线数据测试，结果不代表学校接口可用。

## 首页与液态玻璃验收（e79b3b6）

「此刻」只保留当前关注的课程，点今天的计数才展开余下安排。原单手版的页面层级、日程和搜索保持原样。外观选择器只有此刻、单手、简约。已删除布局的旧设置只在读取时迁移。

参考 [Apple 材质指南](https://developer.apple.com/design/human-interface-guidelines/materials) 和 [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/)。透明底栏透出原页面的颜色，边缘亮度随背景调整。按下时高光从触点扩散，横向拖动预览落点，松手确认，移出或中断会回到当前项。天气和通知浮层沿用原有开合动画。没有增加默认显示的校园导航入口。

| 检查 | 结果 |
| --- | --- |
| 客户端 | 509 个文件的 5,318 项测试通过。类型、JS 单文件组件、架构、严格行数、命令权限与依赖检查通过。 |
| 浏览器 | 29 个场景通过。涵盖中、英、日三种语言、明暗主题、320 px 窄屏、触摸中断、搜索和浮层。 |
| Android | Android 14 模拟器，WebView 113，以内置演示数据检查了独立 ARM64 测试包和免登录预览包。测试了展开与收起、保存后重启、底栏切页与取消、跨日手势、天气浮层阻止主页滚动、关闭后恢复滚动以及系统返回。 |
| 跟手动画 | Chromium 中以 16 ms 为步长输入相同的 32 个采样点。按压进度达到 20% 从 48 ms 变为 16 ms，达到 90% 从 144 ms 变为 112 ms。拖动平均位置偏差从 22.44 降到 7.01 CSS px。 |

时间步进测试用于比较动画曲线。它没有测到手机上的输入延迟、GPU 耗时或帧率。WebView 只能近似系统材质，实际表现取决于底下的内容、滤镜支持和系统辅助功能。此轮离线测试没有覆盖 iOS 真机、老安卓真机或真实教务数据。

## 历史基线（5c62937）

| 对象 | 本地结果 |
| --- | --- |
| 客户端 | 509 个文件、5,301 项测试通过。类型、JS 单文件组件、架构、严格行数、319 条命令授权、依赖对齐和构建产物检查通过。客户端生产构建及官网演示构建通过。 |
| 浏览器 | 30 个场景通过，涵盖中文、英语、日语、访客、演示账号、明暗模式和窄屏，最窄 320 px。 |
| Rust | 领域库通过 33 项，后台插件通过 54 项。Windows 和 WSL Linux 主库各通过 1,199 项，各有 3 项忽略，分别过滤 5 和 4 项。格式检查通过，Linux Clippy 完成，仍有警告。 |
| Android | 后台 Kotlin 测试 169 项通过。四组原生生成脚本测试 12 项、包体量报告测试 4 项通过。ARM64 Release 在 Android 14 x86_64 隔离模拟器通过 ARM 转译启动。用内置演示数据检查三种布局、重新启动保留外观、日期滑动、天气弹层、跨周教室筛选、软键盘、通知设置和逐层返回。 |
| 身份平台 | core 351 项、web 288 项测试通过。 |

Windows 构建机无创建符号链接权限。Tauri 编译完 ARM64 Release 库后，在生成的 Android 工程中复制相同的原生库，离线交给 Gradle 组装并使用独立测试包名及本地签名。此路径未验证从头到尾的一条 Tauri 命令，也未使用发行密钥。

同一构建的两份未签名 APK 分别为 27,472,554 和 13,450,162 字节，启用原生库压缩后减少 51.04%。解压后 628 个条目中仅 AndroidManifest.xml 内容不同，原生库的 SHA-256 相同。签名后 ARM64 测试 APK 为 13,508,795 字节，低于 26,214,400 字节的检查阈值。安装后的占用、启动时间、耗电和绘制帧率需要另测。

本轮使用合成数据，未验证学生真实登录、学校实时结果、老手机帧率、iOS 实机或锁屏通知送达。移动端仍保留部分桥接依赖。完整的第三方应用托管、所有宿主的物理解耦和跨平台后台投递不在此次验收结论内。
