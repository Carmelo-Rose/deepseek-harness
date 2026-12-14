# cand-build.ps1 - clone one pinned dsh-dev commit into its own directory and run the repository's own
# complete build with the default client profile (the profile the live runtime and :3080 use).
# Never touches dsh-dev's tree, :3080, or anything the production gateway runs from.
# ASCII only on purpose: this box reads BOM-less .ps1 as GBK.
param(
  [Parameter(Mandatory = $true)][string]$Sha,
  [Parameter(Mandatory = $true)][string]$Work,
  [Parameter(Mandatory = $true)][string]$LiveRel,
  [string]$DemoRevision = 'text',
  [string]$MediaStore = 'D:\hyk_sort\dsh-lan\release-media',
  [string]$AllowChangedNotes = ''
)
$ErrorActionPreference = 'Continue'   # native stderr must not become terminating errors on PS 5.1; exit codes are checked below
(Get-Process -Id $PID).PriorityClass = 'BelowNormal'   # children inherit it, so the build yields to the live tenants
$env:Path = $env:Path + ';C:\Users\AILAB\AppData\Roaming\npm'
$pnpm = 'C:\Users\AILAB\AppData\Roaming\npm\pnpm.cmd'
$src = 'D:\hyk_sort\apps\dsh-dev'

function Step([string]$name, [scriptblock]$body) {
  $t = Get-Date
  "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $name
  & $body
  if ($LASTEXITCODE -ne 0) { throw "step failed: $name (exit $LASTEXITCODE)" }
  "[{0}]   ok, {1:N0}s" -f (Get-Date -Format 'HH:mm:ss'), ((Get-Date) - $t).TotalSeconds
}

if (Test-Path $Work) { throw "work dir already exists, refusing to reuse it: $Work" }

Step 'git clone --local (no checkout)' { git clone --local --no-checkout $src $Work }
Step 'git checkout --detach' { git -C $Work -c core.longpaths=true checkout --detach $Sha }
$head = (git -C $Work rev-parse HEAD).Trim()
if ($head -ne $Sha) { throw "checked out $head, expected $Sha" }
"HEAD = $head"

# Two declaration files are git-ignored (.gitignore:83) and were never committed; a fresh clone needs them.
foreach ($rel in @('packages\experimental\ui-dewu-sourcing\src\css-modules.d.ts', 'packages\client\ui-gateway-account\src\css-modules.d.ts')) {
  if (Test-Path "$src\$rel") { Copy-Item "$src\$rel" "$Work\$rel" -Force; "copied $rel" }
}

Push-Location $Work
try {
  $notesArgs = @('--repo', $Work, '--live', $LiveRel)
  if ($AllowChangedNotes) { $notesArgs += @('--allow-changed', $AllowChangedNotes) }
  Step 'release notes before freezing demos' { node "$PSScriptRoot\check-release-notes.mjs" @notesArgs }
  try {
    Step 'freeze reviewed Web demos' { node "$PSScriptRoot\release-media.mjs" freeze $Work $LiveRel $head $MediaStore $DemoRevision }
  } finally {
    # Do not pass BC credentials to package scripts.
    $env:BC_USER = $null
    $env:BC_PASSWORD = $null
  }
  Step 'pnpm install --offline --frozen-lockfile' { & $pnpm install --offline --frozen-lockfile }
  Step 'pnpm run build (complete build, default client profile)' { & $pnpm run build }
  "BUILD OK: $Work @ $head"
} finally {
  Pop-Location
}
