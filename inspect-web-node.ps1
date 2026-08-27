Get-CimInstance Win32_Process |
  Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*apps/cli/src/bin.ts*' } |
  Select-Object ProcessId, ParentProcessId, CommandLine
