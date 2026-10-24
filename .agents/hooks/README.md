# Check-gate hooks

English | [中文](README.zh.md)

English authority for the shared `/dsh-check` authorization scripts.

## Layout

| Path | Role |
|---|---|
| `authorize-check.mjs` | Agent-neutral CLI: verify a prompt-recorded lease or clear it for closure |
| `check-state.mjs` | Shared lease file under the OS temp directory |
| `track-check-permission.mjs` | Prompt hook: authorize on `/dsh-check`, clear otherwise |
| `block-default-checks.mjs` | Shell/PreToolUse hook: deny check commands without a lease |
| `run-checked-git-hook-job.mjs` | lefthook wrapper: run the job only when mode is `cp` |
| `hook-io.mjs` | Cursor vs Claude Code stdin/stdout adapters |

Per-agent registration stays beside each product:

- Cursor: [`.cursor/hooks.json`](../../.cursor/hooks.json)
- Claude Code: [`.claude/hooks.json`](../../.claude/hooks.json) (merge into local `.claude/settings.json` `hooks` when the product only reads settings; this repo gitignores that file)

Git jobs always call these scripts through [`lefthook.yml`](../../lefthook.yml).

## Explicit-user path

The prompt hook is the only normal writer of a check lease, and it writes one only when the current user message starts with `/dsh-check`. Every run then verifies that matching lease with:

```sh
node .agents/hooks/authorize-check.mjs <mode>
```

The CLI cannot create a lease. A host without the prompt hook fails closed, and an agent must not invoke the prompt hook itself or otherwise manufacture authorization. Skill links, pasted skill text, generic validation requests, and commit, push, PR, review, delivery, or merge actions do not authorize checks.
