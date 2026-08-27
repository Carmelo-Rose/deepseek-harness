$root = 'D:\.pnpm-store\v11\projects\4736ba625bdc8fce52a7331c478ab629'
$stdout = "$root\._web_lan.stdout.log"
$stderr = "$root\._web_lan.stderr.log"
Remove-Item $stdout, $stderr -Force -ErrorAction SilentlyContinue
$process = Start-Process -FilePath 'C:\Program Files\nodejs\node.exe' -ArgumentList @(
  '--import',
  'tsx/esm',
  'apps/cli/src/bin.ts',
  'web',
  '--patch',
  'examples/web-cordis/product-pipeline.cordis.yml',
  '--no-open',
  '--trusted-host',
  '192.168.1.198'
) -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
Start-Sleep -Seconds 4
$process.Refresh()
$process | Select-Object Id, ProcessName, HasExited, ExitCode
