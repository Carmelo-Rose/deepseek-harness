# Agent Note: Two-speed development checks

Status: implemented

English | [中文](2026-08-21-two-speed-development-checks.zh.md)

## Problem

Running GUI, assembled-snapshot, browser, documentation, and Agent Note checks after every edit slows local feedback while design and visible output are still changing. Deferring all focused evidence until CI leaves developers without a fast signal for type, logging, security, and behavior regressions.

## Decision

Development and delivery use two check speeds. The manual `/dsh-check quick` workflow runs `git diff --check`, focused behavior tests, owning package-level typechecks, and only the local lint needed for the changed scope. It runs only after explicit invocation, never automatically at the end of development. Type safety, reconstruction of model-visible inputs from the session log, security rules, and behavior tests that protect the active regression remain in this loop.

Local iteration does not require repeating GUI checks, assembled snapshots, browser e2e, full builds, documentation gates, or Agent Note updates after every edit. An unstable visible output or design explanation may wait until it is stable enough to review.

Before committing, pushing, or requesting review, [dsh-pre-push-checks](../../../skills/dsh-pre-push-checks/SKILL.md) selects the smallest evidence set that matches the outgoing diff. GUI changes use `test:gui`; assembled human-visible changes use the owning semantic snapshot; browser build, boot, or carrier changes use `test:web`; published build surfaces use the relevant build, hygiene, and built-artifact checks; documentation and Agent Note changes use the applicable documentation, pairing, format, link, budget, and whitespace checks.

Required Agent Notes and product-visible keyless snapshots are complete before delivery. The pre-push workflow remains the authority for selecting checks, and no second full local aggregate is added; CI retains exhaustive coverage and the platform matrix.

## Verification

The two-speed rule is carried by [root AGENTS.md](../../../../AGENTS.md), [dsh-check](../../../skills/dsh-check/SKILL.md), [the client rules](../../../../packages/client/AGENTS.md), [the documentation standard](../../../../docs/AGENTS.md), [the testing policy](../../../../docs/testing.md), and [the Agent Notes README](../../README.md). The [GUI testing system](../../archived/process/2026-07-20-gui-testing-system.md) records delivery timing, while [Fast local Git hooks](../../archived/process/2026-07-22-fast-local-git-hooks.md), [dsh-pre-push-checks](../../../skills/dsh-pre-push-checks/SKILL.md), and [agent-neutral check-gate authorization](2026-09-15-agent-neutral-check-gate-authorization.md) retain hook and evidence-selection ownership. The note requirement itself remains owned by [Require an Agent Note for every non-trivial change](../../archived/process/2026-07-19-require-agent-notes-for-non-trivial-changes.md).

This documentation-only policy is validated by `pnpm run doc-sync` and `git diff --check`; GUI, browser, build, and runtime tests remain selected only when an outgoing diff reaches their surfaces.

## Alternatives considered

- **Run delivery checks after every edit.** Rejected: broad checks repeat work while output is unstable and make the fast feedback loop depend on unrelated browser, fixture, or documentation failures.
- **Wait for CI and skip local focused checks.** Rejected: type, security, log-reconstruction, and behavior regressions need a nearby signal that can fail on the changed scope.
- **Add a second full local aggregate.** Rejected: [dsh-pre-push-checks](../../../skills/dsh-pre-push-checks/SKILL.md) already selects the smallest outgoing evidence set, while CI owns exhaustive coverage and the platform matrix.
- **Defer every check and Agent Note until review.** Rejected: delivery would lack the required rationale and product-visible transcript evidence, and reviewers would discover avoidable failures too late.

## Consequences

Local development gets a short feedback loop without weakening type safety, session-log consistency, security rules, or necessary behavior tests. Delivery takes responsibility for the broader checks that prove assembled, browser, published, and documented surfaces only when the diff can affect them.

The cost is that local work can remain temporarily incomplete while its design or visible output changes. Commit, push, and review preparation are explicit completion points for the Agent Note, keyless snapshot, and other impact-matched evidence.
