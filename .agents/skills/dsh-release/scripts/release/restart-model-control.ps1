# Restart only the BC Model Control task so it reloads repoRoot and DSH_MODEL_DEFAULT_RELEASE. ASCII only.
$ErrorActionPreference = 'Stop'
$name = 'BC Model Control'
$before = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'model-control\.js' }
"before pid: $(@($before).ProcessId -join ',')"
Stop-ScheduledTask -TaskName $name
Start-Sleep -Seconds 2
$left = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'model-control\.js' }
if ($left) { throw "model control still running after task stop: $(@($left).ProcessId -join ',')" }
Start-ScheduledTask -TaskName $name
Start-Sleep -Seconds 4
$after = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'model-control\.js' }
if (-not $after) { throw 'model control did not start' }
"after pid: $(@($after).ProcessId -join ',')"
$l = Get-NetTCPConnection -State Listen -LocalPort 9092 -ErrorAction SilentlyContinue
if (-not $l) { throw 'port 9092 is not listening' }
"9092 listening: pid $($l.OwningProcess)"
"RESULT: PASS"
