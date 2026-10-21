<#
  housekeeping.ps1 - weekly cleanup of stale branches / worktrees / caches / litter.

  Default is DRY-RUN (only prints what it would do). Pass -Apply to act.
  Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI.

  Rules live in housekeeping.config.json (same folder). See SKILL.md for the contract.
#>
[CmdletBinding()]
param(
    [switch]$Apply,
    [string]$ConfigPath = '',
    [string]$ReportPath = ''
)

$HereDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $ConfigPath) { $ConfigPath = Join-Path $HereDir 'housekeeping.config.json' }
if (-not $ReportPath) { $ReportPath = Join-Path $HereDir 'last-report.md' }

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$cfg = [IO.File]::ReadAllText($ConfigPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
$Repo = [IO.Path]::GetFullPath($cfg.repoPath).TrimEnd('\')
$WsRoot = [IO.Path]::GetFullPath($cfg.workspaceRoot).TrimEnd('\')
$Base = $cfg.baseRef
$Now = Get-Date
$Mode = if ($Apply) { 'APPLY' } else { 'DRY-RUN' }

$script:Lines = New-Object System.Collections.Generic.List[string]
$script:GitExit = 0
$Stat = @{ Branches = 0; Archived = 0; Worktrees = 0; Orphans = 0; Cache = [long]0; Litter = 0; Clones = 0; Freed = [long]0; Errors = 0; Tags = 0; Trash = 0 }

function Say([string]$s = '') { $script:Lines.Add($s) | Out-Null }
function Fmt([long]$b) {
    if ($b -ge 1GB) { return ('{0:N2} GB' -f ($b / 1GB)) }
    if ($b -ge 1MB) { return ('{0:N0} MB' -f ($b / 1MB)) }
    return ('{0:N0} KB' -f ($b / 1KB))
}
function Norm([string]$p) { return [IO.Path]::GetFullPath($p).TrimEnd('\') }
function SameLowerPath([string]$a, [string]$b) { return ((Norm $a) -ieq (Norm $b)) }
function AgeDays($d) { return [math]::Max(0, [math]::Floor(($Now - $d).TotalDays)) }

# git wrapper: returns stdout lines (nothing when empty); exit code in $script:GitExit
function Invoke-Git([string]$Dir, [string[]]$GitArgs) {
    # --no-optional-locks: plain `git status` refreshes .git/index, which would fake "recent activity".
    $out = & git --no-optional-locks -C $Dir -c core.quotepath=false @GitArgs 2>$null
    $script:GitExit = $LASTEXITCODE
    foreach ($o in $out) { $o }
}

# Every destructive op calls this first: path must be strictly inside the workspace root and
# no ancestor between the root and the path may be a junction/symlink.
function Assert-InScope([string]$Path) {
    $full = Norm $Path
    if ($full -ieq $WsRoot -or -not $full.StartsWith($WsRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "out of scope: $full"
    }
    if ($full -match '(?i)hyk_sort') { throw "refusing hyk_sort path: $full" }
    $p = Split-Path $full -Parent
    while ($p.Length -gt $WsRoot.Length) {
        if (Test-Path -LiteralPath $p) {
            if ([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) { throw "ancestor is a reparse point: $p" }
        }
        $p = Split-Path $p -Parent
    }
}

# Walks a tree WITHOUT descending into junctions/symlinks (PowerShell 5.1 Get-ChildItem would).
function Walk-Tree([string]$Root, [int]$MaxSeconds = 0) {
    $res = [pscustomobject]@{
        Files   = New-Object System.Collections.Generic.List[object]
        Dirs    = New-Object System.Collections.Generic.List[string]
        Links   = New-Object System.Collections.Generic.List[string]
        Bytes   = [long]0
        Partial = $false
    }
    if (-not (Test-Path -LiteralPath $Root)) { return $res }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $stack = New-Object System.Collections.Generic.Stack[string]
    $stack.Push($Root)
    while ($stack.Count -gt 0) {
        if ($MaxSeconds -gt 0 -and $clock.Elapsed.TotalSeconds -gt $MaxSeconds) { $res.Partial = $true; break }
        $d = $stack.Pop()
        $di = New-Object IO.DirectoryInfo $d
        $subs = @()
        try { $subs = $di.GetDirectories() } catch { }
        foreach ($s in $subs) {
            if ($s.Attributes -band [IO.FileAttributes]::ReparsePoint) { $res.Links.Add($s.FullName) | Out-Null }
            else { $res.Dirs.Add($s.FullName) | Out-Null; $stack.Push($s.FullName) }
        }
        $fs = @()
        try { $fs = $di.GetFiles() } catch { }
        foreach ($f in $fs) { $res.Files.Add($f) | Out-Null; $res.Bytes += $f.Length }
    }
    return $res
}

# Delete a directory tree. Junctions/symlinks inside are unlinked first (non-recursive), so a link
# pointing at the main node_modules can never be followed.
function Remove-TreeSafe([string]$Path) {
    Assert-InScope $Path
    if (-not (Test-Path -LiteralPath $Path)) { return }
    if ([IO.File]::GetAttributes($Path) -band [IO.FileAttributes]::ReparsePoint) {
        [IO.Directory]::Delete($Path)
        return
    }
    $tree = Walk-Tree $Path
    foreach ($l in $tree.Links) { Assert-InScope $l; [IO.Directory]::Delete($l) }
    & cmd.exe /d /c rmdir /s /q "$Path" 2>$null | Out-Null
    if (Test-Path -LiteralPath $Path) { throw "could not fully remove: $Path" }
}

function Unlink-Junctions([string]$Path) {
    $tree = Walk-Tree $Path
    foreach ($l in $tree.Links) { Assert-InScope $l; [IO.Directory]::Delete($l) }
    return $tree
}

function Safe-Run([string]$What, [scriptblock]$Block) {
    try { & $Block } catch { $Stat.Errors++; Say ("    ERROR ($What): " + $_.Exception.Message) }
}

# ---------------------------------------------------------------- preflight
Say "# Housekeeping report ($Mode) - $($Now.ToString('yyyy-MM-dd HH:mm'))"
Say ''
$CanApply = [bool]$Apply
$skipWhy = @()
if (-not (Test-Path -LiteralPath (Join-Path $Repo '.git'))) { Say "FATAL: $Repo is not a git repository"; $script:Lines | ForEach-Object { $_ }; exit 2 }
if (Test-Path -LiteralPath (Join-Path $Repo '.git\index.lock')) { $skipWhy += '.git/index.lock exists' }
try {
    $procs = Get-CimInstance Win32_Process -Filter "Name='git.exe' OR Name='node.exe'" -ErrorAction Stop
    foreach ($p in $procs) {
        if ($p.Name -eq 'git.exe') { $skipWhy += "git.exe running (pid $($p.ProcessId))" }
        elseif ($p.CommandLine -match '(?i)vitest|tsdown|pnpm(\.cjs)?"?\s+(install|add|build|run)') { $skipWhy += "build/test process running (pid $($p.ProcessId))" }
    }
} catch { }
if ($skipWhy.Count -gt 0) {
    Say ('NOTE: apply is SKIPPED this run (dry-run output only): ' + ($skipWhy -join '; '))
    Say ''
    $CanApply = $false
}

Invoke-Git $Repo @('fetch', 'origin', '--prune', '--quiet') | Out-Null
if ($script:GitExit -ne 0) {
    Say 'WARN: git fetch origin failed; base ref may be stale, apply is skipped.'
    $CanApply = $false
}
Invoke-Git $Repo @('rev-parse', '--verify', '--quiet', $Base) | Out-Null
if ($script:GitExit -ne 0) { Say "FATAL: base ref $Base not found"; $script:Lines | ForEach-Object { $_ }; exit 2 }

# ---------------------------------------------------------------- worktrees + branches
Say '## A/B. Branches and worktrees'
$wts = New-Object System.Collections.Generic.List[hashtable]
$cur = $null
foreach ($l in (Invoke-Git $Repo @('worktree', 'list', '--porcelain'))) {
    if ($l -like 'worktree *') {
        if ($cur) { $wts.Add($cur) | Out-Null }
        $cur = @{ Path = (Norm $l.Substring(9)); Head = ''; Branch = ''; Locked = $false; Prunable = $false }
    }
    elseif ($cur -and $l -like 'HEAD *') { $cur.Head = $l.Substring(5) }
    elseif ($cur -and $l -like 'branch *') { $cur.Branch = ($l.Substring(7) -replace '^refs/heads/', '') }
    elseif ($cur -and $l -like 'locked*') { $cur.Locked = $true }
    elseif ($cur -and $l -like 'prunable*') { $cur.Prunable = $true }
}
if ($cur) { $wts.Add($cur) | Out-Null }
$mainWt = $wts[0]
$mainBranch = $mainWt.Branch

function Test-Protected([string]$name) {
    if ($name -eq $mainBranch) { return $true }
    foreach ($p in $cfg.protectBranches) { if ($name -like $p) { return $true } }
    foreach ($p in $cfg.protectPrefixes) { if ($name.StartsWith($p)) { return $true } }
    return $false
}

function Get-Merge([string]$sha) {
    Invoke-Git $Repo @('merge-base', '--is-ancestor', $sha, $Base) | Out-Null
    if ($script:GitExit -eq 0) { return @{ Merged = $true; Unique = 0; How = 'ancestor of main' } }
    $ch = @(Invoke-Git $Repo @('cherry', $Base, $sha))
    $u = @($ch | Where-Object { $_ -like '+*' }).Count
    if ($u -eq 0) { return @{ Merged = $true; Unique = 0; How = 'patch-equivalent in main (squash/rebase)' } }
    return @{ Merged = $false; Unique = $u; How = 'not merged' }
}

function Get-WtState($w) {
    $r = @{ Removable = $false; Reason = ''; Bytes = [long]0 }
    if ($w.Locked) { $r.Reason = 'locked'; return $r }
    if (-not (Test-Path -LiteralPath $w.Path)) { $r.Reason = 'directory missing (git worktree prune handles it)'; return $r }
    $st = @(Invoke-Git $w.Path @('status', '--porcelain'))
    if ($script:GitExit -ne 0) { $r.Reason = 'git status failed'; return $r }
    if ($st.Count -gt 0) { $r.Reason = "dirty ($($st.Count) changes)"; return $r }
    $gd = (Invoke-Git $w.Path @('rev-parse', '--git-dir') | Select-Object -First 1)
    if (-not [IO.Path]::IsPathRooted($gd)) { $gd = Join-Path $w.Path $gd }
    $latest = (Get-Item -LiteralPath $w.Path -Force).LastWriteTime
    foreach ($n in 'index', 'HEAD', 'logs\HEAD') {
        $f = Join-Path $gd $n
        if (Test-Path -LiteralPath $f) { $t = (Get-Item -LiteralPath $f -Force).LastWriteTime; if ($t -gt $latest) { $latest = $t } }
    }
    $idleH = [math]::Max(0, ($Now - $latest).TotalHours)
    if ($idleH -lt $cfg.worktreeIdleHours) { $r.Reason = ('active {0:N0}h ago' -f $idleH); return $r }
    $r.Removable = $true
    return $r
}

$wtByBranch = @{}
for ($i = 1; $i -lt $wts.Count; $i++) { if ($wts[$i].Branch) { $wtByBranch[$wts[$i].Branch] = $wts[$i] } }
$removedWt = @{}

function Remove-Worktree($w, $state) {
    if (-not $CanApply) { return $true }
    $ok = $true
    Safe-Run "remove worktree $($w.Path)" {
        Assert-InScope $w.Path
        Unlink-Junctions $w.Path | Out-Null
        Invoke-Git $Repo @('worktree', 'remove', $w.Path) | Out-Null
        if ($script:GitExit -ne 0) { throw 'git worktree remove refused (not forced)' }
    }
    if (Test-Path -LiteralPath $w.Path) { $ok = $false }
    return $ok
}

$refs = @(Invoke-Git $Repo @('for-each-ref', '--format=%(refname)|%(objectname)|%(committerdate:unix)|%(upstream:track)', 'refs/heads'))
$keepNotes = New-Object System.Collections.Generic.List[string]
$dateTag = $Now.ToString('yyyyMMdd')
foreach ($ref in $refs) {
    $parts = $ref.Split('|', 4)
    $name = $parts[0] -replace '^refs/heads/', ''
    $sha = $parts[1]
    $when = [DateTimeOffset]::FromUnixTimeSeconds([long]$parts[2]).LocalDateTime
    $track = $parts[3]
    $age = AgeDays $when
    if (Test-Protected $name) { $keepNotes.Add("  keep  $name (protected)") | Out-Null; continue }

    $m = Get-Merge $sha
    $action = $null
    if ($m.Merged) { $action = 'delete-merged' }
    elseif ($age -ge $cfg.staleBranchDays) { $action = 'archive-delete' }
    else {
        $note = "  keep  $name (unmerged: $($m.Unique) unique commit(s), last commit ${age}d ago"
        if ($track -like '*gone*') { $note += ', remote branch is GONE - likely squash-merged, check PR' }
        $keepNotes.Add($note + ')') | Out-Null
        continue
    }

    $w = $null
    if ($wtByBranch.ContainsKey($name)) {
        $w = $wtByBranch[$name]
        $ws = Get-WtState $w
        if (-not $ws.Removable) { $keepNotes.Add("  keep  $name ($($m.How); its worktree $($w.Path) not removable: $($ws.Reason))") | Out-Null; continue }
        $tree = Walk-Tree $w.Path
        $label = "REMOVE-WORKTREE $($w.Path) ($(Fmt $tree.Bytes), $($tree.Links.Count) junction(s) unlinked first)"
        Say "  $label"
        if (Remove-Worktree $w $ws) { $removedWt[$w.Path.ToLower()] = $true; $Stat.Worktrees++; $Stat.Freed += $tree.Bytes }
        else { $keepNotes.Add("  keep  $name (worktree removal failed)") | Out-Null; continue }
    }

    if ($action -eq 'delete-merged') {
        Say "  DELETE-BRANCH   $name  [$($m.How); last commit ${age}d ago]"
        if ($CanApply) {
            Invoke-Git $Repo @('branch', '-D', $name) | Out-Null
            if ($script:GitExit -ne 0) { $Stat.Errors++; Say '    ERROR: git branch -D failed' } else { $Stat.Branches++ }
        } else { $Stat.Branches++ }
    }
    else {
        $tag = "archive/$name-$dateTag"
        $n = 2
        while ((Invoke-Git $Repo @('tag', '-l', $tag)) -and $n -lt 20) { $tag = "archive/$name-$dateTag-$n"; $n++ }
        Say "  ARCHIVE+DELETE  $name -> tag $tag  [$($m.Unique) unique commit(s), last commit ${age}d ago]"
        if ($CanApply) {
            Invoke-Git $Repo @('tag', $tag, $sha) | Out-Null
            if ($script:GitExit -ne 0) { $Stat.Errors++; Say '    ERROR: tagging failed, branch kept' }
            else {
                Invoke-Git $Repo @('branch', '-D', $name) | Out-Null
                if ($script:GitExit -ne 0) { $Stat.Errors++; Say '    ERROR: git branch -D failed (tag kept)' } else { $Stat.Branches++; $Stat.Archived++ }
            }
        } else { $Stat.Branches++; $Stat.Archived++ }
    }
}

# detached / branchless extra worktrees
for ($i = 1; $i -lt $wts.Count; $i++) {
    $w = $wts[$i]
    if ($w.Branch -or $removedWt.ContainsKey($w.Path.ToLower()) -or $w.Prunable) { continue }
    $m = Get-Merge $w.Head
    $ws = Get-WtState $w
    if ($m.Merged -and $ws.Removable) {
        $tree = Walk-Tree $w.Path
        Say "  REMOVE-WORKTREE $($w.Path) (detached, $($m.How); $(Fmt $tree.Bytes))"
        if (Remove-Worktree $w $ws) { $removedWt[$w.Path.ToLower()] = $true; $Stat.Worktrees++; $Stat.Freed += $tree.Bytes }
    } else {
        $why = if (-not $m.Merged) { "detached HEAD has $($m.Unique) unique commit(s)" } else { $ws.Reason }
        $keepNotes.Add("  keep  worktree $($w.Path) ($why)") | Out-Null
    }
}
foreach ($k in $keepNotes) { Say $k }

# unregistered leftover dirs under the repo's worktree folders
$registered = @{}
foreach ($w in $wts) { $registered[(Norm $w.Path).ToLower()] = $true }
foreach ($rel in $cfg.repoWorktreeDirs) {
    $dir = Join-Path $Repo $rel
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    foreach ($d in (Get-ChildItem -LiteralPath $dir -Directory -Force)) {
        $key = (Norm $d.FullName).ToLower()
        if ($registered.ContainsKey($key) -or $removedWt.ContainsKey($key)) { continue }
        $tree = Walk-Tree $d.FullName
        if ($tree.Files.Count -eq 0 -and $tree.Links.Count -eq 0) {
            Say "  REMOVE-ORPHAN-DIR $($d.FullName) (unregistered, contains no files)"
            if ($CanApply) { Safe-Run "orphan $($d.FullName)" { Remove-TreeSafe $d.FullName; $Stat.Orphans++ } } else { $Stat.Orphans++ }
        } else {
            $newest = $d.LastWriteTime
            foreach ($f in $tree.Files) { if ($f.LastWriteTime -gt $newest) { $newest = $f.LastWriteTime } }
            $hasDotGit = Test-Path -LiteralPath (Join-Path $d.FullName '.git')
            $idle = AgeDays $newest
            if (-not $hasDotGit -and $idle -ge $cfg.cloneMaxAgeDays -and $tree.Links.Count -eq 0) {
                Say "  REMOVE-ORPHAN-DIR $($d.FullName) (unregistered leftover, no .git, $($tree.Files.Count) file(s), ${idle}d idle, $(Fmt $tree.Bytes))"
                if ($CanApply) { Safe-Run "orphan $($d.FullName)" { Remove-TreeSafe $d.FullName; $Stat.Orphans++ } } else { $Stat.Orphans++ }
            } else {
                Say "  keep  $($d.FullName) (unregistered, $($tree.Files.Count) file(s), ${idle}d idle, .git=$hasDotGit - look manually)"
            }
        }
    }
}

if ($CanApply) {
    Invoke-Git $Repo @('worktree', 'prune') | Out-Null
}

# archive tags older than N days
foreach ($t in (Invoke-Git $Repo @('tag', '-l', 'archive/*'))) {
    if ($t -match '-(\d{8})(-\d+)?$') {
        $td = [datetime]::ParseExact($Matches[1], 'yyyyMMdd', $null)
        if ((AgeDays $td) -ge $cfg.archiveTagKeepDays) {
            Say "  PURGE-ARCHIVE-TAG $t (older than $($cfg.archiveTagKeepDays)d)"
            if ($CanApply) { Invoke-Git $Repo @('tag', '-d', $t) | Out-Null }
            $Stat.Tags++
        }
    }
}
Say ''

# ---------------------------------------------------------------- caches inside the repo
Say "## C. Regenerable caches inside the repo (files older than $($cfg.cacheMaxAgeDays) days)"
$cutoff = $Now.AddDays(-[double]$cfg.cacheMaxAgeDays)
foreach ($rel in $cfg.cacheDirs) {
    $dir = Join-Path $Repo $rel
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    Invoke-Git $Repo @('check-ignore', '-q', $rel) | Out-Null
    if ($script:GitExit -ne 0) { Say "  skip  $rel (not gitignored - refusing to touch)"; continue }
    $tracked = @(Invoke-Git $Repo @('ls-files', '--', $rel))
    if ($tracked.Count -gt 0) { Say "  skip  $rel (contains tracked files)"; continue }
    $tree = Walk-Tree $dir
    $old = @($tree.Files | Where-Object { $_.LastWriteTime -lt $cutoff })
    $oldBytes = [long]0
    foreach ($f in $old) { $oldBytes += $f.Length }
    Say ("  {0,-28} total {1,10}  stale {2,10} in {3} file(s)" -f $rel, (Fmt $tree.Bytes), (Fmt $oldBytes), $old.Count)
    if ($old.Count -eq 0) { continue }
    $Stat.Cache += $oldBytes
    $Stat.Freed += $oldBytes
    if ($CanApply) {
        foreach ($f in $old) {
            Safe-Run "delete $($f.FullName)" {
                Assert-InScope $f.FullName
                if ($f.IsReadOnly) { $f.IsReadOnly = $false }
                [IO.File]::Delete($f.FullName)
            }
        }
        foreach ($d in ($tree.Dirs | Sort-Object Length -Descending)) {
            Safe-Run "rmdir $d" {
                if (([IO.Directory]::GetFileSystemEntries($d)).Count -eq 0) { Assert-InScope $d; [IO.Directory]::Delete($d) }
            }
        }
    }
}
Say ''

# ---------------------------------------------------------------- workspace root
Say "## D. $WsRoot"
$trashRoot = Join-Path $WsRoot $cfg.trashDirName
$skipSet = @{}
foreach ($s in $cfg.skipDirs) { $skipSet[$s.ToLower()] = $true }
$litterCut = $Now.AddDays(-[double]$cfg.litterMaxAgeDays)
$batch = Join-Path $trashRoot $dateTag
$litterYoung = 0
foreach ($f in (Get-ChildItem -LiteralPath $WsRoot -File -Force)) {
    $hit = $false
    foreach ($pat in $cfg.litterPatterns) { if ($f.Name -like $pat) { $hit = $true; break } }
    if (-not $hit) { continue }
    if ($f.LastWriteTime -ge $litterCut) { $litterYoung++; continue }
    Say "  QUARANTINE  $($f.Name) ($(Fmt $f.Length), $(AgeDays $f.LastWriteTime)d old) -> $($cfg.trashDirName)\$dateTag"
    $Stat.Litter++
    if ($CanApply) {
        Safe-Run "quarantine $($f.Name)" {
            Assert-InScope $f.FullName
            if (-not (Test-Path -LiteralPath $batch)) { New-Item -ItemType Directory -Path $batch -Force | Out-Null }
            $dest = Join-Path $batch $f.Name
            $k = 2
            while (Test-Path -LiteralPath $dest) { $dest = Join-Path $batch ("{0}.{1}" -f $f.Name, $k); $k++ }
            Move-Item -LiteralPath $f.FullName -Destination $dest
        }
    }
}
if ($litterYoung -gt 0) { Say "  keep  $litterYoung litter-pattern file(s) younger than $($cfg.litterMaxAgeDays)d (will be picked up by a later run)" }
# purge old trash batches
if (Test-Path -LiteralPath $trashRoot) {
    foreach ($b in (Get-ChildItem -LiteralPath $trashRoot -Directory -Force)) {
        if ($b.Name -match '^\d{8}$') {
            $bd = [datetime]::ParseExact($b.Name, 'yyyyMMdd', $null)
            if ((AgeDays $bd) -ge $cfg.trashKeepDays) {
                Say "  PURGE-TRASH $($b.Name) (older than $($cfg.trashKeepDays)d)"
                $Stat.Trash++
                if ($CanApply) { Safe-Run "purge trash $($b.Name)" { Remove-TreeSafe $b.FullName } }
            }
        }
    }
}

# top-level dirs: empty ones, DSH clones, everything else report-only
$sw = [Diagnostics.Stopwatch]::StartNew()
$repoLeaf = Split-Path $Repo -Leaf
$report = New-Object System.Collections.Generic.List[string]
foreach ($d in (Get-ChildItem -LiteralPath $WsRoot -Directory -Force)) {
    if ($d.Name -ieq $repoLeaf -or $skipSet.ContainsKey($d.Name.ToLower())) { continue }
    $isLink = [bool]($d.Attributes -band [IO.FileAttributes]::ReparsePoint)
    if ($isLink) { $report.Add("  {0,-28} reparse point - ignored" -f $d.Name) | Out-Null; continue }
    $gitPath = Join-Path $d.FullName '.git'
    $hasGit = Test-Path -LiteralPath $gitPath
    $gitIsDir = $hasGit -and ((Get-Item -LiteralPath $gitPath -Force).PSIsContainer)

    # empty dir
    $idleDays = AgeDays $d.LastWriteTime
    $tree = $null
    $left = [int]($cfg.sizeBudgetSeconds - $sw.Elapsed.TotalSeconds)
    if ($left -gt 0) { $tree = Walk-Tree $d.FullName ([math]::Min(40, $left)) }
    if ($tree -and -not $tree.Partial -and $tree.Files.Count -eq 0 -and $tree.Links.Count -eq 0 -and $idleDays -ge $cfg.emptyDirMaxAgeDays) {
        Say "  REMOVE-EMPTY-DIR  $($d.Name) (no files, ${idleDays}d old)"
        $Stat.Orphans++
        if ($CanApply) { Safe-Run "rmdir $($d.Name)" { Remove-TreeSafe $d.FullName } }
        continue
    }

    # DSH clone
    if ($gitIsDir) {
        $url = (Invoke-Git $d.FullName @('config', '--get', 'remote.origin.url') | Select-Object -First 1)
        $isClone = $false
        if ($url) { try { $isClone = SameLowerPath ($url -replace '/', '\') $Repo } catch { } }
        if ($isClone) {
            $why = $null
            $st = @(Invoke-Git $d.FullName @('status', '--porcelain'))
            $stash = @(Invoke-Git $d.FullName @('stash', 'list'))
            if ($st.Count -gt 0) { $why = "dirty ($($st.Count) changes)" }
            elseif ($stash.Count -gt 0) { $why = 'has stash entries' }
            else {
                $latest = $d.LastWriteTime
                foreach ($n in 'index', 'HEAD') { $f = Join-Path $gitPath $n; if (Test-Path -LiteralPath $f) { $t = (Get-Item -LiteralPath $f -Force).LastWriteTime; if ($t -gt $latest) { $latest = $t } } }
                $idle = AgeDays $latest
                if ($idle -lt $cfg.cloneMaxAgeDays) { $why = "only ${idle}d idle (needs $($cfg.cloneMaxAgeDays)d)" }
                else {
                    Invoke-Git $d.FullName @('fetch', 'origin', '--quiet') | Out-Null
                    $unique = 0
                    foreach ($r in (Invoke-Git $d.FullName @('for-each-ref', '--format=%(refname)', 'refs/heads'))) {
                        $ch = @(Invoke-Git $d.FullName @('cherry', 'refs/remotes/origin/main', $r))
                        $unique += @($ch | Where-Object { $_ -like '+*' }).Count
                    }
                    if ($unique -gt 0) { $why = "$unique commit(s) not in the main repo's main" }
                }
            }
            if (-not $why) {
                Say "  REMOVE-CLONE  $($d.Name) (clean, fully contained in main repo, $(Fmt $tree.Bytes))"
                $Stat.Clones++; $Stat.Freed += $tree.Bytes
                if ($CanApply) { Safe-Run "remove clone $($d.Name)" { Remove-TreeSafe $d.FullName } }
                continue
            }
            $report.Add(("  {0,-28} DSH clone kept: {1}" -f $d.Name, $why)) | Out-Null
            continue
        }
    }

    # report-only
    $kind = if (-not $hasGit) { 'plain' } elseif ($gitIsDir) { 'git repo' } else { 'git worktree' }
    $newest = $d.LastWriteTime
    if ($hasGit) { foreach ($n in 'index') { $f = Join-Path $gitPath $n; if ((Test-Path -LiteralPath $f -PathType Leaf)) { $t = (Get-Item -LiteralPath $f -Force).LastWriteTime; if ($t -gt $newest) { $newest = $t } } } }
    $sizeTxt = if (-not $tree) { 'n/a' } elseif ($tree.Partial) { '>= ' + (Fmt $tree.Bytes) } else { Fmt $tree.Bytes }
    $dirty = ''
    if ($hasGit -and $sw.Elapsed.TotalSeconds -lt ($cfg.sizeBudgetSeconds + 60)) { $dirty = ', dirty=' + @(Invoke-Git $d.FullName @('status', '--porcelain')).Count }
    $idle = AgeDays $newest
    $flag = if ($idle -ge $cfg.reportIdleDays) { '  <== idle >= ' + $cfg.reportIdleDays + 'd' } else { '' }
    $report.Add(("  {0,-28} {1,-11} {2,12}  idle {3,3}d{4}{5}" -f $d.Name, $kind, $sizeTxt, $idle, $dirty, $flag)) | Out-Null
}
Say ''
Say '## E. Report-only (never auto-deleted)'
Say '  Workspace folders:'
foreach ($r in $report) { Say $r }

Say '  Stashes in main repo:'
$stashes = @(Invoke-Git $Repo @('stash', 'list'))
if ($stashes.Count -eq 0) { Say '    (none)' } else { foreach ($s in $stashes) { Say "    $s" } }

Say '  Untracked, non-ignored folders in main repo:'
$unt = @(Invoke-Git $Repo @('ls-files', '--others', '--exclude-standard', '--directory'))
if ($unt.Count -eq 0) { Say '    (none)' } else { foreach ($u in ($unt | Select-Object -First 20)) { Say "    $u" } }

Say '  Remote branches on origin already merged into main (delete by hand if unwanted):'
$rm = @(Invoke-Git $Repo @('branch', '-r', '--merged', $Base) | Where-Object { $_ -notmatch 'HEAD|origin/main$|origin/master$|upstream/' })
if ($rm.Count -eq 0) { Say '    (none)' } else { foreach ($r in $rm) { Say "    $($r.Trim())" } }
Say ''

# ---------------------------------------------------------------- summary
$verb = if ($CanApply) { 'did' } else { 'would do' }
$head = New-Object System.Collections.Generic.List[string]
$head.Add("# Housekeeping report ($Mode$(if ($Apply -and -not $CanApply) { ', apply skipped' })) - $($Now.ToString('yyyy-MM-dd HH:mm'))") | Out-Null
$head.Add('') | Out-Null
$head.Add("SUMMARY ($verb): branches deleted $($Stat.Branches) (archived first: $($Stat.Archived)), worktrees removed $($Stat.Worktrees), orphan/empty dirs $($Stat.Orphans), clones removed $($Stat.Clones), litter files quarantined $($Stat.Litter), old trash batches purged $($Stat.Trash), archive tags purged $($Stat.Tags), cache cleared $(Fmt $Stat.Cache), total freed ~$(Fmt $Stat.Freed), errors $($Stat.Errors)") | Out-Null
$head.Add('') | Out-Null
$final = New-Object System.Collections.Generic.List[string]
$final.AddRange($head)
for ($i = 2; $i -lt $script:Lines.Count; $i++) { $final.Add($script:Lines[$i]) | Out-Null }

$text = ($final -join "`r`n")
try { [IO.File]::WriteAllText($ReportPath, $text, (New-Object Text.UTF8Encoding($false))) } catch { }
$final | ForEach-Object { $_ }
if ($Stat.Errors -gt 0) { exit 1 }
exit 0
