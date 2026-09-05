# Agent Note: verify-official-client-build deployment gate

Status: implemented

English | [中文](2026-09-04-official-client-build-verification.zh.md)

## Problem

The official deployment profile is a build-time choice: `ui-brand-official` returns early on `DSH_CLIENT_BUILD_PROFILE` in the first line of `apply()`, so a default-profile artifact tree leaves every brand slot on its built-in fallback. The browser loads each package's `lib/client.js` and `apps/web/dist`, not the source, so a checkout can hold correct source and still serve a default-profile tree, and no single command told a deployment operator whether the tree on disk was actually the official build — the distinction was only visible by inspecting the rendered marks by eye. The [client build environment](../../implemented/architecture/2026-08-18-client-build-environment.md) note already owns the record and artifact digest; the missing piece was a consumption gate.

## Decision

`pnpm run verify-official-client-build` runs `scripts/verify-official-client-build.ts`, a deployment gate that reads the client build record against the exact official public environment and exits unsuccessfully on a missing record, a profile, title, version, or commit mismatch (an artifact tree built at a different commit, e.g. pulled without rebuilding), or artifacts a later partial build changed after the record was written. The built web boot test (`apps/web/tests/built-boot.expected.e2e.ts`) pins the official artifact tree in its official branch: the registered hero mark renders at its 34px size and the built-in fish is absent. The sidebar mark assertion was dropped from that branch because the sidebar falls back to the same Baoluo image in both profiles and cannot discriminate; the hero is the only brand slot that can.

## Alternatives considered

**Trust the source and the record without a gate.** The record alone does not describe the tree the browser loads; a later partial build can rewrite recorded artifacts without replacing the record, and the source says nothing about what was built. Reading the record against the exact official environment rejects those states before a deployed instance starts.

**Require a full rebuild before every start.** Rebuilding is the expensive path, and `pnpm run build:official` already writes the record; the verification command makes confirming the tree cheap and repeatable instead of forcing a rebuild.

## Consequences

An official deployment now has a mechanical gate that fails on a missing record, a profile, title, version, or commit mismatch, or a partial rebuild, plus a web boot assertion that fails if the official artifact tree quietly loses the brand plugin. The cost is one more script, its package.json entry, a documentation section, and a web boot branch that only executes under an official build record — CI runs the default profile, so the branch is not exercised there, and the stale sidebar assertion that referenced the pre-Baoluo SVG mark was removed as obsolete.
