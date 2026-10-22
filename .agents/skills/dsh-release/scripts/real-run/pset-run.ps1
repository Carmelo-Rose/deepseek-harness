# pset-run.ps1 -User jalen -Role admin -Script pset-explore.mjs -Out pset-out [-Extra <arg>]
# Mints a one-time gateway login link for an EXISTING user and hands it to a Playwright script. Same pattern as smoke-page.ps1,
# but it never creates accounts. Needs the data-root env var, otherwise the CLI writes login-links.json into the release dir.
param([string]$User = 'jalen', [string]$Role = 'admin', [string]$Script = 'pset-explore.mjs', [string]$Out = 'pset-out', [string]$Extra = '')
$ErrorActionPreference = 'Stop'
$dir = 'C:\Users\AILAB\dsh-tmp'
$outDir = Join-Path $dir $Out
$gw = (Get-ChildItem D:\hyk_sort\releases -Directory -Filter 'baoluo-gateway-*' | Sort-Object Name -Descending | Select-Object -First 1).FullName
$data = 'D:\hyk_sort\dsh-lan'
$envf = "$data\config\runtime.env"
$env:DSH_GATEWAY_DATA = $data
function Gw { param([string[]]$a) Push-Location $gw; try { node --env-file=$envf dist\bin.js @a 2>&1 | Out-String } finally { Pop-Location } }
function NoStray { foreach ($f in 'users.yaml', 'login-links.json') { if (Test-Path "$gw\$f") { throw "refusing to continue: $gw\$f exists (CLI is writing into the release dir, not the data root)" } } }
NoStray
$users = Gw @('users')
if ($users -notmatch "(?m)^\s*$([regex]::Escape($User))\b") { Write-Output "WARN user $User not obviously listed by 'users'; trying to mint the link anyway" }
$res = Gw @('link', $User, '--role', $Role, '--host', '127.0.0.1:9090')
NoStray
$m = [regex]::Match($res, 'https?://\S+')
if (-not $m.Success) { throw ('no login link in gateway output: ' + ($res -replace '[^\x20-\x7E]', '?').Substring(0, [Math]::Min(200, $res.Length))) }
New-Item -ItemType Directory -Force $outDir | Out-Null
node "$dir\$Script" $m.Value.Trim() $outDir $Extra
exit $LASTEXITCODE
