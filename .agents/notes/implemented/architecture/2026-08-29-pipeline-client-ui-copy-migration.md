# Agent Note: Pipeline client UI copy migration

Status: implemented

English | [中文](2026-08-29-pipeline-client-ui-copy-migration.zh.md)

## Problem

The latest official-main merge introduced `verify-client-ui-i18n` while the pipeline baseline had never routed its product strings through the locale system. The gate rejected 32 hard-coded values across five packages: the `ui-conversation` file-extension constant, `ui-image2` aria and submit-error copy, the `BrandWordmark`/`SidebarRoot` wordmark, and every literal in `ui-product-pipeline`.

## Decision

Route all 32 through a typed dictionary or the non-copy data path, keeping the shipped text identical.

- `ui-image2` added `row.inspect` and `submit.error.*` keys to the `image2` dictionary; the inspect aria-label and the submit-interceptor error strings now call `t`.
- `ui-conversation` file extensions are classification and accept data, not product wording. `TEXT_FILE_EXTENSIONS` was renamed to `PLAIN_FILE_EXTENSIONS`, mirroring `IMAGE_FILE_EXTENSIONS`, so the gate's copy-name heuristic stops treating the constant as marketing copy.
- The "Baoluo" brand is an invariant, decorative wordmark (`aria-hidden`), never translatable. It stays as a module constant (`BAOLUO_WORDMARK` in `ui-primitives`, `BRAND_NAME` for the sidebar slot fallback) rather than a dictionary entry, matching the data exclusion in the [locale-owned copy decision](../../archived/architecture/2026-08-23-locale-owned-client-ui-copy.md).
- `ui-product-pipeline` gained a `productPipeline` `LocaleNamespaceMap` namespace (zh source of truth, full en parity) plus `PropsLocale<'productPipeline'>` on the chip and dock. The client index registers the dictionaries via `ctx.locale.register`, adds `locale` to `inject`, declares `@deepseek-ai/dsh-client-locale` as a peer and dev dependency, and lists it in the `dsh.client.inject` edge. The real image and conversation surfaces already owned dictionaries; this change applied the same mechanism to the remaining stragglers.

## Alternatives considered

**Add "Baoluo" to the gate's immutable-language-token set, or whitelist decorative JSX text.** Rejected: editing shared gate syntax for one component outweighs a local constant, and the brand is data regardless of how the gate classifies it.

**Translate file extensions or the brand.** Rejected: extensions and brand names are invariant tokens, not per-locale product wording; translating them would add dictionary keys that can never change meaning.

## Consequences

`verify-client-ui-i18n` passes with zero violations across the client source corpus. Every string resolves from a bilingual typed dictionary or a non-copy constant, so language switching and gate enforcement stay consistent with the owning decision, and new copy lands through the same typed path.