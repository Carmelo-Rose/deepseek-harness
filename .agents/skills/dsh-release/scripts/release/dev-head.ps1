# dev-head.ps1 - READ ONLY: where dsh-dev is now, relative to the commit of an installed candidate.
# usage: dev-head.ps1 -Installed <commit of the installed candidate>
param([Parameter(Mandatory = $true)][string]$Installed)
$dev = 'D:\hyk_sort\apps\dsh-dev'
'branch: ' + (git -C $dev rev-parse --abbrev-ref HEAD)
'HEAD:   ' + (git -C $dev log -1 --format='%h %ci %an %s')
"--- commits after $Installed ---"
git -C $dev log --oneline "$Installed..HEAD"
'--- uncommitted ---'
git -C $dev status --short | Select-Object -First 30
