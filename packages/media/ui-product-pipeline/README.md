---
description: "Browser entry for the product-pipeline Host kernel: it mounts the kernel's remote contribution and adds a composer tool chip whose product-code picker fills the composer with a product-set prompt for the agent to send."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-pipeline

English | [中文](README.zh.md)

## Summary


The **Product set** composer entry offers a searchable product-folder picker and three deliverable choices: main + SKU (default), images only, or the complete set. The template segment stays available at every range, grouping the Host catalog into brand and category shelves and defaulting to Heart U (first on the shelf; product close-up and minimal lookbook sit last). Each menu row shows only the template name, not its paid/information page counts. A deliverable the selected template does not serve stays visible but disabled; picking a template that does not serve the current deliverable moves the selection to the first one it does serve. Folder, scope, template name and `workflowId` enter the composer draft without sending it. Progress and results arrive through `product_set` and `job_output`.

## Table of Contents

- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="model-experience"></a>
## Model Experience

None, as this UI package contributes no model-facing schema or result; the chip only writes a composer draft, while those surfaces belong to `@deepseek-ai/dsh-tool-product-pipeline`.

#### KV Cache effect

No direct effect. After the operator sends, the user message enters the next model request like any other human turn.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay only** — the default `dsh-web-app` and `dsh-api-remotes` rosters do not insert this row; the product-pipeline overlay mounts it with the kernel.
- **Candidate listing depth** — `listCandidates` walks a bounded depth under `sourceRoot` and skips hidden directory names; very deep trees may omit folders.
- **Listing cache** — the browser keeps the list only for the page lifetime; refresh after network-drive changes.
- **No retry picker** — the chip carries the range and the template, but `onlyMain` / `onlySlots` retries still happen through follow-up conversation with the agent tool, not a structured picker.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The chip is built on the shared `ModeChip` primitive and holds no engaged flag of its own: `ctx.conversation.toolFocus` owns whether the mode is on, and the store remembers the selected product, scope, and template, range, and template id. Keep the chip label, prompt template, and the refresh behavior consistent with the product-pipeline kernel's `listCandidates` contract when either side changes, and keep the template picker's copy consistent with `listTemplates` — the picker renders the bundle's own localized `name` and its packaged preview under a shelf heading built from the bundle's brand and category labels, leaving the bundle's paid / information counts and `description` to the catalog rather than the row, and a failed listing surfaces as a disabled error row rather than an empty menu. Shelf order is the Host's: the picker opens a heading wherever the brand or category id changes and renders rows within one shelf in the order the Host returned them, never re-sorting the catalog.

No runtime invariant companion is published; browser slot registrations are effects owned by the browser client, and this package contributes no Host event or data relation.

</details>