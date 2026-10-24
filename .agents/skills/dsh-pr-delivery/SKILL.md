---
name: dsh-pr-delivery
description: Deliver a DeepSeek Harness pull request from its opened event through changed-scope checks, independent review, one SHA-bound acceptance list, and an explicitly approved merge and cleanup. Use for PR delivery coordination, including Draft PRs; an event host supplies the trigger and durable task state.
---

# DSH PR delivery

Coordinate one PR against `main`. Read [AGENTS.md](../../../AGENTS.md), [dsh-code-review](../dsh-code-review/SKILL.md), and [dsh-pre-push-checks](../dsh-pre-push-checks/SKILL.md) at the stage that uses them. Read or invoke [dsh-check](../dsh-check/SKILL.md) only when the current human user message starts with `/dsh-check`. This skill does not install a listener, retain a background task, or grant permission for later external actions.

## Event host and evidence

An external host such as dot supplies an `opened` event for every new PR in this repository, including Draft PRs, regardless of author, labels, or body. It supplies the PR number, event ID, repository, delivery destination, available agent/model routes, and durable task state. The host deduplicates events and resumes in-flight work; this skill promises no polling interval or event latency. A later push does not trigger this workflow automatically: rerun only on an explicit request or to verify an authorized repair. Do not add `labeled` or `synchronize` triggers, `needs-dsh-check`, or `CURSOR_AGENT_PR_BODY_BEGIN`.

At **each stage start**, fetch live PR metadata and `main`, and record the exact PR `HEAD` SHA, base ref and its SHA, and actual `main` SHA. At stage completion, reread all four values. If the head changed, mark that stage's evidence as **not covering the new SHA**; if the base ref or its SHA or `main` SHA changed, reassess the changed scope and evidence before using its result. A changed base or `main` SHA also invalidates earlier merge approval. Record the requested model configuration, the actual model and speed when the host exposes them, the worktree, command or review evidence, elapsed time, and stage status. An unavailable model route or missing evidence is a blocker, never a reason to invent a result.

## Check the change

PR creation, submission, push, update, ready-for-review, review, delivery, and merge requests never authorize `/dsh-check`. A host, workflow, event, agent, subagent, earlier message, or saved task state cannot grant or inherit that authorization. Start a new check run only when the current human user message starts with `/dsh-check`; otherwise do not call `authorize-check.mjs`, mark checks blocked, and retain the missing evidence in the acceptance list. An existing same-SHA check record may be reported without rerunning it. An authorized invocation is **report only**: its direction takes precedence over `dsh-check` repair routing. Do not edit files or route repairs without explicit authorization within the task; put findings in the acceptance list.

For a head branch **without** the `codex/` prefix, proceed only under the current direct `/dsh-check` command, then ask the host for **Luna high, fast** in its saved cloud environment. If that route is unavailable, report it and stop the check stage; do not substitute a model silently. Enter the checkout for this PR and invoke `/dsh-check all` under the report-only direction. Its **first authorization-verification command in that worktree** is:

```sh
node .agents/hooks/authorize-check.mjs all
```

If the skill or hook is missing, report the exact missing path and do not claim checks ran. Follow `dsh-check` selection rules: `all` covers its workflows for the actual diff, not an indiscriminate whole-repository run. Capture selected commands, pass/fail/not-run status, diagnostics, and the SHA they cover. Do not turn this stage into `cp` or change existing hooks.

For a `codex/` head, find the development task's `/dsh-check all` record for the **same SHA**. If that task is still checking, wait for its terminal state. If development is terminal but no same-SHA record exists, mark the check stage **blocked**, retain checks as unverified, and proceed to independent read-only review. The branch prefix alone proves nothing. Do not launch or authorize a check merely because the PR opened or another PR action was requested.

## Review independently

After the check stage reaches a terminal state, assign a reviewer other than the implementer and apply [dsh-code-review](../dsh-code-review/SKILL.md) to the current PR SHA, even if checks failed. The host may request **Sol high, normal speed** for ordinary review and adjust for complexity. Fast is reserved for Luna. Host capability and user configuration take precedence; report requested versus actual model, and do not claim a named model when the platform cannot verify it.

Leave evidence-backed PR comments at the relevant stage, without repeating an existing finding. For each finding record severity, file and line, triggering condition, impact, and what was not verified. Keep review independent of implementation; if no independent reviewer is available, report review as blocked.

## Close the acceptance list

After review, issue **one** acceptance list for the current SHA, combining failed checks, review findings, required tests not completed, and interface or runtime verification. Each item names an owner, completion criterion, evidence, status or blocker, and SHA. Select follow-up tests by changed impact. Do not call an unrun check passing, or treat an environment-limited heavy test as an automatic user decision.

Repair only inside the task's existing authorization. Report an unauthorized fix, scope expansion, credential/security change, or out-of-scope verification for approval before doing it. Do not delete tests, weaken assertions, or relax fixtures to produce a pass. After a repair, run focused verification against the **final SHA**; retain unaffected passing evidence only when its scope and SHA relationship are explicit. If a new commit changes the head, mark earlier evidence uncovered until that relationship is established.

Report one of three outcomes in Chinese: (1) all selected evidence passes, (2) targeted evidence passes while named environment-limited heavy checks remain unrun, or (3) a new failure or concrete decision remains. Give a short acceptance conclusion and residual risks. Put phase-specific facts in the relevant PR comment; avoid repeating the same report in multiple comments.

## Merge and finish

Merge only after the user explicitly approves the **specific PR and commit**. Immediately before merging, reread the head SHA, base ref and its SHA, `main` SHA, review state, and required checks; a changed head, base, `main` SHA, or state invalidates old approval. Reassess scope and evidence after any base or `main` change. Respect the repository's stack procedure when applicable. A Draft PR is not merge-ready. A delivery report or saved skill never grants merge, Issue closure, branch deletion, security-setting changes, or deployment permission.

After a confirmed merge, verify the PR is `MERGED`, its merge commit is on `main`, and the associated Issue state. Then inspect the PR's exact head repository, branch, and merged head SHA against the live remote ref. If the remote branch is absent, record that it was deleted and finish branch cleanup.

If the remote branch still exists, require its SHA to equal the merged head SHA, no other unmerged PR to use it as head or base, the ref to be neither `main`, `master`, the repository default branch, nor another protected trunk branch, and the head commit to remain retrievable through the merged PR or another retained ref after deletion. Stop and report any difference. Before a SHA-guarded remote deletion, require the host to verify **current user authorization for that operation** and recheck the ref SHA and PR references; if authorization or an unchanged-ref deletion method is unavailable, ask rather than delete. A saved skill or earlier merge approval is not deletion authorization. Leave local branches and repository auto-delete settings untouched. Never delete another branch.

Reconcile this task's delivery record within its authorization. Obtain separate confirmation for deployment. If any step is blocked, preserve its owner, exact blocker, and next action in the acceptance list.
