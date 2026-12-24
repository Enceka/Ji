$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$TargetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $env:TEMP "ji-desktop-target" }
$env:CARGO_TARGET_DIR = $TargetDir

cargo build --release -p ji-app --manifest-path (Join-Path $Root "apps\desktop\Cargo.toml")

$OutDir = Join-Path $Root "build-outputs\ji-desktop-win"
if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

Copy-Item (Join-Path $TargetDir "release\ji-desktop.exe") (Join-Path $OutDir "ji-desktop.exe")
Copy-Item (Join-Path $Root "apps\desktop\assets\AppIcon.ico") (Join-Path $OutDir "AppIcon.ico")

Write-Host "Windows desktop bundle ready: $OutDir"
Get-ChildItem $OutDir
