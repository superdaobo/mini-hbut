# 从原 website 目录只读复制离线发布清单与演示包到 website-next/public（不修改源目录）
# 官网图标（public/icon.svg、public/icon.png、public/favicon.ico）由 website-next 独立维护瘦身版本，不再由 apps/client 源图覆盖。
# 在 website-next 目录下运行：.\setup-assets.ps1
$ErrorActionPreference = 'Stop'
$dst = Join-Path $PSScriptRoot 'public'
$oldWebsitePublic = Resolve-Path (Join-Path $PSScriptRoot '..\website\public')

New-Item -ItemType Directory -Force -Path $dst | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $dst 'releases') | Out-Null

# 清理历史冗余的零引用 public/splash/app_icon.png
$legacySplashIcon = Join-Path $dst 'splash\app_icon.png'
if (Test-Path $legacySplashIcon) {
  Remove-Item -Force $legacySplashIcon
}

# 同步离线发布清单兜底文件
$stableJson = Join-Path $oldWebsitePublic 'releases\stable-latest.json'
if (Test-Path $stableJson) {
  Copy-Item -Force $stableJson (Join-Path $dst 'releases\stable-latest.json')
}

# 同步预编译 1:1 真实软件演示包（如需从最新 apps/client 源码重新编译，请运行 npm run sync:app-demo）
$appDemoSrc = Join-Path $oldWebsitePublic 'app-demo'
$appDemoDst = Join-Path $dst 'app-demo'
if (Test-Path $appDemoSrc) {
  if (Test-Path $appDemoDst) { Remove-Item -Recurse -Force $appDemoDst }
  Copy-Item -Recurse -Force $appDemoSrc $appDemoDst
  Write-Host "Copied app-demo -> $appDemoDst"
} else {
  Write-Host "Notice: $appDemoSrc not found. Run 'npm run sync:app-demo' to compile from ../apps/client."
}

Write-Host "Assets synced to $dst (using latest graphical M icon)"
