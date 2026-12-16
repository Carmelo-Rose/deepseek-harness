---
description: "Start recoverable product image jobs and collect independent main, SKU, and detail results."
kind: "package-reference"
---
# @deepseek-ai/dsh-tool-product-pipeline

English | [中文](README.zh.md)

## Summary

Pass the optional `colors` object from the confirmed draft unchanged. Its `version` identifies the original files, `primary` selects a group and `overrides` maps individual targets to groups. Omission keeps automatic allocation. A failed main retry can supply `sourceJobId` and `onlyMain` to recover the original choices within the same Session.

Generate product images as a persistent background task; a succeeded shared-directory run delivers its path on the result card without a completion notice, and other outcomes are collected once with `job_output`. The [product overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) mounts the tool, product kernel, and jobs consumer.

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
| `product_set` | `relativePath`; optional `range`, `mainBackend`, `workflowId`, `parameters`, `onlyMain`, `retryMain`, `onlySlots` | Calls the kernel’s persistent `start` under the live initiating Session and returns one stable background job ID. |

`range` accepts `main`, `sku`, `main-sku`, `images`, and `all`; omission keeps the complete-set scope. The default `workflowId` is `hat-62604171-v2`, retaining the approved hat prompt identity; main/SKU-only requests do not load its detail bundle. explicit `images` requires the user’s exact template ID. `mainBackend` uses the deployment default unless explicitly `cloud` or `comfyui`. The [kernel README](../product-pipeline/README.md#service) owns billing, classification, and recovery requirements.

After admission, reply briefly and stop. A succeeded run with a published directory delivers its path on the result card and sends no completion notice; never promise a follow-up message. Partial, failed, or cancelled runs notify in-session; then call `job_output` once. Do not poll or automatically submit a replacement. Admission or vendor acceptance can be unknown; retain the stable ID and check the original task before a user-authorized retry. Report partial success whenever any selected image or branch failed, preserving the success/total counts, failed filenames, recorded attempt counts, and safe retry instructions. When every selected deliverable succeeds and a directory is published, reply only with the verbatim path fence, without a `成品目录` heading, completion sentence, or counts. Partial, failed, and cancelled results retain required failures and warnings before any delivery block. Never invent an unpublished path. On download Hosts, relay the `成品下载` link verbatim as the final line.

<a id="config"></a>
## Config

No configuration. Vendor URLs, product roots, cloud defaults, and persistent storage belong to the kernel.

## Model Experience

### Tool schema

#### What the model sees

The generated [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-product-pipeline) describes the selected range and source, exact user-confirmed product parameters, stable task acknowledgement, and one completion collection. Parameters must not be inferred or retrieved from history.

#### Token effect

The registered schema has a fixed request cost.

#### KV Cache effect

The schema remains prefix-stable until configuration or plugin registration changes.

### Tool result

#### What the model sees

A successful start returns a background ID and asks for a short acknowledgement. Rejected starts return an actionable error; unknown admission includes the stable ID. Non-success completion notices and `job_output` distinguish partial and failed delivery, identify unfinished originals and known attempt counts, and retain the deliverable location; a succeeded shared-directory run returns only the verbatim path fence and posts the same path to the result card without a notice. Unknown task outcomes require inspection before another submission.

#### Token effect

Start acknowledgement, non-success completion notices, and collected output remain in the Session until compaction; succeeded path-delivery runs add only the settlement event behind the result card.

#### KV Cache effect

Results append after the reusable request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay only** — the default Web roster does not mount this tool.
- **Durable composition required** — task admission needs jobs, storage-domain, Session projections, a ready workspace registry, and a durable Session writer; completion collection needs tool-jobs.
- **Plan progress** — the product provider reports cloud eligible and pending counts; detailed stage timing remains in Host logs.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The kernel owns durable admission and publication. This consumer validates tool arguments and projects the kernel’s stable job ID.

</details>
