# overlay.example.ps1 - add angleVisionDisableThinking: true to the live gateway overlay (one inserted line, backed up first).
# Run BEFORE sealing the <sha7> runtime so the seal covers the final overlay bytes. Old runtimes ignore the unknown key (schemastery object is non-strict).
# ASCII only on purpose (GBK box).
$ErrorActionPreference = 'Stop'

# EXAMPLE: every <...> value below is a placeholder. Copy this file, replace them, then run it; it refuses to run with a placeholder left.
$placeholders = @(Get-Variable -Name 'sha','work','live','rel','gw','runtime','policy','oldRt' -ErrorAction SilentlyContinue | Where-Object { $_.Value -is [string] -and $_.Value -like '*<*>*' })
if ($placeholders.Count -gt 0) { throw ('edit the example variables first: ' + (($placeholders | ForEach-Object { $_.Name }) -join ', ')) }
$overlay = 'D:\hyk_sort\releases\baoluo-gateway-20261020-fairwhale-request\bundle\product-pipeline.cordis.yml'
$bytes = [IO.File]::ReadAllBytes($overlay)
$hadBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
$skip = $(if ($hadBom) { 3 } else { 0 })
$text = [Text.UTF8Encoding]::new($false).GetString($bytes, $skip, $bytes.Length - $skip)
if ($text -match 'angleVisionDisableThinking') { throw 'overlay already has angleVisionDisableThinking; refusing to edit twice' }
$nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
$m = [regex]::Matches($text, '(?m)^(?<indent>[ ]+)angleVisionTimeoutMs:[^\r\n]*(?=\r?$)')
if ($m.Count -ne 1) { throw "expected exactly one angleVisionTimeoutMs line, found $($m.Count)" }
$indent = $m[0].Groups['indent'].Value
$insertAt = $m[0].Index + $m[0].Length
$added = $nl + $indent + 'angleVisionDisableThinking: true'
$newText = $text.Insert($insertAt, $added)
$backup = $overlay + '.before-20261020-classifier-fix'
if (Test-Path $backup) { throw "backup already exists: $backup" }
Copy-Item -LiteralPath $overlay -Destination $backup
[IO.File]::WriteAllText($overlay, $newText, [Text.UTF8Encoding]::new($hadBom))
$check = [IO.File]::ReadAllText($overlay, [Text.Encoding]::UTF8)
if ($check.Replace($added, '') -cne $text) { throw 'overlay differs from the original by more than the one inserted line' }
'overlay backup: ' + $backup
'inserted after angleVisionTimeoutMs: [' + $indent + 'angleVisionDisableThinking: true]'
Select-String -Path $overlay -Pattern 'angleVision' | ForEach-Object { '{0}: {1}' -f $_.LineNumber, $_.Line }
