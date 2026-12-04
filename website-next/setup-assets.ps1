# 从 apps/client 与原 website 目录只读复制静态资源到 website-next/public（不修改源目录）
# 在 D:\Documents\C_learn\成绩查询\tauri-app\website-next 目录下运行：.\setup-assets.ps1
$ErrorActionPreference = 'Stop'
$dst = Join-Path $PSScriptRoot 'public'
$clientPublic = Resolve-Path (Join-Path $PSScriptRoot '..\apps\client\public')
$oldWebsitePublic = Resolve-Path (Join-Path $PSScriptRoot '..\website\public')

New-Item -ItemType Directory -Force -Path $dst | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $dst 'releases') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $dst 'splash') | Out-Null

# 同步最新版图形化 "M" 软件图标（不再使用旧校徽）
$mIconPng = Join-Path $clientPublic 'splash\app_icon.png'
$mIconSvg = Join-Path $clientPublic 'favicon.svg'
if (Test-Path $mIconPng) {
  Copy-Item -Force $mIconPng (Join-Path $dst 'icon.png')
  Copy-Item -Force $mIconPng (Join-Path $dst 'splash\app_icon.png')
}
if (Test-Path $mIconSvg) {
  Copy-Item -Force $mIconSvg (Join-Path $dst 'icon.svg')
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
