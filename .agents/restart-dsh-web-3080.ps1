#Requires -Version 5.1
<#
.SYNOPSIS
  Prepare (install/build when needed) and restart the LAN dsh web test server on port 3080.

.DESCRIPTION
  Compares a stamp of git HEAD + lockfile SHA256 against the last successful prepare.
  Runs pnpm install and/or pnpm run build only when that fingerprint changed or required
  artifacts are missing; otherwise only restarts the web process.

  Local uncommitted edits are intentionally ignored by the stamp (Host still runs via tsx).
  After a frontend-only local edit, force a rebuild with DSH_WEB_FORCE_BUILD=1.

  Starts via scheduled task so the server survives SSH disconnects on this Windows host.

  Desktop shortcut / SSH ops helper for the AILAB test machine. Not part of the product CLI.

  Operates on the checkout that contains this script (D:\hyk_sort\apps\dsh-dev on AILAB).
  It refuses to run from the production checkout: :3080 is the test port, and this helper
  installs, builds and re-registers the dsh-web-3080 task, which must never alter what :9090 serves.
#>
$ErrorActionPreference = 'Stop'

$ProductionTree = 'D:\hyk_sort\apps\deepseek-harness'
$Repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if ($Repo.TrimEnd('\') -ieq $ProductionTree) {
  throw "Refusing to run from the production checkout ($Repo). Use the copy in D:\hyk_sort\apps\dsh-dev\.agents; production changes only through D:\hyk_sort\dsh-lan\scripts\promote-prod.ps1."
}
$Port = 3080
$NodeExe = 'C:\Program Files\nodejs\node.exe'
$PnpmCmd = 'C:\Users\AILAB\AppData\Roaming\npm\pnpm.cmd'
$StampPath = Join-Path $Repo '._web_lan_prepare.stamp'
$LogPath = Join-Path $Repo '._web_lan_restart.log'
$LaunchCmd = Join-Path $Repo '._run_web_3080.cmd'
$TaskName = 'dsh-web-3080'
$WebIndex = Join-Path $Repo 'apps\web\dist\index.html'
$ModulesYaml = Join-Path $Repo 'node_modules\.modules.yaml'
$Lockfile = Join-Path $Repo 'pnpm-lock.yaml'

function Write-Step([string]$Message) {
  Write-Host ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $Message)
}

function Get-FileSha256Prefix([string]$Path, [int]$Length = 16) {
  if (-not (Test-Path -LiteralPath $Path)) { return '0' * $Length }
  $hash = Get-FileHash -LiteralPath $Path -Algorithm SHA256
  return $hash.Hash.Substring(0, $Length)
}

function Get-PrepareFingerprint {
  Push-Location -LiteralPath $Repo
  try {
    $head = (& git rev-parse HEAD).Trim()
    if (-not $head) { throw 'git rev-parse HEAD failed' }
    $lockHash = Get-FileSha256Prefix $Lockfile
    return [pscustomobject]@{
      Head     = $head
      LockHash = $lockHash
      Text     = "$head|$lockHash"
    }
  }
  finally {
    Pop-Location
  }
}

function Read-Stamp {
  if (-not (Test-Path -LiteralPath $StampPath)) { return $null }
  $raw = (Get-Content -LiteralPath $StampPath -Raw).Trim()
  if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
  return $raw
}

function Get-StampLockHash([string]$Stamp) {
  if (-not $Stamp) { return $null }
  $parts = $Stamp.Split('|')
  if ($parts.Count -lt 2) { return $null }
  return $parts[1]
}

function Test-NeedsInstall([pscustomobject]$Fingerprint) {
  if (-not (Test-Path -LiteralPath $ModulesYaml)) { return $true }
  $previous = Read-Stamp
  if (-not $previous) {
    # No stamp yet: only install when lockfile is newer than the modules mirror.
    if (-not (Test-Path -LiteralPath $Lockfile)) { return $false }
    $lockTime = (Get-Item -LiteralPath $Lockfile).LastWriteTimeUtc
    $modulesTime = (Get-Item -LiteralPath $ModulesYaml).LastWriteTimeUtc
    return $lockTime -gt $modulesTime
  }
  $prevLock = Get-StampLockHash $previous
  return $prevLock -ne $Fingerprint.LockHash
}

function Test-NeedsBuild([string]$CurrentFingerprint) {
  if ($env:DSH_WEB_FORCE_BUILD -eq '1') { return $true }
  if (-not (Test-Path -LiteralPath $WebIndex)) { return $true }
  $previous = Read-Stamp
  # First run of this helper with an existing dist: adopt fingerprint, do not force a full rebuild.
  if (-not $previous) { return $false }
  return $previous -ne $CurrentFingerprint
}

function Invoke-Pnpm([string[]]$PnpmArgs) {
  if (-not (Test-Path -LiteralPath $PnpmCmd)) {
    throw "pnpm not found at $PnpmCmd"
  }
  Write-Step ("pnpm {0}" -f ($PnpmArgs -join ' '))
  $p = Start-Process -FilePath $PnpmCmd `
    -WorkingDirectory $Repo `
    -ArgumentList $PnpmArgs `
    -NoNewWindow `
    -Wait `
    -PassThru
  if ($p.ExitCode -ne 0) {
    throw "pnpm exited with code $($p.ExitCode) ($($PnpmArgs -join ' '))"
  }
}

function Stop-WebOnPort {
  Write-Step "Stopping existing listeners on port $Port (node only)..."
  $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
  foreach ($conn in $listeners) {
    $procId = $conn.OwningProcess
    if (-not $procId -or $procId -eq 0) { continue }
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if (-not $proc) { continue }
    if ($proc.ProcessName -ne 'node') {
      Write-Step "Skip non-node PID $procId ($($proc.ProcessName)) — keep portproxy/HTTP.sys"
      continue
    }
    Write-Step "Stop node PID $procId"
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 2
}

function Write-LaunchCmd {
  # This helper regenerates the launcher on every run. Carry over any manually added
  # `set VAR=value` lines (e.g. DEWU_SERIALS, consumed by examples/web-cordis/product-pipeline.cordis.yml)
  # so a restart does not silently drop local environment overrides.
  $envLines = @()
  try {
    if (Test-Path -LiteralPath $LaunchCmd) {
      $envLines = @(Get-Content -LiteralPath $LaunchCmd -ErrorAction Stop | Where-Object { $_ -match '^\s*set\s+\w+=' })
    }
  }
  catch {
    Write-Step "Could not carry over launcher env lines: $($_.Exception.Message)"
    $envLines = @()
  }
  if ($envLines.Count -gt 0) {
    $names = ($envLines | ForEach-Object { (($_ -split '=', 2)[0]).Trim() }) -join ', '
    Write-Step "Preserving launcher env: $names"
  }

  $lines = @(
    '@echo off'
    "cd /d $Repo"
  ) + $envLines + @(
    # Bring the shared adb daemon up before node, so no per-call subprocess ever
    # forks it. A managed spawn owns its target through a kill-on-close Job whose
    # runner waits for that Job to empty, and a daemon started inside one pins the
    # runner for as long as the daemon lives. Harmless no-op when it is running.
    'adb start-server'
    ('"{0}" --import tsx apps/cli/src/bin.ts web --patch examples/web-cordis/product-pipeline.cordis.yml --host 127.0.0.1 --port {1} > "{2}" 2>&1' -f $NodeExe, $Port, $LogPath)
  )
  Set-Content -LiteralPath $LaunchCmd -Value $lines -Encoding ASCII
}

function Start-WebServer {
  if (-not (Test-Path -LiteralPath $NodeExe)) {
    throw "node not found at $NodeExe"
  }
  Remove-Item -LiteralPath $LogPath -Force -ErrorAction SilentlyContinue
  Write-LaunchCmd

  # Scheduled task breaks away from OpenSSH job objects; desktop double-click also works.
  Write-Step "Ensuring scheduled task $TaskName..."
  & schtasks.exe /Create /TN $TaskName /TR $LaunchCmd /SC ONCE /ST 00:00 /RL LIMITED /F | Out-Null
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 1) {
    # schtasks prints a warning when /ST is in the past but still creates the task (exit often 0).
    Write-Step "schtasks /Create exit=$LASTEXITCODE (continuing if task exists)"
  }
  Write-Step "Starting dsh web via task $TaskName..."
  & schtasks.exe /Run /TN $TaskName | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "schtasks /Run failed with exit $LASTEXITCODE"
  }

  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 2
    $nodeListen = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
      Where-Object {
        $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
        $p -and $p.ProcessName -eq 'node'
      }
    if ($nodeListen) {
      $webPid = ($nodeListen | Select-Object -First 1).OwningProcess
      Write-Step "Web is listening on port $Port (PID $webPid)"
      if (Test-Path -LiteralPath $LogPath) {
        Get-Content -LiteralPath $LogPath -Tail 5 | ForEach-Object { Write-Host "  $_" }
      }
      return
    }
  }

  $tail = if (Test-Path -LiteralPath $LogPath) { Get-Content -Raw -LiteralPath $LogPath } else { '(no log)' }
  throw "Web did not listen on port $Port within 60s.`n$tail"
}

Set-Location -LiteralPath $Repo
Write-Step "Repo: $Repo"

$fingerprint = Get-PrepareFingerprint
Write-Step ("Fingerprint: HEAD={0} lock={1}" -f $fingerprint.Head.Substring(0, 12), $fingerprint.LockHash)

$needInstall = Test-NeedsInstall $fingerprint
$needBuild = Test-NeedsBuild $fingerprint.Text

if ($needInstall) {
  Write-Step 'Lockfile/modules out of date → pnpm install'
  Invoke-Pnpm @('install', '--reporter=append-only')
}
else {
  Write-Step 'Dependencies OK — skip pnpm install'
}

if ($needBuild) {
  Write-Step 'Code/fingerprint changed or web dist missing → pnpm run build'
  Invoke-Pnpm @('run', 'build')
}
elseif (-not (Read-Stamp)) {
  Write-Step 'No prepare stamp yet; web dist present — skip build and record current fingerprint'
}
else {
  Write-Step 'Prepare stamp matches — skip build'
}

Stop-WebOnPort
Start-WebServer
Set-Content -LiteralPath $StampPath -Value $fingerprint.Text -Encoding ASCII
Write-Step "Updated prepare stamp → $StampPath"
Write-Step 'Done.'
