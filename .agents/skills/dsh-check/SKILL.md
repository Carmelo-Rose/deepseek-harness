---
name: dsh-check
description: Run DeepSeek Harness checks or a delivery-closure audit on demand by changed-scope impact, then dispatch repairs — hard failures fixed in-session, mechanical failures exported as repair prompts for an external model. Use only when the user explicitly invokes /dsh-check or asks for quick, closure, all, delivery, or documentation validation.
disable-model-invocation: true
---

# DSH Checks

Run repository validation only when the user explicitly invokes this skill. Do not start checks automatically during code editing, and do not modify Git hooks, `lefthook.yml`, package scripts, or the existing pre-push workflow.

## Authorization (required first step)

Before any check command, and before any `git commit` / `git push` for mode `cp`, authorize the current worktree:

```sh
node .agents/hooks/authorize-check.mjs <mode>
```

Use the same mode the user requested (`all`, `quick`, `delivery`, `docs`, or `cp`). For `closure`, run `node .agents/hooks/authorize-check.mjs closure` (that clears the lease; closure itself runs no check commands).

Do this even when a Cursor or Claude prompt hook already saw `/dsh-check`. Authorization must not depend on those hooks: lefthook only runs its real jobs when mode `cp` is leased, and shell blockers only allow check commands while a non-closure lease exists. See [`.agents/hooks/README.md`](../../hooks/README.md).

## Modes

Use the mode named by the user:

- `all` — the default when no mode is supplied. Run the `closure`, `quick`, `delivery`, and `docs` workflows in one pass. De-duplicate commands that already passed and select repository-wide gates by changed scope; do not run unscoped aggregates.
- `closure` — inspect the changed scope and report whether the delivered source must add or update an owning behavior test, README/JSDoc, bilingual pairing record, or Agent Note. This is a diff-only delivery audit: it runs no test, typecheck, lint, build, snapshot, documentation gate, or repair command; it never writes missing artifacts. Use it when the user explicitly wants the project-required source/documentation/recording work evaluated after implementation.
- `quick` — run `git diff --check`, then focused behavior tests and owning package-level typechecks for the changed scope. For changes under `packages/client/ui-*`, also run `pnpm run verify-client-ui-i18n -- <changed-package>`. Run local lint only when the changed package owns a relevant lint command. Do not run GUI, browser, snapshot, full-build, or documentation gates within this mode.
- `delivery` — first perform the `closure` audit, then read and follow [dsh-pre-push-checks](../dsh-pre-push-checks/SKILL.md), inspect the outgoing diff, and run the smallest evidence set required by its impact. Select GUI, snapshots, browser, build, hygiene, documentation, pairing, Agent Note, or provider checks only when the diff reaches those surfaces.
- `docs` — run the documentation checks needed by the changed files. At minimum cover translation pairing, Agent Note format when notes changed, Markdown links and wrapping, document budgets, and `git diff --check`. Run `pnpm run doc-sync` for changed documentation or doc-linked source contracts, and run `pnpm run lint` after documentation edits, as required by `dsh-doc`.
- `cp` — run the `delivery` workflow, then inspect the current diff for unrelated changes. If the intended changes are unambiguous and all checks pass, stage them, create a concise commit message, commit without skipping hooks, and push the current branch to its configured upstream. Stop before writing or pushing when the intended file set or remote target is ambiguous.

If no mode is supplied, use `all`. `/dsh-check` and `/dsh-check all` have the same behavior.

## Selection rules

1. Run `node .agents/hooks/authorize-check.mjs <mode>` before selecting or executing checks.
2. Inspect `git status --short --branch` and the relevant diff before selecting commands.
3. In `quick` and `all`, run `git diff --check` before behavior checks. Stop and report whitespace errors before running slower commands.
4. Keep checks on the source or package scope that the diff can affect. Prefer an owning test file, focused test name, or owning package typecheck over a repository-wide command.
   Client UI changes are also checked with the package-scoped `verify-client-ui-i18n` gate; this is a source-ownership check, not a documentation gate.
5. In `closure`, classify changed behavior before selecting validation: name the owning test source, package README/JSDoc, bilingual pairing record, and Agent Note that must be added or updated. Report missing artifacts without creating them; their implementation remains an explicit user-directed development step.
6. Preserve the repository's hard requirements: type safety, model-visible/session-log consistency, security rules, and a behavior test that would fail for the active regression.
7. When a changed source package has no obvious owning test, use `vitest related <changed-source> --run` to discover candidates, inspect the result, then run the narrowest credible test set. Do not treat a no-test result as passing evidence.
8. Treat GUI, assembled snapshots, browser e2e, full builds, documentation gates, and Agent Notes as delivery evidence unless the user explicitly requests them earlier.
9. Never use `--no-verify`, skip hooks, rewrite files, regenerate catalogs, update snapshots, or change fixtures unless the user explicitly requests that action.
10. Do not repeat a passing check merely because the user changes from editing to committing or pushing. Report checks already run in the current task and run only newly required evidence.
11. In `all`, `delivery`, and `cp`, run `pnpm run lint` once when the diff changes TypeScript or JavaScript source or tests. Run it after any documentation edit as required by `dsh-doc`; skip it for asset-, snapshot-, or expected-output-only changes. Run `pnpm run doc-sync` once when the diff changes documentation, package READMEs, skills, Agent Notes, translation-pair records, generated catalogs, or doc-linked source contracts. Run `pnpm run test:docs` first for that scope; `doc-sync` is the full documentation gate. The standalone `quick` mode remains package-scoped and does not imply either repository-wide gate.

## Reporting

Write all user-facing dsh-check progress, summaries, and repair prompts in English, regardless of the user's language. Preserve commands, paths, test names, and quoted diagnostics exactly. Report the selected mode, commands actually run, pass/fail status, and any failure that is outside the changed scope. In `closure`, list each required source test, documentation/pairing update, and Agent Note as present or missing, and state that no artifacts were written. When in-scope failures exist, classify each one as host-fixed or prompt-generated (see Repair dispatch) in the report. Do not claim delivery readiness when a required check is pending or failed. Do not include secrets or dump unbounded command output.

End every run with a final block titled "Repair routing", even when checks were skipped or the run was cut short. List every in-scope failure under exactly two headings, "Host-fixed (this session)" and "Prompt-generated (external model)", each row naming the failed command, the file path, and the line. List every check that was selected but not run under "Not run" in the same block. Print this block before making any repair, and print it again after repairs with what still remains. A session that cannot fix its own host-fixed rows — because the user directed it to report only, or because a row needs a decision it was not asked to make — leaves them listed and says so; it never reclassifies a host-fixed row as prompt-generated to empty the list.

## Repair dispatch

After reporting, dispatch each in-scope failure by difficulty. Classify from the failing command and error kind, not from a model judgment of difficulty.

- **Host-fixed**: failures that alter development logic, change session-log or snapshot contracts, cross-package type errors, or require deciding whether a behavior test is obsolete. Fix these directly in the current session, still honoring selection rule 8, then re-run the failed check and report what changed.
- **Prompt-generated**: mechanical and local failures — trailing whitespace, lint/format violations, missing JSDoc, simple type errors, single owning-package test failures, fixture drift.

Finish host-fixed repairs before generating prompts, and generate prompts from the post-fix file state so line numbers and context are current. Write each prompt in English and include:

1. File paths and line numbers, the failed command, and an error summary.
2. The exact verification command to re-run after the fix.
3. Red lines: never delete tests, weaken assertions, or loosen fixtures to turn checks green; never use `--no-verify` or skip hooks; files end with exactly one trailing newline.
4. A requirement to report what was changed.

When the user returns with the external model's result: re-run the failed checks — all green means the fix landed. Then inspect the `git diff` of the external model's changes for deleted tests, weakened assertions, or bypassed hooks. This is a diff-only cheat inspection, not a full re-review; if it finds a cheat, reject the change and regenerate the prompt naming the violated red line.
