# switch-repo-root.ps1 -To <release dir> : back up gateway.config.yaml, then repoint harness.repoRoot. Nothing else.
param([Parameter(Mandatory = $true)][string]$To)
$ErrorActionPreference = 'Stop'
$cfg = 'D:\hyk_sort\dsh-lan\config\gateway.config.yaml'
$toFwd = $To -replace '\\', '/'
if (-not (Test-Path "$To\node_modules\@deepseek-ai\dsh\lib\bin.js")) { throw "target has no dsh/lib/bin.js: $To" }
$text = [IO.File]::ReadAllText($cfg)
$m = [regex]::Matches($text, '(?m)^(\s*repoRoot:\s*)(\S+)\s*$')
if ($m.Count -ne 1) { throw "expected exactly one repoRoot line, found $($m.Count)" }
$from = $m[0].Groups[2].Value
"current repoRoot: $from"
if ($from -eq $toFwd) { 'already pointing at target, nothing to do'; return }
$backup = "$cfg.before-$((Split-Path $To -Leaf))-$(Get-Date -Format yyyyMMdd-HHmmss)"
Copy-Item $cfg $backup
"backup: $backup"
$new = $text.Substring(0, $m[0].Groups[2].Index) + $toFwd + $text.Substring($m[0].Groups[2].Index + $m[0].Groups[2].Length)
[IO.File]::WriteAllText($cfg, $new, (New-Object Text.UTF8Encoding $false))
'--- diff (backup vs new) ---'
Compare-Object (Get-Content $backup) (Get-Content $cfg) | Format-Table -AutoSize | Out-String
