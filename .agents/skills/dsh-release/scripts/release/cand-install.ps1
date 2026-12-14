# cand-install.ps1 - pack the built candidate checkout, assemble a runtime project, and npm-install it into a NEW
# release directory. Nothing the live gateway or its tenants read is modified.
# ASCII only on purpose: this box reads BOM-less .ps1 as GBK.
param(
  [Parameter(Mandatory = $true)][string]$Work,      # built clone, e.g. D:\hyk_sort\apps\dsh-cand-<sha7>
  [Parameter(Mandatory = $true)][string]$Rel,       # NEW release dir under D:\hyk_sort\releases
  [Parameter(Mandatory = $true)][string]$LiveRel,   # live runtime dir (read only: bundle tarball + lock)
  [string]$AllowChangedNotes = ''                   # released entry ids the user approved editing this once (comma list)
)
$ErrorActionPreference = 'Continue'
(Get-Process -Id $PID).PriorityClass = 'BelowNormal'
$env:Path = $env:Path + ';C:\Users\AILAB\AppData\Roaming\npm'
$tmp = 'C:\Users\AILAB\dsh-tmp'

function Step([string]$name, [scriptblock]$body) {
  $t = Get-Date
  "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $name
  & $body
  if ($LASTEXITCODE -ne 0) { throw "step failed: $name (exit $LASTEXITCODE)" }
  "[{0}]   ok, {1:N0}s" -f (Get-Date -Format 'HH:mm:ss'), ((Get-Date) - $t).TotalSeconds
}

if (Test-Path $Rel) { throw "release dir already exists, refusing to reuse it: $Rel" }
if (-not (Test-Path "$Work\.dsh-build\client-build-environment.json")) { throw "no client build record in $Work - build first" }
$notesArgs = @('--repo', $Work, '--live', $LiveRel)
if ($AllowChangedNotes) { $notesArgs += @('--allow-changed', $AllowChangedNotes) }
Step 'release notes: released entries unchanged' { node "$tmp\check-release-notes.mjs" @notesArgs }
New-Item -ItemType Directory -Force "$Rel\tarballs" | Out-Null

Push-Location $Work
try {
  Step 'pack dsh + vendor + native workspace' { & "$Work\node_modules\.bin\tsx.cmd" "$tmp\cand-pack.mts" "$Rel\tarballs" }
} finally { Pop-Location }

$liveBundle = @(Get-ChildItem "$LiveRel\tarballs" -Filter 'baoluo-deployment-bundle-*.tgz')
if ($liveBundle.Count -ne 1) { throw "expected exactly one deployment bundle in $LiveRel\tarballs, found $($liveBundle.Count)" }
Step 'assemble package.json + bundle + seeded lock' {
  & "$Work\node_modules\.bin\tsx.cmd" "$tmp\cand-assemble.mjs" $Rel $liveBundle[0].FullName "$LiveRel\package-lock.json" $Work
}

Step 'pin live vitest via overrides (npm otherwise fails with: null reading children)' {
  node "$tmp\pin-vitest.cjs" $LiveRel $Rel
}

Push-Location $Rel
try {
  Step 'npm install (file: tarballs, third-party pinned by the seeded lock)' {
    npm install --no-audit --no-fund --prefer-online --loglevel=http
  }
} finally { Pop-Location }
Step 'apply source workspace dependency patches' { node "$tmp\patch-runtime-dependencies.mjs" apply $Rel $Work }
Step 'bind installed Web demos to live history' { node "$PSScriptRoot\release-media.mjs" install $Work $Rel $LiveRel }
"INSTALL OK: $Rel"
