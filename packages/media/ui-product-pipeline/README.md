---
description: "Browser entry for the product-pipeline Host kernel: it mounts the kernel's remote contribution and adds a composer tool chip whose product-code picker fills the composer with a product-set prompt for the agent to send."
kind: "package-reference"
---

# @deepseek-ai/dsh-ui-product-pipeline

English | [中文](README.zh.md)

## Summary


Give Web users a composer entry for product-set generation. Choosing **商品套图** in the tool row turns the chip into its focused form; its target segment opens a searchable picker over the network-drive product folders, and picking one fills the input with `请制作商品套图：{relativePath}` without sending, leaving the code on the chip so it can be changed without leaving the mode. The browser caches the listing for fast reopen. Progress and results arrive through the model-visible `product_set` tool and `job_output`; `/product-set` stays available on the Host for headless recovery.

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
- **No advanced filter UI** — retries with `onlyMain` / `onlySlots` happen through follow-up conversation with the agent tool, not a structured picker.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The chip is built on the shared `ModeChip` primitive and holds no engaged flag of its own: `ctx.conversation.toolFocus` owns whether the mode is on, and the store remembers only the selected product code. Keep the chip label, prompt template, and the refresh behavior consistent with the product-pipeline kernel's `listCandidates` contract when either side changes.

No runtime invariant companion is published; browser slot registrations are effects owned by the browser client, and this package contributes no Host event or data relation.

</details>