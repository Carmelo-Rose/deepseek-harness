# seal-run.ps1 - seal an installed candidate runtime, then verify it against the gateway release and the live configuration (read-only).
# usage: seal-run.ps1 -Src <built clone> -Rt <candidate runtime dir> -Gw <gateway policy dir> [-LiveRt <current live runtime dir, for comparison>]
param(
  [Parameter(Mandatory = $true)][string]$Src,
  [Parameter(Mandatory = $true)][string]$Rt,
  [Parameter(Mandatory = $true)][string]$Gw,
  [string]$LiveRt = ""
)
$ErrorActionPreference = 'Stop'
$src = $Src; $rt = $Rt; $gw = $Gw
$conf = 'D:\hyk_sort\dsh-lan\config\gateway.config.yaml'
$self = Get-Process -Id $PID; $self.PriorityClass = 'BelowNormal'

Push-Location $src
"--- seal"
node --import tsx/esm C:\Users\AILAB\dsh-tmp\seal-cand.mjs $src $rt $gw
if ($LASTEXITCODE -ne 0) { throw "seal failed ($LASTEXITCODE)" }
Pop-Location

Push-Location $gw
"--- verify against the gateway release's own config"
node scripts\verify-management.mjs $rt $gw
"--- verify against the LIVE deployment config (read-only)"
node scripts\verify-management.mjs $rt $gw $conf
Pop-Location
"--- release.json head"
node -e "const r=require(process.argv[1]);console.log(r.release,Object.keys(r.runtimeFiles).length,Object.keys(r.policyFiles).length)" "$rt\management\release.json"
if ($LiveRt -ne "") {
  "--- live release hash for comparison"
  node -e "const r=require(process.argv[1]);console.log(r.release,Object.keys(r.runtimeFiles).length,Object.keys(r.policyFiles).length)" "$LiveRt\management\release.json"
}
