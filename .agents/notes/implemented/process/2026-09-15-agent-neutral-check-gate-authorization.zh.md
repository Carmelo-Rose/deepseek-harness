# Agent Note: 跨 Agent 中立的检查门禁授权

Status: implemented

[English](2026-09-15-agent-neutral-check-gate-authorization.md) | 中文

## Problem

`/dsh-check` 曾放在 `.cursor/skills`，解锁 shell 检查与 lefthook 任务的授权脚本曾放在 `.cursor/hooks`。其他已扫描 `.agents/skills` 的 Agent 发现不了该 skill；即便 skill 已迁走，写入检查租约仍依赖 Cursor 的 `beforeSubmitPrompt` 钩子。没有租约时，其他 Agent 执行 `/dsh-check cp` 会让 lefthook 任务以 exit 0 跳过，提交与推送门禁看起来已授权，实际未运行。

## Decision

共享检查门禁逻辑位于 [`.agents/hooks/`](../../../hooks/README.zh.md)。dsh-check skill 要求每次运行都以 `node .agents/hooks/authorize-check.mjs <mode>` 开头，因此工作区租约不依赖某一产品的 prompt 钩子。Cursor 保留 [`.cursor/hooks.json`](../../../../.cursor/hooks.json)；Claude Code 保留 [`.claude/hooks.json`](../../../../.claude/hooks.json)。这些文件只负责注册共享脚本。`.cursor/skills` 与 `.claude/skills` 都符号链接到 `.agents/skills`，与产品 skill 发现根一致。

lefthook 继续调用 `run-checked-git-hook-job.mjs`，仍要求 mode 为 `cp`。shell 拦截在没有非 closure 租约时仍拒绝检查命令。prompt 钩子仍可作为与 skill 授权步骤镜像的便利路径，但不是唯一的租约写入方。

## Alternatives considered

**只把授权留在 Cursor prompt 钩子里。** 不予采纳：其他按同一 skill 执行的 Agent 既解不开 lefthook，也无法获得与 Cursor 对等的 shell 拦截。

**用一份共享 hooks 文件取代各产品注册。** 不予采纳：Cursor 与 Claude Code 的事件名与响应 JSON 不同，只能共享脚本。

**让 lefthook 始终运行其任务。** 不予采纳：分层检查策略有意把慢的 git 钩子工作推迟到显式的 `/dsh-check cp` 租约之后。

## Consequences

任何遵循 dsh-check 的 Agent 都能写入与 Cursor 相同的租约。产品侧钩子接线仍按产品分开；若 Claude Code 只读取本地 `.claude/settings.json`（本仓库已 gitignore），用户仍需把 `.claude/hooks.json` 合并或指向过去，才能启用 prompt/shell 强制；仅 skill 授权步骤就足以解锁 lefthook 的 `cp`。

## Verification

`node .agents/hooks/authorize-check.mjs cp` 会写入可读租约；没有租约时，`run-checked-git-hook-job.mjs` 会跳过并警告。有租约时，包装器运行委托命令。`hook-io.mjs` 下的 Cursor 与 Claude 适配器为各自方言发出对应的 allow/deny JSON。路径更新落在[分层开发检查](2026-08-21-two-speed-development-checks.zh.md)与 dsh-check skill 中。
