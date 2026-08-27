$ErrorActionPreference = 'Stop'

$repo = 'D:\hyk_sort\apps\deepseek-harness'
$file = Join-Path $repo 'packages\client\ui-settings-models\src\client\index.ts'
$backup = "$file.welcome-notice-hidden.backup"
$pattern = "(?ms)  ctx\.slots\.inject\('settings\.onboarding', \(\) => ctx\.slots\.register\(\{\r?\n    name: 'settings\.onboarding',\r?\n    id: 'welcome-notice',\r?\n    order: -100,\r?\n    inject: welcomeInjected,\r?\n  \}, WelcomeNotice\)\)\r?\n"

$content = [System.IO.File]::ReadAllText($file)
if ($content -notmatch $pattern) {
  throw "The welcome-notice registration was not found in $file. No changes were made."
}
if (-not (Test-Path -LiteralPath $backup)) {
  Copy-Item -LiteralPath $file -Destination $backup -ErrorAction Stop
}
$updated = [System.Text.RegularExpressions.Regex]::Replace($content, $pattern, '', 1)
[System.IO.File]::WriteAllText($file, $updated, [System.Text.UTF8Encoding]::new($false))

$remaining = [System.IO.File]::ReadAllText($file)
if ($remaining -match "id: 'welcome-notice'") {
  throw "The welcome-notice registration remains after the update."
}
Write-Output "Hidden welcome notice. Backup: $backup"

$old = Get-Process -Id 28460 -ErrorAction SilentlyContinue
if ($null -ne $old) {
  Stop-Process -Id 28460 -Force
  Start-Sleep -Seconds 2
}
$node = 'C:\Program Files\nodejs\node.exe'
$stdout = Join-Path $repo '._web_lan_restart.log'
$stderr = Join-Path $repo '._web_lan_restart.error.log'
Start-Process -FilePath $node -WorkingDirectory $repo -ArgumentList @('--import', 'tsx', 'apps/cli/src/bin.ts', 'web', '--patch', 'examples/web-cordis/product-pipeline.cordis.yml', '--no-open', '--trusted-host', '192.168.1.198') -RedirectStandardOutput $stdout -RedirectStandardError $stderr
Write-Output 'Restarted the web server with the welcome notice disabled.'
