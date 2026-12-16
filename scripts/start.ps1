# Starts AI Agent Studio (DSH edition) in the background and opens the studio in the default browser.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start.ps1 [-NoBrowser] [-Port 7731]
param(
  [switch]$NoBrowser,
  [int]$Port = 0
)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$cfgPath = Join-Path $Root 'config\studio.json'
$cfg = Get-Content -Raw -Encoding UTF8 $cfgPath | ConvertFrom-Json
if ($Port -le 0) {
  if ($env:STUDIO_PORT) { $Port = [int]$env:STUDIO_PORT } else { $Port = [int]$cfg.server.port }
}
$base = "http://127.0.0.1:$Port"
$health = "$base/api/health"

function Test-Studio {
  try {
    $r = Invoke-WebRequest -Uri $health -UseBasicParsing -TimeoutSec 2
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

if (Test-Studio) {
  Write-Host "Studio is already running: $base/"
  if (-not $NoBrowser) { Start-Process "$base/" }
  exit 0
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Host 'Node.js not found in PATH. Install Node.js >= 22.15 first, then run scripts\install.cmd.'
  exit 1
}
$node = $nodeCmd.Source

# followDsh: the studio is attached to DeepSeek Harness's lifetime — make sure DSH desktop is running first.
if ($cfg.server.followDsh -eq $true) {
  $dsh = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $dsh) {
    Write-Host 'DeepSeek Harness is not running. followDsh=true means the studio starts only together with DSH.'
    Write-Host 'Start DeepSeek Harness first, or set "server.followDsh": false in config\studio.json to run the studio independently.'
    exit 1
  }
}

$data = Join-Path $Root 'data'
New-Item -ItemType Directory -Force -Path $data | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $data 'logs') | Out-Null
$out = Join-Path $data 'server.log'
$err = Join-Path $data 'server.err.log'
$env:STUDIO_PORT = "$Port"

$argsLine = "server/index.mjs"
$proc = Start-Process -FilePath $node -ArgumentList $argsLine -WorkingDirectory $Root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
Set-Content -Path (Join-Path $data 'studio.pid') -Value $proc.Id -Encoding Ascii

$ok = $false
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Milliseconds 500
  if ($proc.HasExited) { break }
  if (Test-Studio) { $ok = $true; break }
}

if (-not $ok) {
  Write-Host "Studio failed to start. Check $err"
  if (Test-Path $err) { Get-Content $err -Tail 20 }
  exit 1
}

Write-Host "AI Agent Studio started (PID $($proc.Id)): $base/"
Write-Host "Stop it with scripts\stop.cmd"
if (-not $NoBrowser) { Start-Process "$base/" }
