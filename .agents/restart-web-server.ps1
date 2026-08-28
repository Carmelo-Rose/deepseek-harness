$ErrorActionPreference = 'Stop'

# Ark angle vision (optional): set on this Windows user or system before starting the web process.
#   ARK_API_KEY=<your Ark API key>
#   PRODUCT_ANGLE_VISION_MODEL=doubao-seed-2.0-lite   # optional override
#   PRODUCT_ANGLE_VISION_ENABLED=false                  # optional opt-out

$repo = 'D:\hyk_sort\apps\deepseek-harness'
$stdout = Join-Path $repo '._web_lan_restart.log'
$stderr = Join-Path $repo '._web_lan_restart.error.log'
Remove-Item -LiteralPath $stdout, $stderr -Force -ErrorAction SilentlyContinue

$process = Start-Process -FilePath 'C:\Program Files\nodejs\node.exe' `
  -WorkingDirectory $repo `
  -ArgumentList '--import tsx apps/cli/src/bin.ts web --patch examples/web-cordis/product-pipeline.cordis.yml --no-open --trusted-host 192.168.1.198' `
  -RedirectStandardOutput $stdout `
  -RedirectStandardError $stderr `
  -PassThru
Start-Sleep -Seconds 5
$process.Refresh()
if ($process.HasExited) {
  $errors = if (Test-Path -LiteralPath $stderr) { Get-Content -Raw -LiteralPath $stderr } else { '(no stderr output)' }
  throw "The web process exited with code $($process.ExitCode): $errors"
}
Write-Output "Started web server process $($process.Id)."
