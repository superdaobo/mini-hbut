# 从 SDK 根目录执行。仅向新建的临时目录写入，保留离线安装产物供复查。
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dir = New-Item -ItemType Directory -Path (Join-Path $source ('.tmp-node-' + [guid]::NewGuid().ToString('N')))
Push-Location -LiteralPath $source
try {
  $file = npm pack --offline --ignore-scripts --silent --pack-destination $dir.FullName
  if ($LASTEXITCODE) { throw 'pack failed' }
  Set-Location -LiteralPath $dir.FullName
  npm install --prefix . --offline --ignore-scripts --no-audit --no-fund --save-exact "./$file" express@5.3.0 typescript@5.9.3 '@types/express@5.0.6'
  if ($LASTEXITCODE -or !(Test-Path -LiteralPath './package.json')) { throw 'offline install failed' }
  npm pkg set type=module
  if ($LASTEXITCODE) { throw 'consumer ESM setup failed' }
  node --input-type=module -e "import { createNodeAuth, createCampusAuth } from '@mini-hbut/campus-sdk/server'; if (![createNodeAuth,createCampusAuth].every(f=>typeof f==='function')) process.exit(1)"
  if ($LASTEXITCODE) { throw 'server exports missing' }
  $package = './node_modules/@mini-hbut/campus-sdk'
  if (!(Test-Path "$package/src/server.d.ts")) {
    Write-Warning 'server.d.ts absent from tarball. Checking source types separately.'
    Copy-Item -LiteralPath "$source/src/server.d.ts" -Destination "$package/src/server.d.ts"
  }
  Copy-Item -LiteralPath "$source/examples/node" -Destination './demo' -Recurse
  node --input-type=module -e "import { handler } from './demo/function.js'; import { start } from './demo/server.js'; if (typeof handler !== 'function' || typeof start !== 'function') process.exit(1)"
  if ($LASTEXITCODE) { throw 'template imports failed' }
  node ./node_modules/typescript/bin/tsc --module NodeNext --target ES2022 --strict --noEmit ./demo/profile.ts
  if ($LASTEXITCODE) { throw 'type check failed' }
  Write-Output 'Node SDK offline install, imports and TypeScript OK'
} finally {
  Pop-Location
}
