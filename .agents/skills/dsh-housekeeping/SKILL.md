---
name: dsh-housekeeping
description: 每周清理 DeepSeek_Harness 的过时分支、worktree、仓库内可再生缓存和 D:\workspace 根目录的散文件。当用户说"清理分支/清理 worktree/大扫除/housekeeping/清残留/释放空间/调整清理规则"时使用。本目录是脚本的版本化备份；定时任务实际读取的是 .claude 下的运行副本。
---

# DSH 仓库定期清理

`scripts/housekeeping.ps1` 按固定规则判断哪些分支、worktree、缓存和散文件可以清，默认只预演，加 `-Apply` 才执行。判断和删除全在脚本里；定时任务和会话只负责运行脚本并转述报告，不临场决定删什么。

## 两份副本

| 位置 | 作用 |
|---|---|
| 本目录（仓库内） | 版本历史和备份。改规则先改这里，走分支 |
| `C:\Users\Administrator.DESKTOP-GRHN4PA\.claude\scheduled-tasks\repo-housekeeping-scripts\` | 定时任务 `repo-housekeeping`（每周日 03:36）实际运行的副本，含 `last-report.md` |

运行副本不放在仓库里，原因是切分支会让脚本跟着变化或消失。改完仓库副本后，把 `scripts/housekeeping.ps1` 和 `scripts/housekeeping.config.json` 复制到运行目录，两边逐字节一致。

## 运行

```powershell
# 预演：只打印会做什么
powershell -NoProfile -ExecutionPolicy Bypass -File .agents\skills\dsh-housekeeping\scripts\housekeeping.ps1

# 执行
powershell -NoProfile -ExecutionPolicy Bypass -File .agents\skills\dsh-housekeeping\scripts\housekeeping.ps1 -Apply
```

退出码 0 正常，1 有个别 `ERROR` 行，2 致命（不是 git 仓库或基准分支不存在）。报告同时写入脚本同目录的 `last-report.md`（`-ReportPath` 可改）。

脚本文件只含 ASCII：Windows PowerShell 5.1 会把无 BOM 的 UTF-8 按 ANSI 读，非 ASCII 字符会被读坏。修改时保持这一点。

## 判定规则

基准一律是 `refs/remotes/origin/main`，开始前先 `git fetch origin --prune`。

**本地分支**（不动 origin 上的远端分支）
- `main`、`master`、当前分支、`sync/upstream-*`、配置 `protectBranches` 里的分支：永不动。
- 已并入基准（是它的祖先，或 `git cherry` 没有 `+` 行，可识别 squash/rebase 合并）：`git branch -D`。
- 有独有提交，且最后提交距今 ≥ `staleBranchDays`（14 天）：先打 `archive/<分支名>-<yyyymmdd>` 标签再删。标签只在本地，`archiveTagKeepDays`（90 天）后清除。找回：`git branch <名> archive/<tag>`。
- 其余只报告。远端分支已消失（`[gone]`）的未合并分支会被点名，通常是 squash 合并后远端删了，需要核对 PR。

**worktree**（不含主 checkout）
- 对应分支符合删除条件，且 `git status` 干净、未 locked、worktree 与其 `.git/worktrees/<id>` 在 `worktreeIdleHours`（24 小时）内无写入，才移除。
- 移除前先摘掉树内所有 junction/symlink（只删链接本身），再 `git worktree remove`（不加 `--force`）。worktree 里常有指向主仓库 `node_modules` 的 junction，递归删除会顺着链接删掉主仓库内容。
- `.claude/worktrees`、`.worktrees` 下未登记的残留目录：无文件则删；无 `.git` 且 ≥ 14 天没动也删；否则只报告。

**仓库内缓存**：`.playwright-mcp`、`dist-exe`、`coverage`、`.artifacts`、`.codex-remote-attachments`、`tmp` 中 ≥ 7 天没改的文件。目录必须被 `.gitignore` 且不含被跟踪文件，否则跳过。目录本身保留。

**`D:\workspace` 根目录**
- `dsh-*.log`、`dsh-sync-*`、`*.patch`、`*.bundle`、`carry-*.txt`、`dsh-carry-*.txt`，≥ 7 天：移入 `_housekeeping-trash\<yyyymmdd>\`，30 天后永久清除，不是直接删。
- 空目录 ≥ 14 天：删除。
- origin 指向本仓库的克隆（如 `dsh-pick-fix`）：干净、无 stash、≥ 14 天没动、各分支补丁已在 origin/main 中，才删除。
- 其余目录（`claude`、`acciowork`、`codex`、`hermes`、`Baoluo_*`、`baoluo-login-*`、`PersonOS` 等）只在报告里列体积、闲置天数和 dirty 数，≥ 60 天没动的加 `<== idle` 标记，永不自动删除。

stash、未被 ignore 的 untracked 目录、origin 上已合并的远端分支也只报告。

## 安全护栏

- 每次删除或移动前断言：解析后的路径严格位于 `workspaceRoot` 内，不等于 `workspaceRoot`，不含 `hyk_sort`，路径上没有 junction/symlink 祖先。
- 不触碰 AILAB 服务机、`:9090`、`D:\hyk_sort`；脚本不发 ssh/scp。
- 不推送，不删远端分支，不改主 checkout 的工作区文件。
- 存在 `.git/index.lock`、有 `git.exe` 或 vitest/tsdown/pnpm install·build 进程在跑、`git fetch origin` 失败时，整体跳过删除，只出预演报告。
- 判断闲置时间的 git 调用都带 `--no-optional-locks`：普通 `git status` 会刷新 `.git/index` 的时间戳，让 worktree 看起来刚被使用过。
- PowerShell 函数名不能叫 `Git`，会和 `git.exe` 同名并递归调用自己，脚本里叫 `Invoke-Git`。

## 调整规则

阈值、保护分支、缓存目录、散文件模式都在 `scripts/housekeeping.config.json`，不要为了多删一点去改脚本逻辑。分支合并进 main 后，把它从 `protectBranches` 里去掉。

改动脚本后，用临时仓库验证再复制到运行目录：造一个带 junction 的 worktree、脏 worktree、squash 合并分支、过期未合并分支，先预演，再 `-Apply`，确认 junction 指向的目录完好、脏 worktree 保留、`archive/*` 标签能找回分支。
