# Only change the runtime pointer. Restart remains a separate release step.
param(
  [Parameter(Mandatory = $true)][string]$To,
  [Parameter(Mandatory = $true)][string]$Gw,
  [switch]$Rollback
)
$ErrorActionPreference = 'Stop'
$cfg = 'D:\hyk_sort\dsh-lan\config\gateway.config.yaml'
$mode = if ($Rollback) { 'rollback' } else { 'cutover' }
node "$PSScriptRoot\switch-runtime.mjs" $cfg $To $Gw $mode
if ($LASTEXITCODE -ne 0) { throw "runtime switch failed: inspect the active configuration and backup before restart" }
