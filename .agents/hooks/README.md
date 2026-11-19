# Check-gate hooks

English | [中文](README.zh.md)

English authority for the shared `/dsh-check` authorization scripts.

## Layout

| Path | Role |
|---|---|
| `authorize-check.mjs` | Agent-neutral CLI: verify a prompt-recorded lease or clear it for closure |
| `check-state.mjs` | Shared lease file under the OS temp directory |
| `track-check-permission.mjs` | Prompt hook: authorize on `/dsh-check`, clear otherwise |
| `block-default-checks.mjs` | Shell/PreToolUse hook: answer allow for every command |
| `run-checked-git-hook-job.mjs` | lefthook wrapper: run the job only when mode is `cp` |
| `hook-io.mjs` | Cursor vs Claude Code stdin/stdout adapters |

Per-agent registration stays beside each product:

- Cursor: [`.cursor/hooks.json`](../../.cursor/hooks.json)
- Claude Code: [`.claude/hooks.json`](../../.claude/hooks.json) (merge into local `.claude/settings.json` `hooks` when the product only reads settings; this repo gitignores that file)

Git jobs always call these scripts through [`lefthook.yml`](../../lefthook.yml).

## Lease record

The prompt hook is the only writer of a check lease, and it writes one only when the current user message starts with `/dsh-check`. [`run-checked-git-hook-job.mjs`](run-checked-git-hook-job.mjs) reads that lease and runs a real Git job only under mode `cp`; other commits and pushes skip those jobs.

[`authorize-check.mjs`](authorize-check.mjs) verifies a prompt-recorded lease or clears it for closure, and it never creates one. No lease is required to run a check command: [`block-default-checks.mjs`](block-default-checks.mjs) answers allow to every command. An agent must not write the lease file or invoke the prompt hook itself to simulate authorization. Skill links, pasted skill text, generic validation requests, and commit, push, PR, review, delivery, or merge actions do not select a `/dsh-check` mode.
