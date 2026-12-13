# smoke-page.ps1 - ensure the 'smoke' member account exists, mint a one-time login link, run the headless page check.
# The account password is a random value set at creation and never printed or stored outside users.yaml (the gateway keeps only a hash).
param([string]$GatewayDir = '')
$ErrorActionPreference = 'Stop'
$dir = 'C:\Users\AILAB\dsh-tmp'
$out = Join-Path $dir 'smoke-out'
# Gateway dir = where the running tenant loads tenant.cordis.patch.yml from (same rule as release-check.ps1; since 2026-11-06 it is
# apps\baoluo-console\gateway, no longer the newest releases\baoluo-gateway-* dir), else the newest release dir.
$gw = $GatewayDir
if (-not $gw) {
  foreach ($p in (Get-CimInstance Win32_Process -Filter "Name='node.exe'")) { $g = [regex]::Match($p.CommandLine, '--patch\s+"?([A-Za-z]:\\[^"\s]+)\\tenant\.cordis\.patch\.yml'); if ($g.Success) { $gw = $g.Groups[1].Value; break } }
}
if (-not $gw) { $gw = (Get-ChildItem D:\hyk_sort\releases -Directory -Filter 'baoluo-gateway-*' | Sort-Object Name -Descending | Select-Object -First 1).FullName }
if (-not $gw -or -not (Test-Path -LiteralPath (Join-Path $gw 'dist\bin.js') -PathType Leaf)) { throw 'gateway entry missing; pass the verified gateway policy directory with -GatewayDir' }
$data = 'D:\hyk_sort\dsh-lan'
$envf = "$data\config\runtime.env"
# Same environment run-gateway.cmd gives the live gateway; without it the CLI writes users.yaml INTO the release dir.
$env:DSH_GATEWAY_DATA = $data
function Gw { param([string[]]$a) Push-Location $gw; try { node --env-file=$envf dist\bin.js @a 2>&1 | Out-String } finally { Pop-Location } }
function NoStray { foreach ($f in 'users.yaml', 'login-links.json') { if (Test-Path "$gw\$f") { throw "refusing to continue: $gw\$f exists (CLI is writing into the release dir, not the data root)" } } }
NoStray

$users = Gw @('users')
if ($users -notmatch '(?m)^\s*smoke\s*$') {
  $pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
  $r = Gw @('adduser', 'smoke', $pw, '--role', 'member')
  Remove-Variable pw
  NoStray
  if ($r -notmatch [regex]::Escape("$data\")) { throw "adduser did not write under the data root: $(($r -split "`n")[0])" }
  'created account smoke (role member) in the live data root'
} else { 'account smoke exists' }

$res = Gw @('link', 'smoke', '--role', 'member', '--host', '127.0.0.1:9090')
NoStray
$m = [regex]::Match($res, 'https?://\S+')
if (-not $m.Success) { throw 'no login link in gateway output' }
$link = $m.Value.Trim()
Remove-Item "$out\*" -Force -ErrorAction SilentlyContinue
node "$dir\smoke-page.mjs" $link $out "$dir\smoke-expect.json" $gw
exit $LASTEXITCODE
