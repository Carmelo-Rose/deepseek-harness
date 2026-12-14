# switch-with-overlay.example.ps1 - second half of a release that also changes the product-pipeline overlay: copy the SEALED
# overlay bytes into the real gateway dir, verify the seal against the real dir and the live config, point repoRoot at the
# new runtime, then restart the :9090 gateway process tree. Run it right after seal-temp-gateway.ps1, with no gap.
# ASCII only on purpose: this box reads BOM-less .ps1 as GBK.
#
# usage: switch-with-overlay.ps1 -Rt <sealed runtime dir> -OverlayNew <same file given to the seal> [-NoRestart]
param(
  [Parameter(Mandatory = $true)][string]$Rt,
  [string]$OverlayNew = '',
  [switch]$NoRestart
)
$ErrorActionPreference = 'Stop'
$gwReal = 'D:\hyk_sort\apps\baoluo-console\gateway'
$cfg    = 'D:\hyk_sort\dsh-lan\config\gateway.config.yaml'
$overlayRel = 'bundle\product-pipeline.cordis.yml'

function Gw { @(Get-NetTCPConnection -State Listen -LocalPort 9090 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) }

if (-not (Test-Path "$Rt\management\release.json")) { throw "runtime is not sealed: $Rt" }
if ($OverlayNew) {
  Copy-Item $OverlayNew "$gwReal\$overlayRel" -Force
  "real overlay now: " + (Get-FileHash "$gwReal\$overlayRel" -Algorithm SHA256).Hash
}
Push-Location $gwReal
try {
  "--- verify seal against the REAL gateway dir + live config"
  node scripts\verify-management.mjs $Rt $gwReal $cfg
  if ($LASTEXITCODE -ne 0) { throw "verify against the real gateway dir failed ($LASTEXITCODE) - overlay left in place, repoRoot NOT switched; restore the .before backup if you abort" }
} finally { Pop-Location }

"--- switch repoRoot"
& powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\AILAB\dsh-tmp\switch-repo-root.ps1 -To $Rt -Gw $gwReal
if ($LASTEXITCODE -ne 0) { throw "switch-repo-root failed ($LASTEXITCODE)" }

if ($NoRestart) { "NoRestart: gateway left running on the old runtime until it is restarted"; return }

"--- restart the gateway (kill the cmd wrapper's tree; ConsoleAgent restarts it)"
$pids = Gw
if ($pids.Count -ne 1) { throw "expected exactly one listener on :9090, found $($pids.Count)" }
$gwPid = $pids[0]
$proc = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $gwPid)
$parent = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $proc.ParentProcessId)
"gateway pid=$gwPid started=$($proc.CreationDate)  parent pid=$($parent.ProcessId) $($parent.Name)"
if ($parent.CommandLine -notmatch 'run-gateway') { throw "parent is not the run-gateway wrapper: $($parent.CommandLine)" }
taskkill /F /T /PID $parent.ProcessId | Out-Null
$deadline = (Get-Date).AddSeconds(90)
do { Start-Sleep -Seconds 2; $new = Gw } while ((($new.Count -eq 0) -or ($new -contains $gwPid)) -and (Get-Date) -lt $deadline)
if ($new.Count -eq 0 -or $new -contains $gwPid) { throw "gateway did not come back on :9090 within 90s" }
$np = Get-Process -Id $new[0]
"gateway back: pid=$($np.Id) started=$($np.StartTime)"
