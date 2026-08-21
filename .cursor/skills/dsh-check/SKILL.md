---
name: dsh-check
description: Run DeepSeek Harness checks on demand by changed-scope impact. Use only when the user explicitly invokes /dsh-check or asks for quick, all, delivery, or documentation validation.
disable-model-invocation: true
---

# DSH Checks

Run repository validation only when the user explicitly invokes this skill. Do not start checks automatically during code editing, and do not modify Git hooks, `lefthook.yml`, package scripts, or the existing pre-push workflow.

## Modes

Use the mode named by the user:

- `all` — the default when no mode is supplied. Run the `quick`, `delivery`, and `docs` workflows in one pass, de-duplicating commands that already passed. This runs all impact-matched checks, not an unscoped repository-wide aggregate.
- `quick` — run focused behavior tests, package-level typechecks, and necessary local lint for the changed scope. Do not run GUI, browser, snapshot, full-build, or documentation gates within this mode.
- `delivery` — read and follow [dsh-pre-push-checks](../../../.agents/skills/dsh-pre-push-checks/SKILL.md), inspect the outgoing diff, and run the smallest evidence set required by its impact. Select GUI, snapshots, browser, build, hygiene, documentation, pairing, Agent Note, or provider checks only when the diff reaches those surfaces.
- `docs` — run the documentation checks needed by the changed files. At minimum cover translation pairing, Agent Note format when notes changed, Markdown links and wrapping, document budgets, and `git diff --check`; run `pnpm run doc-sync` when the user requests the repository documentation gate or when generated catalogs or doc-linked source contracts are affected.

If no mode is supplied, use `all`. `/dsh-check` and `/dsh-check all` have the same behavior.

## Selection rules

1. Inspect `git status --short --branch` and the relevant diff before selecting commands.
2. Keep checks on the source or package scope that the diff can affect. Prefer an owning test file or package script over a repository-wide command.
3. Preserve the repository's hard requirements: type safety, model-visible/session-log consistency, security rules, and a behavior test that would fail for the active regression.
4. Treat GUI, assembled snapshots, browser e2e, full builds, documentation gates, and Agent Notes as delivery evidence unless the user explicitly requests them earlier.
5. Never use `--no-verify`, skip hooks, rewrite files, regenerate catalogs, update snapshots, or change fixtures unless the user explicitly requests that action.
6. Do not repeat a passing check merely because the user changes from editing to committing or pushing. Report checks already run in the current task and run only newly required evidence.

## Reporting

Report the selected mode, commands actually run, pass/fail status, and any failure that is outside the changed scope. Do not claim delivery readiness when a required check is pending or failed. Do not include secrets or dump unbounded command output.
