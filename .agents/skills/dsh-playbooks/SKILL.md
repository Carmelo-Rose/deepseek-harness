---
name: dsh-playbooks
description: Use at the start of any DeepSeek Harness development task, from any agent host, to pick the step sequence for the task type — investigation, bug fix, feature, refactoring, performance, picking up another agent's work, pausing safely, or opening a pull request — and to link the existing dsh-* skills that each step requires.
---

# DSH Playbooks

Classify the task, follow its playbook, and read the linked skill at the step that uses it. This skill adds no checks of its own: [AGENTS.md](../../../AGENTS.md) owns repository rules, [dsh-pre-push-checks](../dsh-pre-push-checks/SKILL.md) selects commands, and [dsh-pr-delivery](../dsh-pr-delivery/SKILL.md) owns everything after a PR opens. Read or run `dsh-check` only when the current human user message starts with `/dsh-check`; implementation, commit, push, PR, review, delivery, and merge work never imply that command, and only that command selects its aggregate modes. Relevant evidence for the task itself needs no command: follow [dsh-pre-push-checks](../dsh-pre-push-checks/SKILL.md) and report unrun evidence as unverified.

Write host-neutral steps. Where a playbook says "independent reviewer", use the current host's agent-selection flow; do not assume a particular subagent syntax, model name, or slash command.

## Choosing a playbook

- A question about existing behavior, with no change requested: **Investigation**.
- Observed wrong behavior: **Bug fix**.
- New or changed behavior: **Feature**. A change that must not alter behavior: **Refactoring**.
- A measured slowness or resource cost: **Performance**.
- A transcript, branch, or issue holding another agent's unfinished work: **Pickup**.
- A request to stop, hand off, or leave work for later: **Pause**.
- A request to publish a commit to, or verify, the AILAB production gateway (:9090): follow [dsh-release](../dsh-release/SKILL.md) instead of a playbook below; it has its own stop rules and needs the user's explicit release command.
- A task that is one session of work stays one playbook even if the request sounds like a program. When no playbook fits, state the plan and the evidence you will produce before editing.

Open a task list from the matched playbook before task-specific items. Skip a step only with a one-line reason in the final report.

## Rules for every playbook

- **Evidence over assertion.** Read the real artifact: run the feature, read the actual value, inspect the diff. A self-report, a cached result, or a passing compile does not establish behavior. When a check fails, suspect the observation method before the system. A script that reruns the same comparison is the strongest evidence; keep its output where a reviewer can find it.
- **Label claims.** State each result as measured, inferred, or guessed. Never fabricate links, citations, or command output; report only commands that ran.
- **Smallest change.** Prefer deleting to adding and the smallest diff that solves the problem ([dsh-find-simplifications](../dsh-find-simplifications/SKILL.md)). Public APIs are pre-stable, so migrate every consumer in the same change and delete the old path ([AGENTS.md](../../../AGENTS.md#pre-stable-apis-and-released-session-data)).
- **Ask only for product or preference decisions.** If running something would answer the question, run it. Reversible local work proceeds without asking. Stop and ask before force-pushing a shared branch, deploying, deleting data, sending messages to other people, or touching a production environment; no playbook relaxes a stricter rule from the repository or the operator.
- **Prose and breaking changes.** Follow [dsh-prose-standard](../dsh-prose-standard/SKILL.md) for every comment, doc, and message. Record an externally perceptible break with [dsh-create-upgrade-guide](../dsh-create-upgrade-guide/SKILL.md).

## Investigation

Deliverable: an answer with `file:line` citations. No edits.

1. Restate the question in one sentence and name what would falsify the likely answer.
2. Read the owning package README, then the code. Use `docs/module-graph.md` and `pnpm --silent run change-scope` output only to find owners and consumers, not as proof.
3. Run something when a claim depends on runtime behavior.
4. Answer with evidence labels; list what remains unverified.

## Bug fix

Deliverable: a fix, a regression check that failed before it, and the root cause.

1. **Reproduce** on the surface the user saw (CLI, Web, desktop, test). Record the failing observation.
2. **Find the root cause and its reach.** Trace both sides of the interface, apply [defensive-patterns](../../../docs/defensive-patterns/README.md) for lifecycle, callback, and disposal bugs, and apply [Blast radius](#blast-radius) to the intended fix. Do not fix a symptom with a guard.
3. **Write the narrowest failing check first** when a cheap local test path exists, and confirm it fails for the intended reason. Otherwise use the closest executable check (targeted script, snapshot comparison, log assertion, browser reproduction) and say why. Prefer no new test to one that relies on mocks, encodes the implementation, or depends on timing ([dsh-ci-test-reliability](../dsh-ci-test-reliability/SKILL.md)). Never weaken an existing assertion to fit the fix.
4. **Fix** with the smallest production change, rerun the check, and read the real output.
5. **Report** the failing-before output, the passing-after output, and nearby behavior left unverified; then continue with [Opening a pull request](#opening-a-pull-request).

## Feature

Deliverable: the behavior, reachable through its shipped entry point.

1. Name the data shape or public surface first and write one usage example. A change that crosses a function or package boundary gets a type and signature sketch before bodies; if implementation keeps forcing workarounds of the same shape, discard the sketch and redesign instead of patching.
2. Place the code on a documented extension point ([AGENTS.md conventions](../../../AGENTS.md#conventions)). Use [dsh-add-tool-plugin](../dsh-add-tool-plugin/SKILL.md) for a new `tool-*` package and [dsh-client-ui-ux](../dsh-client-ui-ux/SKILL.md) for user-visible GUI.
3. Apply [Blast radius](#blast-radius) when the change touches a shared type, registry, wire format, or persisted data.
4. Add behavior tests, not implementation tests, at the tier [docs/testing.md](../../../docs/testing.md) requires. Exercise the shipped Loader, bin, or profile, not a hand-mounted plugin.
5. Run the feature and look at the real output.
6. Update README, JSDoc, and docs in the same diff, then [Opening a pull request](#opening-a-pull-request).

## Refactoring

Deliverable: the same behavior with less maintained surface.

1. Pin current behavior with existing or added tests before moving code. If behavior is not covered, add the coverage first as its own step.
2. Start from [dsh-find-simplifications](../dsh-find-simplifications/SKILL.md): what obligation does this change remove?
3. Move all consumers and delete the old path in the same change; no compatibility layer for internal callers.
4. Show that the pinned tests pass unchanged. A test edited to fit the refactor needs a stated reason.
5. [Opening a pull request](#opening-a-pull-request).

## Performance

Deliverable: a measured before and after.

1. Follow [dsh-speed-up-perf](../dsh-speed-up-perf/SKILL.md). Record a baseline with a stated sample count and run order before changing code.
2. Change one thing at a time, keep the change behavior-preserving, and report both numbers with the method.
3. Explain the number: name the mechanism that produced the difference, not only the delta.

## Pickup

Deliverable: the unfinished task completed or a precise statement of what blocks it.

1. Read the source of truth in this order: the issue or PR, the branch diff against its base, then any transcript. Treat the previous agent's claims as unverified until reproduced.
2. Run `git status --short --branch`; confirm the checkout is the one that agent used and that no other session has uncommitted work in it.
3. List what is done, what is claimed done but unverified, and what remains. Verify the second group before building on it.
4. Continue in the playbook that matches the remaining work.

## Pause

Deliverable: work another agent can resume without this conversation.

1. Leave the tree in a state that builds or say exactly where it does not.
2. Commit or stash with a message naming the task. Do not push unless asked.
3. Write down: the goal, what is done and verified, what is done and unverified, decisions and rejected options with the reason, the exact next command, and the working directory and branch.

## Blast radius

Use before changing a shared type, wire format, persisted shape, registry, or public export.

1. Identify the one or two facts that make the change safe, for example "no other consumer reads this field" or "old Sessions never contain this event".
2. Find consumers beyond text search: [change-scope](../dsh-pre-push-checks/SKILL.md) output, the workspace dependency graph, generated catalogs, persisted data, wire clients, and configuration keys.
3. Rate how strongly each safety fact is established, weakest to strongest: the author's claim; a cited `file:line` or dependency source; a step-by-step trace showing failure cannot happen; a script or test that runs the real code and fails if the assumption is wrong; reproduction in the running application.
4. Prove each load-bearing fact at the fourth or fifth level, or report it as unproven. Separate confirmed risks from cleared ones, and name the cheapest check to run before merge.

## Opening a pull request

1. Follow [dsh-pre-push-checks](../dsh-pre-push-checks/SKILL.md) only under a current direct check command; otherwise report the evidence as unverified without running checks. Opening or submitting the PR is not authorization.
2. Write the description for the next maintainer: what changed, why, the evidence, and what is unverified.
3. Hand off to [dsh-pr-delivery](../dsh-pr-delivery/SKILL.md). For dependent PRs see [dsh-merging-stacked-prs](../dsh-merging-stacked-prs/SKILL.md).
