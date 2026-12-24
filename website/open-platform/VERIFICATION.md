# 第一版验收记录（可复现；全部是合成身份与隔离数据）

测试对象是当前分支与 [student-auth PR 65](https://github.com/superdaobo/mini-hbut-student-auth/pull/65)、[游戏服务 PR 75](https://github.com/superdaobo/OCR-services/pull/75)，不是生产系统。两款原游戏从仓库的独立项目构建，不是录屏或仿造的游戏界面。

|本地验证|实际通过的范围|
|---|---|
|Node 24.12，SDK 7 项|真实签名与 JWKS、OIDC 回调绑定与 PKCE、拒绝/过期、退出与并发回调、钱包/原有历史/榜单/幂等、局部存档隔离；独立普通社团注册与重复提交同一回执。普通客户端无游戏凭据。|
|Chromium 浏览器，2 款原始打包产物|未批准不能玩；模拟批准后看到旧流水；实际点击湖工叠塔，走原游戏启动、结束和提交，合成游戏服务记账；合成湖工大握手、打开棋盘；退出无访问，换号不继承进度；未清空原设备留存数据。|
|本地三仓互操作（1 条集成链）|真实 student-auth + 真实 OCR 的鉴权/钱包路由 + 真实小游戏 BFF：生成二维码/唤起信息、合成已登记设备签名批准、OIDC 回调、原主端及新网页读取同一合成账号的 100 分和既有历史、签发游戏票并换会话。Casdoor JWT Bearer 交换对象、设备、持久化仓均为替身，没有连接生产。|
|积分与去重（合成账本）|同一账号初始 100，新增结算示例 +20，旧新入口均读 120 和同一旧/新流水；重复 finish 不多记。第二个账号 7 分、无第一人流水。该案例不是承诺正式叠塔每局奖励 20，也不是生产数据库实测。|
|两依赖服务及 App|身份 OIDC 选定回归 156 通过；游戏路由/钱包/游乐场鉴权 142 通过；App 学校登录界面 Vitest 20 通过，Rust 的许可字段显示测试 1 通过。未测试整仓全部工作流。|

## 复现

在各仓的隔离 checkout 安装已有锁定依赖。SDK 和浏览器命令从 `website/open-platform` 执行。不要将本地 HTTP 测试开关用于真实域名。不要用真实数据库或密钥运行 fixture。

```sh
npm ci
npm run check && npm test
# 使用全新目录；为避免误覆盖，已有游戏子目录会被拒绝
export PLAYGROUND_GAMES_DIST="$(mktemp -d)"
npm run build:games -- hbut_stack hecheng_hugongda
export CHROMIUM_PATH="/path/to/chrome-or-edge"
npm run test:browser
# 选择上述两个 PR 的本地版本，Python 环境安装两仓测试依赖
export STUDENT_AUTH_REPO="/absolute/path/to/mini-hbut-student-auth"
export GAME_SERVICE_REPO="/absolute/path/to/OCR-services"
npm run test:interop  # Node 24+；临时本机 CA 限于测试进程
npm pack             # 在另一个空工程中 npm install 生成的 tgz，见 README
```

在 Windows PowerShell 使用 `$env:PLAYGROUND_GAMES_DIST = Join-Path $env:TEMP ([guid]::NewGuid().ToString())`，其余环境变量也用 `$env:变量名 = '路径'`，无需管理员权限。

```sh
# 身份服务仓
python -m pytest -o addopts='' -q -p no:cacheprovider tests/test_oidc_school_bridge.py tests/test_open_sdk.py tests/test_oidc_clients.py tests/test_oidc_authorize.py tests/test_oidc_token.py tests/test_oidc_userinfo.py tests/test_oidc_store.py tests/test_oidc_refresh_grant.py
# 游戏服务仓：仅这三个使用合成数据的套件
python -m pytest -o addopts='' -q -p no:cacheprovider tests/test_game_platform_routes.py tests/test_game_platform_wallet_routes.py tests/test_playground_game_auth.py
# Mini-HBUT apps/client
npm test -- src/features/school_login/schoolLogin.spec.ts
cargo test --locked --manifest-path src-tauri/crates/mini-hbut-core/Cargo.toml --lib detail_returns_only_known_public_fields
```

## 尚不能从本地证明

只合并代码、仅部署 Casdoor 或仅打开网页，都不代表部署验收通过。[分设备走查单](DEPLOYMENT.md)需要实际测试账号：一台电脑加手机扫码、同一台手机从 Safari/系统浏览器唤起后返回（iOS/Android 分开），以及测试环境旧入口/新入口确实看到同一历史、拒绝/过期无权限和回滚后原 App 入口正常。不要为了测试修改真实玩家积分。合成湖工大的未完棋盘与本机 20 条回顾不在官方账本，不能证明跨设备同步。