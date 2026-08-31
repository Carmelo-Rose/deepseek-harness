---
description: "Experimental browser entry for the product-pipeline Host kernel: it mounts the kernel's remote contribution, lists network-drive product folders, and fills the composer with a product-set prompt for the agent to send."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-ui-product-pipeline

English | [中文](README.zh.md)

## Summary

Experimental browser conversation entry for `@deepseek-ai/dsh-experimental-product-pipeline`. It mounts the kernel's generated `./remote` contribution, keeps the **商品套图** chip, and opens a dock that lists network-drive product folders from Remote `listCandidates`. Choosing a folder fills the composer with `请制作商品套图：{relativePath}` without sending; the operator sends when ready.

Compose it only through [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml):

```sh
pnpm dsh web --patch examples/web-cordis/product-pipeline.cordis.yml
```

Click **商品套图**, filter or pick a folder that contains `原图/`, and the prompt lands in the input box. The browser caches the listing for fast reopen; use **刷新列表** after the network drive changes. Progress and results come from the model-visible `product_set` tool and `job_output`, not from a dedicated Job Conversation Node. `/product-set` remains available on the Host for headless recovery.

## Table of Contents

- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="model-experience"></a>
## Model Experience

None, as this UI package contributes no model-facing schema or result; the chip only writes a composer draft, while those surfaces belong to `@deepseek-ai/dsh-experimental-tool-product-pipeline`.

#### KV Cache effect

No direct effect. After the operator sends, the user message enters the next model request like any other human turn.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay only** — this package is experimental and is absent from `dsh-web-app` and `dsh-api-remotes`.
- **Candidate listing depth** — `listCandidates` walks a bounded depth under `sourceRoot` and skips hidden directory names; very deep trees may omit folders.
- **Listing cache** — the browser keeps the list only for the page lifetime; refresh after network-drive changes.
- **No advanced filter UI** — retries with `onlyMain` / `onlySlots` happen through follow-up conversation with the agent tool, not a structured dock.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

Keep the chip label, prompt template, and the **刷新列表** behavior consistent with the product-pipeline kernel's `listCandidates` contract when either side changes.

</details>