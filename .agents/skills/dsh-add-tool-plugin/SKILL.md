---
name: dsh-add-tool-plugin
description: Use when adding a new single-purpose model-facing tool plugin, a packages/<group>/tool-* package, a new 插件/工具, or when tempted to copy packages/core/tools or write a tool package from scratch. Copies .agents/templates/dsh-tool-plugin instead of authoring the skeleton. Read this skill before creating any new tool-* workspace package.
---

# DSH Add Tool Plugin

Add a single-purpose model-facing tool plugin by copying the scaffold in [`.agents/templates/dsh-tool-plugin/`](../../templates/dsh-tool-plugin/README.md) into `packages/<group>/tool-<name>/`, then replacing placeholders and filling the business logic. The scaffold keeps `name` / `inject` / `Config` / `apply`, `defineTool`, `src/invariant.ts`, an HMR-plus-schema test, and `package.json` / `tsconfig.json`. Read [adding-a-package](../../../docs/cookbook/adding-a-package.md) and [adding-a-tool](../../../docs/cookbook/adding-a-tool.md) for the surrounding contract, and [tool-image-to-prompt](../../../packages/media/tool-image-to-prompt/README.md) as the in-repo reference for a tool that calls an external API.

## When not to use this skill

- A tool that belongs in an existing package needs no new package; extend the owning package instead.
- A mutable local agent execution such as `run_code` belongs in the code-mode tool in `packages/core/tools`, not in a new package.
- A tool that is a real capability seam (Service Definition / Provider / Consumer) separates into multiple packages following the shell trio; the single-purpose scaffold does not cover that split.

## Steps

1. Copy the scaffold.

```sh
cp -R .agents/templates/dsh-tool-plugin/pkg packages/<group>/tool-<name>
```

Choose a `group` matching the package's role; put the package exactly one level below it.

2. Replace each literal `__PKG__` / `__PLUGIN__` / `__TOOL__` token across every copied file, starting with `__PKG__`: `__PLUGIN__` is usually `tool-__PKG__` and `__TOOL__` the snake_case of `__PKG__`, so pick the name once, then replace the remaining literal tokens. Fill the `<...>` blanks in source, tests, and READMEs. Example for `image-to-prompt`:
   - `__PKG__` → `image-to-prompt` (package `@deepseek-ai/dsh-tool-image-to-prompt`).
   - `__PLUGIN__` → `tool-image-to-prompt` (exported `name`).
   - `__TOOL__` → `image_to_prompt` (tool `name`).

3. Implement `execute()`. Remove the copy-source stub and the placeholder `parameters`; `output.schema` and `render` must declare and project the real canonical value. Honor `exec.signal` for cancellable work. A tool that calls an external service copies the `baseUrl` / `apiKeyEnv` / `model` / `timeoutMs` fields from `tool-image-to-prompt`; do not ship a fake default business field or a "not implemented" error. Decide the UI render intent up front (`generic` / `terminal` / `diff`, `locations`) and add `presentCall` / `presentResult` per [adding-a-tool](../../../docs/cookbook/adding-a-tool.md#how-your-tool-renders-in-a-ui).
4. Wire the package into the repository per the checklist in the template README: add it to `TOOL_PACKAGES` in [scripts/gen-tool-catalog.ts](../../../scripts/gen-tool-catalog.ts), add the tsconfig `references` entry in `tsconfig.host.json` (or `tsconfig.client.json` for a Client package), register the tool in the group README, and run `pnpm install`.
5. Fill `README.md` / `README.zh.md`, then record the pair.

```sh
pnpm run verify-translation-pairing --write packages/<group>/tool-<name>/README.md
```

6. Verify with the relevant [pre-push checks](../dsh-pre-push-checks/SKILL.md): focused tests for the schema, HMR, and any business behavior, `pnpm run doc-sync` for the README pair / catalog, and the owning test file. The copied test is unit tier; a product-visible tool plugin also needs a REAL-composition Loader test per [packages/AGENTS.md](../../../packages/AGENTS.md) — keep the schema/HMR unit test, but do not claim product coverage from it alone. Run the assembled application snapshot when the tool is model- or user-visible.