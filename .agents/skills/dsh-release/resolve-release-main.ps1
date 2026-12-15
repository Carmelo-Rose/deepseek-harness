# Run on the release workstation. Never switch branches or update the working tree.
[CmdletBinding()]
param(
  [ValidateSet('Plan', 'Build', 'Cutover')][string]$Phase = 'Plan',
  [string]$DshRepo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path,
  [string]$BcRepo = 'D:\workspace\baoluo-console',
  [string]$DshMain,
  [string]$BcMain,
  [string]$Candidate
)
$ErrorActionPreference = 'Stop'

function Get-ReleaseMain([string]$Repo, [string]$Project) {
  $url = git -C $Repo remote get-url origin
  if ($LASTEXITCODE -ne 0 -or $url -notmatch ('^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)Carmelo-Rose/' + [regex]::Escape($Project) + '(\.git)?/?$')) {
    throw "Unexpected origin for $Project"
  }
  git -C $Repo fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
  if ($LASTEXITCODE -ne 0) { throw "Cannot refresh $Project main" }
  $sha = git -C $Repo rev-parse --verify 'refs/remotes/origin/main^{commit}'
  if ($LASTEXITCODE -ne 0 -or $sha -notmatch '^[0-9a-f]{40}$') { throw "Cannot resolve $Project main" }
  $remote = git -C $Repo ls-remote --exit-code origin refs/heads/main
  if ($LASTEXITCODE -ne 0 -or $remote -ne "$sha`trefs/heads/main") {
    throw "Cannot confirm $Project main at $sha. Refresh the plan."
  }
  return $sha
}

if ($Phase -ne 'Plan' -and ($DshMain -notmatch '^[0-9a-f]{40}$' -or $BcMain -notmatch '^[0-9a-f]{40}$' -or $Candidate -notmatch '^[0-9a-f]{40}$')) {
  throw 'Build and Cutover require full DshMain, BcMain and Candidate commit IDs.'
}
$dsh = Get-ReleaseMain $DshRepo 'deepseek-harness'
$bc = Get-ReleaseMain $BcRepo 'baoluo-console'
"Phase=$Phase UTC=$([DateTime]::UtcNow.ToString('o')) DshMain=$dsh BcMain=$bc"
if ($Phase -eq 'Plan') { return }
git -C $DshRepo merge-base --is-ancestor $DshMain $Candidate
if ($LASTEXITCODE -ne 0) { throw 'Candidate does not contain the approved DSH main.' }
if ($dsh -ne $DshMain -or $bc -ne $BcMain) {
  throw 'Remote main moved. Review the delta before continuing. Do not silently replace the candidate.'
}
"Candidate=$Candidate"
