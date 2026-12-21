# 工信部 APP 变更备案与 AGC Release 证书指纹提取操作手册（HarmonyOS NEXT）

> 本文档指导维护者在现有已通过的工信部 APP 备案（`鲁ICP备2026039385号-1A`）下，通过云服务商备案系统提交 **「变更备案 — 新增 HarmonyOS 平台」**，并从华为 AGC 下载的 Release `.cer` 证书链中正确裁剪提取**叶子证书公钥**与**去冒号 SHA-256 签名指纹**。

---

## 一、安全红线（操作前必读）

- AGC 生成的 `.p12`（私钥库）、`.csr`（证书请求）、`.cer`（发布证书）、`.p7b`（Profile 文件）及口令**绝不可提交到本 Git 仓库或任何公开网盘**。
- 建议全部操作在维护者本机独立临时加密目录（例如 `~/private-harmony-signing/`，完全位于仓库目录之外）中执行。

---

## 二、准备材料清单（新增 HarmonyOS 平台变更备案）

在云服务商（阿里云 / 腾讯云 / 华为云等）备案控制台进入现有 APP 备案 → 选择 **「变更备案」** → 在「运行平台」勾选新增 **HarmonyOS**：

| 备案填报字段 | 填写值 / 获取方式 |
| :--- | :--- |
| **APP 名称** | `Mini-HBUT`（与现有备案及 `AppScope/resources/base/element/string.json` 保持一致） |
| **包名（Bundle Name）** | `com.hbut.mini`（必须与 `apps/harmony/AppScope/app.json5` 完全一致） |
| **公钥（Public Key）** | 从 AGC Release `.cer` **首段叶子证书**提取（去除 `-----BEGIN/END PUBLIC KEY-----` 与换行，详见第三节） |
| **签名 MD5 / SHA-256 指纹** | 从 AGC Release `.cer` **首段叶子证书**提取 SHA-256（去除冒号 `:`，按备案系统提示选大写或小写，详见第三节） |
| **前置/备注说明** | 非官方开源高校学生课表与学习信息辅助工具，不涉及新闻/出版/医疗/AI 大模型/金融支付前置审批 |

---

## 三、从 AGC Release `.cer` 证书链精确提取叶子证书公钥与指纹

> **常见踩坑警示**：华为 AGC 下载的正式发布 `.cer` 文件往往是**包含 2~3 段 PEM 证书的证书链**（第 1 段为应用实体叶子证书，后续为中级 CA / 根 CA 证书）。若直接对整份 `.cer` 文件取摘要或被某些脚本读到末尾 CA 证书，会导致工信部备案审核**「公钥与安装包签名不一致」**被退回！
>
> **正确做法**：先裁剪出**第一段（叶子证书）**，再对叶子证书提取公钥与 SHA-256 指纹。

### 3.1 Linux / macOS / Git Bash（`openssl` 一键提取）

假设从 AGC 下载的正式发布证书位于 `~/private-harmony-signing/release.cer`：

```bash
cd ~/private-harmony-signing

# 1. 查看证书链段数（通常为 2 或 3 段）
grep -c "BEGIN CERTIFICATE" release.cer

# 2. 精确裁剪提取第 1 段「应用叶子证书」（排除中级/根 CA 证书）
awk '/-----BEGIN CERTIFICATE-----/{n++} n==1{print}' release.cer > leaf.cer

# 3. 核对叶子证书主体 Subject（应包含你的应用/开发者标识，而非 Huawei Root/CA）
openssl x509 -in leaf.cer -noout -subject -issuer -dates

# 4. 提取工信部备案所需「纯单行公钥」（去掉 BEGIN/END 头尾与换行）
openssl x509 -in leaf.cer -pubkey -noout \
  | grep -v "PUBLIC KEY" \
  | tr -d '\r\n'
echo ""

# 5. 提取工信部备案所需「去冒号 SHA-256 指纹」（小写与大写各打印一份，按云服务商页面要求复制）
echo -n "SHA256 (lowercase, no colons): "
openssl x509 -in leaf.cer -noout -fingerprint -sha256 \
  | cut -d'=' -f2 \
  | tr -d ':' \
  | tr '[:upper:]' '[:lower:]'

echo -n "SHA256 (UPPERCASE, no colons): "
openssl x509 -in leaf.cer -noout -fingerprint -sha256 \
  | cut -d'=' -f2 \
  | tr -d ':' \
  | tr '[:lower:]' '[:upper:]'
```

### 3.2 Windows PowerShell（使用 Git 自带或本机 `openssl.exe`）

```powershell
Set-Location "$HOME\private-harmony-signing"

# 1. 裁剪第一段叶子证书保存为 leaf.cer
$raw = Get-Content -Raw .\release.cer
$leafMatch = [regex]::Match($raw, '-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----')
if (-not $leafMatch.Success) { throw "release.cer 未包含 PEM 证书块" }
Set-Content -Path .\leaf.cer -Value $leafMatch.Value -Encoding Ascii

# 2. 确认 Subject 为应用叶子证书
openssl x509 -in .\leaf.cer -noout -subject -issuer -dates

# 3. 提取纯单行公钥（无头尾、无换行）
$pubLines = (openssl x509 -in .\leaf.cer -pubkey -noout) -split "`r?`n" | Where-Object { $_ -and ($_ -notmatch 'PUBLIC KEY') }
$pubKeyOneLine = ($pubLines -join '')
Write-Output "PUBLIC_KEY=$pubKeyOneLine"

# 4. 提取去冒号 SHA-256 指纹
$fpRaw = ((openssl x509 -in .\leaf.cer -noout -fingerprint -sha256) -split '=', 2)[1].Trim()
$fpNoColon = $fpRaw -replace ':', ''
Write-Output "SHA256_UPPER=$($fpNoColon.ToUpper())"
Write-Output "SHA256_LOWER=$($fpNoColon.ToLower())"
```

---

## 四、交叉核验（防止填错被驳回）

1. **与 AGC 控制台指纹比对**：登录华为 AGC →「我的项目 → 应用签名 / 证书管理」，核对 Release 证书展示的 SHA-256 指纹是否与上述 `SHA256_UPPER` 完全一致（长度固定 **64 位十六进制字符**）。
2. **与实测 `.app` 签名比对**：本地 DevEco Studio 打出 Release `.app` 后，可使用 HarmonyOS SDK 的 `hapsigntool` 检查最终包内证书指纹与 `leaf.cer` 100% 一致。
3. **软著 / 电子版权提示**：华为应用市场当前支持中国版权保护中心免费登记的《计算机软件著作权登记证书》或合作平台电子版权证书（周期视平台而定，建议与工信部 APP 变更备案同步发起，缩短总上架等待时长）。
4. **备案通过后动作**：待工信部审核通过后，核对应用内「我的」页底部公示的备案号（`鲁ICP备2026039385号-1A`）及链接（`https://beian.miit.gov.cn/`）可正常跳转查询，随后即可在 AGC 发起正式上架审核。
