# Agent Note: Image2 catalog trim to GPT Image 2.5 and Sunburst

Status: implemented

English | [中文](2026-09-16-image2-model-catalog-trim.zh.md)

## Problem

Image2 exposed five MONO_IMAGE UI models (`gpt-image-2`, `gpt-image-2.5`, `gpt-image-2.5-flare`, `gpt-image-2.5-sunburst`, `nano-banana-2`). Product needed to drop three of them without adding a second vendor.

## Decision

Keep two UI models: `gpt-image-2.5` (default, standard-only) and `gpt-image-2.5-sunburst` (HD-only, `2K`/`4K`, effort flyout). Removed from the Image2 catalog: `gpt-image-2`, `gpt-image-2.5-flare`, `nano-banana-2`. Kernel `DEFAULT_MODEL` is `gpt-image-2.5`. Unstable-model downgrade targets only `gpt-image-2.5`. Gateway member/tenant allow `gpt-image-2.5` only; admin allows both remaining models and HD sizes `2K`/`4K`. Transparent-background templates stay on sunburst HD 4K.

A brief Seedream/Ark dual-vendor experiment was reverted before shipping; Image2 stays on MONO_IMAGE only. Workspace `image2_history` moves to domain version 3 so rows that still name a retired selection (including Seedream) are rejected on open; local media must be deleted or scrubbed, and the domain uses `invalidRecords: 'backup-and-skip'` so a single bad row does not block startup when the backend can move documents aside.

## Alternatives considered

**Add Volcengine Ark Seedream beside the trim.** Rejected for this change — product kept only the catalog cut.

**Leave `gpt-image-2` as the default while hiding it from the menu.** Rejected — a hidden default would still be what omitted selections and regenerate fallbacks send.

## Consequences

History rows that still name a removed UI model fail entitlement / selection validation on regenerate the same way any retired model does. The kernel still accepts vendor model strings outside the Image2 UI catalog (for example an explicit `gpt-image-2` tool call) when the deployment's entitlements allow them.

## Testing

`packages/media/image2-mode` and `packages/client/ui-image2` model/entitlement tests pin the two-model catalog. Gateway entitlement fixtures and `docs/entitlement-catalog.json` list only `gpt-image-2.5` / `gpt-image-2.5-sunburst` with HD `2K`/`4K`.
