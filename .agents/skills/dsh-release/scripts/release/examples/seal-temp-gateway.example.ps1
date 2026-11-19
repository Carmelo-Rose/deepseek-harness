# seal-temp-gateway.example.ps1 - seal a candidate runtime against a TEMP COPY of the live gateway policy dir, verify it, and
# stop. It never writes into the real gateway dir and never touches the live config. Copy, then fill in every <...> value.
# ASCII only on purpose: this box reads BOM-less .ps1 as GBK.
#
# Why a temp copy: apps\baoluo-console\gateway has no gateway.config.yaml, and the seal covers policy files, so the
# policy edit (overlay line, new features.yaml row) is made in the copy, sealed, and only afterwards copied byte-for-byte
# into the real dir right before the repoRoot switch (see switch-with-overlay.example.ps1).
#
# usage: seal-temp-gateway.ps1 -Clone <built clone> -Rt <installed runtime dir> -Tag <yyyymmdd-sha8>
#                              [-OverlayNew <file>] [-OverlayExpectHash <sha256 prefix of the current real overlay>]
param(
  [Parameter(Mandatory = $true)][string]$Clone,
  [Parameter(Mandatory = $true)][string]$Rt,
  [Parameter(Mandatory = $true)][string]$Tag,
  [string]$OverlayNew = '',        # replacement for gateway\bundle\product-pipeline.cordis.yml (leave empty for none)
  [string]$OverlayExpectHash = ''  # SHA256 prefix the CURRENT real overlay must have (guards against someone else's edit)
)
$ErrorActionPreference = 'Stop'
$gwReal = 'D:\hyk_sort\apps\baoluo-console\gateway'
$gwTmp  = "D:\hyk_sort\tmp\gw-seal-$Tag"
$cfg    = 'D:\hyk_sort\dsh-lan\config\gateway.config.yaml'
$bak    = "D:\hyk_sort\backups\dsh-release-$Tag"
$overlayRel = 'bundle\product-pipeline.cordis.yml'
(Get-Process -Id $PID).PriorityClass = 'BelowNormal'

if (Test-Path $gwTmp) { throw "temp gateway copy already exists: $gwTmp" }
if (Test-Path "$Rt\management\release.json") { throw "already sealed: $Rt" }

"--- backup (config, model-control env, current overlay)"
New-Item -ItemType Directory -Force $bak | Out-Null
Copy-Item $cfg "$bak\gateway.config.yaml"
Copy-Item 'D:\hyk_sort\dsh-lan\config\model-control.env' "$bak\model-control.env"
Copy-Item "$gwReal\$overlayRel" "$bak\product-pipeline.cordis.yml.before"
$cur = (Get-FileHash "$gwReal\$overlayRel" -Algorithm SHA256).Hash
"real overlay sha256: $cur"
if ($OverlayExpectHash -and -not $cur.StartsWith($OverlayExpectHash, 'OrdinalIgnoreCase')) { throw "real overlay changed since it was read (expected $OverlayExpectHash...) - re-read it before sealing" }

"--- temp copy of the gateway policy dir (node_modules junctioned)"
robocopy $gwReal $gwTmp /E /XD node_modules /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed ($LASTEXITCODE)" }
cmd /c mklink /J "$gwTmp\node_modules" "$gwReal\node_modules" | Out-Null
Copy-Item $cfg "$gwTmp\gateway.config.yaml"
if ($OverlayNew) {
  Copy-Item $OverlayNew "$gwTmp\$overlayRel" -Force
  "overlay in temp copy replaced: " + (Get-FileHash "$gwTmp\$overlayRel" -Algorithm SHA256).Hash
}

Push-Location $Clone
try {
  "--- seal"
  node --import tsx/esm C:\Users\AILAB\dsh-tmp\seal-cand.mjs $Clone $Rt $gwTmp
  if ($LASTEXITCODE -ne 0) { throw "seal failed ($LASTEXITCODE)" }
} finally { Pop-Location }

Push-Location $gwTmp
try {
  "--- verify against the temp copy's own config"
  node scripts\verify-management.mjs $Rt $gwTmp
  if ($LASTEXITCODE -ne 0) { throw "verify (own config) failed ($LASTEXITCODE)" }
  "--- verify against the LIVE deployment config (read-only)"
  node scripts\verify-management.mjs $Rt $gwTmp $cfg
  if ($LASTEXITCODE -ne 0) { throw "verify (live config) failed ($LASTEXITCODE)" }
} finally { Pop-Location }
"--- release.json head"
node -e "const r=require(process.argv[1]);console.log(r.release,Object.keys(r.runtimeFiles).length,Object.keys(r.policyFiles).length)" "$Rt\management\release.json"
"SEAL OK. Real gateway dir untouched. backup: $bak"
