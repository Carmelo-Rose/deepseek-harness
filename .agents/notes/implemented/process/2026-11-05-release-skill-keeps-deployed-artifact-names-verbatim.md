# Agent Note: The release skill keeps deployed artifact names verbatim

Status: implemented

English | [中文](2026-11-05-release-skill-keeps-deployed-artifact-names-verbatim.zh.md)

## Problem

Reference validation rejects commit identifiers in maintained files so documentation points at history through release tags or pull-request numbers, the two forms that survive a rebased branch and the split between the public code repository and the private data repository. [The rule](../../../../docs/AGENTS.md#repository-references) assumes a citation is a pointer to a past change.

The release skill cites a different thing. Its release records and its copied example scripts name deployed artifacts: runtime and gateway directories under `D:\hyk_sort\releases\`, tenant-registry release ids, and the temporary switch-plan files a release run leaves behind. Each of those names embeds the commit that release was built from, and the spelling is the identifier an operator copies or a registry row is matched on. A release script runs by being copied and having its constants edited, so a rewritten constant names a directory or a release id that does not exist.

## Decision

`.agents/skills/dsh-release/` joins `vendor/` and frozen Agent Notes as an excluded prefix in [reference validation](../../../../scripts/verify-repository-references.ts). The exclusion compares the directory path with its trailing slash, so it covers that skill's instructions and example scripts only. Every other maintained file keeps the rule: other skills, `dsh-release-notes`, all of `packages/`, `apps/`, `docs/`, and active Agent Notes. [The documentation rule](../../../../docs/AGENTS.md#repository-references) states the exclusion beside the check it names.

## Verification

`scripts/verify-repository-references.spec.ts` proves both sides of the boundary. The path-level cases assert that a resolved commit identifier in a release-skill instruction file or example script yields no finding, while the same identifier in `.agents/skills/dsh-doc/SKILL.md` or `.agents/skills/dsh-release-notes/SKILL.md` yields one finding on its line. The repository-level case builds a real Git fixture, stages the exempt and non-exempt skill files, and asserts the scan reports only the non-exempt path, so tracked input exercises the prefix rather than only an in-memory call. `pnpm exec vitest run scripts/verify-repository-references.spec.ts` runs them and `pnpm run verify-repository-references` runs the check against this repository.

## Alternatives considered

**Rewrite the records and example constants into hash-free names.** Rejected because the rewritten string stops matching the deployed directory and the registry row. The scripts are run from the repository, so a decorative rename breaks a release procedure, and the records would no longer prove which commit each production release carried.

**Move the release ledger into `.agents/notes/archived/`.** Rejected because an archived triplet is frozen and is explicitly not current authority, while these entries carry the instruction for the next seal, including which gateway directory to seal from. The freeze rule and the live rule cannot share one file.

**Replace the literals with placeholders.** Rejected because the committed examples are the record of the switch that actually ran, including its plan and backup names. Placeholders keep neither an executable example nor that evidence.

## Consequences

The check no longer catches a bare commit identifier that future prose inside this one skill cites as a history pointer, so review of the skill remains the control for that case; the reason a reviewer can accept is the same paragraph that names the deployed artifact. In exchange the release procedure keeps the names operators copy, the executed switch scripts keep their evidence value, and the rule stays enforced in every other maintained path, including the release-notes skill beside it.
