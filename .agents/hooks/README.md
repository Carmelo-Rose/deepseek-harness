# Check-gate hooks

English | [中文](README.zh.md)

English authority for the shared `/dsh-check` authorization scripts.

## Layout

| Path | Role |
|---|---|
| `authorize-check.mjs` | Agent-neutral CLI: write or clear the worktree check lease |
| `check-state.mjs` | Shared lease file under the OS temp directory |
| `track-check-permission.mjs` | Prompt hook: authorize on `/dsh-check`, clear otherwise |
| `block-default-checks.mjs` | Shell/PreToolUse hook: deny check commands without a lease |
| `run-checked-git-hook-job.mjs` | lefthook wrapper: run the job only when mode is `cp` |
| `hook-io.mjs` | Cursor vs Claude Code stdin/stdout adapters |

Per-agent registration stays beside each product:

- Cursor: [`.cursor/hooks.json`](../../.cursor/hooks.json)
- Claude Code: [`.claude/hooks.json`](../../.claude/hooks.json) (merge into local `.claude/settings.json` `hooks` when the product only reads settings; this repo gitignores that file)

Git jobs always call these scripts through [`lefthook.yml`](../../lefthook.yml).

## Agent-neutral path

Every `/dsh-check` run starts with:

```sh
node .agents/hooks/authorize-check.mjs <mode>
```

Prompt hooks remain a convenience. Authorization must not depend on them, so agents without Cursor/Claude hook wiring still unlock lefthook for `cp` and satisfy shell blockers where those hooks exist.
