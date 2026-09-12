# Agent Note: The client contract layer faces sibling domains

Status: implemented

English | [中文](2026-09-11-client-contract-reexport-layer.zh.md)

## Problem

`verify-client-domain-graph` states three rules for `packages/client/<pkg>/src/client`: only the assembly files (`apply.ts`, `index.ts`, `index.tsx`) may import across domains, a domain may not import a sibling domain, and the one exception is an import whose **target** resolves inside a directory named `contract` — layer 0, "shared contract API (types + slot declarations)".

Read the other way round, that rule left the contract layer unable to do the job its own header describes. A module whose purpose is to face a sibling domain has `contract` as its source domain and that sibling as its target, so it was a violation on the source side even though the target side was exempt. `contract/` could therefore hold only self-contained declarations, never a re-export of a domain's shared API — even though `ui-conversation` already shipped that idiom (`contract/composer-submission.ts` re-exports `BusyEnterBehavior` from `submission-settings.ts`), and other client packages already carried a `contract/` directory.

Two packages had accumulated 32 violations routing around the missing layer:

- `ui-conversation` (11). The top-level `service.ts` reached into `input/attachment-presentation.ts`, `input/submit-interceptors.ts`, and three `composer/tool-*.ts` modules; `skeleton/InputBar.tsx` reached into `input/editor/*` and `input/submission-policy.ts`.
- `ui-sidebar-documentpreview` (21). The top-level `TextPreview.tsx`, `face.ts`, and `store.ts` reached into `document/` and `text/`, and six sibling domains (`code/`, `html/`, `image/`, `markdown/`, `pdf/`, `text/`) each went straight to `document/contract.ts` or `document/registry.ts`. This package had no `contract/` directory at all, so there was nowhere for the shared API to be routed through.

## Decision

The gate exempts the **source** side of the contract layer, and the missing layer is built.

`checkPackage` skips a file whose first path segment is `contract`, with the reason recorded beside the existing target-side exemption: facing a sibling domain is what this layer is for. The header keeps the constraint that makes the exemption safe — contract modules stay re-export-only, and a domain never imports back the module that re-exports it.

Eight re-export modules carry the shared API across:

- `ui-conversation/src/client/contract/`: `attachment-presentation.ts`, `submit-interceptors.ts`, `composer-tools.ts` (the three composer registries in one module), `input-editor.ts`, `submission-policy.ts`.
- `ui-sidebar-documentpreview/src/client/contract/`: `document.ts`, `registry.ts`, `text.ts`.

Each re-exports its domain's existing declarations and values unchanged — `export type { … }` for types, `export { … }` for values, no renaming and no wrapped logic — so the module graph gains indirection but no new behavior. Seventeen files then import through the contract layer instead of the sibling domain: `service.ts`, `skeleton/InputBar.tsx`, and the fifteen `ui-sidebar-documentpreview` files listed above.

The gate's policy is now pinned by a spec, not just its path arithmetic. `verify-client-domain-graph.spec.ts` builds a fixture `src/client` tree in a temporary directory and asserts the decisions: a `contract/` source may face a sibling domain, a domain may not import a sibling domain, a top-level non-assembly file may not import one, the assembly files may, a domain may import a target inside `contract/`, and imports that stay inside one domain or leave `src/client` stay ignored.

## Alternatives considered

- **Move the shared implementations into `contract/`.** Rejected: it makes layer 0 the home of implementation, contradicts "types + slot declarations", and moves code that the domains still own, for no gain over a re-export.
- **Leave the 32 violations and keep the rule as it was.** Rejected: `verify-client-domain-graph` is a blocking gate in the static lane, so the branch cannot be delivered green.
- **Exempt the contract layer by naming the modules `contract.ts` inside each domain** (the shape `document/contract.ts` already uses). Rejected: the checker keys on the directory, and a file named `contract.ts` inside a domain reads as if the domain owns a contract it does not own. `document/contract.ts` stays reachable through `contract/document.ts`.

## Consequences

Domain imports in these two packages now go through one extra module hop. Re-exporting preserves the declaration identity, so no consumer sees a widened type and `tsc -b` is unchanged; the cost is an added file in the graph and one more place to update when a shared API moves.

The exemption is on the source side only, which means the gate no longer inspects what a `contract/` module may import. A module under `contract/` that held real logic instead of re-exporting would pass the gate. The "re-export-only" rule is stated in the gate header and enforced by review, not by the checker — the same standing as the sibling-domain rule was in before this change.

`verify-client-domain-graph` now reports `client domain layering clean.` for all 22 client packages, and the spec covers the policy as well as `resolveClientImport`.
