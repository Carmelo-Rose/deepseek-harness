---
description: "Host kernel that runs one product-set generation: it validates a folder, then cutouts, WhiteField main and SKU images, paid detail slots, layouts, and atomic publish into the configured detail root."
kind: "package-reference"
---

# @deepseek-ai/dsh-product-pipeline

English | [中文](README.zh.md)

## Summary

Host kernel for product-set generation (`ctx.productPipeline`). It validates one folder run, then cutouts, WhiteField main and SKU images, paid detail slots through `ctx.imageGeneration`, layouts, and atomic publish into `detailRoot`. The [product-pipeline kernel Agent Note](../../../.agents/notes/implemented/feature/2026-08-22-product-pipeline-kernel.md) owns the migration boundary; the [Web promotion Agent Note](../../../.agents/notes/implemented/feature/2026-09-03-product-pipeline-promotion.md) records why the release bundle mounts this kernel through the product-pipeline overlay rather than its default roster. Compose it only where ComfyUI, the Toolbox gateway, and the product filesystem roots are configured. No runtime invariant companion is published; the in-process scheduler is instance-local and is not a session-log event sequence, and each run keeps staging inside that call.

## Table of Contents

- [Service](#service)
- [Config](#config)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="service"></a>
## Service

| Method | Behavior |
|---|---|
| `run(request)` | Validates `relativePath` inside `sourceRoot`, `workflowId` as one path segment, optional `onlyMain` stems as file names, optional `retryMain`, and optional `onlySlots` paid ids (`01`, `03`–`08`). Requires `sourceFolder/原图` and configured `detailRoot`. Prepares cutouts and white masters, classifies colourways, writes 800×800 mains into `主图/` (WhiteField V1 keep-shadow, then per-frame shoot-angle resolution — manual/filename, local prototype, then Ark vision — matching packaged `hat-ps-shadow-v2.5` slots 1–6; unknown angles and compose failures write V1 bytes with `fallbackReason`), writes SKU 800×800 squares (deshadow, recut, compose), runs seven paid slots through `ctx.imageGeneration` (`gpt-image-2`, at most three product reference images, no `modelPairId`) plus unpaid `02/09/10/11` pages, then publishes `主图/`, `SKU/`, and `images/` under `detailRoot/<relativePath>/`. `onlyMain` / `retryMain` rerun mains only; `onlySlots` reruns those paid frames only. Same-article runs are serial; cutouts share the process scheduler; WhiteField takes exclusive GPU. Paid-slot failures record into `failedSlots` and do not drop already published main or SKU files. `request.signal` already aborted rejects with that abort reason. Combined with Config `timeoutMs` (default 3600000). |
| `start(request)` | Validates the request, appends ignorable `productPipeline/job-start`, starts `run()` in the background, and immediately returns `{ jobId }`. Used by `/product-set` and recovery callers; the Web chip does not call this path. |
| `cancel(request)` | Aborts a live job owned by the supplied Session and reports whether cancellation was delivered. |
| `listCandidates(request)` | Walks configured `sourceRoot` for folders that contain an immediate `原图/` child (bounded depth), returns sorted relative paths, and marks whether `detailRoot/<relativePath>` already exists. Fails loud when `sourceRoot` is unset. |

There is no `modelPairId` and no UI `folderId`. Missing `comfyUrl` and `gatewayUrl` do not fail plugin load. The ComfyUI client (`src/comfyui.ts`) and Toolbox `product_cutout` client (`src/cutout.ts`) fail loud on first use when `comfyUrl`, `gatewayUrl`, or the env named by `gatewayTokenEnv` is unset. Every gateway request sends `x-toolbox-token` plus the Workbench tenant headers `x-workbench-workspace-id` / `x-workbench-user-id` (`gatewayWorkspaceId` / `gatewayUserId`; the gateway rejects requests without them). Packaged workflow JSON lives in `workflows/`; the hat template bundle lives in `templates/hat-62604171-v1/`; the calibrated main preset lives in `shadows/hat-ps-shadow-v2.5/` (`manifest.json` plus `regression/` PNGs). Config `workflowsDir`, `templatesDir`, and `shadowsDir` default to those packaged directories and never read `process.cwd()`. There is no `mainImageVersion` request field and no V1 product switch. Paid slots map each slot's pixel size onto the closed `imageGeneration` aspect-ratio set, then cover-fit the JPEG to the slot pixels.

<a id="config"></a>
## Config

| Key | Default | Meaning |
|---|---|---|
| `sourceRoot` | omitted | Absolute root of product source folders. First `run` fails loud when unset. |
| `detailRoot` | omitted | Absolute root of published 主图/SKU/images trees. First `run` fails loud when unset. |
| `comfyUrl` | omitted | ComfyUI base URL. |
| `comfyTimeoutMs` | `600000` | Per-job ComfyUI budget (ms). |
| `workflowsDir` | packaged `workflows/` | Directory of ComfyUI workflow JSON files. Runtime reads this path, never `process.cwd()`. |
| `gatewayUrl` | omitted | Toolbox gateway base URL for `product_cutout`. |
| `gatewayTokenEnv` | `TOOLBOX_TOKEN` | Environment variable holding the Toolbox gateway token. |
| `gatewayWorkspaceId` | `deepseek-harness` | Tenant id sent as `x-workbench-workspace-id` on every gateway request. |
| `gatewayUserId` | `product-pipeline` | Tenant id sent as `x-workbench-user-id` on every gateway request. |
| `templatesDir` | packaged `templates/` | Directory of template bundles keyed by `workflowId`. Runtime reads this path, never `process.cwd()`. |
| `shadowsDir` | packaged `shadows/hat-ps-shadow-v2.5/` | Pinned calibrated-shadow bundle. Runtime reads this path, never `process.cwd()`. A missing or hash-mismatched package fails at first main compose; each frame then writes WhiteField V1 bytes and records `fallbackReason`. |
| `activeFolders` | `4` | Concurrent product folders; ceiling 4. |
| `perFolderCutouts` | `6` | Cutouts in flight for one folder; ceiling 6. |
| `globalCutouts` | `12` | Cutouts in flight across folders; ceiling 12. |
| `paidSlotConcurrency` | `8` | Paid model slots in flight; ceiling 8. |
| `paidSlotsEnabled` | `true` | Generate paid detail slots. Set false to skip the images branch even when an `imageGeneration` vendor is mounted, e.g. when no MONO_IMAGE credential exists. |
| `testMode` | `false` | Writes `TEST_RESULT.txt` under `detailRoot/<relativePath>/` and returns success without reading originals or calling ComfyUI, `product_cutout`, or `imageGeneration`. Test-only. |
| `timeoutMs` | `3600000` | Whole-run budget (ms). Covers multi-frame Comfy + cutout + paid slots. Not the Workbench 5-minute single paid-slot value. |
| `angleVisionEnabled` | `true` | Whether to call the Ark vision classifier when a filename carries no angle label. |
| `angleVisionBaseUrl` | `https://ark.cn-beijing.volces.com/api/v3` | Ark OpenAI-compatible endpoint (`/chat/completions` appended automatically). |
| `angleVisionModel` | `doubao-seed-2.0-lite` | Main-image angle vision model. |
| `angleVisionApiKeyEnv` | `ARK_API_KEY` | Environment variable holding the Ark API key. |
| `angleVisionMinConfidence` | `0.7` | Keep WhiteField V1 below this vision confidence. |
| `angleVisionTimeoutMs` | `30000` | Per-frame vision call timeout (ms). |
| `angleReferenceRoot` | omitted | Root of `slot1`–`slot6` reference folders (e.g. `…/测试222`); enables local prototype matching when set. |
| `anglePrototypeEnabled` | `true` | Whether to prototype-match before Ark vision. |
| `anglePrototypeMinMargin` | `0.02` | Minimum top1−top2 cosine margin before falling through to Ark. |
| `anglePrototypeMinSimilarity` | `0.75` | Minimum top1 cosine similarity before falling through to Ark. |

```yaml
- id: product-pipeline
  name: '@deepseek-ai/dsh-product-pipeline'
  config:
    sourceRoot: /data/product-source
    detailRoot: /data/product-detail
    comfyUrl: !!js process.env.COMFYUI_URL
    gatewayUrl: !!js process.env.TOOLBOX_GATEWAY_URL
    gatewayTokenEnv: TOOLBOX_TOKEN
```

The service injects `imageGeneration`, `attachments`, and `sessions`. A composition without the first two services does not activate it. The opt-in Web conversation overlay lives at [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml).

<a id="model-experience"></a>
## Model Experience

None, as this Host kernel contributes no model-facing prompt, tool, message, or provider request; the [`tool-product-pipeline`](../tool-product-pipeline) Consumer registers the model-facing `product_set` schema.

#### KV Cache effect

The kernel contributes no model context; paid slots are separate `imageGeneration` requests whose tokens belong to that vendor kernel.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Overlay-mounted, not in the default web-app roster** — `dsh-base` and `web-app` do not insert this kernel: its first `run` fails loud without deployment-specific `sourceRoot` / `detailRoot` / `comfyUrl` / `gatewayUrl`. The [Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) composes this kernel with the `ui-product-pipeline`, `tool-product-pipeline`, and `tool-video-to-prompt` packages.
- **Background tool is a separate Consumer** — long-running product-set work enters the agent loop only when `tool-product-pipeline` and `jobs` / `tool-jobs` are composed; `/product-set` remains a non-model Remote/slash path.
- **No subject library** — paid slots omit `modelPairId` and identity reference images; model consistency across slots is not guaranteed.
- **No historical shadow presets** — the kernel loads only `hat-ps-shadow-v2.5`. Older bundles, candidate loaders, and `PRODUCT_MAIN_V2_ENABLED` stay in Workbench.
- **In-process folder/cutout scheduling** — same-article serial plus concurrency ceilings remain inside this kernel; `ctx.jobs` only wraps whole-run admission for the tool Consumer.
- **Stage timing is structured logs** — each `run` writes one JSON line per stage to `console.info` (`kind: product-pipeline.timing`) covering prepare, cutout, Comfy upload/submit/poll (with `queueMs`/`runMs`)/download, WhiteField main/SKU, exclusive-lock wait/hold, and publish. Timing does not enter session events or `job_output`; tests may replace the sink.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The migration-boundary kernel Agent Note (linked in Summary) owns the planned host-service direction; re-verify the stage timing log lines described here when you change publish or request semantics.

</details>