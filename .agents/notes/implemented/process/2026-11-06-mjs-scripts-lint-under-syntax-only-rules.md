# Agent Note: Maintained `.mjs` scripts lint under a syntax-only Oxlint profile

Status: implemented

English | [中文](2026-11-06-mjs-scripts-lint-under-syntax-only-rules.zh.md)

## Problem

`.oxlintrc.json` listed `**/*.mjs` in `ignorePatterns`, and every rule block in its `overrides` selected `{ts,tsx}`. The two exclusions stacked: a `.mjs` file was neither selected by the ignore list nor reachable by a rule block, so it matched zero rules. `pnpm run lint` reported no findings for those files and the report read as coverage.

Maintained executable scripts live in that class: the release skill's seal and verify drivers under `.agents/skills/dsh-release/scripts/`, the hook processes in `.agents/hooks/`, the GitHub policy jobs in `.github/`, the Desktop packaging and update helpers in `apps/desktop/`, and the recorded-session replay scripts in `snapshots/`. Once nothing inspected them, refactor residue accumulated unnoticed — import specifiers kept after their calls were removed, a collected array no reader consulted, catch bindings whose error was deliberately dropped.

## Decision

`**/*.mjs` leaves `ignorePatterns` in `.oxlintrc.json` and in the project-free staged profile `.oxlintrc.staged.json`, so pre-commit and `pnpm run lint` select these scripts. A tenth override selects `**/*.mjs` with the eight syntax-only rules from the shared strict block: `no-var`, `prefer-const`, `prefer-rest-params`, `prefer-spread`, `no-array-constructor`, `no-unused-expressions`, `no-unused-vars`, and `no-useless-constructor`.

That override carries two rule options the TypeScript blocks do not. `prefer-const` sets `ignoreReadBeforeAssign` because a script registers a callback before assigning the binding that callback reads, which `const` cannot express. `no-unused-vars` sets `ignoreRestSiblings` because omit-by-rest projection is the plain JavaScript field filter. Both stay strict in the TypeScript blocks, where neither idiom occurs.

`@stylistic`, `sonarjs` and `typescript/*` stay off for `.mjs`. Oxlint resolves no TypeScript program for these files, so the type-aware blocks cannot apply. The stylistic rules alone reported 6173 findings across the 255 tracked `.mjs` files, concentrated in `apps/desktop` packaging scripts and Session snapshot fixtures; adopting them would bury the defect findings in a reformat of recorded material. Path-scoped exclusions still hold, so `vendor/**`, `native/**`, the TypeGraph syntax fixtures, and the published Claude Code example mods keep their own styles.

## Verification

`scripts/oxlint-contract.spec.ts` writes two `.mjs` probes under the repository profile and asserts both sides of the boundary: the defective probe exits 1 reporting `eslint(no-unused-vars)` and `eslint(no-var)`, and the exempt probe — a read-before-assign binding and an omit-by-rest projection — exits 0. `scripts/lint-rule-fingerprint.spec.ts` pins the profile as `script` with eight rules and its own digest, and its ignored-only staged case now selects `packages/client/tsdown.client.ts`, because a `.mjs` path no longer demonstrates an ignored selection.

The 26 findings the first sweep produced split into 18 plain-rule findings and 8 `sonarjs(duplicates-in-character-class)` findings. The 13 that no option covers are fixed: unused import specifiers removed from the release drivers and the permission hook, the unread `messages` binding removed from the Desktop updater fixture, and the deliberately dropped catch and callback parameters renamed with the `_` prefix the shared block already accepts.

## Alternatives considered

**Unignore `.mjs` and inherit the full stylistic rules.** Rejected because 6173 findings arrive at once, most of them in recorded-session fixtures and Desktop packaging helpers whose rewriting is not this change's subject. A gate nobody can pass is a gate that gets an exclusion added the next week.

**Keep the global ignore and add an override naming only `.agents/skills/**`.** Rejected because the gap was per extension, not per directory: the hooks, GitHub policy jobs, and Desktop helpers carried the same residue, and a directory allowlist would need a new exception for each script tree the repository adopts.

**Rely on `node --check` and the scripts' own tests.** Rejected because a syntax check cannot see an unread binding, and several of these scripts have no test entry point — the release drivers run only during a seal.

**Run `--fix` over all `.mjs` and enable the stylistic rules.** Rejected because it rewrites recorded Session fixtures and the executed release examples, whose exact text is the evidence a seal produced.

## Consequences

A dead binding or an unused import in any maintained `.mjs` now fails `pnpm run lint` and the pre-commit staged check, and the same rule set reaches Session replay scripts, so a generator that starts emitting unused bindings surfaces as a lint failure instead of drift.

The costs stay named. `.mjs` keeps its own formatting: no indentation, quote, or line-length rule applies to it, so a script's layout is not enforced the way a package source file's is. `sonarjs` duplicate detection does not reach `.mjs`, which leaves the 8 repeated `[A-Za-z0-9_.-]` classes in `.github/issue-management/rules.mjs` unfixed. `**/*.js` remains in `ignorePatterns`, so the 42 tracked `.js` files keep the original condition of matching zero rules.
