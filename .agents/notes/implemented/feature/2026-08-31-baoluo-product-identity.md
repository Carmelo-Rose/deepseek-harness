# Agent Note: Baoluo product identity across model-visible surfaces

Status: implemented

English | [中文](2026-08-31-baoluo-product-identity.zh.md)

## Problem

The browser-branding change (2026-08-22-baoluo-browser-branding) covered only the Client UI layer: the sidebar, hero, manifest, and favicon. The model-visible identity layers still read DeepSeek Harness, so the deployed product kept telling the model it ran on DeepSeek Harness even though every human-facing surface said Baoluo. The leak appeared independently in several hardcoded spots: the system-prompt identity opener, the Web GUI orientation line, the source-checkout line, the welcome notice, and the official client-build title.

## Decision

Baoluo now replaces DeepSeek Harness on every model-visible or user-visible Web surface, while core packages keep the upstream default.

- `packages/bundle/web-app/cordis.patch.yml` sets `system-prompt.includeHarnessIdentity: false` and carries the identity into the deployment persona: `You are an AI coding agent powered by Baoluo Harness and the {{model}} model. Your working directory is {{cwd}}.` This reuses the shipped `includeHarnessIdentity` switch instead of changing the core default.
- `packages/bundle/web-app/src/index.ts` rewrites the `app:web-surface` orientation line to `Baoluo Harness Web GUI` and the `DSH_WEB_URL` bash-variable description likewise.
- `packages/boot/app-boot/src/index.ts` names the source checkout `The Baoluo Harness implementation checkout`.
- `packages/client/ui-settings-models/src/client/locales.ts` and the Web welcome golden rewrite the welcome-notice body to Baoluo in both locales.
- `scripts/client-build-environment.ts` sets the official `DSH_CLIENT_TITLE` to `Baoluo Harness`, matching the `apps/web` Vite default.

Core defaults are untouched: `packages/core/system-prompt` keeps its official identity opener and its tests, so CLI/SDK and non-web profiles still read DeepSeek Harness. Only the Web composition opts out through its patch layer. The model still sees the DSH acronym in the source-checkout line ("inspect or extend DSH itself"), internal diagnostics, and session references — these are technical identifiers, not product names.

## Alternatives considered

**Hard-replace every `DeepSeek Harness` string repo-wide.** Rejected: it roughly doubles the divergence from upstream and makes every later merge harder; unnecessary for internal JSDoc, docs, package descriptions, and SDK diagnostics the user never sees.

**Add a configurable `productName` field to `dsh-system-prompt` and thread it through web-app, app-boot, locales, and the build record.** Deferred: the largest change surface (schema + catalog + new tests) for a value this deployment hard-codes once; a later multi-brand fork can add it without touching the patched behavior shipped here.

## Consequences

New Web sessions render the Baoluo identity and orientation into the model request, so the model no longer paraphrases "DeepSeek Harness" from the prompt. The Web welcome notice and official client-build title match the browser title. Session/sdk snapshots keep the default identity, so only the Web snapshot fixtures were re-recorded. A later deployment that wants a different product name must either edit the persona plus the three Web strings, or introduce the deferred `productName` field.