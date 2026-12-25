# 主界面紧急修复

适用于已编入专用公钥的 Windows x64 和 Android ARM64 直发版。首次引入能力、轮换公钥或更改原生实现时，需要发布完整安装包。普通构建默认关闭。商店构建、iOS、网站演示、调试包不启用。

## 出现故障时

1. 确定受影响的安装版本、平台和复现步骤。先补回归测试。只修正已有页面的 JS、CSS 逻辑，保持安装包版本不变。
2. 下载该次 Release Build 留下的 `hotfix-base-<平台>-<标签>` 构建附件，保留并列的 `hotfix-base.json` 和 `dist/`。每个平台使用自己的基准。**所有补丁都从安装包的原始构建生成**，新修复须包含仍需保留的旧修复。用户可以跳过中间版本。
3. 在对应版本的源代码上应用修复，按原发布环境构建，用下方命令离线签发。先在测试包中验证修复、完全退出再启动、离线使用和撤回。保留正常的动画、隐私确认与登录流程。
4. 经复核后先部署按散列命名的 `.bin`，确认可取再部署 `latest.json`。也可以将两个文件一起纳入官网原子部署。客户端只接受固定一方站点的 HTTPS 响应。发布脚本不会自动上传、推送或修改远程配置。
5. 在「检查更新」中确认补丁已就绪，完全退出应用后重新打开。若出现问题，立即用**更大的序号**签发撤回指令。

## 一次性配置

在仓库之外的受保护目录单独生成 Ed25519 密钥。私钥留在离线签发机上，限制文件访问权限，并按发布密钥制度备份。以下示例使用 PowerShell，路径需替换为实际目录。

```powershell
node scripts/hotfix/publish.mjs keygen --key E:/release-keys/mini-shell.pem
```

将命令打印的公钥值设为 GitHub Actions 仓库变量 `MINI_HBUT_HOTFIX_PUBLIC_KEY`，在签发环境设置同名环境变量。禁止使用微模块签名密钥或已公开的测试密钥。私钥不得放入安装包、源码库、官网、构建附件或客户端配置。

发布工作流仅在设有公钥的 Android 和 Windows 直发任务中打开 `VITE_DIRECT_HOTFIX=1`。构建机验证公钥并记录平台、安装包版本和内置资源指纹。请将两份原始构建附件长期归档，避免 GitHub 构建附件过期。签发或撤回时，如果记录缺失或不匹配，应重新获取原始附件。请勿修改记录或用重编译的产物冒充安装包基准。没有对应基准时走整包更新。首次启用后，用户需要先安装这个支持补丁的版本。

## 制作并验证

下面以 Windows 为例。Android 将平台改为 `android-aarch64`，使用同平台的基准，构建前另设 `$env:VITE_EXCLUDE_HIDDEN_VIEWS='1'`。Windows 构建请清除该标记。匹配原发布的 Node 版本、依赖锁、系统换行约定及其他 Vite 标记。使用全新的输出目录。先在不持有私钥的构建机上编译修复。

从原安装包的发布提交开始，只移入需要的修复。将 `$version` 替换为原安装版本。Vite 在普通本地构建时会给版本号追加 `+local`，导致灰度名单失配。仅在下面的构建步骤中复现正式发布的版本标记，完成后恢复原环境。签发工具会校验原始附件，但无法从编译后的 JS 反推出版本号。

```powershell
$next = 'E:/builds/windows/fixed'
$version = '1.5.0'
if ((Get-Content -Raw apps/client/package.json | ConvertFrom-Json).version -cne $version) {
    throw '客户端源码版本与目标安装版本不匹配'
}
$env:VITE_DIRECT_HOTFIX = '1'
$env:MINI_HBUT_BUILD_PROFILE = 'release'
npm --prefix apps/client ci
if ($LASTEXITCODE) { throw '安装构建依赖失败' }
$previousActions = $env:GITHUB_ACTIONS
try {
    $env:GITHUB_ACTIONS = 'true'
    npm --prefix apps/client run build -- --outDir $next
    if ($LASTEXITCODE) { throw '构建失败' }
} finally {
    $env:GITHUB_ACTIONS = $previousActions
}
```

将已审核的构建产物和原始附件送到离线签发机。签发工具会对照原始记录校验公钥、平台、版本及资源集合。`$version` 应当填写用户已经安装的版本，示例版本号和序号需要替换。

```powershell
$platform = 'windows-x86_64'
$version = '1.5.0'
$base = 'E:/builds/windows/original/dist'
$next = 'E:/builds/windows/fixed'
$out = 'E:/builds/feed/hotfix'
$key = 'E:/release-keys/mini-shell.pem'
node scripts/hotfix/publish.mjs apply --base $base --next $next --out $out --key $key --platform $platform --version $version --seq 101
```

在验证机设置同名参数和公钥，运行下面的命令。验证程序只需公钥，用临时目录走完验签、重建、试运行、确认、再次启动，并比对入口和静态资源。仍须在目标平台实测。

```powershell
cargo run --locked --manifest-path apps/client/src-tauri/Cargo.toml -p hbut-hotfix --example verify_hotfix -- $platform $version $base $out $next
```

发布目录为 `website-next/public/hotfix/v1/<平台>/<安装版本>/<基准指纹>/`。对应官网 `https://hbut.6661111.xyz/hotfix/` 和备用站点 `https://superdaobo.github.io/mini-hbut/hotfix/`。保留其他版本的目录。清单必须及时重新验证，二进制文件原样提供，不重定向。若使用分步部署，务必等两处都能读取新包才切换清单。序号在同一基准上严格递增，请以已发布最高序号为准。

### 紧急撤回

```powershell
node scripts/hotfix/publish.mjs revoke --base $base --out $out --key $key --platform $platform --version $version --seq 102
```

在验证机检查撤回清单。

```powershell
cargo run --locked --manifest-path apps/client/src-tauri/Cargo.toml -p hbut-hotfix --example verify_hotfix -- $platform $version $base $out -
```

仅重新部署新的 `latest.json`。客户端收到后丢弃待生效的补丁，运行中的版本仍可继续使用，完全退出再启动时恢复内置版本。删除服务器上的旧文件无法撤回已下载的补丁。若要退回之前的某次修复，使用更大的序号重新签发那份修复。

## 客户端行为与限制

- 先从本地启动。联网检查需要隐私同意，演示账号不检查。启动和恢复到前台时后台检查，自动检查间隔至少 15 分钟。同一进程内合并并发请求，手动检查可立即重试。不会强制重启。
- 客户端不接受页面传入的下载地址、文件路径、公钥或脚本。请求不携带教务会话。签名绑定平台、安装版本、基准指纹、序号、补丁大小及两份 SHA-256 摘要。先验证签名和序号再下载，下载最多 2 MiB，重建后资源总计最多 8 MiB。
- 安装时仅从内置资源复制片段并插入变化的字节。不会直接解压到可执行目录。保留 Tauri 生成的入口 HTML、CSP 和内联脚本，仅改写已验证的资源引用。启动时重新验签和核对缓存。
- 新版本必须在主 WebView 创建后 8 秒内完成有效首屏绘制。超时自动重载上次可用版本或内置版本。启动中断则下次启动回退。已经确认后的业务逻辑错误需要另发更高序号的修复或撤回。离线设备要在下次联网检查后才能收到撤回。
- 不支持修改 HTML 结构、静态图片、原生 Rust/Kotlin、权限、数据库迁移、安装包、签名配置。无法启动到联网检查的老版本也需要整包救援。避免通过主界面补丁改变权限边界、引入新的敏感数据收集或不可逆的数据写入。
- 已签名的主界面与内置界面拥有相同的主窗口权限。签名证明来源，无法保证业务逻辑正确。私钥泄露时停止补丁发布，走受信任的完整安装包更换密钥。
