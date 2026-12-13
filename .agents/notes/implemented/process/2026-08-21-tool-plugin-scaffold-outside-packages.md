# Agent Note: Tool-plugin scaffold outside packages

Status: implemented

English | [中文](2026-08-21-tool-plugin-scaffold-outside-packages.zh.md)

## Problem

A new single-purpose, model-facing tool plugin needs a minimal package surface: `name` / `inject` / `Config` / `apply`, `defineTool`, `src/invariant.ts`, an HMR-plus-schema test, and a valid `package.json` / `tsconfig.json` pair. The prior copy source was `packages/demo/tool-example`, which cannot hold a reusable scaffold: the root workspace is `packages/*/*`, so a package placed at `packages/demo/tool-*` is linked into pnpm, matched by the tool-package glob `packages/*/tool-*`, and picked up by `verify-tool-catalog`; it also competes with `packages/examples/` for the "demo" word.

## Decision

The reusable scaffold lives at `.agents/templates/dsh-tool-plugin/`, outside the workspace glob and outside the `tool-*` scan. The copyable package sits under `pkg/`, and the template root carries a short `.agents/templates/dsh-tool-plugin/README.md` documenting the copy target, the replace table, and the cookbook wiring checklist (`TOOL_PACKAGES`, `tsconfig.host.json`, group README, `pnpm install`).

The [tool-plugin template](../../../templates/dsh-tool-plugin/README.md) drives the copy: copy `pkg/` into `packages/<group>/tool-<name>/`, replace the `__PKG__` / `__PLUGIN__` / `__TOOL__` placeholders, fill the business logic, and wire the package in. `docs/cookbook/adding-a-package.md` and `docs/cookbook/adding-a-tool.md` point single-purpose tool plugins at the template instead of copying from `packages/core/tools`.

The scaffold keeps the minimal plugin surface, an empty `Config`, and a template-only `execute()` body that throws a clear error until real logic replaces it. A tool that calls an external service copies the `baseUrl` / `apiKeyEnv` / `model` / `timeoutMs` fields (with defaults) from `packages/media/tool-image-to-prompt/src/index.ts`; the template ships no fake default business field and no "not implemented" assertion. The test locks only the schema and HMR disposal, and the package README pair follows the Model Experience and Known Limitations structure.

## Verification

`pnpm install` completes without linking a template package because `.agents/templates/` is outside `packages/*/*`. `pnpm run doc-sync` covers the cookbook pairs and the Agent Note pair; `verify-translation-pairing` records both. `packages/demo` is absent and the glob `packages/*/tool-*` matches no `tool-example`.

## Alternatives considered

**New `demo` package group.** Rejected because a group is a pure container and a package below it is still a real workspace package, so the scaffold would keep colliding with the workspace and the tool catalog.

**Use `packages/experimental/` as the template.** Rejected because experimental packages are private prototypes excluded from official releases, not a copy source for shipped tool plugins.

**Continue copying from `packages/core/tools` by hand and mirroring `tool-image-to-prompt`.** Rejected because that re-derives the minimal surface on every package and lets the shape drift; a maintained copyable scaffold makes the wiring single-source.

## Consequences

Tool-plugin authors copy one maintained scaffold and replace placeholders instead of re-assembling a package from memory, so across-package drift in the minimal plugin surface drops while vendor HTTP stays out of the generic skeleton. The template adds no lockfile or workspace entry of its own.
