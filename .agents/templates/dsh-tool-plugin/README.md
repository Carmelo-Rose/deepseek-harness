# dsh-tool-plugin template

A copyable scaffold for a single-purpose model-facing tool plugin. Copy the `pkg/` directory into `packages/<group>/tool-<name>/`, replace the placeholders, fill in the business logic, and wire the package into the repository (see [adding-a-package](../../../docs/cookbook/adding-a-package.md), [adding-a-tool](../../../docs/cookbook/adding-a-tool.md)). This template is not part of the pnpm workspace and its own READMEs are outside the translation-pairing gate.

## Copy target

Copy to `packages/<group>/tool-<name>/` — exactly one level below a package group, so the `../../../` relative paths in `pkg/tsconfig.json` and `pkg/README*.md` resolve against the repository root, matching every other workspace package.

```sh
cp -R pkg "packages/<group>/tool-<name>"
```

## Replace the placeholders

Replace every token below across the copied files, then fill in the `<...>` blanks.

| Token | Meaning | Example (`image-to-prompt`) |
|---|---|---|
| `__PKG__` | Directory / npm package suffix. Package name becomes `@deepseek-ai/dsh-tool-__PKG__`, directory `tool-__PKG__`. | `image-to-prompt` |
| `__PLUGIN__` | Cordis plugin `name` export. Usually `tool-__PKG__`. | `tool-image-to-prompt` |
| `__TOOL__` | Model-visible tool name. Usually the snake_case of `__PKG__`. | `image_to_prompt` |

Decide the three names from `__PKG__` (`__PLUGIN__` is usually `tool-<pkg>`, `__TOOL__` its snake_case), then replace every remaining `__PKG__` / `__PLUGIN__` / `__TOOL__` token with those final strings. Fill `<group>`, `<description>`, and any other `<...>` by hand.

## Cookbook wiring after copying

1. Add the package to `TOOL_PACKAGES` in [scripts/gen-tool-catalog.ts](../../../scripts/gen-tool-catalog.ts) so its schema is catalogued and the completeness guard in the [tool-schema-catalog Agent Note](../../../.agents/notes/implemented/process/2026-07-02-tool-schema-catalog.md) is satisfied.
2. Add `{ "path": "./packages/<group>/tool-__PKG__" }` to `references` in [tsconfig.host.json](../../../tsconfig.host.json) (or `tsconfig.client.json` for a Client package).
3. Register the tool in the owning group README per [adding-a-package](../../../docs/cookbook/adding-a-package.md).
4. Run `pnpm install` so pnpm links the new workspace package.
5. Run `pnpm run verify-translation-pairing --write packages/<group>/tool-__PKG__/README.md` after filling the bilingual README pair.
6. Confirm `src/invariant.ts` was copied with the package — the invariant installer is auto-discovered from `packages/*/*/src/invariant.ts`, so it needs no manual registration. A Host tool package declares no `dsh.client`.

## What the template keeps

`name` / `inject` / `Config` / `apply`, `defineTool`, `src/invariant.ts`, an HMR-plus-schema test, and `package.json` / `tsconfig.json`. The `Config` is an empty object on purpose: tools that call an external service copy the `baseUrl` / `apiKeyEnv` / `model` / `timeoutMs` fields (with defaults) from [tool-image-to-prompt](../../../packages/media/tool-image-to-prompt/src/index.ts); a fake default business field is not shipped. The `execute()` body throws a clear error until real logic replaces it; the test locks only the schema and HMR disposal, and deliberately ships no "not implemented" assertion.