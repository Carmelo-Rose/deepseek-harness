# switch.example.ps1 - point the gateway at the <sha7> runtime (repoRoot only). The overlay was already edited by overlay.example.ps1 before sealing.
# Nothing takes effect until the user restarts dsh-gateway in the Baoluo Console. ASCII only on purpose (GBK box).
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$runtime = 'D:\hyk_sort\releases\baoluo-dsh-runtime-<date>-dev<sha7>-<topic>'
$policy  = 'D:\hyk_sort\releases\baoluo-gateway-20261020-fairwhale-request'
$oldRt   = 'D:/hyk_sort/releases/baoluo-dsh-runtime-<live date>-dev<live sha7>-<live topic>'

# EXAMPLE: every <...> value below is a placeholder. Copy this file, replace them, then run it; it refuses to run with a placeholder left.
$placeholders = @(Get-Variable -Name 'sha','work','live','rel','gw','runtime','policy','oldRt' -ErrorAction SilentlyContinue | Where-Object { $_.Value -is [string] -and $_.Value -like '*<*>*' })
if ($placeholders.Count -gt 0) { throw ('edit the example variables first: ' + (($placeholders | ForEach-Object { $_.Name }) -join ', ')) }
$configFile = 'D:\hyk_sort\dsh-lan\config\gateway.config.yaml'
$node = 'C:\Program Files\nodejs\node.exe'

$config = [IO.File]::ReadAllText($configFile, [Text.Encoding]::UTF8)
$rootMatches = [regex]::Matches($config, '(?m)^\s*repoRoot:\s*(\S+)\s*$')
if ($rootMatches.Count -ne 1 -or $rootMatches[0].Groups[1].Value -ne $oldRt) { throw 'Production target changed; refusing switch' }
if (-not (Select-String -Path "$policy\bundle\product-pipeline.cordis.yml" -Pattern 'angleVisionDisableThinking: true' -Quiet)) { throw 'overlay does not have the classifier switch yet; run overlay.example.ps1 first' }
$gatewayPid = (Get-NetTCPConnection -LocalPort 9090 -State Listen | Select-Object -First 1).OwningProcess
"gateway pid before: $gatewayPid"
Set-Location -LiteralPath $policy
& $node 'scripts\verify-management.mjs' $runtime $policy $configFile
if ($LASTEXITCODE -ne 0) { throw 'Candidate seal does not match policy' }

$before = [IO.File]::ReadAllText($configFile, [Text.Encoding]::UTF8)
& 'C:\Users\AILAB\dsh-tmp\switch-repo-root.ps1' -To $runtime -Gw $policy
$after = [IO.File]::ReadAllText($configFile, [Text.Encoding]::UTF8)
$mask = '(?m)^(\s*repoRoot:\s*)(\S+)'
if ([regex]::Replace($before, $mask, '$1<runtime>') -cne [regex]::Replace($after, $mask, '$1<runtime>')) { throw 'Unexpected configuration changes' }
& $node 'scripts\verify-management.mjs' $runtime $policy $configFile
if ($LASTEXITCODE -ne 0) { throw 'Switched configuration seal validation failed' }
$gatewayPidAfter = (Get-NetTCPConnection -LocalPort 9090 -State Listen | Select-Object -First 1).OwningProcess
if ($gatewayPidAfter -ne $gatewayPid) { throw 'Gateway process changed unexpectedly' }
[pscustomobject]@{status='SWITCHED_RESTART_REQUIRED'; runtime=$runtime; gatewayProcessUnchanged=$true; gatewayProcessId=$gatewayPidAfter} | ConvertTo-Json -Compress
