# rel-install.example.ps1 - pack, assemble, install, verify and seal the <sha7> candidate (<live sha7> + classifier empty-answer fix). Does NOT switch anything.
# Same recipe as an earlier rel-install script; only the names changed. ASCII only on purpose: this box reads BOM-less .ps1 as GBK.
$ErrorActionPreference = 'Stop'
(Get-Process -Id $PID).PriorityClass = 'BelowNormal'
$env:Path = $env:Path + ';C:\Users\AILAB\AppData\Roaming\npm'
$t    = 'C:\Users\AILAB\dsh-tmp'
$sha  = '<full commit sha>'
$work = 'D:\hyk_sort\apps\dsh-cand-<sha7>'
$live = 'D:\hyk_sort\releases\baoluo-dsh-runtime-<live date>-dev<live sha7>-<live topic>'
$rel  = 'D:\hyk_sort\releases\baoluo-dsh-runtime-<date>-dev<sha7>-<topic>'
$gw   = 'D:\hyk_sort\releases\baoluo-gateway-20261020-fairwhale-request'

# EXAMPLE: every <...> value below is a placeholder. Copy this file, replace them, then run it; it refuses to run with a placeholder left.
$placeholders = @(Get-Variable -Name 'sha','work','live','rel','gw','runtime','policy','oldRt' -ErrorAction SilentlyContinue | Where-Object { $_.Value -is [string] -and $_.Value -like '*<*>*' })
if ($placeholders.Count -gt 0) { throw ('edit the example variables first: ' + (($placeholders | ForEach-Object { $_.Name }) -join ', ')) }
$cfg  = 'D:\hyk_sort\dsh-lan\config\gateway.config.yaml'
function Step([string]$m) { "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m }
if (Test-Path $rel) { throw "release dir already exists, refusing to reuse it: $rel" }
if (-not (Test-Path "$work\.dsh-build\client-build-environment.json")) { throw "no client build record in $work - build first" }
Step 'release notes: released entries unchanged'
node "$t\check-release-notes.mjs" --repo $work --live $live
if ($LASTEXITCODE -ne 0) { throw 'released release notes changed; move the changes to the next unreleased entry' }
$pidBefore = (Get-NetTCPConnection -State Listen -LocalPort 9090 | Select-Object -First 1).OwningProcess
Step "gateway pid before = $pidBefore"

New-Item -ItemType Directory -Force "$rel\tarballs" | Out-Null
Step 'pack'
Push-Location $work
& "$work\node_modules\.bin\tsx.cmd" "$t\cand-pack.mts" "$rel\tarballs"
if ($LASTEXITCODE -ne 0) { throw 'pack failed' }
Pop-Location

Step 'assemble (bundle 1.0.2 incl. feedback-ledger, seeded from the live lock)'
node "$t\cand-assemble-fb.mjs" $rel "$live\tarballs\baoluo-deployment-bundle-1.0.2.tgz" "$live\package-lock.json"
if ($LASTEXITCODE -ne 0) { throw 'assemble failed' }
if (Test-Path "$t\pin-vitest.cjs") { Step 'vitest pin'; node "$t\pin-vitest.cjs" $live $rel; if ($LASTEXITCODE -ne 0) { throw 'pin failed' } }

Step 'npm install'
Push-Location $rel
npm install --no-audit --no-fund --prefer-online --loglevel=error 2>&1 | ForEach-Object { "$_" } | Select-Object -Last 15
$npmExit = $LASTEXITCODE
Pop-Location
"npm exit $npmExit"
if ($npmExit -ne 0) { throw 'npm install failed' }

Step 'apply workspace dependency patches'
node "$t\patch-runtime-dependencies.mjs" apply $rel $work
if ($LASTEXITCODE -ne 0) { throw 'workspace dependency patch failed' }

Step 'install frozen demos'
node "$t\release-media.mjs" install $work $rel $live
if ($LASTEXITCODE -ne 0) { throw 'release media installation failed' }

Step 'verify'
& node "$t\cand-verify.mjs" $rel $work $sha $gw 2>&1 | ForEach-Object { "$_" }
if ($LASTEXITCODE -ne 0) { throw 'verify failed' }

Step 'seal'
Push-Location $work
node --import tsx/esm "$t\seal-cand.mjs" $work $rel $gw
if ($LASTEXITCODE -ne 0) { throw 'seal failed' }
Pop-Location
Push-Location $gw
node scripts\verify-management.mjs $rel $gw $cfg
if ($LASTEXITCODE -ne 0) { throw 'seal does not validate against the live configuration' }
Pop-Location

$pidAfter = (Get-NetTCPConnection -State Listen -LocalPort 9090 | Select-Object -First 1).OwningProcess
if ($pidAfter -ne $pidBefore) { throw "production process changed unexpectedly ($pidBefore -> $pidAfter)" }
Step "CANDIDATE_READY $rel (gateway pid unchanged $pidAfter, live config untouched)"
