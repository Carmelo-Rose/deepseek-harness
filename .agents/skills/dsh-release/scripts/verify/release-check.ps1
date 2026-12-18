# release-check.ps1 - read-only post-restart verification of the production gateway. ASCII output, last line = RESULT.
$ErrorActionPreference = 'Continue'
$fail = New-Object System.Collections.ArrayList
function Ok($m)  { "PASS  $m" }
function Bad($m) { "FAIL  $m"; [void]$fail.Add($m) }

$cfgPath = 'D:\hyk_sort\dsh-lan\config\gateway.config.yaml'
$cfgText = [IO.File]::ReadAllText($cfgPath)
$rt = $null
if ($cfgText.TrimStart().StartsWith('{')) {
  try { $rt = ($cfgText | ConvertFrom-Json -ErrorAction Stop).harness.repoRoot } catch { Bad 'invalid JSON gateway config' }
} else {
  $m = [regex]::Match($cfgText, '(?m)^\s*repoRoot:\s*(\S+)\s*$')
  if ($m.Success) { $rt = $m.Groups[1].Value }
}
if (-not $rt) { Bad 'no repoRoot in gateway config'; "RESULT: FAIL ($($fail.Count))"; exit 1 }
$rt = $rt -replace '/', '\'
$rtName = Split-Path $rt -Leaf
"repoRoot: $rt"

# 1. Identify the production gateway before inspecting any tenant processes.
$l9090 = @(Get-NetTCPConnection -State Listen -LocalPort 9090 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
$l9091 = @(Get-NetTCPConnection -State Listen -LocalPort 9091 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
if ($l9090.Count -ne 1 -or $l9091.Count -ne 1 -or $l9090[0] -ne $l9091[0]) {
  Bad '9090/9091 do not have one shared listener'; "RESULT: FAIL ($($fail.Count))"; exit 1
}
try {
  $gp = Get-Process -Id $l9090[0] -ErrorAction Stop
  $gatewayStart = $gp.StartTime
  $all = @(Get-CimInstance Win32_Process -ErrorAction Stop)
} catch { Bad 'cannot read production gateway process tree'; "RESULT: FAIL ($($fail.Count))"; exit 1 }
$gatewayProcess = @($all | Where-Object { $_.ProcessId -eq $gp.Id -and $_.Name -eq 'node.exe' })
if ($gatewayProcess.Count -ne 1) { Bad '9090 listener is not an identifiable node gateway'; "RESULT: FAIL ($($fail.Count))"; exit 1 }
Ok ("9090+9091 owned by pid {0}, started {1}" -f $gp.Id, $gatewayStart.ToString('MM-dd HH:mm:ss'))

# Include intermediate cmd processes; detached or inaccessible tenants remain unverified.
$ids = New-Object 'System.Collections.Generic.HashSet[uint32]'
[void]$ids.Add([uint32]$gp.Id)
do {
  $added = $false
  foreach ($p in $all) {
    if ($ids.Contains([uint32]$p.ParentProcessId) -and $ids.Add([uint32]$p.ProcessId)) { $added = $true }
  }
} while ($added)
$descendants = @($all | Where-Object { $_.ProcessId -ne $gp.Id -and $ids.Contains([uint32]$_.ProcessId) })
$policyDirs = @()
foreach ($p in $descendants) {
  if ($p.Name -ne 'node.exe' -or $p.CommandLine -notmatch 'tenant-runner\.js') { continue }
  $patchPaths = @([regex]::Matches($p.CommandLine, '(?i)--patch\s+(?:"([^"]+)"|(\S+))') | ForEach-Object {
    if ($_.Groups[1].Success) { $_.Groups[1].Value } else { $_.Groups[2].Value }
  } | Where-Object { (Split-Path $_ -Leaf) -eq 'tenant.cordis.patch.yml' })
  if ($patchPaths.Count -ne 1 -or -not [IO.Path]::IsPathRooted($patchPaths[0])) {
    Bad ("tenant runner {0} does not have exactly one absolute tenant patch path" -f $p.ProcessId); continue
  }
  $patchPath = $patchPaths[0]
  try { $policyDirs += [IO.Path]::GetFullPath((Split-Path $patchPath -Parent)).TrimEnd('\') }
  catch { Bad ("tenant runner {0} has an invalid patch path" -f $p.ProcessId) }
}
$policyDirs = @($policyDirs | Sort-Object -Unique)
if ($policyDirs.Count -ne 1 -or $fail.Count -gt 0) {
  Bad 'production tenant runners do not identify exactly one gateway policy directory'; "RESULT: FAIL ($($fail.Count))"; exit 1
}
$gw = $policyDirs[0]
"gateway policy dir: $gw"

# 2. sealed release verifies against the LIVE config
if (Test-Path "$rt\management\release.json") {
  Push-Location $gw
  $v = node scripts\verify-management.mjs $rt $gw $cfgPath 2>&1 | Out-String
  Pop-Location
  if ($LASTEXITCODE -eq 0 -and $v -match 'management release verified: ([0-9a-f]{64})') { Ok ("management seal verified ({0})" -f $Matches[1].Substring(0,8)) } else { Bad ("management seal: " + $v.Trim()) }
} else { Bad "no management\release.json in $rtName (unsealed release)" }

# 3. every tenant dsh-web process runs from the configured release
$web = @($descendants | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'dsh\\lib\\bin\.js["\s]+web\s+--patch' -and $_.CommandLine -notmatch 'tenant-runner\.js' })
$wrong = @($web | Where-Object {
  $bin = [regex]::Match($_.CommandLine, '(?i)(?:"([A-Za-z]:\\[^"]*\\dsh\\lib\\bin\.js)"|([A-Za-z]:\\[^\s"]*\\dsh\\lib\\bin\.js))')
  if (-not $bin.Success) { return $true }
  $binPath = if ($bin.Groups[1].Success) { $bin.Groups[1].Value } else { $bin.Groups[2].Value }
  try { -not [IO.Path]::GetFullPath($binPath).StartsWith(([IO.Path]::GetFullPath($rt).TrimEnd('\') + '\'), [StringComparison]::OrdinalIgnoreCase) }
  catch { $true }
})
if (-not $web) { Bad 'no tenant dsh-web processes running (gateway starts them on demand; log in once or wait for traffic)' }
elseif ($wrong) { Bad ("{0} tenant backend(s) on another release: pids {1}" -f @($wrong).Count, ((@($wrong) | ForEach-Object { $_.ProcessId }) -join ',')) }
else { Ok ("{0} tenant backend(s), all on {1}" -f @($web).Count, $rtName) }

# 4. frontend bundle has ModeChip
$assets = "$rt\node_modules\@deepseek-ai\dsh-web-frontend\dist\assets"
$idx = Get-ChildItem $assets -Filter 'index-*.js' -ErrorAction SilentlyContinue
$withChip = @($idx | Where-Object { [IO.File]::ReadAllText($_.FullName).Contains('ModeChip') })
if ($withChip.Count -ge 1) { Ok ("ModeChip present in " + $withChip[0].Name) } else { Bad 'ModeChip missing from frontend bundle (entries would vanish)' }

# 5. recent tenant log errors
$pat = 'Cannot read properties|missed the module|management release|ERR_MODULE_NOT_FOUND|ECONNREFUSED|FATAL'
$hits = @()
Get-ChildItem D:\hyk_sort\dsh-lan\tenants -Recurse -Filter '*.log' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt (Get-Date).AddMinutes(-20) } | ForEach-Object {
  # only the section after the LAST "=== <iso> spawn on port N ===" marker: logs keep history across spawns, so matching the whole file reports old errors as new (10-20 false FAIL)
  $f = $_; $txt = $null; try { $fs = [IO.File]::Open($f.FullName, 'Open', 'Read', 'ReadWrite'); try { $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8); $txt = $sr.ReadToEnd() } finally { $fs.Dispose() } } catch { $hits += ("{0}: log unreadable: {1}" -f $f.Directory.Name, $_.Exception.Message); return }
  $mm = [regex]::Matches($txt, '(?m)^=== (\S+) spawn on port \d+ ===')
  if ($mm.Count -gt 0) {
    $last = $mm[$mm.Count - 1]
    $started = [DateTimeOffset]::MinValue
    if ($gp -and [DateTimeOffset]::TryParse($last.Groups[1].Value, [ref]$started) -and $started.UtcDateTime -lt $gp.StartTime.ToUniversalTime()) { return }
    $txt = $txt.Substring($last.Index)
  }
  [regex]::Matches($txt, "(?m)^.*($pat).*$") | Select-Object -Last 2 | ForEach-Object { $hits += ("{0}: {1}" -f $f.Directory.Name, ($_.Value.Trim() -replace '[^\x20-\x7E]', '?')) }
}
if ($hits.Count -eq 0) { Ok 'no startup/module errors in tenant logs (last 20 min)' } else { Bad ("tenant log errors: " + ($hits | Select-Object -First 3) -join ' | ') }

# 6. HTTP
function Status($u) { try { $r = [System.Net.HttpWebRequest]::Create($u); $r.AllowAutoRedirect = $false; $r.Timeout = 10000; $x = $r.GetResponse(); $c = [int]$x.StatusCode; $x.Close(); $c } catch [System.Net.WebException] { if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } } }
$s1 = Status 'http://127.0.0.1:9090/'; $s2 = Status 'http://127.0.0.1:9090/__gw/login'
if ($s1 -eq 302 -and $s2 -eq 200) { Ok "HTTP / -> 302, /__gw/login -> 200" } else { Bad "HTTP / -> $s1, /__gw/login -> $s2" }

# Reject a snapshot assembled across a gateway restart.
$last9090 = @(Get-NetTCPConnection -State Listen -LocalPort 9090 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
$last9091 = @(Get-NetTCPConnection -State Listen -LocalPort 9091 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
$lastProcess = Get-Process -Id $gp.Id -ErrorAction SilentlyContinue
if ($last9090.Count -ne 1 -or $last9091.Count -ne 1 -or $last9090[0] -ne $gp.Id -or $last9091[0] -ne $gp.Id -or -not $lastProcess -or $lastProcess.StartTime -ne $gatewayStart) { Bad 'gateway listener changed during verification' }

"RESULT: " + $(if ($fail.Count -eq 0) { 'PASS' } else { "FAIL ($($fail.Count))" })
exit $(if ($fail.Count -eq 0) { 0 } else { 1 })
