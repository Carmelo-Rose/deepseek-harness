---
name: dsh-check
description: Run DeepSeek Harness checks or a delivery-closure audit only when the current human user message starts with /dsh-check. Never infer invocation from a skill link, pasted skill text, generic validation request, or PR action.
disable-model-invocation: true
---

# DSH Checks

Run repository validation only when the current human user message starts with `/dsh-check`. Mentioning, linking, pasting, editing, or explaining this skill is not invocation. Another workflow, host, agent, subagent, earlier message, or saved task state cannot supply or inherit that invocation. Selecting relevant evidence for ordinary development work is a different route: it follows [dsh-pre-push-checks](../dsh-pre-push-checks/SKILL.md) and needs no such command.

Do not start checks automatically during code editing, and do not modify Git hooks, `lefthook.yml`, package scripts, or the existing pre-push workflow.

## Authorization

The current `/dsh-check <mode>` command authorizes that mode's selected checks. Run them without a separate confirmation or verification step.

No lease is required to run a check command. The prompt hook still records one where a host registers [`.cursor/hooks.json`](../../../.cursor/hooks.json) or [`.claude/hooks.json`](../../../.claude/hooks.json), [`block-default-checks.mjs`](../../hooks/block-default-checks.mjs) answers allow to every command, and [`authorize-check.mjs`](../../hooks/authorize-check.mjs) only verifies or clears a recorded lease. Never write the lease file or invoke the prompt hook to simulate authorization ([`.agents/hooks/README.md`](../../hooks/README.md)).

[`lefthook.yml`](../../../lefthook.yml) keeps running its real Git jobs only under a mode `cp` lease, so a commit or push made outside `cp` still skips them.

## Modes

Use the mode named by the user:

- `all` — the default when no mode is supplied. Run the `closure`, `quick`, `delivery`, and `docs` workflows in one pass. The closure audit is read-only; after reporting it, continue with selected checks and repairs authorized by this mode. Here `all` means every applicable check category, not every repository file. Select owning tests, package checks, focused lint, affected builds, and documentation checks from the current diff and its affected dependencies. Expand scope only when dependency impact justifies it; report when a needed check has no credible scoped entry point instead of widening silently. Run repository-wide tests, typechecks, lint, builds, or documentation aggregates only when the user explicitly requests “全仓检查” or “全仓测试”. For full tests use `pnpm run test`; for full lint use `pnpm run lint`; for full documentation gates use `pnpm run test:docs` followed by `pnpm run doc-sync`. Use `pnpm run typecheck` or `pnpm run build` only when explicitly requested and relevant. Do not invent scripts or options. This scope rule takes precedence over broader defaults in nested workflows.
- `closure` — inspect the changed scope and report whether the delivered source must add or update an owning behavior test, README/JSDoc, bilingual pairing record, or Agent Note. This is a diff-only delivery audit: it runs no test, typecheck, lint, build, snapshot, documentation gate, or repair command; it never writes missing artifacts. Use it when the user explicitly wants the project-required source/documentation/recording work evaluated after implementation.
- `quick` — run `git diff --check`, then focused behavior tests and owning package-level typechecks for the changed scope. For changes under `packages/client/ui-*`, also run `pnpm run verify-client-ui-i18n -- <changed-package>`. Run local lint only when the changed package owns a relevant lint command. Do not run GUI, browser, snapshot, full-build, or documentation gates within this mode.
- `delivery` — first perform the `closure` audit, then read and follow [dsh-pre-push-checks](../dsh-pre-push-checks/SKILL.md), inspect the outgoing diff, and run the smallest evidence set required by its impact. Select GUI, snapshots, browser, build, hygiene, documentation, pairing, Agent Note, or provider checks only when the diff reaches those surfaces.
- `docs` — run focused documentation checks for changed files and affected linked contracts. At minimum cover translation pairing, Agent Note format when notes changed, Markdown links and wrapping, document budgets, and `git diff --check`, as applicable. `pnpm run test:docs`, `pnpm run doc-sync`, and repository-wide `pnpm run lint` are aggregate gates; run them only when the user explicitly requests “全仓检查” or “全仓测试”. If no credible scoped check exists, report the limitation. When this workflow is nested under `all`, follow `all`'s changed-scope rule.
- `cp` — run the `delivery` workflow, then inspect the current diff for unrelated changes. If the intended changes are unambiguous and all checks pass, stage them, create a concise commit message, commit without skipping hooks, and push the current branch to its configured upstream. Stop before writing or pushing when the intended file set or remote target is ambiguous.

If no mode is supplied, use `all`. `/dsh-check` and `/dsh-check all` have the same behavior.

## Model routing

Only when Cloud Codex executes an Issue and then runs `/dsh-check all`, require the task or host request for a currently callable Luna-family model with `max` reasoning and `Standard` speed for checks and rechecks. Confirm these requested settings from the launch configuration; a parent-created task configuration is sufficient, so no second in-session selector is required. Do not pin a model version in this skill. If the request or its admission is missing, or the host cannot apply it, mark that check or recheck blocked instead of silently using another model or speed. A role prompt cannot change model, reasoning, or speed. Record the requested settings and actual model and speed when the host exposes them; otherwise mark the actual settings unverified. This rule does not apply to implementation, independent review, other hosts, or other check modes; keep their existing selection mechanisms.

## Selection rules

1. Confirm the mode named by the user (`all`, `quick`, `delivery`, `docs`, or `cp`) and select its commands; no lease or verification step precedes them.
2. Inspect `git status --short --branch` and the relevant diff before selecting commands.
3. In `quick` and `all`, run `git diff --check` before behavior checks. Stop and report whitespace errors before running slower commands.
4. Keep checks on the source or package scope that the diff can affect. Prefer an owning test file, focused test name, or owning package typecheck over a repository-wide command.
   Client UI changes are also checked with the package-scoped `verify-client-ui-i18n` gate; this is a source-ownership check, not a documentation gate.
5. In the read-only `closure` audit, classify changed behavior before selecting validation: name the owning test source, package README/JSDoc, bilingual pairing record, and Agent Note that must be added or updated. Report missing artifacts without creating them when `closure` is the selected mode. When closure is a substep of `all`, `delivery`, or `cp`, use the findings to complete authorized repairs after the audit.
6. Preserve the repository's hard requirements: type safety, model-visible/session-log consistency, security rules, and a behavior test that would fail for the active regression.
7. When a changed source package has no obvious owning test, use `vitest related <changed-source> --run` to discover candidates, inspect the result, then run the narrowest credible test set. Do not treat a no-test result as passing evidence.
8. Treat GUI, assembled snapshots, browser e2e, full builds, documentation gates, and Agent Notes as delivery evidence unless the user explicitly requests them earlier.
9. Never use `--no-verify` or skip hooks. In `all`, `delivery`, and `cp`, when an in-scope gate reports a stale deterministic catalog, run its owning generator, inspect the generated diff, and rerun the gate; do not regenerate unrelated catalogs. For an unrecorded persistence-type change, follow [the persistence acknowledgement workflow](../../../docs/cookbook/reviewing-persistence-type-changes.md) and record it with bilingual prose only when the compatibility decision is clear from the verifier result, the source, and its tests. If the decision is ambiguous or requires a migration/version choice, leave it unresolved and ask once with the exact change and proposed decision. Never record or refresh snapshots, rewrite recorded session generations, or change fixtures unless the user explicitly requests that action.
10. Do not repeat a passing check merely because the user changes from editing to committing or pushing. Report checks already run in the current task and run only newly required evidence.
11. In `all`, `delivery`, and `cp`, select lint and documentation checks by changed scope; a matching file extension or documentation path alone does not require a repository-wide aggregate. Run `pnpm run lint`, `pnpm run test:docs`, or `pnpm run doc-sync` only when the user explicitly requests “全仓检查” or “全仓测试”. Otherwise use the affected package's lint command and the narrowest owning documentation checks available; report any missing scoped entry point. For an explicit full-repository request, map the request to existing scripts and flags in the repository; do not invent commands or options. The standalone `quick` mode remains package-scoped and does not imply repository-wide gates.

## Reporting

Write all user-facing dsh-check progress, summaries, and repair prompts in Chinese unless the user explicitly requests another language. Preserve commands, paths, test names, and quoted diagnostics exactly. Report the selected mode, commands actually run, pass/fail status, and any failure that is outside the changed scope. When standalone mode `closure` is selected, list each required source test, documentation/pairing update, and Agent Note as present or missing, and state that no artifacts were written. In `all`, `delivery`, and `cp`, report those closure findings again after repairs with their final status. When in-scope failures exist, classify each one as host-fixed or prompt-generated (see Repair dispatch) in the report. Do not claim delivery readiness when a required check is pending or failed. Do not include secrets or dump unbounded command output.

End every run with a final block titled "Repair routing", even when checks were skipped or the run was cut short. List every in-scope failure under exactly two headings, "Host-fixed (this session)" and "Prompt-generated (external model or selected subagent)", each row naming the failed command, the file path, and the line. List every check that was selected but not run under "Not run" in the same block. Print this block before making any repair, and print it again after repairs with what still remains. A session that cannot fix its own host-fixed rows — because the user directed it to report only, or because a row needs a decision it was not asked to make — leaves them listed and says so; it never reclassifies a host-fixed row as prompt-generated to empty the list.

## Repair dispatch

After the initial routing report, repair each in-scope failure according to its kind. Classify from the failing command and error kind, not from a model judgment of difficulty.

- **Host-fixed**: failures that alter development logic, change session-log or snapshot contracts, cross-package type errors, or require deciding whether a behavior test is obsolete. Fix these directly in the current session, still honoring selection rule 8, then re-run the failed check and report what changed.
- **Prompt-generated**: mechanical and local failures — trailing whitespace, lint/format violations, missing JSDoc, simple type errors, single owning-package test failures, fixture drift.

Finish host-fixed repairs before routing prompt-generated work, and prepare the repair brief from the post-fix file state so line numbers and context are current. When the current host provides an interactive agent/model-selection or ask mechanism, use it once for the complete eligible repair batch after its files, diagnostics, and verification commands are concrete. Only in the Cloud Codex Issue workflow described above, route mechanical, local repairs through the current host's agent/model selector and request a currently callable Luna model with `low` reasoning and `Standard` speed; verify availability at dispatch without pinning a version in this skill. Return to Luna `max`/`Standard` for the check and recheck after repair. Keep development-logic, cross-package, permissions, behavior-test, and complex decisions with the original implementer; do not route them to a low-reasoning model. If this workflow's requested repair route is unavailable or the host cannot select or dispatch it, mark the repair blocked and pending; do not substitute another model or speed. A role prompt cannot set runtime model options. Record the requested settings and the actual model and speed when the host exposes them; otherwise mark actual settings unverified. For other hosts and modes, keep the existing selection flow: offer only choices available in that host and honor explicit preferences without pinning a default model or provider in this skill. If there is no suitable selection mechanism or the user chooses an external model, provide the repair prompt instead of guessing a route. If a subagent is selected, review its diff and rerun the failed checks in the parent session. Because agents can share the workspace, split work only across non-overlapping file scopes. If the user declines delegation, leave prompt-generated findings pending and report that choice; do not dispatch silently or hold completed host-fixed repairs.

Write the repair brief in Chinese and include:

1. File paths and line numbers, the failed command, and an error summary.
2. The exact verification command to re-run after the fix.
3. Red lines: never delete tests, weaken assertions, or loosen fixtures to turn checks green; never use `--no-verify` or skip hooks; files end with exactly one trailing newline.
4. A requirement to report what was changed.

When a subagent or external model returns changes, re-run the failed checks. Then inspect `git diff` for deleted tests, weakened assertions, loosened fixtures, or bypassed hooks. This is a diff-only cheat inspection, not a full re-review; if it finds a cheat, reject the change and regenerate the repair brief naming the violated red line.
