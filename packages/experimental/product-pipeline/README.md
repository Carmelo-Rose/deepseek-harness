# @deepseek-ai/dsh-experimental-product-pipeline

English | [中文](README.zh.md)

Host kernel for product-set generation (`ctx.productPipeline`). It validates one folder run, then cutouts, WhiteField main and SKU images, paid detail slots through `ctx.imageGeneration`, layouts, and atomic publish into `detailRoot`. The [product-pipeline kernel Agent Note](../../../.agents/notes/proposed/feature/2026-08-22-product-pipeline-kernel.md) owns the migration boundary. This package is experimental: official bundles must not depend on it.

## Service

| Method | Behavior |
|---|---|
| `run(request)` | Validates `relativePath` inside `sourceRoot`, `workflowId` as one path segment, and optional `onlyMain` stems as file names. Requires `sourceFolder/原图` and configured `detailRoot`. Prepares cutouts and white masters, classifies colourways, writes WhiteField V1 800×800 mains (keep shadow) and SKU 800×800 squares (deshadow, recut, compose), runs seven paid slots through `ctx.imageGeneration` (`gpt-image-2`, at most three product reference images, no `modelPairId`) plus unpaid `02/09/10/11` pages, then publishes `主图/`, `SKU/`, and `images/` under `detailRoot/<relativePath>/`. Same-article runs are serial; cutouts share the process scheduler; WhiteField takes exclusive GPU. Paid-slot failures record into `failedSlots` and do not drop already published main or SKU files. `request.signal` already aborted rejects with that abort reason. Combined with Config `timeoutMs` (default 3600000). |
| `start(request)` | Validates the request, appends ignorable `productPipeline/job-start`, starts `run()` in the background, and immediately returns `{ jobId }`. |
| `cancel(request)` | Aborts a live job owned by the supplied Session and reports whether cancellation was delivered. |

There is no `modelPairId` and no UI `folderId`. Missing `comfyUrl` and `gatewayUrl` do not fail plugin load. The ComfyUI client (`src/comfyui.ts`) and Toolbox `product_cutout` client (`src/cutout.ts`) fail loud on first use when `comfyUrl`, `gatewayUrl`, or the env named by `gatewayTokenEnv` is unset. Every gateway request sends `x-toolbox-token` plus the Workbench tenant headers `x-workbench-workspace-id` / `x-workbench-user-id` (`gatewayWorkspaceId` / `gatewayUserId`; the gateway rejects requests without them). Packaged workflow JSON lives in `workflows/`; the hat template bundle lives in `templates/hat-62604171-v1/`. Config `workflowsDir` and `templatesDir` default to those packaged directories and never read `process.cwd()`. Paid slots map each slot's pixel size onto the closed `imageGeneration` aspect-ratio set, then cover-fit the JPEG to the slot pixels.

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
| `activeFolders` | `4` | Concurrent product folders; ceiling 4. |
| `perFolderCutouts` | `6` | Cutouts in flight for one folder; ceiling 6. |
| `globalCutouts` | `12` | Cutouts in flight across folders; ceiling 12. |
| `paidSlotConcurrency` | `8` | Paid model slots in flight; ceiling 8. |
| `paidSlotsEnabled` | `true` | Generate paid detail slots. Set false to skip the images branch even when an `imageGeneration` vendor is mounted, e.g. when no MONO_IMAGE credential exists. |
| `timeoutMs` | `3600000` | Whole-run budget (ms). Covers multi-frame Comfy + cutout + paid slots. Not the Workbench 5-minute single paid-slot value. |

```yaml
- id: product-pipeline
  name: '@deepseek-ai/dsh-experimental-product-pipeline'
  config:
    sourceRoot: /data/product-source
    detailRoot: /data/product-detail
    comfyUrl: !!js process.env.COMFYUI_URL
    gatewayUrl: !!js process.env.TOOLBOX_GATEWAY_URL
    gatewayTokenEnv: TOOLBOX_TOKEN
```

The service injects `imageGeneration`, `attachments`, and `sessions`. A composition without the first two services does not activate it. The headless overlay lives at [examples/headless-agent/product-pipeline.cordis.yml](../../../examples/headless-agent/product-pipeline.cordis.yml); the opt-in Web conversation overlay lives at [examples/web-cordis/product-pipeline.cordis.yml](../../../examples/web-cordis/product-pipeline.cordis.yml).

## Model Experience

None, as the Host kernel registers no prompt, schema, or model-visible event.

#### KV Cache effect

The kernel contributes no model context; paid slots are separate `imageGeneration` requests whose tokens belong to that vendor kernel.

## Known Limitations and Deferred Work

- **No official-bundle mount** — experimental isolation forbids `dsh-base` and `web-app` from depending on this package. The [Web overlay](../../../examples/web-cordis/product-pipeline.cordis.yml) is the only conversation entry and it also composes the experimental UI package.
- **No model tool** — the long-running product-set operation remains outside the agent loop; chip, Send interception, and `/product-set` share the same background-job starter.
- **No subject library** — paid slots omit `modelPairId` and identity reference images; model consistency across slots is not guaranteed.
- **Main image V1 only** — calibrated-shadow V2 is out of this kernel.
- **No `ctx.jobs`** — queueing is in-process only (same article serial plus concurrency ceilings).
