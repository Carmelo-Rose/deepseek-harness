# Windows workstation entry point for BC studio intake. No release commands.
[CmdletBinding(DefaultParameterSetName='Ready')]
param(
    [Parameter(Mandatory, ParameterSetName='Setup')][switch]$Configure,
    [Parameter(Mandatory, ParameterSetName='Lookup')][switch]$Lookup,
    [Parameter(Mandatory, ParameterSetName='Lookup')]
    [Parameter(Mandatory, ParameterSetName='Ready')][string]$Project,
    [Parameter(Mandatory, ParameterSetName='Lookup')]
    [Parameter(Mandatory, ParameterSetName='Ready')][ValidatePattern('^[a-z0-9]+(-[a-z0-9]+)*$')][string]$Id,
    [Parameter(Mandatory, ParameterSetName='Lookup')]
    [Parameter(Mandatory, ParameterSetName='Ready')][ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9._@-]*$')][string]$SshTarget,
    [Parameter(Mandatory, ParameterSetName='Lookup')]
    [Parameter(Mandatory, ParameterSetName='Ready')][ValidateRange(1,65535)][int]$RemotePort,
    [Parameter(Mandatory, ParameterSetName='Ready')][ValidatePattern('^[a-f0-9]{64}$')][string]$Confirmed
)
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'This command requires Windows DPAPI.' }
$folder = Join-Path $env:LOCALAPPDATA 'Baoluo\DemoStudio'
$file = Join-Path $folder 'bc.credential.xml'
if ($Configure) {
    $account = Get-Credential -Message 'Save a dedicated BC announcements account (current Windows user only)'
    if (-not $account) { throw 'Setup cancelled.' }
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    $account | Export-Clixml -LiteralPath $file
    Write-Output 'Saved for the current Windows user. No request sent to BC.'
    return
}
if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Run this script with -Configure first.' }
$account = Import-Clixml -LiteralPath $file
if ($account -isnot [pscredential]) { throw 'Invalid BC credential file.' }
$prior = @($env:BC_URL, $env:BC_USER, $env:BC_PASSWORD)
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
try {
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
} finally {
    $listener.Stop()
}
$tunnel = Start-Process -FilePath 'ssh.exe' -WindowStyle Hidden -PassThru -ArgumentList @(
    '-N', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=8',
    '-o', 'ExitOnForwardFailure=yes', '-L', "127.0.0.1:${port}:127.0.0.1:${RemotePort}", $SshTarget
)
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        if ($tunnel.HasExited -or [DateTime]::UtcNow -gt $deadline) { throw 'Unable to open the BC SSH tunnel.' }
        $bound = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $port -State Listen -OwningProcess $tunnel.Id -ErrorAction SilentlyContinue
        if (-not $bound) { Start-Sleep -Milliseconds 150 }
    } until ($bound)
    $env:BC_URL = "http://127.0.0.1:$port"
    $env:BC_USER = $account.UserName
    $env:BC_PASSWORD = $account.GetNetworkCredential().Password
    if ($Lookup) {
        & node (Join-Path $PSScriptRoot 'bc.ts') lookup $Project $Id
    } else {
        & node (Join-Path $PSScriptRoot 'bc.ts') ready $Project $Id --confirmed $Confirmed
    }
    if ($LASTEXITCODE -ne 0) { throw 'BC intake failed. Check the reported state before retrying.' }
} finally {
    $env:BC_URL, $env:BC_USER, $env:BC_PASSWORD = $prior
    if (-not $tunnel.HasExited) { $tunnel.Kill(); $tunnel.WaitForExit() }
}
