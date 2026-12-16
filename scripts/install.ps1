# One-click install / environment check for AI Agent Studio (DSH edition).
# The studio has zero third-party npm dependencies, so "install" verifies the
# prerequisites, creates data folders and runs the environment self-check.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Host '[FAIL] Node.js not found. Install Node.js >= 22.15 (LTS) from https://nodejs.org and run this script again.'
  exit 1
}
$node = $nodeCmd.Source
$ver = (& $node -p "process.versions.node").Trim()
Write-Host "Node.js $ver at $node"

New-Item -ItemType Directory -Force -Path (Join-Path $Root 'data') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Root 'data\logs') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $Root 'data\runtime') | Out-Null

Write-Host ''
Write-Host 'Running environment self-check...'
& $node (Join-Path $Root 'scripts\check-env.mjs')
$code = $LASTEXITCODE

Write-Host ''
if ($code -eq 0) {
  Write-Host 'Install check finished. Start the studio with scripts\start.cmd'
} else {
  Write-Host "Install check reported problems (exit $code). Fix the [FAIL] lines above and re-run."
}
exit $code
