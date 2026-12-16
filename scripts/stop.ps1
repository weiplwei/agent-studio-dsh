# Stops AI Agent Studio and every DSH SDK runner it spawned.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop.ps1
# Note: with config server.followDsh=true the studio normally exits by itself
# when DeepSeek Harness closes; this script is for a manual stop at any time.
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$cfg = Get-Content -Raw -Encoding UTF8 (Join-Path $Root 'config\studio.json') | ConvertFrom-Json
$port = [int]$cfg.server.port
if ($env:STUDIO_PORT) { $port = [int]$env:STUDIO_PORT }
$pidFile = Join-Path $Root 'data\studio.pid'
$stopped = @()

function Stop-Tree([int]$Id) {
  if ($Id -le 0) { return }
  $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $Id" -ErrorAction SilentlyContinue
  foreach ($c in $children) { Stop-Tree ([int]$c.ProcessId) }
  $p = Get-Process -Id $Id -ErrorAction SilentlyContinue
  if ($p) {
    try { Stop-Process -Id $Id -Force -ErrorAction Stop; $script:stopped += $Id } catch { }
  }
}

# 1) Studio server from the pid file, after confirming it is really our node server.
if (Test-Path $pidFile) {
  $serverPid = 0
  [void][int]::TryParse(((Get-Content $pidFile -ErrorAction SilentlyContinue) -join '').Trim(), [ref]$serverPid)
  if ($serverPid -gt 0) {
    $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $serverPid" -ErrorAction SilentlyContinue
    if ($procInfo -and $procInfo.CommandLine -match 'server[\\/]index\.mjs') {
      Stop-Tree $serverPid
    }
  }
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
}

# 2) Fallback: whatever listens on the studio port and matches our server entry.
try {
  $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) {
    $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $($conn.OwningProcess)" -ErrorAction SilentlyContinue
    if ($procInfo -and $procInfo.CommandLine -match 'server[\\/]index\.mjs') { Stop-Tree ([int]$conn.OwningProcess) }
    else { Write-Host "Port $port is held by another process (PID $($conn.OwningProcess)); not touching it." }
  }
} catch { }

# 3) Any leftover DSH SDK runners started with this studio's overlay.
try {
  $runners = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match '--profile\s+sdk' -and $_.CommandLine -match 'sdk-overlay\.json' }
  foreach ($r in $runners) { Stop-Tree ([int]$r.ProcessId) }
} catch { }

if ($stopped.Count -gt 0) {
  Write-Host "Stopped process(es): $($stopped -join ', ')"
} else {
  Write-Host 'Studio was not running.'
}
