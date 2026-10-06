---
description: "Model-facing `product_set` Consumer of `ctx.productPipeline`: starts one product-folder pipeline as a background `ctx.jobs` task, returns a job id, and leaves completion collection to a single `job_output` call."
kind: "package-reference"
---
# @deepseek-ai/dsh-tool-product-pipeline

English | [中文](README.zh.md)

Model-facing `product_set` Consumer of `ctx.productPipeline`. It starts one product-folder pipeline as a background `ctx.jobs` task (`kind: product-set`), returns a job id immediately, and leaves completion collection to a single `job_output` after the in-session job completion notice. It is mounted through the product-pipeline overlay ([examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml)) rather than the default `dsh-web-app` roster, because it needs `ctx.productPipeline` plus a `ctx.jobs` controller. The [Web promotion Agent Note](../../../.agents/notes/implemented/feature/2026-09-03-product-pipeline-promotion.md) records that decision.

## Summary

Model-facing `product_set` Consumer of `ctx.productPipeline`: starts one product-folder pipeline as a background `ctx.jobs` task and returns a job id immediately. Completion collection is left to a single `job_output` call after the in-session job completion notice. `product_set` takes no configuration. It ships in the release family but is mounted through the product-pipeline overlay, not the default web-app roster. No runtime invariant companion is published; the product-pipeline kernel owns durable job and publish relations.

## Table of Contents

- [Tool](#tool)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="tool"></a>
## Tool

| Tool | Args | Behavior |
|---|---|---|
| `product_set` | `range?` (`main-sku` / `images` / `all`); `relativePath` (required); `range?`; `workflowId?`; `onlyMain?`; `retryMain?`; `onlySlots?` | Validates a non-empty relative path, defaults `workflowId` to `hat-62604171-v1`, starts `ctx.productPipeline.run` through `ctx.jobs`, and returns `{ kind: 'background', jobId }`. `range` selects which deliverables the run produces and is forwarded to the kernel unchanged; its parameter description tells the model to honour the user's selection and to pass the user's exact template id when the run is `images`. The model must wait for the job completion notice, then call `job_output` once — not poll or `wait:true`. Completion output is one or two short Chinese sentences (done, or what still failed after three in-run page attempts), followed — whenever at least one branch published — by the published detail tree in a `text` fence. The chat renders every fence with a copy button, so the operator opens the network drive in one click; the model is told to reproduce that block verbatim. It does not include `recoveryRoot`, staging paths, slot dumps, or per-main diagnostics. |

`range` accepts `main-sku`, `images`, or `all`. The tool passes the operator's template ID and scope to the kernel unchanged; omission keeps the legacy defaults. The start ack tells the model to reply with one short sentence; completion text is the brief Chinese summary plus the published directory block, not the recovery directory. On a kernel with `uploadFolder` set (`delivery: 'download'`) the published folder is on the Host's own disk, so a `成品下载：` line with a Markdown link to the kernel's ZIP route replaces the directory block, and the description tells the model to relay that line instead. See the [kernel's template and recovery rules](../product-pipeline/README.md#service).

<a id="config"></a>
## Config

`product_set` takes no configuration. Vendor URLs and product roots live on `ctx.productPipeline`.

## Model Experience

### Tool schema

#### What the model sees

Generated [`product_set` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-product-pipeline). The description tells the model to call this tool for prompts such as `请制作商品套图：<relativePath>`, reply in one short sentence, wait for the in-session completion notice, and collect with one `job_output` (no busy-poll, no `wait:true`). Failed detail pages retry inside the job; the model must not start a second `product_set` for the same failure unless the user asks, and must not mention `.dsh-images` or recovery folders. It must instead reproduce the `成品目录` fence from the completion text verbatim, as the last thing in its reply, so the path reaches the chat unrewritten. The `range` parameter carries the user's selection through unchanged, and its own description requires an explicit `workflowId` when that selection is `images`. `parameters` passes the exact user-confirmed code, brand, name, material, and size. Empty strings hide rows; all blank or omitted skips the parameter page. The model must not infer fields or retrieve them from history.

#### Token effect

Fixed schema cost per request while the tool is registered and unscoped.

#### KV Cache effect

Prefix-stable while the schema is unchanged. Plugin dispose removes the schema and invalidates reuse from the first changed schema token.

### Tool result

#### What the model sees

Successful start renders `started background product-set job <id>; wait for the in-session completion notice, then call job_output once. Tell the user one short sentence such as 「开始做了，做好告诉你」. Do not mention staging folders, slot ids, or logs.`. Failures such as a blank `relativePath` or missing `ctx.jobs` produce an `Error:` result with `isError`. After the completion notice, `job_output` returns the brief Chinese summary followed by the copyable directory block (for example `sku-1 套图已完成。`, then a `text` fence holding the published detail tree under `detailRoot`).

#### Token effect

Only the retained start ack, job notice, or collected output adds tokens; resent until compaction.

#### KV Cache effect

Append-only; results follow the reusable request prefix and do not invalidate existing KV-cache entries.

## Known Limitations and Deferred Work

- **Overlay only** — the default `dsh-web-app` roster does not insert this row; the product-pipeline overlay composes it with the kernel and jobs controller.
- **Requires jobs controller** — background admission needs `@deepseek-ai/dsh-jobs` and `@deepseek-ai/dsh-tool-jobs` in the same composition.
- **No stage progress** — the tool reports only start ack and terminal job output; humans can watch `ui-jobs` elapsed status. Kernel stage timing stays in Host logs (`product-pipeline.timing`), not in model context.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The `product_set` Consumer is intentionally thin: it validates the relative path, defers to `ctx.productPipeline` through `ctx.jobs`, and leaves completion collection to `job_output`. Keep it synchronized with the background-job contract in `dsh-tool-jobs` and the overlay-only composition policy above.

</details>