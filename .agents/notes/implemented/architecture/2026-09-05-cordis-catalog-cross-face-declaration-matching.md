# Agent Note: Cross-face reference validation by source-normalized declaration identity

Status: implemented

English | [中文](2026-09-05-cordis-catalog-cross-face-declaration-matching.zh.md)

## Problem

`gen-cordis-inspect-catalog` (via `verify-cordis-inspect-catalog`, part of `pnpm run doc-sync`) failed with a `TypertAnalysisError` for the `client` face of `dsh-api-workspace-controller`:

```
reference to ManagedWorkspaceCandidate crosses a package or face without an explicit import
```

The `client` service surfaces `ManagedWorkspaceCandidate` (from the single-face `host` package `dsh-managed-workspaces`) in `IWorkspaces.listManagedCandidates()`. The analyzer's `packageExportName` validated the cross-face reference by comparing the resolved export symbol with the reference-site symbol by **TypeScript symbol-instance identity** (`this.resolveSymbol(candidate) === symbol`) and rejected the pair.

The root cause was **symbol-instance drift between programs**, not a missing export. The cross-face check runs in the client analyzer's checker, whose `programHost` caches parsed source files per face. For `dsh-managed-workspaces`, the client program resolved `@deepseek-ai/dsh-managed-workspaces/types` to the **built `lib/types/types.d.ts`** while the export source (`./lib/types/types.d.ts` from the package manifest) was mapped back through `sourcePathForExport` to the **`src/types.ts` file**; the two sides of the reference therefore yielded *different* `ts.Symbol` instances for the *same* declared entity. The same-name exports (`ManagedWorkspaceCandidateId`, `ManagedWorkspaceCandidate`, …) were present on both sides, so strict instance equality was the only failing predicate. Other packages (`dsh-session`, `dsh-workspace`) resolved to their `src` sources in the client program and passed; `dsh-managed-workspaces` is the package whose `./types` subpath resolution landed on a built artifact because that manifest subtree is reached through a composite project reference in `tsconfig.client.json`.

## Decision

Cross-face export validation compares **source-normalized declaration identity** instead of requiring symbol-instance equality:

1. `packageExportName` keeps the strict `resolveSymbol(candidate) === symbol` match as the fast path (unchanged behavior for every previously accepted reference).
2. When strict identity fails, the export candidate is accepted if `semanticSameDeclaration(candidate, referenceSite)` holds: both symbols, after alias resolution, declare the same named entity at the same **source** location.
3. `declarationSourceKey(symbol, root)` produces that location key: the declaration's repository-relative path with a built `lib/types/…` output rewritten to its `src/…` authoring path (matching `sourcePathForExport`'s mapping), plus the declared name. Symbols read from either the built output or the source then compare equal even when the analyzer's two sides came from different programs.

The check still proves the requested name is **actually exported by the target package subpath** — the fallback does not weaken package-export validation, it only removes the reliance on program-internal symbol-instance identity that is not stable across program boundaries.

## Alternatives considered

- **Change the workspace client to reference the host aggregate value type instead**: tried first; the generator then rejected the same-package re-export as "crosses a package or face without an explicit import", because `authoredExportName` recovers the module specifier only from the explicit import. The defect is in the analyzer, not the client surface.
- **Mark `dsh-managed-workspaces` as a dual-face package**: would route its types through a client registration, but the package is genuinely host-facing; inventing a client face broadens the export surface for a single analyzer limitation.
- **Narrow the diff to only `dsh-managed-workspaces`**: a per-package workaround would reintroduce the same latent failure for any future package whose `./types` is reached through built artifacts.

## Consequences

- `verify-cordis-inspect-catalog` now completes and `pnpm run doc-sync` is green (33/33) on `merge/official-main-into-pipeline`, which had carried this failure since the last mainline integration.
- Exposing previously masked violations: once the cross-face check no longer aborted the run, the generator surfaced a second pre-existing issue in the same gate — `ctx.conversation.composerToolRoster` was missing its `@returns` JSDoc — which was fixed, and the generated `cordis-client-runner` catalog was refreshed to the now-current output. The catalog diff also picked up description text that had drifted since the last successful regeneration (e.g. `directory-picker` remarks, `ISession.engage()`), all of which are generated-side consistency updates.
- The fallback compares declaration source paths and names only; it never accepts a reference whose export name is missing from the target subpath.

## Testing

- `pnpm run verify-cordis-inspect-catalog` passes on the current tree.
- `pnpm run doc-sync` passes 33/33 gates.
- Full typert unit suite passes (210 tests, 28 skipped — no regression in export-form, cross-face, merge, or rendering specs).
- Repository-wide `tsc` (`pnpm run typecheck`) and oxlint on the touched files pass.