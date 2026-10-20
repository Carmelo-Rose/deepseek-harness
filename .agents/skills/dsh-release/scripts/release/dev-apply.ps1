# Runs ON THE SERVER (uploaded by send-to-dev.ps1 on every run). Touches only the dev tree and the :3080 test server.
# It records the :9090 gateway pid first and last as a tripwire; it never stops, starts or edits anything of production.
# ASCII only on purpose: this box reads BOM-less .ps1 as GBK.
param(
  [Parameter(Mandatory = $true)][string]$Branch,
  [string]$Bundle,
  [switch]$Build,
  [switch]$Restart
)
$ErrorActionPreference = 'Continue'
$Dev = 'D:\hyk_sort\apps\dsh-dev'
$Task = 'dsh-web-3080'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path

function Gw { @(Get-NetTCPConnection -State Listen -LocalPort 9090 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) }
function Listen3080 { @(Get-NetTCPConnection -State Listen -LocalPort 3080 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) }
function G([string[]]$a) {
  $o = & git -C $Dev @a
  if ($LASTEXITCODE -ne 0) { throw "git $($a -join ' ') failed (exit $LASTEXITCODE)" }
  return (($o | Out-String).Trim())
}
function Step([string]$m) { "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m }

$gwBefore = (Gw) -join ','
Step "production gateway pid on :9090 = $gwBefore (must be unchanged at the end)"
$oldHead = G @('rev-parse', 'HEAD')
$newHead = $oldHead

# ---- 1. bring the commits in ---------------------------------------------------------------
if ($Bundle) {
  if (G @('status', '--porcelain', '--untracked-files=no')) { throw 'dsh-dev has uncommitted tracked changes - commit or discard them there first (run: git -C D:\hyk_sort\apps\dsh-dev status)' }
  $cur = G @('branch', '--show-current')
  if ($cur -ne $Branch) { throw "dsh-dev is on branch '$cur' but you sent '$Branch'" }
  Step "fetching bundle into dsh-dev"
  G @('fetch', '--no-tags', $Bundle, "+refs/heads/${Branch}:refs/remotes/local/$Branch") | Out-Null
  G @('merge', '--ff-only', "refs/remotes/local/$Branch") | Out-Null
  $newHead = G @('rev-parse', 'HEAD')
  Step "dsh-dev: $($oldHead.Substring(0, 11)) -> $($newHead.Substring(0, 11))"
}

# ---- 2. build ------------------------------------------------------------------------------
if ($Build -and $newHead -ne $oldHead) {
  $dep = G @('diff', '--name-only', $oldHead, $newHead, '--', 'pnpm-lock.yaml', 'pnpm-workspace.yaml')
  $pkgs = G @('diff', '--name-only', '--diff-filter=AD', $oldHead, $newHead, '--', '*package.json')
  if ($dep -or $pkgs) {
    throw ("dependencies changed in this update:`n$dep`n$pkgs`n" +
           "The commits are in dsh-dev, but not built. Install by hand (never let pnpm purge an existing node_modules; ask Claude), then rerun with -RestartOnly after building.")
  }
  Step 'building dsh-dev (incremental, usually 1-3 minutes)'
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Here 'build-tree.ps1') -Root $Dev
  if ($LASTEXITCODE -ne 0) { throw 'build failed - :3080 was NOT restarted and keeps running the previous build' }
  # keep the desktop helper's fingerprint in step, so clicking its shortcut later does not rebuild again
  $lockHash = (Get-FileHash -LiteralPath (Join-Path $Dev 'pnpm-lock.yaml') -Algorithm SHA256).Hash.Substring(0, 16)
  Set-Content -LiteralPath (Join-Path $Dev '._web_lan_prepare.stamp') -Value "$newHead|$lockHash" -Encoding ASCII
} elseif ($Build) {
  Step 'no new commits - skipping build'
}

# ---- 3. restart :3080 (and only :3080) -------------------------------------------------------
if ($Restart) {
  $t = Get-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue
  if (-not $t) { throw "scheduled task $Task not found" }
  if ($t.Actions[0].Execute -notlike "$Dev*") { throw "task $Task does not point at dsh-dev (it runs: $($t.Actions[0].Execute)) - refusing to restart it" }
  $old = Listen3080
  foreach ($p in $old) {
    $proc = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $p)
    if ((Gw) -contains $p) { throw "pid $p listening on :3080 is the :9090 gateway - refusing" }
    if ($proc.Name -ne 'node.exe' -or $proc.CommandLine -notmatch '--port 3080') { throw "pid $p on :3080 is not the dsh web test server - refusing to kill it" }
  }
  Step 'restarting the :3080 test server'
  & schtasks.exe /End /TN $Task | Out-Null
  foreach ($p in $old) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
  $deadline = (Get-Date).AddSeconds(30)
  while ((Listen3080).Count -gt 0 -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
  if ((Listen3080).Count -gt 0) { throw ':3080 still bound after 30s' }
  Remove-Item (Join-Path $Dev '._web_lan_restart.log') -Force -ErrorAction SilentlyContinue
  & schtasks.exe /Run /TN $Task | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "schtasks /Run failed (exit $LASTEXITCODE)" }
  $deadline = (Get-Date).AddSeconds(180)
  while ((Listen3080).Count -eq 0 -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 3 }
  if ((Listen3080).Count -eq 0) {
    $log = Join-Path $Dev '._web_lan_restart.log'
    if (Test-Path $log) { Get-Content $log -Tail 20 }
    throw ':3080 did not come up within 180s (log above)'
  }
  $pid3080 = (Listen3080)[0]
  $par = Get-CimInstance Win32_Process -Filter ("ProcessId=" + (Get-CimInstance Win32_Process -Filter ("ProcessId=" + $pid3080)).ParentProcessId)
  Step ":3080 is up: pid $pid3080, started by: $($par.CommandLine)"
  $log = Join-Path $Dev '._web_lan_restart.log'
  if (Test-Path $log) { Get-Content $log | Where-Object { $_ -like 'dsh web: http*' } | Select-Object -First 1 }
}

# ---- 4. the invariant ------------------------------------------------------------------------
$gwAfter = (Gw) -join ','
if ($gwAfter -eq $gwBefore) { Step "OK: production gateway pid unchanged ($gwAfter)" }
else { Step "WARNING: production gateway pid changed $gwBefore -> $gwAfter. NOT caused by this script (it never touches production) - check who restarted it." }
