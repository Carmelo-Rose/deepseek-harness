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

The event names `beforeSubmitPrompt` and `UserPromptSubmit` are the registration slots in [`.cursor/hooks.json`](../../.cursor/hooks.json) and [`.claude/hooks.json`](../../.claude/hooks.json). An event name, or a visible configuration entry, does not show that the running host loaded the hook or that a person submitted `/dsh-check`. `qodercli -p`, an attachment, a pipe, an agent-written lease file, invoking the prompt hook, another git root, or a checkout whose toplevel is not the target worktree is not authorization.

## Mode `ready`

`ready` is an additional mode. It does not replace `all`. `all` still selects the closure, quick, delivery, and docs workflows.

`ready` maps to exactly four checks. The ordered root commands are [`READY_ROOT_COMMANDS`](check-state.mjs): `pnpm run typecheck`, `pnpm run lint`, then `pnpm run build:artifacts` and, after that command exits 0, `pnpm run build:check`. Those are root `package.json` scripts and apply to the whole repository. `typecheck` type-checks every package project and both aggregate programs. `lint` lints the repository root. `build:artifacts` emits repository artifacts. `build:check` type-checks the host and client aggregate programs against the declarations already on disk. They are not package-scoped commands and not a short subset.

The fourth check is unit tests at paths the pull request under check has already named. The mode stores no test path. When that pull request names no concrete path, the fourth check stops. Do not guess a path, copy another pull request's tests, or invent `coverage.include`. `ready` does not select docs checks, `pnpm run test`, `pnpm run test:coverage`, `pnpm run test:web`, or GUI checks.

## HEAD

A lease stores the worktree root, `source`, mode, token, and expiry. It does not store HEAD, and this directory does not add a HEAD check. `readState` can still accept an unexpired lease for the same root and mode after HEAD changes. Do not use that gap. Each check, and any comparison baseline it needs, uses the version explicitly frozen by that pull request or approved task. [Issue #301](https://github.com/Carmelo-Rose/deepseek-harness/issues/301) and [PR #302](https://github.com/Carmelo-Rose/deepseek-harness/pull/302) record that rule; these pages do not name a commit. Changing HEAD, or switching to a comparison baseline, requires a person to submit `/dsh-check` again in the target worktree. The previous lease must not be reused.
