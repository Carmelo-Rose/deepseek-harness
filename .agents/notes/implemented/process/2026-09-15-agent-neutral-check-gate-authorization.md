# Agent Note: Agent-neutral check-gate authorization

Status: implemented

English | [中文](2026-09-15-agent-neutral-check-gate-authorization.zh.md)

## Problem

`/dsh-check` lived under `.cursor/skills`, and the authorization scripts that unlock shell checks and lefthook jobs lived under `.cursor/hooks`. Other agents that already scan `.agents/skills` could not discover the skill, and even after the skill moved, writing the check lease still depended on Cursor's `beforeSubmitPrompt` hook. Without that lease, `/dsh-check cp` from another agent skipped lefthook jobs while exiting 0, so commit and push gates looked authorized but did not run.

## Decision

Shared check-gate logic lives under [`.agents/hooks/`](../../../hooks/README.md). The dsh-check skill requires every run to start with `node .agents/hooks/authorize-check.mjs <mode>`, so the worktree lease does not depend on a product-specific prompt hook. Cursor keeps [`.cursor/hooks.json`](../../../../.cursor/hooks.json); Claude Code keeps [`.claude/hooks.json`](../../../../.claude/hooks.json). Those files only register the shared scripts. `.cursor/skills` and `.claude/skills` both symlink to `.agents/skills`, matching the product skill-discovery root.

lefthook continues to call `run-checked-git-hook-job.mjs`, which still requires mode `cp`. Shell blockers still deny check commands when no non-closure lease exists. Prompt hooks remain a convenience that mirrors the skill's authorize step; they are not the only writer of the lease.

## Alternatives considered

**Keep authorization only in Cursor prompt hooks.** Rejected: other agents following the same skill would unlock neither lefthook nor Cursor-equivalent shell blockers.

**Replace product hook registration with one shared hooks file.** Rejected: Cursor and Claude Code use different event names and response JSON; only the scripts can be shared.

**Make lefthook always run its jobs.** Rejected: the two-speed policy intentionally skips slow git-hook work until an explicit `/dsh-check cp` lease.

## Consequences

Any agent that follows dsh-check can authorize the same lease Cursor uses. Product hook wiring remains per-agent, and Claude Code users whose product only reads local `.claude/settings.json` (gitignored here) still need to merge or point at `.claude/hooks.json` for prompt/shell enforcement; the skill authorize step alone is enough for lefthook `cp`.

## Verification

`node .agents/hooks/authorize-check.mjs cp` writes a readable lease; without it, `run-checked-git-hook-job.mjs` skips and warns. With the lease, the wrapper runs the delegated command. Cursor and Claude adapters under `hook-io.mjs` emit the matching allow/deny JSON for each dialect. Path updates land in [two-speed development checks](2026-08-21-two-speed-development-checks.md) and the dsh-check skill.
