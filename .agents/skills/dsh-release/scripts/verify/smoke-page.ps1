# smoke-page.ps1 - ensure the 'smoke' member account exists, mint a one-time login link, run the headless page check.
# The account password is a random value set at creation and never printed or stored outside users.yaml (the gateway keeps only a hash).
$ErrorActionPreference = 'Stop'
$dir = 'C:\Users\AILAB\dsh-tmp'
$out = Join-Path $dir 'smoke-out'
$gw = (Get-ChildItem D:\hyk_sort\releases -Directory -Filter 'baoluo-gateway-*' | Sort-Object Name -Descending | Select-Object -First 1).FullName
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
