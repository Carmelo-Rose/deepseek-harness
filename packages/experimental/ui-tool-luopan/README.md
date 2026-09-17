---
description: "Web list cards for luopan_events and luopan_board: per-row thumbnail plus current, previous, and rank-delta columns, for users reading Compass results in the product-pipeline overlay."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-ui-tool-luopan

English | [中文](README.zh.md)

## Summary

These cards turn a Compass events or board result into a human-readable list: each row shows the product's main image, title, shop, current rank, previous rank, and signed delta, with the climb as the primary number; clicking a thumbnail opens the shared `ImageLightbox` on the original, with arrow keys when several rows have pictures. Choose this package when the product-pipeline overlay already mounts the luopan tools and a person needs to scan adjacent-round movement without opening the generic tool dump. The Host half is empty; the browser half registers the two keyed toolviews. Official Web bundles stay independent of this private experimental package.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Insert the row in the same overlay as `@deepseek-ai/dsh-experimental-tool-luopan`. The Web Client loader mounts the `/client` export; the root Host export is inert, and the package has no user configuration fields.

### When to choose it

Choose it on the product-pipeline Web overlay so `luopan_events` and `luopan_board` results render as per-row lists. Without it, those calls fall back to the generic tool row, which keeps the text and dumps stored pictures after the body. Headless and other profiles that never show Web cards do not need this package.

### Minimal configuration

```yaml
- id: ui-tool-luopan
  name: '@deepseek-ai/dsh-experimental-ui-tool-luopan'
```

This package declares no configuration fields.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host tool persists `list` plus `images` on `tool/result.meta`. This package never imports that Host package: the card re-parses the wire value, drops a malformed row, and falls back to the result text when the envelope is missing. It registers `tool.call.toolview` keys `luopan_events` and `luopan_board` and does not declare `tool.call.images`, which `read_image` already owns.

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Locale dictionaries and the two keyed toolviews |
| [`src/client/LuopanListRow.tsx`](src/client/LuopanListRow.tsx) | Header, columns, thumbnail, and signed delta |
| [`src/client/list-card-model.ts`](src/client/list-card-model.ts) | Defensive parse of `result.meta` |
| [`src/index.ts`](src/index.ts) | Inert Host entry |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [luopan tools](../tool-luopan/README.md) — the Host queries and persisted list metadata these cards render.
- [Product-pipeline overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) — the Web composition that mounts both packages.
- [Adding a tool](../../../docs/cookbook/adding-a-tool.md) — keyed `tool.call.toolview` registration.
- [Experimental packages](../README.md) — incubation status and publication policy.

-----

<a id="model-experience"></a>
## Model Experience

None, as this browser list card registers no model-facing schema or result.

#### KV Cache effect

No direct effect; `@deepseek-ai/dsh-experimental-tool-luopan` owns the model-visible tools and text.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay only** — the default `dsh-web-app` roster does not insert this row; the product-pipeline overlay mounts it beside the luopan tools.
- **Events and board only** — `luopan_runs` and `luopan_product` keep the generic tool row.
- **Original-size downloads** — the Host stores the CDN original; the card displays it as a 48px thumbnail, and a click loads the `original` variant into the shared `ImageLightbox`, with left/right navigation when several rows have pictures.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

No runtime invariant companion is published; browser slot registrations are effects owned by the browser client, and this package contributes no Host event or data relation.

</details>
